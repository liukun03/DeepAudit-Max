import asyncio
import base64
import json
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import docker
import pytest
from docker.errors import DockerException, ImageNotFound

from app.services.audit_engine.blackboard import AuditBlackboard
from app.services.audit_engine.blackboard.models import SastSignal
from app.services.audit_engine.intelligence import (
    CodeIndex,
    CodeIntelligenceService,
    LSPBridge,
    SandboxSearchEngine,
)
from app.services.audit_engine.intelligence.lsp_bridge import (
    COMMANDS,
    _Session,
    encode_frame,
    read_frame,
)
from app.services.audit_engine.sandbox import (
    ExecResult,
    PersistentSandbox,
    SandboxProfile,
    SandboxSpec,
)
from app.services.audit_engine.sast import (
    BaselineSastRunner,
    CustomRuleError,
    CustomRuleRunner,
    deduplicate_signals,
    normalize_report,
)
from app.services.audit_engine.sast.runner import run_sast
from app.services.audit_engine.tools.source import CodeSearchTool

GOLDEN = Path(__file__).resolve().parents[2] / "eval/fixtures/golden_v1"
PYTHON = "py_flask_sqli_chain"
JS = "js_express_ssrf_vuln"
CALLER = "services/user_service.py"
TARGET = "db/query_builder.py"


def execution(stdout="", code=0, stderr="", truncated=False):
    return ExecResult(
        exit_code=code,
        stdout=stdout,
        stderr=stderr,
        timed_out=False,
        truncated=truncated,
        duration_ms=1,
    )


def test_native_json_sarif_and_clustering():
    semgrep = {
        "results": [
            {
                "check_id": "sql-construction",
                "path": "./db/query_builder.py",
                "start": {"line": 19},
                "end": {"line": 21},
                "extra": {
                    "metadata": {"cwe": ["CWE-89: SQL Injection"]},
                    "message": "Dynamic SQL",
                    "severity": "WARNING",
                    "lines": "build_query()",
                },
            }
        ]
    }
    bandit = {
        "results": [
            {
                "filename": "/workspace/db/query_builder.py",
                "test_id": "B608",
                "line_number": 18,
                "line_range": [18, 19],
                "issue_cwe": {"id": 89},
                "issue_severity": "MEDIUM",
                "issue_text": "Check query construction",
                "code": "18 SELECT",
            }
        ]
    }
    sarif = {
        "version": "2.1.0",
        "runs": [
            {
                "tool": {
                    "driver": {
                        "name": "ExampleAnalyzer",
                        "rules": [
                            {
                                "id": "DB001",
                                "properties": {
                                    "tags": ["external/cwe/cwe-089"],
                                    "security-severity": "9.1",
                                },
                            }
                        ],
                    }
                },
                "originalUriBaseIds": {"ROOT": {"uri": "file:///workspace/"}},
                "artifacts": [{"location": {"uri": "db/query%5Fbuilder.py", "uriBaseId": "ROOT"}}],
                "results": [
                    {
                        "ruleIndex": 0,
                        "message": {"text": "Review SQL"},
                        "locations": [
                            {
                                "physicalLocation": {
                                    "artifactLocation": {"index": 0},
                                    "region": {"startLine": 21},
                                }
                            }
                        ],
                    }
                ],
            }
        ],
    }
    signals = [
        *normalize_report("bandit", bandit),
        *normalize_report("sarif", json.dumps(sarif)),
        *normalize_report("semgrep", semgrep),
    ]
    assert all(s.cwe_id == "CWE-89" and s.file_path == TARGET for s in signals)
    (merged,) = deduplicate_signals(signals)
    assert (merged.tool_name, merged.rule_id, merged.severity) == (
        "ExampleAnalyzer",
        "DB001",
        "critical",
    )
    assert (merged.line_start, merged.line_end) == (18, 21)
    assert merged.cluster_key == sha256(f"{TARGET}|3|CWE-89".encode()).hexdigest()
    assert all(s.tool_name in merged.message and s.rule_id in merged.message for s in signals)
    assert deduplicate_signals(reversed(signals)) == [merged]
    assert deduplicate_signals([merged, signals[0]]) == [merged]
    semgrep["results"][0]["path"] = "other.py"
    assert len(deduplicate_signals([*signals, *normalize_report("semgrep", semgrep)])) == 2


def test_gitleaks_redacts_credentials_and_preserves_range():
    raw = {
        "RuleID": "api-token",
        "Description": "API token",
        "File": "/workspace/config.env",
        "StartLine": 5,
        "EndLine": 6,
        "Secret": "sensitive-test-value",
        "Match": "sensitive-match",
    }
    (item,) = normalize_report("gitleaks", json.dumps([raw]).encode())
    assert (item.file_path, item.rule_id, item.line_start, item.line_end) == (
        "config.env",
        "api-token",
        5,
        6,
    )
    assert item.severity == "high" and "sensitive" not in item.model_dump_json()


@pytest.mark.parametrize(
    ("tool", "report", "rule_id", "path", "severity"),
    [
        (
            "osv-scanner",
            {
                "results": [
                    {
                        "source": {"path": "/workspace/go.mod"},
                        "packages": [
                            {
                                "package": {"name": "dep", "version": "v1"},
                                "groups": [{"ids": ["OSV-1"], "max_severity": "7.4"}],
                                "vulnerabilities": [{"id": "OSV-1", "summary": "Update dep"}],
                            }
                        ],
                    }
                ]
            },
            "OSV-1",
            "go.mod",
            "high",
        ),
        (
            "gosec",
            {
                "Issues": [
                    {
                        "file": "/workspace/a.go",
                        "rule_id": "G101",
                        "severity": "HIGH",
                        "cwe": {"id": "798"},
                        "line": "8-10",
                        "details": "Review constant",
                    }
                ]
            },
            "G101",
            "a.go",
            "high",
        ),
        (
            "cppcheck",
            '<results version="2"><errors><error id="bounds" severity="error" cwe="125" '
            'msg="Bounds"><location file="/workspace/a.cpp" line="9"/></error></errors></results>',
            "bounds",
            "a.cpp",
            "high",
        ),
        (
            "phpstan",
            {
                "files": {
                    "/workspace/a.php": {
                        "messages": [
                            {"identifier": "property.type", "message": "Type mismatch", "line": 3}
                        ]
                    }
                }
            },
            "property.type",
            "a.php",
            "medium",
        ),
    ],
)
def test_extension_report_formats(tool, report, rule_id, path, severity):
    (item,) = normalize_report(tool, report)
    assert (item.tool_name, item.rule_id, item.file_path, item.severity) == (
        tool,
        rule_id,
        path,
        severity,
    )


async def test_rg_events_context_unicode_and_argv():
    def event(kind, line, contents, matches, path="./a.py"):
        return json.dumps(
            {
                "type": kind,
                "data": {
                    "path": {"text": path},
                    "line_number": line,
                    "lines": {"bytes": base64.b64encode(contents.encode()).decode()},
                    "submatches": [{"start": col} for col in matches],
                },
            }
        )

    sandbox = AsyncMock()
    sandbox.exec.return_value = execution(
        "\n".join(
            [
                event("match", 1, "ignored\n", [0], "./generated/nested/item.py"),
                event("context", 4, "before\n", []),
                event("match", 5, "é x x\n", [3, 5]),
                event("match", 6, "x\r\n", [0]),
                event("context", 7, "after\n", []),
            ]
        )
    )
    query = "-e x; echo literal"
    hits = await SandboxSearchEngine(sandbox, ["generated/*.py"]).rg_search(
        query, glob="*.py", max_results=3
    )
    cmd = sandbox.exec.call_args.args[0]
    assert isinstance(cmd, list) and cmd[-4:] == ["-e", query, "--", "."]
    assert "--fixed-strings" in cmd and "!vendor" in cmd and "!*.min.js" in cmd
    assert [(h.line, h.column) for h in hits] == [(5, 3), (5, 5), (6, 1)]
    assert hits[0].context_before == ["before"] and hits[0].context_after == ["x"]
    assert hits[2].context_before == ["é x x"] and hits[2].context_after == ["after"]
    with pytest.raises(ValueError):
        await SandboxSearchEngine(sandbox).rg_search("x", path="../work")


async def test_excluded_search_paths_short_circuit_and_globs_apply_to_both_engines():
    sandbox = AsyncMock()
    search = SandboxSearchEngine(sandbox, exclude_patterns=["generated/**", "**/private", "*.snap"])
    for path in (
        "frontend/node_modules/link",
        "/workspace/generated",
        "generated/sub/a.py",
        "a/private/link",
        "a/file.snap",
        "assets/bundle.min.js",
    ):
        assert await search.rg_search("name", path=path) == []
        assert await search.ast_search("name", "python", path=path) == []
    sandbox.exec.assert_not_awaited()
    sandbox.exec.return_value = execution(code=1)
    await search.rg_search("name")
    await search.ast_search("name", "python")
    for call, flag in zip(sandbox.exec.await_args_list, ["--glob", "--globs"], strict=True):
        cmd = call.args[0]
        globs = {cmd[i + 1] for i, arg in enumerate(cmd) if arg == flag}
        assert {"!generated/**", "!**/private", "!*.snap", "!node_modules", "!*.min.js"} <= globs


async def test_search_missing_path_symlink_and_regex_diagnostics(tmp_path):
    sandbox = AsyncMock()
    with CodeIndex(tmp_path) as index:
        service = CodeIntelligenceService(index, sandbox)
        tool = CodeSearchTool(
            SimpleNamespace(intelligence=service, blackboard=AuditBlackboard("t", tmp_path))
        )
        sandbox.exec.return_value = execution(code=1)
        result = await tool.run({"query": "name", "path": "missing"})
        assert not result.is_error and json.loads(result.content) == {
            "matches": [],
            "note": "Path 'missing' does not exist in workspace. Search '.' or check repo_map for valid directories.",
        }
        sandbox.exec.assert_awaited_once_with(["test", "-e", "./missing"])
        for resolved in ("/private", "/workspace/other"):
            sandbox.exec.side_effect = [execution(), execution(f"/workspace\n{resolved}\n")]
            result = await tool.run({"query": "name", "path": "link"})
            assert (
                result.is_error and "Expected a non-symlink workspace path: link" in result.content
            )
            sandbox.exec.assert_awaited_with(["realpath", ".", "./link"])
        sandbox.exec.reset_mock()
        unsupported = execution(code=2, stderr="regex parse error: look-around is not supported")
        sandbox.exec.side_effect = [unsupported, execution(code=1)]
        result = await tool.run({"query": "name(?=x)", "is_regex": True})
        assert not result.is_error and json.loads(result.content) == []
        first, retry = [call.args[0] for call in sandbox.exec.await_args_list]
        assert "--pcre2" not in first and retry == ["rg", "--pcre2", *first[1:]]
        error = "regex parse error: unclosed group" + " " * 500
        sandbox.exec.side_effect = [execution(code=2, stderr=error)]
        result = await tool.run({"query": "(", "is_regex": True})
        diagnostic = json.loads(result.content)
        assert result.is_error and diagnostic["error"] == "invalid_regex"
        assert diagnostic["detail"] == error[:400] and "is_regex=false" in diagnostic["message"]


async def test_json_rpc_utf8_lengths_fragmentation_and_extra_headers():
    message = {"jsonrpc": "2.0", "id": 3, "result": "源🙂"}
    encoded = encode_frame(message)
    headers, body = encoded.split(b"\r\n\r\n")
    assert headers == f"Content-Length: {len(body)}".encode() and len(body) > len(body.decode())
    reader = asyncio.StreamReader()
    frame = b"Content-Type: application/vscode-jsonrpc; charset=utf-8\r\n" + encoded
    reader.feed_data(frame[:-2])
    waiting = asyncio.create_task(read_frame(reader))
    await asyncio.sleep(0)
    assert not waiting.done()
    reader.feed_data(frame[-2:] + encoded)
    assert await waiting == await read_frame(reader) == message
    reader.feed_data(b"Content-Length: -1\r\n\r\n")
    with pytest.raises(ValueError, match="Content-Length"):
        await read_frame(reader)


class Peer:
    """In-memory stdio peer with server requests interleaved with client responses."""

    def __init__(self, stall=None):
        self.stdin = self
        self.stdout = asyncio.StreamReader()
        self.returncode = None
        self.messages = []
        self.stall = stall

    def write(self, frame):
        if self.stdout.at_eof():
            raise BrokenPipeError()
        msg = json.loads(frame.split(b"\r\n\r\n", 1)[1])
        self.messages.append(msg)
        method = msg.get("method")
        if method == "exit":
            self.close()
        if method == "initialize":
            self.stdout.feed_data(
                encode_frame(
                    {
                        "jsonrpc": "2.0",
                        "id": 99,
                        "method": "workspace/configuration",
                        "params": {"items": [{}, {}]},
                    }
                )
            )
            return
        if msg.get("id") == 99:
            assert msg["result"] == [None, None]
            request_id, result = 1, {"capabilities": {}}
        elif "id" not in msg or method == self.stall:
            return
        else:
            request_id = msg["id"]
            item = {
                "name": "f",
                "uri": "file:///workspace/a.py",
                "selectionRange": {"start": {"line": 0, "character": 0}},
            }
            result = {
                "textDocument/definition": [],
                "textDocument/references": [],
                "textDocument/implementation": [],
                "textDocument/prepareCallHierarchy": [item],
                "callHierarchy/incomingCalls": [{"from": {**item, "name": "caller"}}],
                "callHierarchy/outgoingCalls": [{"to": {**item, "name": "callee"}}],
            }.get(method)
        self.stdout.feed_data(encode_frame({"jsonrpc": "2.0", "id": request_id, "result": result}))

    async def drain(self):
        pass

    def close(self):
        self.returncode = 0
        self.stdout.feed_eof()

    async def wait(self):
        return self.returncode


def memory_sandbox():
    sandbox = AsyncMock()

    async def execute(args, **kwargs):
        if args[0] == "rg":
            return execution("a.py\0b.py\0a.ts\0b.ts\0b.js\0a.go\0")
        if args[0] == "realpath":
            return execution("/workspace\n/workspace/" + args[-1].removeprefix("./") + "\n")
        return execution("🙂f()\n")

    sandbox.exec.side_effect = execute
    return sandbox


async def test_lsp_cache_methods_language_budget_and_shutdown():
    peers = [Peer(), Peer()]
    factory = AsyncMock(side_effect=peers)
    bridge = LSPBridge(memory_sandbox(), transport_factory=factory)
    assert await bridge.goto_definition("a.go", 1, 1) is None
    factory.assert_not_awaited()
    assert await bridge.goto_definition("a.py", 1, 2) == []
    assert await bridge.find_references("a.py", 1, 2) == []
    assert await bridge.find_implementations("a.py", 1, 2) == []
    tree = await bridge.call_hierarchy("a.py", 1, 2)
    assert tree["incoming"][0]["name"] == "caller" and tree["outgoing"][0]["name"] == "callee"
    await bridge.goto_definition("a.ts", 1, 1)
    assert await bridge.goto_definition("b.js", 1, 1) is None
    assert await bridge.goto_definition("a.go", 1, 1) is None and factory.await_count == 2
    first = peers[0].messages
    assert first[0]["params"]["rootUri"] == "file:///workspace"
    assert sum(m.get("method") == "textDocument/didOpen" for m in first) == 1
    definition = next(m for m in first if m.get("method") == "textDocument/definition")
    assert definition["params"]["position"] == {"line": 0, "character": 2}
    await bridge.close()
    for peer in peers:
        assert [m["method"] for m in peer.messages[-2:]] == ["shutdown", "exit"]
        assert peer.returncode == 0


async def test_lsp_language_timeouts_use_cold_start_budget():
    bridge = LSPBridge(memory_sandbox(), primary_languages=["java", "python"])
    assert bridge._session_timeouts("java") == (25.0, 8.0)
    assert bridge._session_timeouts("c") == (15.0, 8.0)
    assert bridge._session_timeouts("cpp") == (15.0, 8.0)
    assert bridge._session_timeouts("python") == (8.0, 8.0)
    override = LSPBridge(memory_sandbox(), timeout=0.05)
    assert override._session_timeouts("java") == (0.05, 0.05)
    with pytest.raises(ValueError):
        LSPBridge(memory_sandbox(), timeout=0)


async def test_lsp_initialize_uses_startup_timeout_not_request_timeout():
    class DelayedInitializePeer(Peer):
        def write(self, frame):
            if b'"method":"initialize"' in frame:
                asyncio.get_running_loop().call_later(0.12, super().write, frame)
            else:
                super().write(frame)

    peer = DelayedInitializePeer()

    async def factory(command):
        return peer

    session = _Session(("basedpyright-langserver", "--stdio"), timeout=0.05, startup_timeout=0.3)
    await session.start(factory)
    assert any(m.get("method") == "initialize" for m in peer.messages)


@pytest.mark.parametrize("failure", ["missing", "timeout", "eof"])
async def test_lsp_unavailable_is_cached(failure):
    peer = Peer(stall="textDocument/definition")
    if failure == "eof":
        peer.stdout.feed_eof()
    factory = AsyncMock(
        side_effect=FileNotFoundError() if failure == "missing" else None, return_value=peer
    )
    bridge = LSPBridge(memory_sandbox(), transport_factory=factory, timeout=0.05)
    assert await bridge.goto_definition("a.py", 1, 1) is None
    assert await bridge.goto_definition("a.py", 1, 1) is None
    factory.assert_awaited_once()
    await bridge.close()


async def test_service_fallback_numbered_reads_and_confinement(tmp_path):
    root = tmp_path / "repo"
    root.mkdir()
    (root / "source.py").write_text("class Shape:\n    pass\n\nclass Circle(Shape):\n    pass\n")
    (tmp_path / "outside").write_text("private")
    (root / "link").symlink_to(tmp_path / "outside")
    sandbox = memory_sandbox()
    factory = AsyncMock(side_effect=FileNotFoundError())
    with CodeIndex(root) as index:
        index.build()
        service = CodeIntelligenceService(
            index, sandbox, lsp=LSPBridge(sandbox, transport_factory=factory)
        )
        assert service.get_repo_map().languages == {"python": 1}
        assert service.read_code("source.py", start_line=4, end_line=4) == "4: class Circle(Shape):"
        assert service.read_code("source.py", "symbol", symbol_name="Circle").endswith(
            "5:     pass"
        )
        assert [s.name for s in service.read_code("source.py", "outline")] == ["Shape", "Circle"]
        assert (await service.code_search("Circle", mode="fts"))[0].name == "Circle"
        for path in ("../outside", "/etc/passwd", "link"):
            with pytest.raises(ValueError):
                service.read_code(path)
        nav = await service.symbol_nav("find_implementations", "Shape", file_path="source.py")
        assert nav["backend_used"] == "tree_sitter" and [s["name"] for s in nav["results"]] == [
            "Circle"
        ]
        await service.close()


async def test_optional_tools_offline_database_fallback_and_concurrency():
    active = peak = 0
    calls = []
    semgrep_overlaps = False
    concurrent_scanners = 0

    async def execute(cmd, **kwargs):
        nonlocal active, peak, semgrep_overlaps, concurrent_scanners
        calls.append(cmd)
        active += 1
        peak = max(active, peak)
        if cmd[0] in {"gitleaks", "osv-scanner"} and active > 1:
            concurrent_scanners += 1
        try:
            await asyncio.sleep(0.001)
            if cmd[0] == "rg":
                return execution("src/a.go\0src/a.php\0a.cpp\0requirements.txt\0")
            if cmd[0] == "find":
                return execution("/opt/rules/semgrep/go\n/opt/rules/semgrep/php\n")
            if cmd[0] == "sh":
                return execution(code=1)
            if cmd[0] == "osv-scanner":
                assert cmd[:3] == ["osv-scanner", "scan", "source"]
                assert "--offline" in cmd and "--experimental-offline" not in cmd
                assert "--skip-git" not in cmd
                return execution(
                    code=127, stderr="no offline version of the OSV database is available"
                )
            if cmd[0] == "semgrep":
                if active > 1 and concurrent_scanners == 0:
                    semgrep_overlaps = True
                assert "--jobs=1" in cmd
                if "--experimental" in cmd:
                    return execution(code=2, stderr="Unsupported option")
                return execution('{"results": [], "errors": []}')
            assert cmd[0] == "gitleaks" and cmd[1] == "detect" and "--no-git" in cmd
            return execution()
        finally:
            active -= 1

    sandbox = AsyncMock()
    sandbox.exec.side_effect = execute
    sandbox.read_work_file.return_value = b"[]"
    report = await BaselineSastRunner(sandbox).run()
    assert report.errors == [] and report.tools_executed == ["gitleaks", "semgrep"]
    assert set(report.tools_skipped) == {
        "osv-scanner",
        "gosec",
        "phpstan",
        "cppcheck",
        "flawfinder",
        "bandit",
    }
    assert "database" in report.tools_skipped["osv-scanner"]
    assert report.workspace_files == 4
    assert report.tool_stats["semgrep"]["signals"] == 0
    assert peak == 2 and len([c for c in calls if c[0] == "semgrep"]) == 2
    # SAST uses one slot/job while gitleaks/osv may run in the other slot.
    assert concurrent_scanners > 0 and not semgrep_overlaps
    assert {c[-1] for c in calls if c[0] == "sh"} == {"gosec", "phpstan", "cppcheck", "flawfinder"}


def test_osv_aggregates_package_vulnerabilities_and_caps_manifest():
    from app.services.audit_engine.sast.normalizer import OSV_MAX_SIGNALS_PER_MANIFEST

    report = {
        "results": [
            {
                "source": {"path": "/workspace/requirements.txt"},
                "packages": [
                    {
                        "package": {"name": "requests", "version": "2.31.0", "ecosystem": "PyPI"},
                        "groups": [
                            {"ids": ["A-1"], "max_severity": "5.6"},
                            {"ids": ["A-2"], "max_severity": "9.8"},
                            {"ids": ["A-3"], "max_severity": "4.0"},
                        ],
                        "vulnerabilities": [
                            {
                                "id": "A-1",
                                "summary": "one",
                                "database_specific": {"cwe_ids": ["CWE-1"]},
                            },
                            {
                                "id": "A-2",
                                "summary": "two",
                                "database_specific": {"cwe_ids": ["CWE-89"]},
                            },
                            {"id": "A-3", "summary": "three", "database_specific": None},
                        ],
                    }
                ],
            }
        ]
    }
    (signal,) = normalize_report("osv-scanner", report)
    assert signal.rule_id == "A-2" and signal.severity == "critical" and signal.cwe_id == "CWE-89"
    assert "3 known vulnerabilities" in signal.message and "A-2" in signal.message
    assert signal.file_path == "requirements.txt"

    packages = [
        {
            "package": {"name": f"pkg-{i}", "version": "1.0", "ecosystem": "PyPI"},
            "groups": [{"ids": [f"B-{i}"], "max_severity": f"{3 + i % 5}.0"}],
            "vulnerabilities": [
                {
                    "id": f"B-{i}",
                    "summary": f"issue {i}",
                    "database_specific": {"cwe_ids": ["CWE-79"]},
                }
            ],
        }
        for i in range(20)
    ]
    capped = normalize_report(
        "osv-scanner",
        {"results": [{"source": {"path": "/workspace/requirements.txt"}, "packages": packages}]},
    )
    assert len(capped) == OSV_MAX_SIGNALS_PER_MANIFEST + 1
    assert capped[-1].rule_id == "osv-additional-packages"
    assert "8 additional vulnerable packages" in capped[-1].message
    assert all(s.tool_name == "osv-scanner" for s in capped)


async def test_osv_v2_offline_command_and_normalization():
    calls = []
    payload = {
        "results": [
            {
                "source": {"path": "/workspace/requirements.txt", "type": "lockfile"},
                "packages": [
                    {
                        "package": {
                            "name": "requests",
                            "version": "2.31.0",
                            "ecosystem": "PyPI",
                        },
                        "groups": [{"ids": ["PYSEC-2026-1873"], "max_severity": "5.6"}],
                        "vulnerabilities": [
                            {
                                "id": "PYSEC-2026-1873",
                                "summary": "Requests issue",
                                "database_specific": None,
                            }
                        ],
                    }
                ],
            }
        ],
        "errors": [],
    }

    async def execute(cmd, **kwargs):
        calls.append(cmd)
        if cmd[0] == "rg":
            return execution("requirements.txt\0")
        if cmd[0] == "find":
            return execution("/opt/rules/semgrep/python\n")
        if cmd[0] == "osv-scanner":
            return execution(json.dumps(payload))
        if cmd[0] == "semgrep":
            return execution(code=2, stderr="Unsupported option")
        if cmd[0] == "gitleaks":
            return execution()
        return execution(code=1)

    sandbox = AsyncMock()
    sandbox.exec.side_effect = execute
    sandbox.read_work_file.return_value = b"[]"
    report = await BaselineSastRunner(sandbox).run()
    assert report.errors == []
    osv_cmd = next(c for c in calls if c[0] == "osv-scanner")
    assert osv_cmd[:3] == ["osv-scanner", "scan", "source"]
    assert "--offline" in osv_cmd and "--lockfile" in osv_cmd
    assert osv_cmd[osv_cmd.index("--lockfile") + 1] == "/workspace/requirements.txt"
    osv_signals = [s for s in report.signals if s.tool_name == "osv-scanner"]
    assert len(osv_signals) == 1
    assert osv_signals[0].rule_id == "PYSEC-2026-1873"
    assert osv_signals[0].file_path == "requirements.txt"
    assert osv_signals[0].severity == "medium"


async def test_flawfinder_runner_and_sarif_normalization():
    sarif = {
        "runs": [
            {
                "tool": {
                    "driver": {
                        "name": "Flawfinder",
                        "rules": [
                            {
                                "id": "FF1001",
                                "defaultConfiguration": {"level": "error"},
                                "relationships": [
                                    {
                                        "target": {
                                            "id": "CWE-120",
                                            "toolComponent": {"name": "CWE"},
                                        }
                                    }
                                ],
                            }
                        ],
                    }
                },
                "results": [
                    {
                        "ruleId": "FF1001",
                        "level": "error",
                        "message": {"text": "buffer overflow"},
                        "locations": [
                            {
                                "physicalLocation": {
                                    "artifactLocation": {"uri": "/workspace/a.c"},
                                    "region": {
                                        "startLine": 5,
                                        "endLine": 5,
                                        "snippet": {"text": "strcpy(buf, user);"},
                                    },
                                }
                            }
                        ],
                    }
                ],
            }
        ]
    }
    (signal,) = normalize_report("flawfinder", sarif)
    assert signal.tool_name == "flawfinder" and signal.rule_id == "FF1001"
    assert signal.cwe_id == "CWE-120" and signal.severity == "high"
    assert (signal.file_path, signal.line_start, signal.snippet) == (
        "a.c",
        5,
        "strcpy(buf, user);",
    )

    async def execute(cmd, **kwargs):
        if cmd[0] == "rg":
            return execution("a.c\0")
        if cmd[0] == "find":
            return execution(code=1)
        if cmd[0] == "sh":
            return (
                execution("/usr/bin/flawfinder\n") if cmd[-1] == "flawfinder" else execution(code=1)
            )
        if cmd[0] == "flawfinder":
            return execution(json.dumps(sarif))
        if cmd[0] == "gitleaks":
            return execution()
        raise AssertionError(cmd)

    sandbox = AsyncMock()
    sandbox.exec.side_effect = execute
    sandbox.read_work_file.return_value = b"[]"
    report = await BaselineSastRunner(sandbox).run()
    assert report.errors == []
    assert "flawfinder" in report.tools_executed
    flaw_signals = [s for s in report.signals if s.tool_name == "flawfinder"]
    assert len(flaw_signals) == 1 and flaw_signals[0].rule_id == "FF1001"


async def test_sast_timeout_splits_configs_and_keeps_partial_results():
    calls = []

    def result_for(config: str) -> ExecResult:
        lang = config.rsplit("/", 1)[-1]
        path = "src/a.go" if lang == "go" else "src/a.py"
        return ExecResult(
            exit_code=0,
            stdout=json.dumps(
                {
                    "results": [
                        {
                            "check_id": f"rule-{lang}",
                            "path": f"/workspace/{path}",
                            "start": {"line": 2},
                            "end": {"line": 2},
                            "extra": {
                                "message": "finding",
                                "severity": "WARNING",
                                "lines": "x",
                                "metadata": {"cwe": "CWE-79"},
                            },
                        }
                    ],
                    "errors": [],
                }
            ),
            stderr="",
            duration_ms=5,
            timed_out=False,
            truncated=False,
        )

    async def execute(cmd, **kwargs):
        calls.append(cmd)
        if cmd[0] == "rg":
            return execution("src/a.go\0src/a.py\0")
        if cmd[0] == "find":
            return execution("/opt/rules/semgrep/go\n/opt/rules/semgrep/python\n")
        if cmd[0] == "sh":
            return (
                execution("/usr/local/bin/opengrep\n")
                if cmd[-1] == "opengrep"
                else execution(code=1)
            )
        if cmd[0] == "bandit":
            return execution('{"results": []}')
        if cmd[0] == "opengrep":
            if cmd[-1] == "--config" or cmd.count("--config") > 1:
                return ExecResult(
                    exit_code=0,
                    stdout="",
                    stderr="",
                    duration_ms=300000,
                    timed_out=True,
                    truncated=False,
                )
            config = cmd[cmd.index("--config") + 1]
            return result_for(config)
        if cmd[0] == "gitleaks":
            return execution()
        raise AssertionError(cmd)

    sandbox = AsyncMock()
    sandbox.exec.side_effect = execute
    sandbox.read_work_file.return_value = b"[]"
    report = await BaselineSastRunner(sandbox, engine="opengrep").run()
    assert report.errors == []
    assert report.tools_executed == ["bandit", "gitleaks", "opengrep"]
    rule_ids = {s.rule_id for s in report.signals}
    assert rule_ids == {"rule-go", "rule-python"}
    opengrep_calls = [c for c in calls if c[0] == "opengrep"]
    assert len(opengrep_calls) == 3
    assert report.tool_stats["opengrep"]["signals"] == 2


async def test_opengrep_engine_flags_and_normalization():
    calls = []
    payload = {
        "results": [
            {
                "check_id": "opengrep-rule",
                "path": "/workspace/src/a.go",
                "start": {"line": 3},
                "end": {"line": 4},
                "extra": {
                    "message": "tainted query",
                    "severity": "ERROR",
                    "lines": "db.Query(sql)",
                    "metadata": {"cwe": ["CWE-89: SQL Injection"]},
                },
            }
        ],
        "errors": [],
    }

    async def execute(cmd, **kwargs):
        calls.append(cmd)
        if cmd[0] == "rg":
            return execution("src/a.go\0")
        if cmd[0] == "find":
            return execution("/opt/rules/semgrep/go\n")
        if cmd[0] == "sh":
            if cmd[-1] == "opengrep":
                return execution("/usr/local/bin/opengrep\n")
            return execution(code=1)
        if cmd[0] == "opengrep":
            return execution(json.dumps(payload))
        if cmd[0] == "gitleaks":
            return execution()
        raise AssertionError(cmd)

    sandbox = AsyncMock()
    sandbox.exec.side_effect = execute
    sandbox.read_work_file.return_value = b"[]"
    report = await BaselineSastRunner(sandbox, engine="opengrep", interfile=True).run()
    assert report.errors == [] and report.tools_executed == ["gitleaks", "opengrep"]
    assert len(report.signals) == 1
    signal = report.signals[0]
    assert signal.tool_name == "opengrep" and signal.cwe_id == "CWE-89"
    assert signal.line_start == 3 and signal.line_end == 4
    cmd = next(c for c in calls if c[0] == "opengrep")
    assert cmd[:3] == ["opengrep", "scan", "--enable-interfile"]
    assert "--metrics=off" not in cmd and "--experimental" not in cmd and "--jobs=1" in cmd
    assert "--config" in cmd and "/opt/rules/semgrep/go" in cmd


async def test_opengrep_missing_falls_back_to_semgrep():
    calls = []

    async def execute(cmd, **kwargs):
        calls.append(cmd)
        if cmd[0] == "rg":
            return execution("src/a.go\0")
        if cmd[0] == "find":
            return execution("/opt/rules/semgrep/go\n")
        if cmd[0] == "sh":
            return execution(code=1)
        if cmd[0] == "semgrep":
            if "--experimental" in cmd:
                return execution(code=2, stderr="Unsupported option")
            return execution(
                json.dumps(
                    {
                        "results": [
                            {
                                "check_id": "fallback-rule",
                                "path": "/workspace/src/a.go",
                                "start": {"line": 1},
                                "end": {"line": 1},
                                "extra": {
                                    "message": "fallback",
                                    "severity": "WARNING",
                                    "lines": "x",
                                    "metadata": {"cwe": "CWE-798"},
                                },
                            }
                        ],
                        "errors": [],
                    }
                )
            )
        if cmd[0] == "gitleaks":
            return execution()
        raise AssertionError(cmd)

    sandbox = AsyncMock()
    sandbox.exec.side_effect = execute
    sandbox.read_work_file.return_value = b"[]"
    report = await BaselineSastRunner(sandbox, engine="opengrep").run()
    assert "unavailable" in report.tools_skipped["opengrep"]
    assert report.tools_executed == ["gitleaks", "semgrep"]
    assert any(s.tool_name == "semgrep" for s in report.signals)
    assert not any(c[0] == "opengrep" for c in calls)


async def test_typescript_repo_loads_shared_javascript_rules():
    calls = []

    async def execute(cmd, **kwargs):
        calls.append(cmd)
        if cmd[0] == "rg":
            return execution("src/a.ts\0")
        if cmd[0] == "find":
            return execution("/opt/rules/semgrep/javascript\n/opt/rules/semgrep/typescript\n")
        if cmd[0] == "sh" and cmd[-1] == "opengrep":
            return execution("/usr/local/bin/opengrep\n")
        if cmd[0] == "opengrep":
            return execution('{"results": [], "errors": []}')
        if cmd[0] == "gitleaks":
            return execution()
        return execution(code=1)

    sandbox = AsyncMock()
    sandbox.exec.side_effect = execute
    sandbox.read_work_file.return_value = b"[]"
    report = await BaselineSastRunner(sandbox, engine="opengrep").run()
    assert report.errors == []
    opengrep_cmd = next(c for c in calls if c[0] == "opengrep")
    configs = [opengrep_cmd[i + 1] for i, arg in enumerate(opengrep_cmd) if arg == "--config"]
    assert configs == [
        "/opt/rules/semgrep/javascript",
        "/opt/rules/semgrep/typescript",
    ]


async def test_sast_flag_matrix():
    sandbox = AsyncMock()
    sandbox.exec.return_value = execution('{"results": [], "errors": []}')
    await run_sast(sandbox, ["/cfg"], baseline=True, engine="opengrep", interfile=False)
    opengrep_cmd = sandbox.exec.await_args.args[0]
    assert opengrep_cmd[:2] == ["opengrep", "scan"]
    assert "--enable-interfile" not in opengrep_cmd and "--metrics=off" not in opengrep_cmd
    await run_sast(sandbox, ["/cfg"], baseline=True, engine="semgrep")
    semgrep_cmd = sandbox.exec.await_args.args[0]
    assert semgrep_cmd[:3] == ["semgrep", "--experimental", "--metrics=off"]
    with pytest.raises(ValueError):
        BaselineSastRunner(sandbox, engine="invalid")


@pytest.fixture(scope="module")
def docker_client():
    try:
        client = docker.from_env()
    except DockerException as exc:
        pytest.skip(f"Docker daemon unavailable: {exc}")
    try:
        try:
            client.images.get(SandboxProfile.BASE.image)
        except ImageNotFound:
            pytest.skip(f"Build {SandboxProfile.BASE.image} for the Docker integration tests")
        yield client
    finally:
        client.close()


@pytest.fixture
async def sandbox(request, docker_client):
    root = GOLDEN / getattr(request, "param", PYTHON)
    task = f"search-lsp-sast-{uuid4().hex}"
    spec = SandboxSpec(task_id=task, labels={"deepaudit.test_suite": "search_lsp_sast"})
    filters = {"label": f"deepaudit.task_id={task}"}
    try:
        async with PersistentSandbox(spec, root, client=docker_client) as box:
            (container,) = docker_client.containers.list(filters=filters)
            assert container.attrs["HostConfig"]["NetworkMode"] == "none"
            yield box
    finally:
        assert docker_client.containers.list(all=True, filters=filters) == []


@pytest.mark.parametrize(
    ("sandbox", "query", "language", "pattern", "target", "capture"),
    [
        (PYTHON, "run_report_query", "python", "cur.execute($SQL)", TARGET, ("SQL", "sql")),
        (
            JS,
            "dispatchWebhook",
            "javascript",
            "fetch($URL, $$$)",
            "utils/http_client.js",
            ("URL", "targetUrl"),
        ),
    ],
    indirect=["sandbox"],
)
async def test_docker_text_and_ast_search(sandbox, query, language, pattern, target, capture):
    search = SandboxSearchEngine(sandbox)
    hits = await search.rg_search(query.upper())
    assert len({h.file_path for h in hits}) >= 2
    assert all(query in h.text and h.text[h.column - 1 :].startswith(query) for h in hits)
    assert any(h.context_after or h.context_before for h in hits)
    matches = await search.ast_search(pattern, language)
    assert any(
        m.file_path == target
        and m.metavariables.get(capture[0]) == capture[1]
        and m.line_end >= m.line_start >= 1
        for m in matches
    )
    assert await search.rg_search("no such source text", path=target) == []
    assert await search.ast_search("-1", language, path=target) == []


async def test_docker_lsp_cross_file_then_missing_server(sandbox, monkeypatch):
    with CodeIndex(GOLDEN / PYTHON) as index:
        index.build()
        service = CodeIntelligenceService(index, sandbox)
        try:
            nav = await service.symbol_nav("goto_definition", file_path=CALLER, line=14, column=26)
            assert nav["backend_used"] == "hybrid"
            assert [(s["file_path"], s["line_start"], s["name"]) for s in nav["results"]] == [
                (TARGET, 16, "run_report_query")
            ]
        finally:
            await service.close()
        monkeypatch.setitem(COMMANDS, "python", ("missing-language-server-for-test",))
        service = CodeIntelligenceService(index, sandbox)
        try:
            nav = await service.symbol_nav("goto_definition", file_path=CALLER, line=14, column=26)
            assert nav["backend_used"] == "tree_sitter"
            assert nav["results"][0]["file_path"] == TARGET
        finally:
            await service.close()


async def test_docker_offline_baseline(sandbox):
    report = await BaselineSastRunner(sandbox).run()
    assert report.errors == []
    assert set(report.tools_executed) == {"semgrep", "bandit", "gitleaks"}
    assert "lockfiles" in report.tools_skipped["osv-scanner"]
    assert report.duration_ms > 0
    assert all(isinstance(s, SastSignal) and len(s.cluster_key) == 64 for s in report.signals)
    assert any(
        s.file_path == TARGET and s.cwe_id == "CWE-89" and 17 <= s.line_start <= 22
        for s in report.signals
    ), report.signals


@pytest.mark.parametrize("sandbox", ["php_deser_chain"], indirect=True)
async def test_docker_opengrep_offline_baseline(sandbox):
    report = await BaselineSastRunner(sandbox, engine="opengrep", interfile=True).run()
    assert report.errors == []
    assert "opengrep" in report.tools_executed and "semgrep" not in report.tools_executed
    assert "opengrep" not in report.tools_skipped
    opengrep_signals = [s for s in report.signals if s.tool_name == "opengrep"]
    assert opengrep_signals
    assert any(
        s.rule_id == "unserialize-use"
        and s.file_path == "Helpers/SessionStore.php"
        and s.line_start == 9
        and s.cwe_id == "CWE-502"
        for s in opengrep_signals
    ), opengrep_signals
    assert any(s.snippet and s.snippet != "requires login" for s in opengrep_signals)


async def test_docker_osv_v2_offline_database(docker_client, tmp_path):
    (tmp_path / "requirements.txt").write_text("requests==2.31.0\n", encoding="utf-8")
    task = f"search-lsp-sast-{uuid4().hex}"
    spec = SandboxSpec(task_id=task, labels={"deepaudit.test_suite": "search_lsp_sast"})
    filters = {"label": f"deepaudit.task_id={task}"}
    try:
        async with PersistentSandbox(spec, tmp_path, client=docker_client) as box:
            report = await BaselineSastRunner(box, engine="opengrep").run()
    finally:
        assert docker_client.containers.list(all=True, filters=filters) == []
    assert report.errors == []
    assert "osv-scanner" in report.tools_executed
    assert "osv-scanner" not in report.tools_skipped
    osv_signals = [s for s in report.signals if s.tool_name == "osv-scanner"]
    assert osv_signals
    assert any(s.file_path == "requirements.txt" and "requests" in s.message for s in osv_signals)


@pytest.mark.parametrize("sandbox", ["cpp_parser_overflow"], indirect=True)
async def test_docker_flawfinder_and_cppcheck_baseline(sandbox):
    report = await BaselineSastRunner(sandbox, engine="opengrep").run()
    assert report.errors == []
    assert "flawfinder" in report.tools_executed
    assert "cppcheck" in report.tools_executed
    assert "opengrep" in report.tools_executed
    flaw_signals = [s for s in report.signals if s.tool_name == "flawfinder"]
    assert flaw_signals
    assert any(
        s.rule_id == "FF1004" and s.file_path == "src/parser/header.cpp" and s.cwe_id == "CWE-120"
        for s in flaw_signals
    ), flaw_signals
    assert report.workspace_files >= 5
    assert report.tool_stats["flawfinder"]["signals"] >= 1
    assert report.tool_stats["opengrep"]["errors"] == 0


async def test_docker_cpp_opengrep_rules(tmp_path, docker_client):
    (tmp_path / "main.cpp").write_text(
        "#include <cstdlib>\n"
        "#include <cstdio>\n"
        "#include <cstring>\n"
        "int main(int argc, char **argv) {\n"
        "    char buf[16];\n"
        "    strcpy(buf, argv[1]);\n"
        '    FILE *f = popen(argv[1], "r");\n'
        "    if (f) pclose(f);\n"
        "    return system(argv[1]);\n"
        "}\n",
        encoding="utf-8",
    )
    task = f"search-lsp-sast-{uuid4().hex}"
    spec = SandboxSpec(task_id=task, labels={"deepaudit.test_suite": "search_lsp_sast"})
    filters = {"label": f"deepaudit.task_id={task}"}
    try:
        async with PersistentSandbox(spec, tmp_path, client=docker_client) as box:
            report = await BaselineSastRunner(box, engine="opengrep").run()
    finally:
        assert docker_client.containers.list(all=True, filters=filters) == []
    assert report.errors == []
    assert "opengrep" in report.tools_executed
    opengrep_signals = [s for s in report.signals if s.tool_name == "opengrep"]
    assert opengrep_signals
    assert any(
        s.rule_id
        in {
            "raptor-insecure-api-strcpy-strcat",
            "raptor-write-into-stack-buffer",
        }
        and s.file_path == "main.cpp"
        for s in opengrep_signals
    ), opengrep_signals
    # Cross-tool dedup may merge the command-injection rule into Flawfinder's FF1043.
    assert any(
        s.rule_id == "raptor-command-injection" or "raptor-command-injection" in s.message
        for s in report.signals
    ), report.signals
    assert any(s.snippet and s.snippet != "requires login" for s in opengrep_signals)
    assert not any(
        s.rule_id in {"raptor-interesting-api-calls", "raptor-high-entropy-assignment"}
        for s in report.signals
    )


async def test_docker_lsp_timeout_reaps_remote_server_and_worker(sandbox, monkeypatch):
    # A wedged server and its worker both ignore EOF on the Docker client's stdin.
    program = (
        "import os, subprocess, sys, time\n"
        "worker = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\n"
        "with open('/work/lsp-test-pids', 'w') as f: print(os.getpid(), worker.pid, file=f)\n"
        "time.sleep(60)"
    )
    monkeypatch.setitem(COMMANDS, "python", ("/usr/local/bin/python", "-Ic", program))
    bridge = LSPBridge(sandbox, primary_languages=["python"], timeout=1)
    try:
        assert await bridge.goto_definition(CALLER, 14, 26) is None
        pids = (await sandbox.read_work_file("lsp-test-pids")).decode().split()
        assert len(pids) == 2
        for pid in pids:
            assert (await sandbox.exec(["test", "!", "-e", f"/proc/{pid}"])).exit_code == 0
    finally:
        await bridge.close()


async def test_docker_custom_ast_semgrep_pattern_taint_and_diagnostics(sandbox):
    runner = CustomRuleRunner(sandbox)
    inline = await runner.run_custom_rule(
        "ast_grep", pattern="cur.execute($SQL)", language="python"
    )
    rule = """
id: call-site
language: Python
severity: warning
message: Review database call
rule:
  pattern: cur.execute($SQL)
"""
    ast = await runner.run_custom_rule("ast_grep", rule)
    assert [(s.file_path, s.line_start, s.snippet) for s in ast] == [
        (TARGET, 22, "cur.execute(sql)")
    ]
    assert ast[0].rule_id == "call-site" and inline[0].snippet == ast[0].snippet
    pattern = """
rules:
  - id: review-call
    languages: [python]
    message: Review database call
    severity: WARNING
    pattern: cur.execute($SQL)
"""
    matches = await runner.run_custom_rule("semgrep", pattern)
    assert [(s.rule_id, s.file_path, s.line_start) for s in matches] == [
        ("review-call", TARGET, 22)
    ]
    taint = pattern.replace(
        "    pattern: cur.execute($SQL)",
        """    mode: taint
    pattern-sources:
      - pattern: department
    pattern-sinks:
      - pattern: cur.execute(...)""",
    )
    assert any(
        s.file_path == TARGET and s.line_start == 22
        for s in await runner.run_custom_rule("semgrep", taint)
    )
    with pytest.raises(CustomRuleError, match="YAML.*|line [0-9]"):
        await runner.run_custom_rule("semgrep", "rules: [\n  invalid: ]\n ]")
    with pytest.raises(CustomRuleError, match="(?i)pattern|parse"):
        await runner.run_custom_rule("semgrep", pattern.replace("cur.execute($SQL)", "'def ('"))
