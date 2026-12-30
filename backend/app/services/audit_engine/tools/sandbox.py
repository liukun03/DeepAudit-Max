"""Sandboxed Tier A/B verification tools (strictly confined to /work and container loopback)."""

import json
import posixpath
import re
from pathlib import PurePosixPath
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from ..intelligence._detection import TEST_PATH
from ..intelligence.search import workspace_path
from ..runtime.tool_protocol import ToolExecutionResult
from ._base import AuditTool, NonEmpty, ToolArgs

_EXPECT_OUTPUT_DESCRIPTION = (
    "Python regular expression (re.search) that the real output of this call must match "
    "for it to count as proof of the finding: stdout+stderr for sandbox_exec, the status, "
    "headers and body JSON for sandbox_http. Confirming tier_a_poc/tier_b_script requires "
    "at least one call whose expect_output matched. Choose a pattern that only appears when "
    "the exploit impact is observed, e.g. a marker your PoC prints on success."
)

_SCRIPT_RUNNERS: dict[str, list[str]] = {
    "python": ["python3"],
    "node": ["node"],
    "php": ["php"],
    "sh": ["sh"],
}

_DEFAULT_EXTENSIONS: dict[str, str] = {
    "python": ".py",
    "node": ".js",
    "php": ".php",
    "sh": ".sh",
}

_HTTP_PROBE_SCRIPT = """\
import json, sys, urllib.error, urllib.request

cfg = json.loads(sys.argv[1])
url = f"http://127.0.0.1:{cfg['port']}{cfg['path']}"
data = cfg["body"].encode("utf-8") if cfg.get("body") is not None else None
req = urllib.request.Request(url, data=data, headers=cfg.get("headers") or {}, method=cfg["method"])
try:
    with urllib.request.urlopen(req, timeout=cfg["timeout"]) as resp:
        body = resp.read(65536).decode("utf-8", errors="replace")
        print(json.dumps({
            "status": resp.status,
            "headers": dict(resp.headers.items()),
            "body": body,
        }, ensure_ascii=False))
except urllib.error.HTTPError as exc:
    body = exc.read(65536).decode("utf-8", errors="replace")
    print(json.dumps({
        "status": exc.code,
        "headers": dict(exc.headers.items()) if exc.headers else {},
        "body": body,
    }, ensure_ascii=False))
except Exception as exc:
    print(json.dumps({"error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False))
    sys.exit(2)
"""


def _safe_work_relpath(name: str) -> str:
    cleaned = name.strip().replace("\\", "/")
    if not cleaned or cleaned.startswith("/") or "\x00" in cleaned:
        raise ValueError("script_name must be a relative path inside /work")
    norm = posixpath.normpath(cleaned)
    if norm in {".", ".."} or norm.startswith("../"):
        raise ValueError("script_name must stay inside /work")
    return norm


def _safe_workdir(workdir: str) -> str:
    norm = posixpath.normpath(workdir.strip().replace("\\", "/"))
    if norm not in {"/work", "/workspace"} and not norm.startswith(("/work/", "/workspace/")):
        raise ValueError("workdir must be inside /work or /workspace")
    return norm


def _fallback_build_wrapper(cmd: list[str]) -> list[str]:
    """Use the system build tool when a Java wrapper would try to download its distribution."""
    if not cmd:
        return cmd
    tool = posixpath.basename(cmd[0].rstrip("/"))
    if tool == "mvnw":
        return ["mvn", *cmd[1:]]
    if tool == "gradlew":
        return ["gradle", *cmd[1:]]
    return cmd


def compile_expect_output(expect_output: str | None) -> re.Pattern[str] | None:
    """Compile the caller-declared proof pattern; blank means no expectation was declared."""
    if expect_output is None or not expect_output.strip():
        return None
    try:
        return re.compile(expect_output)
    except re.error as exc:
        raise ValueError(f"expect_output must be a valid Python regular expression: {exc}") from exc


def _validate_expect_output(value: str | None) -> str | None:
    compile_expect_output(value)
    return value


def expectation_met(expect_output: str | None, text: str) -> bool:
    pattern = compile_expect_output(expect_output)
    return pattern is not None and pattern.search(text) is not None


class SandboxExecArgs(ToolArgs):
    command: list[NonEmpty] | None = Field(
        None,
        description="Argv list to run inside the isolated sandbox (e.g. ['pytest', '-q']).",
    )
    script_language: Literal["python", "node", "php", "sh"] | None = Field(
        None,
        description="Write script_content into /work/<script_name> and run it with this interpreter.",
    )
    script_content: str | None = Field(
        None,
        description="Verification script body that imports real modules from /workspace (Tier B/A).",
    )
    script_name: str = Field(
        "verify_script",
        description="Relative filename inside /work when writing script_content.",
    )
    test_path: NonEmpty | None = Field(
        None,
        description=(
            "Run an existing Python (.py) or Node (.js/.cjs/.mjs) repository regression test file "
            "inside /workspace."
        ),
    )
    workdir: str = Field(
        "/work", description="Working directory inside sandbox (/work or /workspace)."
    )
    timeout: float = Field(30.0, ge=1.0, le=300.0)
    background: bool = Field(
        False,
        description=(
            "Start a long-running service in the background and return immediately. Output is "
            "written to /work/<service_name>.log and the PID to /work/<service_name>.pid; probe "
            "the service with sandbox_http and stop it with a normal sandbox_exec command such "
            "as ['sh', '-c', 'kill $(cat /work/<service_name>.pid)']."
        ),
    )
    service_name: str = Field(
        "service",
        description="Relative name used for the background log and PID files under /work.",
    )
    expect_output: str | None = Field(None, description=_EXPECT_OUTPUT_DESCRIPTION)

    @field_validator("expect_output")
    @classmethod
    def _valid_expect_output(cls, value: str | None) -> str | None:
        return _validate_expect_output(value)

    @model_validator(mode="after")
    def _validate_mode(self) -> "SandboxExecArgs":
        has_cmd = self.command is not None
        if has_cmd and not self.command:
            raise ValueError("command must not be empty")
        has_script = self.script_content is not None or self.script_language is not None
        has_test = self.test_path is not None
        modes = sum((has_cmd, has_script, has_test))
        if modes > 1:
            raise ValueError(
                "Provide exactly one of command, script_language+script_content, or test_path"
            )
        if modes == 0:
            raise ValueError("Provide one of command, script_language+script_content, or test_path")
        if has_script and (
            not self.script_language or not self.script_content or not self.script_content.strip()
        ):
            raise ValueError("Both script_language and script_content are required for script mode")
        if self.background and self.expect_output is not None:
            raise ValueError(
                "expect_output cannot be used with background commands; "
                "start the service and probe it with sandbox_http"
            )
        if self.background and self.test_path is not None:
            raise ValueError("background is not supported for test_path commands")
        return self


class SandboxExecTool(AuditTool[SandboxExecArgs]):
    name = "sandbox_exec"
    description = (
        "Run a Tier A/B verification command, faithful module-importing script, or existing "
        "Python/Node repository regression test inside the network-isolated task sandbox "
        "(/workspace is a task-local writable copy of the project, /work is writable scratch). "
        "Pass expect_output to declare what the real output must show to prove the finding. "
        "Use background=true to start a persistent service (log in /work/<service_name>.log, "
        "PID in /work/<service_name>.pid) and probe it with sandbox_http. "
        "Java ./mvnw and ./gradlew invocations automatically fall back to the offline "
        "system mvn and gradle."
    )
    args_model = SandboxExecArgs
    read_only = False
    # Each call is bounded by its own timeout argument (up to 300s).
    timeout_seconds = 310.0
    self_timed = True

    async def _run_exec(
        self, args: SandboxExecArgs
    ) -> tuple[dict[str, Any] | None, str | None, ToolExecutionResult]:
        sandbox = self.ctx.sandbox
        if sandbox is None:
            return (
                None,
                None,
                ToolExecutionResult.failure(
                    "unavailable", "No sandbox is configured for this task."
                ),
            )
        try:
            workdir = _safe_workdir(args.workdir)
        except ValueError as exc:
            return None, None, ToolExecutionResult.failure("invalid_workdir", str(exc))

        env = {
            "PYTHONPATH": "/workspace",
            "NODE_PATH": "/workspace/node_modules:/workspace",
        }
        test_path: str | None = None
        if args.test_path is not None:
            try:
                path = workspace_path(args.test_path)
            except ValueError as exc:
                return None, None, ToolExecutionResult.failure("invalid_test", str(exc))
            resolved_root = self.ctx.project_root.resolve()
            target = resolved_root / path
            suffix = PurePosixPath(path).suffix
            if not TEST_PATH.search(path) or target.resolve() != target or not target.is_file():
                return (
                    None,
                    None,
                    ToolExecutionResult.failure(
                        "invalid_test", "Select an existing repository test file."
                    ),
                )
            if suffix == ".py":
                cmd = ["python3", "-m", "pytest", "-q", "--tb=short", "--", f"/workspace/{path}"]
            elif suffix in {".js", ".cjs", ".mjs"}:
                cmd = ["node", "--test", f"/workspace/{path}"]
            else:
                return (
                    None,
                    None,
                    ToolExecutionResult.failure(
                        "unsupported_test",
                        "Use command/script mode or static review for this toolchain.",
                    ),
                )
            workdir = "/workspace"
            test_path = path
        elif args.script_language and args.script_content is not None:
            try:
                rel = _safe_work_relpath(args.script_name)
            except ValueError as exc:
                return None, None, ToolExecutionResult.failure("invalid_script_name", str(exc))
            ext = _DEFAULT_EXTENSIONS[args.script_language]
            if not rel.endswith(ext):
                rel = f"{rel}{ext}"
            await sandbox.write_work_file(rel, args.script_content)
            cmd = [*_SCRIPT_RUNNERS[args.script_language], f"/work/{rel}"]
        else:
            cmd = list(args.command or [])
        cmd = _fallback_build_wrapper(cmd)

        if args.background:
            try:
                rel = _safe_work_relpath(args.service_name)
            except ValueError as exc:
                return None, None, ToolExecutionResult.failure("invalid_service_name", str(exc))
            log_path = f"/work/{rel}.log"
            pid_path = f"/work/{rel}.pid"
            script = (
                "set -eu\n"
                'log="$1"; pidfile="$2"; shift 2\n'
                'mkdir -p "$(dirname "$log")" "$(dirname "$pidfile")"\n'
                'rm -f "$pidfile"\n'
                '"$@" >>"$log" 2>&1 &\n'
                "pid=$!\n"
                'printf "%s\\n" "$pid" >"$pidfile"\n'
                'printf "%s\\n" "$pid"\n'
            )
            launch = ["/bin/sh", "-c", script, "sh", log_path, pid_path, *cmd]
            res = await sandbox.exec(
                launch,
                workdir=workdir,
                timeout=min(args.timeout, 15.0),
                env={**env, "DEEPAUDIT_KEEP_CHILDREN": "1"},
            )
            lines = [line.strip() for line in res.stdout.splitlines() if line.strip()]
            pid = int(lines[-1]) if lines and lines[-1].isdigit() else None
            record = {
                "exit_code": res.exit_code,
                "stdout": res.stdout,
                "stderr": res.stderr,
                "duration_ms": res.duration_ms,
                "timed_out": res.timed_out,
                "truncated": res.truncated,
                "background": True,
                "pid": pid,
                "log_path": log_path,
                "pid_path": pid_path,
            }
            return record, None, await self.output(record)

        res = await sandbox.exec(cmd, workdir=workdir, timeout=args.timeout, env=env)
        record = {
            "exit_code": res.exit_code,
            "stdout": res.stdout,
            "stderr": res.stderr,
            "duration_ms": res.duration_ms,
            "timed_out": res.timed_out,
            "truncated": res.truncated,
        }
        if args.expect_output is not None:
            record["expect_output_matched"] = not res.timed_out and expectation_met(
                args.expect_output, f"{res.stdout}\n{res.stderr}"
            )
        return record, test_path, await self.output(record)

    async def execute(self, args: SandboxExecArgs) -> ToolExecutionResult:
        _, _, result = await self._run_exec(args)
        return result


class SandboxHttpArgs(ToolArgs):
    method: Literal["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD"] = "GET"
    path: NonEmpty = Field(
        description="Request path starting with '/', e.g. '/api/orders/ord-200'."
    )
    port: int = Field(ge=1, le=65535, description="Loopback port inside the isolated sandbox.")
    headers: dict[str, str] | None = None
    body: str | None = None
    timeout: float = Field(10.0, ge=1.0, le=60.0)
    expect_output: str | None = Field(None, description=_EXPECT_OUTPUT_DESCRIPTION)

    @field_validator("expect_output")
    @classmethod
    def _valid_expect_output(cls, value: str | None) -> str | None:
        return _validate_expect_output(value)

    @model_validator(mode="after")
    def _validate_loopback_path(self) -> "SandboxHttpArgs":
        if not self.path.startswith("/") or self.path.startswith("//"):
            raise ValueError("path must be a relative HTTP path starting with a single '/'")
        if any(ord(ch) < 32 or ord(ch) == 127 or ch in (" ", "\t") for ch in self.path):
            raise ValueError("path must not contain whitespace or control characters")
        if "://" in self.path:
            raise ValueError(
                "Only loopback paths on 127.0.0.1 are permitted; do not pass full URLs"
            )
        if self.headers:
            for key, value in self.headers.items():
                if any(ch in key or ch in value for ch in ("\r", "\n", "\x00")):
                    raise ValueError("headers must not contain CR, LF, or NUL characters")
        return self


class SandboxHttpTool(AuditTool[SandboxHttpArgs]):
    name = "sandbox_http"
    description = (
        "Send a loopback-only HTTP request to http://127.0.0.1:<port><path> inside the "
        "network-isolated task sandbox to verify a locally started target service (Tier A). "
        "Pass expect_output to declare what the status, headers or body must show to prove "
        "the finding."
    )
    args_model = SandboxHttpArgs
    read_only = False
    # Each call is bounded by its own timeout argument (up to 60s) plus probe overhead.
    timeout_seconds = 65.0
    self_timed = True

    async def _run_http(
        self, args: SandboxHttpArgs
    ) -> tuple[dict[str, Any] | None, ToolExecutionResult]:
        sandbox = self.ctx.sandbox
        if sandbox is None:
            return (
                None,
                ToolExecutionResult.failure(
                    "unavailable", "No sandbox is configured for this task."
                ),
            )
        payload = json.dumps(
            {
                "method": args.method,
                "path": args.path,
                "port": args.port,
                "headers": args.headers or {},
                "body": args.body,
                "timeout": args.timeout,
            },
            ensure_ascii=False,
        )
        res = await sandbox.exec(
            ["python3", "-c", _HTTP_PROBE_SCRIPT, payload],
            workdir="/work",
            timeout=args.timeout + 5.0,
        )
        parsed = None
        if res.stdout.strip():
            try:
                parsed = json.loads(res.stdout.strip().splitlines()[-1])
            except json.JSONDecodeError:
                parsed = None
        if res.timed_out or res.exit_code != 0 or (isinstance(parsed, dict) and "error" in parsed):
            err = (
                parsed.get("error")
                if isinstance(parsed, dict)
                else (res.stderr or "HTTP request failed")
            )
            return (
                None,
                ToolExecutionResult.failure(
                    "http_error",
                    str(err),
                    exit_code=res.exit_code,
                    timed_out=res.timed_out,
                ),
            )
        response = parsed if parsed is not None else {"raw": res.stdout}
        if args.expect_output is not None:
            response["expect_output_matched"] = expectation_met(
                args.expect_output, json.dumps(response, ensure_ascii=False)
            )
        return response, await self.output(response)

    async def execute(self, args: SandboxHttpArgs) -> ToolExecutionResult:
        _, result = await self._run_http(args)
        return result
