"""Unit and integration tests for Verifier Tier A/B dynamic sandbox verification & static fallback."""

import asyncio
import json
import shutil
import sys
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.services.audit_engine import AuditPipelineConfig, run_standalone_audit
from app.services.audit_engine.agents import orchestrator, prompts
from app.services.audit_engine.agents.assignments import assignment_tools
from app.services.audit_engine.blackboard import AuditBlackboard, HardGateValidator
from app.services.audit_engine.intelligence import CodeIndex, CodeIntelligenceService, LSPBridge
from app.services.audit_engine.runtime import ContextManager
from app.services.audit_engine.sandbox import ExecResult, SandboxProtocol
from app.services.audit_engine.tools import AuditToolContext
from test_blackboard import candidate
from test_pipeline import FIXTURE, ScanSandbox, ScriptedLLM, golden_script, submit, tool

FIX_DIFF = (
    "@@ -19 +19 @@\n"
    "-            f\"WHERE department = '{department}' ORDER BY name {direction}\"\n"
    '+            f"WHERE department = ? ORDER BY name {direction}"\n'
    "@@ -22 +22 @@\n"
    "-        cur.execute(sql)\n"
    "+        cur.execute(sql, (department,))"
)


@pytest.fixture(scope="module")
def fixture_index():
    with CodeIndex(FIXTURE) as db:
        db.build()
        yield db


def _make_verifier_ctx(index: CodeIndex, tmp_path: Path, sandbox, project_root: Path = FIXTURE):
    intelligence = CodeIntelligenceService(
        index, sandbox, lsp=LSPBridge(sandbox, primary_languages=[])
    )
    return AuditToolContext(
        task_id="t-verify",
        agent_id="verifier-1",
        role="verifier",
        project_root=project_root,
        intelligence=intelligence,
        blackboard=AuditBlackboard("t-verify", tmp_path),
        hard_gate=HardGateValidator(project_root),
        sandbox=sandbox,
    )


def _verifier_tools(ctx: AuditToolContext, finding_ids: list[str], *, allow_sandbox: bool):
    context = ContextManager(
        prompts.VERIFIER_SYSTEM_PROMPT, json.dumps({"finding_ids": finding_ids})
    )
    return {
        t.name: t for t in assignment_tools(ctx, None, finding_ids, allow_sandbox, context)
    }, context


def _no_any_of(obj: object) -> bool:
    if isinstance(obj, dict):
        if "anyOf" in obj:
            return False
        return all(_no_any_of(v) for v in obj.values())
    if isinstance(obj, list):
        return all(_no_any_of(v) for v in obj)
    return True


def test_verifier_assignment_tools_and_schemas_by_sandbox_mode(fixture_index, tmp_path):
    mock_sandbox = AsyncMock(spec=SandboxProtocol)

    # 1. Sandbox enabled: full sandbox_exec + sandbox_http + _SandboxVerifierSubmission
    sandbox_ctx = _make_verifier_ctx(fixture_index, tmp_path / "sb", mock_sandbox)
    sb_tools, _ = _verifier_tools(sandbox_ctx, ["f1"], allow_sandbox=True)
    assert {"sandbox_exec", "sandbox_http", "submit_artifact", "blackboard_ops"} <= set(sb_tools)
    assert not sb_tools["sandbox_exec"].read_only
    assert not sb_tools["sandbox_http"].read_only
    assert sb_tools["blackboard_ops"].read_only

    exec_schema = sb_tools["sandbox_exec"].to_openai_schema()["function"]["parameters"]
    assert exec_schema["additionalProperties"] is False
    assert {
        "command",
        "script_language",
        "script_content",
        "script_name",
        "test_path",
        "workdir",
        "timeout",
    } <= set(exec_schema["properties"])
    assert _no_any_of(exec_schema)

    http_schema = sb_tools["sandbox_http"].to_openai_schema()["function"]["parameters"]
    assert http_schema["additionalProperties"] is False
    assert http_schema["required"] == ["path", "port"]
    assert _no_any_of(http_schema)

    submit_schema = sb_tools["submit_artifact"].to_openai_schema()["function"]["parameters"]
    assert _no_any_of(submit_schema)
    payload_schema = next(iter(submit_schema["$defs"].values()))
    assert payload_schema["properties"]["verification_tier"]["enum"] == [
        "tier_a_poc",
        "tier_b_script",
        "tier_c_static",
    ]
    assert {"poc_script", "poc_output", "reproduction_steps"} <= set(payload_schema["properties"])
    assert payload_schema["required"] == [
        "finding_id",
        "verification_tier",
        "verification_status",
        "remediation_guide",
        "fix_diff",
    ]

    # 2. Static fallback when ctx.sandbox is None (even with allow_sandbox=True)
    no_sb_ctx = _make_verifier_ctx(fixture_index, tmp_path / "nosb", None)
    nosb_tools, _ = _verifier_tools(no_sb_ctx, ["f1"], allow_sandbox=True)
    assert "sandbox_exec" not in nosb_tools and "sandbox_http" not in nosb_tools
    search_props = nosb_tools["code_search"].to_openai_schema()["function"]["parameters"][
        "properties"
    ]
    assert search_props["mode"]["enum"] == ["fts"] and "is_regex" not in search_props
    static_payload = next(
        iter(
            nosb_tools["submit_artifact"]
            .to_openai_schema()["function"]["parameters"]["$defs"]
            .values()
        )
    )
    assert static_payload["properties"]["verification_tier"]["enum"] == ["tier_c_static"]
    assert not {"poc_script", "poc_output", "reproduction_steps"}.intersection(
        static_payload["properties"]
    )

    # 3. Static fallback when allow_sandbox=False (e.g. eval verification_level="static")
    static_level_tools, _ = _verifier_tools(sandbox_ctx, ["f1"], allow_sandbox=False)
    assert "sandbox_exec" not in static_level_tools and "sandbox_http" not in static_level_tools
    static_level_payload = next(
        iter(
            static_level_tools["submit_artifact"]
            .to_openai_schema()["function"]["parameters"]["$defs"]
            .values()
        )
    )
    assert static_level_payload["properties"]["verification_tier"]["enum"] == ["tier_c_static"]


async def test_sandbox_exec_modes_and_isolation_guards(fixture_index, tmp_path):
    repo = tmp_path / "repo"
    shutil.copytree(FIXTURE, repo)
    (repo / "tests").mkdir()
    (repo / "tests/test_sample.py").write_text("def test_ok():\n    assert True\n")
    (repo / "tests/sample.test.mjs").write_text(
        "import test from 'node:test';\ntest('ok', () => {});\n"
    )
    (repo / "tests/test_sample.rb").write_text("puts 'hi'\n")
    outside = tmp_path / "outside_test.py"
    outside.write_text("def test_escape():\n    assert True\n")
    (repo / "tests/test_symlink.py").symlink_to(outside)

    exec_mock = AsyncMock(
        return_value=ExecResult(
            exit_code=0,
            stdout="pass 1\n",
            stderr="",
            duration_ms=5,
            timed_out=False,
            truncated=False,
        )
    )
    sandbox = SimpleNamespace(write_work_file=AsyncMock(), exec=exec_mock)
    ctx = _make_verifier_ctx(fixture_index, tmp_path / "board", sandbox, project_root=repo)
    tools, _ = _verifier_tools(ctx, ["f1"], allow_sandbox=True)
    sb_exec = tools["sandbox_exec"]
    sb_http = tools["sandbox_http"]

    # Reject ambiguous, empty, or blank sandbox_exec calls
    for bad in (
        {},
        {"command": []},
        {"script_language": "python", "script_content": "   \n"},
        {"command": ["pytest"], "test_path": "tests/test_sample.py"},
        {
            "script_language": "python",
            "script_content": "print(1)",
            "test_path": "tests/test_sample.py",
        },
    ):
        assert (await sb_exec.run(bad)).is_error

    # Reject unsafe workdir, script_name traversal, non-test/symlink/traversal/unsupported test_path
    assert "invalid_workdir" in (await sb_exec.run({"command": ["ls"], "workdir": "/etc"})).content
    assert (
        "invalid_script_name"
        in (
            await sb_exec.run(
                {
                    "script_language": "python",
                    "script_content": "print(1)",
                    "script_name": "../x.py",
                }
            )
        ).content
    )
    for bad_test in ("../outside_test.py", "app.py", "tests/test_symlink.py", "tests/missing.py"):
        res = await sb_exec.run({"test_path": bad_test})
        assert res.is_error and "invalid_test" in res.content
    unsupported = await sb_exec.run({"test_path": "tests/test_sample.rb"})
    assert unsupported.is_error and "unsupported_test" in unsupported.content

    # Node test_path executes node --test under /workspace
    node_res = await sb_exec.run({"test_path": "tests/sample.test.mjs"})
    assert not node_res.is_error
    assert exec_mock.await_args.args[0] == ["node", "--test", "/workspace/tests/sample.test.mjs"]
    assert exec_mock.await_args.kwargs["workdir"] == "/workspace"

    # Reject unsafe sandbox_http paths and CRLF headers
    for bad_http in (
        {"method": "GET", "path": "http://127.0.0.1:8080/x", "port": 8080},
        {"method": "GET", "path": "//evil.test/x", "port": 8080},
        {"method": "GET", "path": "/ok\x00bad", "port": 8080},
        {"method": "GET", "path": "/ok", "port": 8080, "headers": {"X-A": "1\r\nEvil: 2"}},
    ):
        assert (await sb_http.run(bad_http)).is_error

    # Standalone SandboxExecTool/SandboxHttpTool report unavailable if sandbox is None
    from app.services.audit_engine.tools.sandbox import SandboxExecTool, SandboxHttpTool

    no_sb_ctx = replace(ctx, sandbox=None)
    assert "unavailable" in (await SandboxExecTool(no_sb_ctx).run({"command": ["ls"]})).content
    assert (
        "unavailable" in (await SandboxHttpTool(no_sb_ctx).run({"path": "/a", "port": 80})).content
    )


async def test_sandbox_exec_background_service_launch(fixture_index, tmp_path):
    exec_mock = AsyncMock(
        return_value=ExecResult(
            exit_code=0,
            stdout="4321\n",
            stderr="",
            duration_ms=8,
            timed_out=False,
            truncated=False,
        )
    )
    sandbox = SimpleNamespace(write_work_file=AsyncMock(), exec=exec_mock)
    ctx = _make_verifier_ctx(fixture_index, tmp_path / "bg", sandbox)
    tools, _ = _verifier_tools(ctx, ["f1"], allow_sandbox=True)
    sb_exec = tools["sandbox_exec"]

    assert (
        await sb_exec.run(
            {
                "command": ["python", "-m", "http.server", "8080"],
                "background": True,
                "expect_output": "ignored",
            }
        )
    ).is_error

    await sb_exec.run({"command": ["./mvnw", "-o", "test"]})
    assert exec_mock.await_args.args[0] == ["mvn", "-o", "test"]
    await sb_exec.run({"command": ["/workspace/gradlew", "--offline", "test"]})
    assert exec_mock.await_args.args[0] == ["gradle", "--offline", "test"]

    result = await sb_exec.run(
        {
            "command": ["python", "-m", "http.server", "8080"],
            "background": True,
            "service_name": "web",
        }
    )
    assert not result.is_error
    payload = json.loads(result.content)
    assert payload["background"] is True
    assert payload["pid"] == 4321
    assert payload["log_path"] == "/work/web.log"
    assert payload["pid_path"] == "/work/web.pid"
    launch = exec_mock.await_args.args[0]
    assert launch[:3] == ["/bin/sh", "-c", launch[2]]
    assert "/work/web.log" in launch
    assert exec_mock.await_args.kwargs["env"]["DEEPAUDIT_KEEP_CHILDREN"] == "1"


async def test_verifier_tier_a_loopback_http_and_poc_validation(fixture_index, tmp_path):
    ok_probe = ExecResult(
        exit_code=0,
        stdout='{"status": 200, "headers": {"Content-Type": "application/json"}, "body": "[{\\"id\\": 1, \\"department\\": \\"finance\\"}]"}\n',
        stderr="",
        duration_ms=8,
        timed_out=False,
        truncated=False,
    )
    sandbox = SimpleNamespace(
        write_work_file=AsyncMock(),
        exec=AsyncMock(
            side_effect=[
                # 1. Failed HTTP probe (connection refused)
                ExecResult(
                    exit_code=2,
                    stdout='{"error": "URLError: Connection refused"}\n',
                    stderr="",
                    duration_ms=4,
                    timed_out=False,
                    truncated=False,
                ),
                # 2-4. Successful loopback HTTP probes
                ok_probe,
                ok_probe,
                ok_probe,
            ]
        ),
    )
    ctx = _make_verifier_ctx(fixture_index, tmp_path, sandbox)
    await ctx.blackboard.add_finding(candidate("f1"))
    tools, _ = _verifier_tools(ctx, ["f1"], allow_sandbox=True)
    sub = tools["submit_artifact"]
    confirmed_payload = {
        "finding_id": "f1",
        "verification_tier": "tier_a_poc",
        "verification_status": "confirmed",
        "remediation_guide": "Bind department.",
        "fix_diff": FIX_DIFF,
        "reproduction_steps": [
            "Start Flask app on 127.0.0.1:5000 inside sandbox",
            "Send GET /report?dept=sales%27%20OR%20%271%27=%271",
        ],
    }

    def record(**overrides):
        return {
            "artifact_type": "verification_record",
            "payload": {**confirmed_payload, **overrides},
        }

    # Claiming tier_a_poc or tier_b_script before any sandbox observation fails
    for tier in ("tier_a_poc", "tier_b_script"):
        res = await sub.run(record(verification_tier=tier))
        assert res.is_error and "unsupported_tier" in res.content

    # Failed HTTP probe still does not unlock tier_a_poc
    failed_http = await tools["sandbox_http"].run(
        {"method": "GET", "path": "/report?dept=sales", "port": 5000}
    )
    assert failed_http.is_error and "http_error" in failed_http.content
    still_blocked = await sub.run(record())
    assert still_blocked.is_error and "unsupported_tier" in still_blocked.content

    # A real response without a declared expectation is not proof of the finding
    plain_ok = await tools["sandbox_http"].run(
        {"method": "GET", "path": "/report?dept=sales", "port": 5000}
    )
    assert not plain_ok.is_error and '"status":200' in plain_ok.content
    assert "expect_output_matched" not in plain_ok.content
    no_proof = await sub.run(record())
    assert no_proof.is_error and "missing_expected_evidence" in no_proof.content

    # A declared expectation that the real output does not match is not proof either
    missed = await tools["sandbox_http"].run(
        {
            "method": "GET",
            "path": "/report?dept=sales%27%20OR%20%271%27=%271",
            "port": 5000,
            "expect_output": "department.*executive",
        }
    )
    assert not missed.is_error and '"expect_output_matched":false' in missed.content
    still_no_proof = await sub.run(record())
    assert still_no_proof.is_error and "missing_expected_evidence" in still_no_proof.content

    # The exploit request returns rows from another department and matches the expectation
    proven = await tools["sandbox_http"].run(
        {
            "method": "GET",
            "path": "/report?dept=sales%27%20OR%20%271%27=%271",
            "port": 5000,
            "expect_output": "finance",
        }
    )
    assert not proven.is_error and '"expect_output_matched":true' in proven.content

    # A poc_output that no sandbox call produced is rejected
    fabricated = await sub.run(record(poc_output="0 rows leaked; exploit failed"))
    assert fabricated.is_error and "poc_output_mismatch" in fabricated.content

    # Quoting the real response body is accepted, but confirmed tier_a_poc still needs a PoC
    # script or reproduction steps
    real_body = json.loads(proven.content)["body"]
    missing_poc = await sub.run(record(poc_output=real_body, reproduction_steps=[]))
    assert missing_poc.is_error and "missing_poc_evidence" in missing_poc.content

    # Confirmed tier_a_poc with reproduction_steps succeeds; the omitted poc_output is filled
    # from the observation that met its expectation
    confirmed = await sub.run(record())
    assert not confirmed.is_error and confirmed.terminal
    stored = await ctx.blackboard.get_finding("f1")
    assert stored.verification_tier == "tier_a_poc"
    assert stored.verification_status == "confirmed"
    assert "http://127.0.0.1:5000/report" in (stored.poc_output or "")
    assert "finance" in (stored.poc_output or "")
    assert len(stored.reproduction_steps) == 2


async def test_verifier_inconclusive_needs_no_proof_and_invalid_expectations_do_not_run(
    fixture_index, tmp_path
):
    sandbox = SimpleNamespace(
        write_work_file=AsyncMock(),
        exec=AsyncMock(
            return_value=ExecResult(
                exit_code=1,
                stdout="",
                stderr="ModuleNotFoundError: No module named 'flask'\n",
                duration_ms=3,
                timed_out=False,
                truncated=False,
            )
        ),
    )
    ctx = _make_verifier_ctx(fixture_index, tmp_path, sandbox)
    await ctx.blackboard.add_finding(candidate("f1"))
    tools, _ = _verifier_tools(ctx, ["f1"], allow_sandbox=True)
    sb_exec, sub = tools["sandbox_exec"], tools["submit_artifact"]

    # An invalid expect_output is rejected before anything runs in the sandbox
    invalid = await sb_exec.run(
        {"command": ["python3", "-c", "print(1)"], "expect_output": "rows[0"}
    )
    assert invalid.is_error and "invalid_arguments" in invalid.content
    sandbox.exec.assert_not_awaited()

    # A failed dynamic attempt allows an honest inconclusive record without any expectation
    ran = await sb_exec.run({"command": ["python3", "poc.py"]})
    assert not ran.is_error
    inconclusive = await sub.run(
        {
            "artifact_type": "verification_record",
            "payload": {
                "finding_id": "f1",
                "verification_tier": "tier_b_script",
                "verification_status": "inconclusive",
            },
        }
    )
    assert not inconclusive.is_error and inconclusive.terminal
    stored = await ctx.blackboard.get_finding("f1")
    assert stored.verification_tier == "tier_b_script"
    assert stored.verification_status == "inconclusive"
    assert "ModuleNotFoundError" in (stored.poc_output or "")


def test_sandbox_tools_keep_their_own_time_limit(fixture_index, tmp_path):
    sandbox = AsyncMock(spec=SandboxProtocol)
    # The task-wide tool timeout (60s by default) must not cut a sandbox call short of the
    # 300s / 60s its own timeout argument allows.
    ctx = _make_verifier_ctx(fixture_index, tmp_path / "t60", sandbox)
    tools, _ = _verifier_tools(replace(ctx, tool_timeout_seconds=60.0), ["f1"], allow_sandbox=True)
    assert tools["sandbox_exec"].timeout_seconds == 310.0
    assert tools["sandbox_http"].timeout_seconds == 65.0
    assert tools["read_code"].timeout_seconds == 60.0

    # An operator timeout still applies to ordinary tools only
    timed_tools, _ = _verifier_tools(
        replace(ctx, tool_timeout_seconds=15.0), ["f1"], allow_sandbox=True
    )
    assert timed_tools["sandbox_exec"].timeout_seconds == 310.0
    assert timed_tools["sandbox_http"].timeout_seconds == 65.0
    assert timed_tools["read_code"].timeout_seconds == 15.0


async def test_verifier_real_local_tier_b_script_and_tier_a_http_probe(fixture_index, tmp_path):
    """Execute real Python Tier B module-importing script AND real loopback HTTP probe."""
    repo = tmp_path / "repo"
    shutil.copytree(FIXTURE, repo)
    work_dir = tmp_path / "work"
    work_dir.mkdir()

    class LocalExecDouble:
        async def write_work_file(self, rel_path: str, content: str | bytes) -> None:
            dest = work_dir / rel_path
            dest.parent.mkdir(parents=True, exist_ok=True)
            data = content.encode() if isinstance(content, str) else content
            dest.write_bytes(data)

        async def exec(self, cmd, workdir="/work", timeout=30.0, env=None, **_kwargs):
            mapped = [
                sys.executable
                if i == 0 and arg == "python3"
                else arg.replace("/work/", f"{work_dir}/").replace("/workspace/", f"{repo}/")
                for i, arg in enumerate(cmd)
            ]
            run_env = {
                **dict(env or {}),
                "PYTHONPATH": str(repo),
                "PYTHONDONTWRITEBYTECODE": "1",
            }
            cwd = work_dir if workdir.startswith("/work") else repo
            proc = await asyncio.create_subprocess_exec(
                *mapped,
                cwd=cwd,
                env=run_env,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout)
            return ExecResult(
                exit_code=proc.returncode,
                stdout=stdout.decode(),
                stderr=stderr.decode(),
                duration_ms=5,
                timed_out=False,
                truncated=False,
            )

    # 1. Real Tier B script importing real db.query_builder from isolated repo copy
    sandbox = LocalExecDouble()
    ctx = _make_verifier_ctx(fixture_index, tmp_path / "b1", sandbox, project_root=repo)
    await ctx.blackboard.add_finding(candidate("f-tier-b"))
    tools_b, _ = _verifier_tools(ctx, ["f-tier-b"], allow_sandbox=True)

    repro_script = (
        "from db.query_builder import QueryBuilder\n"
        "qb = QueryBuilder()\n"
        "qb.conn.execute(\"INSERT INTO users VALUES (1, 'alice', 'sales')\")\n"
        "qb.conn.execute(\"INSERT INTO users VALUES (2, 'bob', 'executive')\")\n"
        "rows = qb.run_report_query(\"' OR '1'='1\", 'ASC')\n"
        "assert len(rows) == 2, rows\n"
        "print('SQLI_LEAKED_DEPARTMENTS', [r[2] for r in rows])\n"
    )
    exec_res = await tools_b["sandbox_exec"].run(
        {
            "script_language": "python",
            "script_content": repro_script,
            "script_name": "repro_sqli",
            "expect_output": "SQLI_LEAKED_DEPARTMENTS",
        }
    )
    assert not exec_res.is_error
    payload_out = json.loads(exec_res.content)
    assert payload_out["exit_code"] == 0
    assert "SQLI_LEAKED_DEPARTMENTS ['sales', 'executive']" in payload_out["stdout"]
    assert payload_out["expect_output_matched"] is True

    # Submit tier_b_script omitting poc_script and poc_output -> auto-populated from real execution
    sub_b = await tools_b["submit_artifact"].run(
        {
            "artifact_type": "verification_record",
            "payload": {
                "finding_id": "f-tier-b",
                "verification_tier": "tier_b_script",
                "verification_status": "confirmed",
                "reproduction_steps": [
                    "Run /work/repro_sqli.py against /workspace/db/query_builder.py"
                ],
                "remediation_guide": "Use parameterized SQL placeholders.",
                "fix_diff": FIX_DIFF,
            },
        }
    )
    assert not sub_b.is_error and sub_b.terminal
    stored_b = await ctx.blackboard.get_finding("f-tier-b")
    assert stored_b.verification_tier == "tier_b_script"
    assert stored_b.poc_script == repro_script
    assert "SQLI_LEAKED_DEPARTMENTS" in (stored_b.poc_output or "")

    # 2. Real Tier A loopback HTTP probe via sandbox_http against ephemeral 127.0.0.1 server
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            body = json.dumps({"path": self.path, "leaked": ["sales", "executive"]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format, *args):  # noqa: A002
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        ctx_a = _make_verifier_ctx(fixture_index, tmp_path / "b2", sandbox, project_root=repo)
        await ctx_a.blackboard.add_finding(candidate("f-tier-a"))
        tools_a, _ = _verifier_tools(ctx_a, ["f-tier-a"], allow_sandbox=True)

        http_res = await tools_a["sandbox_http"].run(
            {
                "method": "GET",
                "path": "/report?dept=x%27%20OR%201=1--",
                "port": port,
                "expect_output": "executive",
            }
        )
        assert not http_res.is_error
        parsed = json.loads(http_res.content)
        assert parsed["status"] == 200 and "executive" in parsed["body"]

        sub_a = await tools_a["submit_artifact"].run(
            {
                "artifact_type": "verification_record",
                "payload": {
                    "finding_id": "f-tier-a",
                    "verification_tier": "tier_a_poc",
                    "verification_status": "confirmed",
                    "poc_script": f"curl 'http://127.0.0.1:{port}/report?dept=x%27%20OR%201=1--'",
                    "poc_output": parsed["body"],
                    "reproduction_steps": [
                        f"Start target HTTP service on 127.0.0.1:{port}",
                        "Probe /report?dept=x%27%20OR%201=1-- and observe leaked executive rows",
                    ],
                    "remediation_guide": "Use parameterized SQL placeholders.",
                    "fix_diff": FIX_DIFF,
                },
            }
        )
        assert not sub_a.is_error and sub_a.terminal
        stored_a = await ctx_a.blackboard.get_finding("f-tier-a")
        assert stored_a.verification_tier == "tier_a_poc"
        assert stored_a.verification_status == "confirmed"
        assert "executive" in (stored_a.poc_output or "")
        assert "curl" in (stored_a.poc_script or "")
    finally:
        server.shutdown()
        server.server_close()


async def test_regression_test_tier_boundaries_and_invalid_exec_outputs(fixture_index, tmp_path):
    repo = tmp_path / "repo"
    shutil.copytree(FIXTURE, repo)
    (repo / "tests").mkdir()
    (repo / "tests/test_query_builder.py").write_text("def test_ok():\n    assert True\n")

    sandbox = SimpleNamespace(
        write_work_file=AsyncMock(),
        exec=AsyncMock(
            side_effect=[
                # 1. Skipped pytest run -> does NOT unlock tier_b_script
                ExecResult(
                    exit_code=0,
                    stdout="1 skipped in 0.01s\n",
                    stderr="",
                    duration_ms=5,
                    timed_out=False,
                    truncated=False,
                ),
                # 2. Timed-out script -> does NOT unlock tier_b_script / tier_a_poc
                ExecResult(
                    exit_code=124,
                    stdout="partial",
                    stderr="",
                    duration_ms=30000,
                    timed_out=True,
                    truncated=False,
                ),
                # 3. Missing interpreter (exit 127) -> does NOT unlock tier_b_script / tier_a_poc
                ExecResult(
                    exit_code=127,
                    stdout="",
                    stderr="php: not found\n",
                    duration_ms=2,
                    timed_out=False,
                    truncated=False,
                ),
                # 4. Passing pytest regression test without an expectation -> not proof
                ExecResult(
                    exit_code=0,
                    stdout="1 passed in 0.02s\n",
                    stderr="",
                    duration_ms=8,
                    timed_out=False,
                    truncated=False,
                ),
                # 5. The same test with a matched expectation -> unlocks tier_b_script
                ExecResult(
                    exit_code=0,
                    stdout="1 passed in 0.02s\n",
                    stderr="",
                    duration_ms=8,
                    timed_out=False,
                    truncated=False,
                ),
            ]
        ),
    )
    ctx = _make_verifier_ctx(fixture_index, tmp_path / "board", sandbox, project_root=repo)
    await ctx.blackboard.add_finding(candidate("f1"))
    tools, _ = _verifier_tools(ctx, ["f1"], allow_sandbox=True)
    sb_exec, sub = tools["sandbox_exec"], tools["submit_artifact"]

    def record(**overrides):
        return {
            "artifact_type": "verification_record",
            "payload": {
                "finding_id": "f1",
                "verification_tier": "tier_b_script",
                "verification_status": "confirmed",
                "remediation_guide": "Bind department.",
                "fix_diff": FIX_DIFF,
                **overrides,
            },
        }

    # 1. Skipped test
    assert not (await sb_exec.run({"test_path": "tests/test_query_builder.py"})).is_error
    assert (
        "unsupported_tier"
        in (
            await sub.run(
                {
                    "artifact_type": "verification_record",
                    "payload": {
                        "finding_id": "f1",
                        "verification_tier": "tier_b_script",
                        "verification_status": "inconclusive",
                    },
                }
            )
        ).content
    )

    # 2. Timed-out script
    assert not (
        await sb_exec.run(
            {"script_language": "python", "script_content": "import time; time.sleep(99)"}
        )
    ).is_error
    # 3. Missing runtime (127)
    assert not (
        await sb_exec.run({"script_language": "php", "script_content": "<?php echo 1;"})
    ).is_error
    assert (
        "unsupported_tier"
        in (
            await sub.run(
                {
                    "artifact_type": "verification_record",
                    "payload": {
                        "finding_id": "f1",
                        "verification_tier": "tier_b_script",
                        "verification_status": "inconclusive",
                    },
                }
            )
        ).content
    )

    # 4. A real passing regression test unlocks tier_b_script but NOT tier_a_poc, and a
    #    confirmation still needs a matched expectation
    assert not (await sb_exec.run({"test_path": "tests/test_query_builder.py"})).is_error
    tier_a_denied = await sub.run(
        record(verification_tier="tier_a_poc", reproduction_steps=["Ran existing unit test."])
    )
    assert tier_a_denied.is_error and "unsupported_tier" in tier_a_denied.content
    unproven = await sub.run(record())
    assert unproven.is_error and "missing_expected_evidence" in unproven.content

    # 5. Declaring what the test output must show turns the run into proof
    assert not (
        await sb_exec.run({"test_path": "tests/test_query_builder.py", "expect_output": "1 passed"})
    ).is_error
    tier_b_ok = await sub.run(record())
    assert not tier_b_ok.is_error and tier_b_ok.terminal
    stored = await ctx.blackboard.get_finding("f1")
    assert stored.verification_tier == "tier_b_script"
    assert stored.verification_status == "confirmed"
    assert "tests/test_query_builder.py" in (stored.poc_output or "")
    assert "1 passed" in (stored.poc_output or "")
    assert stored.poc_script is None


async def test_verifier_tier_c_static_rules_and_null_coercion(fixture_index, tmp_path):
    sandbox = AsyncMock(spec=SandboxProtocol)
    ctx = _make_verifier_ctx(fixture_index, tmp_path, sandbox)
    await ctx.blackboard.add_finding(candidate("f1"))
    tools, _ = _verifier_tools(ctx, ["f1"], allow_sandbox=True)
    sub = tools["submit_artifact"]

    # tier_c_static rejects non-empty poc_* fields
    for extra in (
        {"poc_script": "print(1)"},
        {"poc_output": "leaked"},
        {"reproduction_steps": ["step 1"]},
    ):
        bad = await sub.run(
            {
                "artifact_type": "verification_record",
                "payload": {
                    "finding_id": "f1",
                    "verification_tier": "tier_c_static",
                    "verification_status": "confirmed",
                    "remediation_guide": "Bind department.",
                    "fix_diff": FIX_DIFF,
                    **extra,
                },
            }
        )
        assert bad.is_error and "invalid_evidence" in bad.content

    # Confirmed without fix_diff fails with missing_fix
    missing_fix = await sub.run(
        {
            "artifact_type": "verification_record",
            "payload": {
                "finding_id": "f1",
                "verification_tier": "tier_c_static",
                "verification_status": "confirmed",
                "remediation_guide": "Bind department.",
                "fix_diff": None,
            },
        }
    )
    assert missing_fix.is_error and "missing_fix" in missing_fix.content

    # Null optional fields on tier_c_static inconclusive coerce cleanly and succeed
    ok = await sub.run(
        {
            "artifact_type": "verification_record",
            "payload": {
                "finding_id": "f1",
                "verification_tier": "tier_c_static",
                "verification_status": "inconclusive",
                "poc_script": None,
                "poc_output": None,
                "reproduction_steps": None,
                "remediation_guide": None,
                "fix_diff": None,
            },
        }
    )
    assert not ok.is_error and ok.terminal
    stored = await ctx.blackboard.get_finding("f1")
    assert stored.verification_tier == "tier_c_static"
    assert stored.verification_status == "inconclusive"
    assert (
        stored.poc_script is None and stored.poc_output is None and stored.reproduction_steps == []
    )


async def test_pipeline_tier_a_poc_and_static_fallback_end_to_end(monkeypatch):
    class DynamicScanSandbox(ScanSandbox):
        async def exec(self, cmd, **options):
            if cmd[:2] == ["python3", "/work/poc_sqli.py"]:
                self.commands.append(cmd)
                return ExecResult(
                    exit_code=0,
                    stdout="EXPLOITED_SQLI rows=2\n",
                    stderr="",
                    duration_ms=4,
                    timed_out=False,
                    truncated=False,
                )
            if len(cmd) >= 2 and cmd[:2] == ["python3", "-c"]:
                self.commands.append(cmd)
                return ExecResult(
                    exit_code=0,
                    stdout='{"status": 200, "headers": {"Content-Type": "application/json"}, "body": "[{\\"department\\": \\"executive\\"}]"}\n',
                    stderr="",
                    duration_ms=3,
                    timed_out=False,
                    truncated=False,
                )
            return await super().exec(cmd, **options)

    sandboxes = []

    def make_sandbox(spec):
        box = DynamicScanSandbox(spec)
        sandboxes.append(box)
        return box

    monkeypatch.setattr(orchestrator, "PersistentSandbox", make_sandbox)

    poc_script = (
        "from db.query_builder import QueryBuilder\n"
        "print('EXPLOITED_SQLI', len(QueryBuilder().run_report_query(\"' OR '1'='1\", 'ASC')))\n"
    )
    seen_tool_names: list[set[str]] = []

    async def script(system, task, turn, messages):
        if system != prompts.VERIFIER_SYSTEM_PROMPT:
            return await golden_script(system, task, turn, messages)
        assert task["sandbox_available"] is True
        assert task["sandbox_tests_available"] is True
        if turn == 0:
            return [
                tool(
                    "sandbox_exec",
                    script_language="python",
                    script_content=poc_script,
                    script_name="poc_sqli",
                    expect_output="EXPLOITED_SQLI rows=2",
                ),
                tool(
                    "sandbox_http",
                    method="GET",
                    path="/report?dept=x%27%20OR%201=1--",
                    port=5000,
                    expect_output="executive",
                ),
            ]
        return [
            submit(
                "verification_record",
                finding_id="department",
                verification_tier="tier_a_poc",
                verification_status="confirmed",
                poc_script=poc_script,
                poc_output="EXPLOITED_SQLI rows=2\n",
                reproduction_steps=[
                    "Run /work/poc_sqli.py against /workspace/db/query_builder.py",
                    "Probe GET http://127.0.0.1:5000/report?dept=x%27%20OR%201=1--",
                ],
                remediation_guide="Bind department parameter using ? placeholder.",
                fix_diff=FIX_DIFF,
            )
        ]

    llm = ScriptedLLM(script)
    result = await run_standalone_audit(AuditPipelineConfig(project_root=FIXTURE), llm)
    assert result.status == "completed", (result.error, result.warnings)
    verifier_reqs = [
        opts
        for sys_prompt, _, _, opts in llm.requests
        if sys_prompt == prompts.VERIFIER_SYSTEM_PROMPT
    ]
    for opts in verifier_reqs:
        seen_tool_names.append({t["function"]["name"] for t in opts["tools"]})
    assert all(
        {"sandbox_exec", "sandbox_http", "submit_artifact"} <= names for names in seen_tool_names
    )
    (verified,) = [f for f in result.findings if f.finding_id == "department"]
    assert verified.verification_tier == "tier_a_poc"
    assert verified.verification_status == "confirmed"
    assert verified.poc_script == poc_script
    assert "EXPLOITED_SQLI" in (verified.poc_output or "")
    assert len(verified.reproduction_steps) == 2
    assert sandboxes[0].work["poc_sqli.py"] == poc_script.encode()

    # Now verify BOTH static-only modes (use_sandbox=False AND verification_level="static")
    for cfg in (
        AuditPipelineConfig(project_root=FIXTURE, use_sandbox=False),
        AuditPipelineConfig(project_root=FIXTURE, use_sandbox=True, verification_level="static"),
    ):

        async def static_script(system, task, turn, messages):
            if system != prompts.VERIFIER_SYSTEM_PROMPT:
                return await golden_script(system, task, turn, messages)
            assert task["sandbox_available"] is False
            assert task["sandbox_tests_available"] is False
            return await golden_script(system, task, turn, messages)

        static_llm = ScriptedLLM(static_script)
        static_res = await run_standalone_audit(cfg, static_llm)
        assert static_res.status == "completed", (static_res.error, static_res.warnings)
        v_reqs = [
            opts
            for sys_prompt, _, _, opts in static_llm.requests
            if sys_prompt == prompts.VERIFIER_SYSTEM_PROMPT
        ]
        assert v_reqs
        for opts in v_reqs:
            names = {t["function"]["name"] for t in opts["tools"]}
            assert "sandbox_exec" not in names and "sandbox_http" not in names
            sub_tool = next(t for t in opts["tools"] if t["function"]["name"] == "submit_artifact")
            p_schema = next(iter(sub_tool["function"]["parameters"]["$defs"].values()))
            assert p_schema["properties"]["verification_tier"]["enum"] == ["tier_c_static"]
        (static_finding,) = [f for f in static_res.findings if f.finding_id == "department"]
        assert static_finding.verification_tier == "tier_c_static"
        assert static_finding.verification_status == "confirmed"


async def test_pipeline_verifier_checkpoint_resume_recovers_sandbox_evidence(monkeypatch):
    class DynamicScanSandbox(ScanSandbox):
        async def exec(self, cmd, **options):
            if cmd[:2] == ["python3", "/work/poc_sqli.py"]:
                self.commands.append(cmd)
                return ExecResult(
                    exit_code=0,
                    stdout="EXPLOITED_RESUMED\n",
                    stderr="",
                    duration_ms=4,
                    timed_out=False,
                    truncated=False,
                )
            return await super().exec(cmd, **options)

    monkeypatch.setattr(orchestrator, "PersistentSandbox", DynamicScanSandbox)

    poc_script = "print('EXPLOITED_RESUMED')\n"
    records = []

    async def save(record):
        records.append(record)

    async def interrupted_verifier(system, task, turn, messages):
        if system != prompts.VERIFIER_SYSTEM_PROMPT:
            return await golden_script(system, task, turn, messages)
        if turn == 0:
            return [
                tool(
                    "sandbox_exec",
                    script_language="python",
                    script_content=poc_script,
                    script_name="poc_sqli",
                    expect_output="EXPLOITED_RESUMED",
                )
            ]
        raise ConnectionError("network drop before verifier submission")

    cfg = AuditPipelineConfig(project_root=FIXTURE, max_auto_retries=0)
    partial = await run_standalone_audit(cfg, ScriptedLLM(interrupted_verifier), on_checkpoint=save)
    assert partial.status == "partial"
    state = records[-1]["state_data"]

    async def resumed_verifier(system, task, turn, messages):
        assert system == prompts.VERIFIER_SYSTEM_PROMPT
        assert turn == 1 and "EXPLOITED_RESUMED" in messages[-1]["content"]
        # Submit tier_a_poc directly without re-running sandbox_exec (must recover evidence from history)
        return [
            submit(
                "verification_record",
                finding_id="department",
                verification_tier="tier_a_poc",
                verification_status="confirmed",
                reproduction_steps=["Run /work/poc_sqli.py inside sandbox"],
                remediation_guide="Bind department parameter.",
                fix_diff=FIX_DIFF,
            )
        ]

    resumed = await run_standalone_audit(
        cfg.model_copy(update={"resume_state": state}), ScriptedLLM(resumed_verifier)
    )
    assert resumed.status == "completed", (resumed.error, resumed.warnings)
    (verified,) = [f for f in resumed.findings if f.finding_id == "department"]
    assert verified.verification_tier == "tier_a_poc"
    assert verified.verification_status == "confirmed"
    assert verified.poc_script == poc_script
    assert "EXPLOITED_RESUMED" in (verified.poc_output or "")
