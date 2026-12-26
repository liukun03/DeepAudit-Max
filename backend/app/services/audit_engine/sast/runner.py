"""Deterministic Phase 0 scans in an existing network-isolated task sandbox."""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import PurePosixPath

from ..blackboard.models import SastSignal
from ..intelligence._detection import TEST_PATH
from ..intelligence.indexer import EXCLUDE_DIRS
from ..intelligence.languages import LANGUAGE_BY_SUFFIX
from ..intelligence.search import workspace_files
from ..sandbox import ExecResult, SandboxProtocol
from .normalizer import deduplicate_signals, normalize_report

REPORT_BYTES = 64 * 1024 * 1024
SCAN_TIMEOUT = 120
SAST_TIMEOUT_MAX = 300
# The sandbox container is capped at 2 CPUs. Semgrep takes both slots while the
# other scanners share the same budget, so semgrep always runs alone.
CPU_SLOTS = 2
SEMGREP_JOBS = 2
SAST_ENGINES = {"semgrep", "opengrep"}
SKIP_DIRS = EXCLUDE_DIRS | {"fixtures", "testdata", "tests", "test", "__tests__", "spec", "specs"}
LOCKFILES = {
    "requirements.txt",
    "Pipfile.lock",
    "poetry.lock",
    "uv.lock",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "go.mod",
    "pom.xml",
    "Cargo.lock",
    "composer.lock",
    "Gemfile.lock",
}
TOOL_LANGUAGES = {
    "bandit": {"python"},
    "gosec": {"go"},
    "cppcheck": {"c", "cpp"},
    "flawfinder": {"c", "cpp"},
    "phpstan": {"php"},
}


@dataclass(slots=True)
class BaselineScanReport:
    signals: list[SastSignal] = field(default_factory=list)
    tools_executed: list[str] = field(default_factory=list)
    tools_skipped: dict[str, str] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    duration_ms: int = 0
    workspace_files: int = 0
    languages: list[str] = field(default_factory=list)
    tool_stats: dict[str, dict] = field(default_factory=dict)


def _diagnostics(report: dict) -> list[str]:
    errors = []
    for error in report.get("errors", ()) or ():
        if isinstance(error, dict):
            error = (
                error.get("message") or error.get("long_msg") or error.get("reason") or str(error)
            )
        errors.append(str(error))
    return errors


def check_result(tool: str, result: ExecResult, codes: tuple[int, ...] = (0,)) -> None:
    if result.timed_out:
        raise RuntimeError(f"{tool} timed out")
    if result.truncated:
        raise RuntimeError(f"{tool} report exceeded the sandbox output limit")
    if result.exit_code not in codes:
        message = result.stderr.strip()
        if tool in SAST_ENGINES:
            try:
                message = "\n".join(_diagnostics(json.loads(result.stdout))) or message
            except (ValueError, AttributeError):
                pass
        if "panic:" in message and "goroutine " in message:
            panic_lines = [
                line.strip()
                for line in message.splitlines()
                if line.strip() and not line.strip().startswith(("goroutine ", "/"))
            ]
            panic_idx = next((i for i, line in enumerate(panic_lines) if "panic:" in line), 0)
            message = " | ".join(panic_lines[panic_idx : panic_idx + 2])[:300]
        raise RuntimeError(message[:2000] or f"{tool} exited with code {result.exit_code}")


async def run_sast(
    sandbox: SandboxProtocol,
    configs: list[str],
    *,
    baseline: bool,
    engine: str = "semgrep",
    interfile: bool = False,
    timeout: float = SCAN_TIMEOUT,
) -> ExecResult:
    if engine not in SAST_ENGINES:
        raise ValueError(f"Unsupported SAST engine: {engine}")
    args = []
    for config in configs:
        args.extend(["--config", config])
    args.extend(
        [
            "--json",
            "--no-git-ignore",
            f"--jobs={SEMGREP_JOBS}",
            "--no-rewrite-rule-ids",
        ]
    )
    if baseline:
        args.append("--quiet")
        for name in sorted(SKIP_DIRS | {"*.min.js"}):
            args.extend(["--exclude", name])
    args.append("/workspace")
    options = {
        "timeout": timeout,
        "max_output_bytes": REPORT_BYTES,
        "workdir": "/work",
        "env": {"SEMGREP_ENABLE_VERSION_CHECK": "0"},
    }
    if engine == "opengrep":
        command = ["opengrep", "scan"]
        if interfile:
            command.append("--enable-interfile")
        return await sandbox.exec([*command, *args], **options)
    # Semgrep CE keeps --metrics=off and still uses the experimental flag on older builds.
    semgrep_args = ["--metrics=off", *args]
    result = await sandbox.exec(["semgrep", "--experimental", *semgrep_args], **options)
    if baseline and result.exit_code and not result.timed_out:
        result = await sandbox.exec(["semgrep", *semgrep_args], **options)
    return result


async def run_semgrep(
    sandbox: SandboxProtocol,
    configs: list[str],
    *,
    baseline: bool,
) -> ExecResult:
    return await run_sast(sandbox, configs, baseline=baseline, engine="semgrep")


class _Skip(Exception):
    pass


class BaselineSastRunner:
    def __init__(
        self,
        sandbox: SandboxProtocol,
        *,
        engine: str = "semgrep",
        interfile: bool = False,
    ):
        engine = engine.strip().lower()
        if engine not in SAST_ENGINES:
            raise ValueError(f"Unsupported SAST engine: {engine}")
        self.sandbox = sandbox
        self.engine = engine
        self.interfile = bool(interfile)
        self._workspace_file_count = 0
        self._slots = asyncio.Semaphore(CPU_SLOTS)
        self._gitleaks = asyncio.Lock()

    async def _inventory(self):
        languages, lockfiles = set(), []
        paths = await workspace_files(self.sandbox, SKIP_DIRS)
        self._workspace_file_count = len(paths)
        for path in paths:
            if TEST_PATH.search(path):
                continue
            file = PurePosixPath(path)
            if lang := LANGUAGE_BY_SUFFIX.get(file.suffix.lower()):
                languages.add(lang)
            if file.name in LOCKFILES:
                lockfiles.append(file.as_posix())
        return languages, sorted(lockfiles)

    def _sast_timeout(self) -> float:
        # Larger repositories get more time: 120s base, +1s per 20 files over 100,
        # capped at SAST_TIMEOUT_MAX.
        extra = max(0, self._workspace_file_count - 100) // 20
        return float(min(SAST_TIMEOUT_MAX, SCAN_TIMEOUT + extra))

    async def _sast(self, languages: set[str], engine: str):
        listing = await self.sandbox.exec(
            ["find", "/opt/rules/semgrep", "-mindepth", "1", "-maxdepth", "1", "-type", "d"]
        )
        if listing.exit_code:
            raise _Skip("Offline Semgrep rule directory unavailable")
        # semgrep-rules keeps many shared JavaScript/TypeScript rules under javascript/.
        wanted = set(languages)
        if "typescript" in wanted:
            wanted.add("javascript")
        dirs = sorted(
            path for path in listing.stdout.splitlines() if PurePosixPath(path).name in wanted
        )
        if not dirs:
            raise _Skip("No bundled Semgrep rules for the detected languages")
        result = await run_sast(
            self.sandbox,
            dirs,
            baseline=True,
            engine=engine,
            interfile=self.interfile,
            timeout=self._sast_timeout(),
        )
        if not result.timed_out or len(dirs) <= 1:
            return result
        # One language timing out must not discard findings from the others.
        merged: dict = {"results": [], "errors": []}
        per_config_timeout = max(
            60.0, min(float(SCAN_TIMEOUT), self._sast_timeout() / max(1, len(dirs)))
        )
        for config in dirs:
            name = PurePosixPath(config).name
            part = await run_sast(
                self.sandbox,
                [config],
                baseline=True,
                engine=engine,
                interfile=self.interfile,
                timeout=per_config_timeout,
            )
            if part.timed_out or part.truncated:
                reason = "timed out" if part.timed_out else "output truncated"
                merged["errors"].append({"message": f"{name} rules {reason}"})
                continue
            try:
                data = json.loads(part.stdout)
            except (TypeError, ValueError):
                message = part.stderr.strip() or f"{name} returned invalid JSON"
                merged["errors"].append({"message": message[:2000]})
                continue
            merged["results"].extend(data.get("results", []))
            merged["errors"].extend(data.get("errors", []) or [])
        return ExecResult(
            exit_code=0,
            stdout=json.dumps(merged),
            stderr=result.stderr,
            duration_ms=result.duration_ms,
            timed_out=False,
            truncated=False,
        )

    async def _scan(self, tool: str, languages: set[str], lockfiles: list[str]):
        required = TOOL_LANGUAGES.get(tool)
        if required and not required.intersection(languages):
            raise _Skip(f"No {'/'.join(sorted(required))} source files")
        if tool == "osv-scanner" and not lockfiles:
            raise _Skip("No supported dependency manifests or lockfiles")
        if tool in {"gosec", "phpstan", "cppcheck", "flawfinder"}:
            installed = await self.sandbox.exec(["sh", "-c", 'command -v "$1"', "sh", tool])
            if installed.exit_code:
                raise _Skip(f"{tool} is unavailable in this sandbox image")
        options = {"timeout": SCAN_TIMEOUT, "max_output_bytes": REPORT_BYTES}
        if tool in SAST_ENGINES:
            result = await self._sast(languages, tool)
        elif tool == "gitleaks":
            async with self._gitleaks:
                await self.sandbox.write_work_file("gitleaks.json", "[]")
                result = await self.sandbox.exec(
                    [
                        "gitleaks",
                        "detect",
                        "--no-git",
                        "--source",
                        "/workspace",
                        "--report-format",
                        "json",
                        "--report-path",
                        "/work/gitleaks.json",
                        "--exit-code",
                        "0",
                        "--redact",
                    ],
                    workdir="/work",
                    **options,
                )
                check_result(tool, result)
                return normalize_report(
                    tool, await self.sandbox.read_work_file("gitleaks.json")
                ), []
        elif tool == "osv-scanner":
            base_cmd = [
                "osv-scanner",
                "scan",
                "source",
                "--offline",
                "--format",
                "json",
            ]
            cmd = [*base_cmd]
            for lock in lockfiles:
                cmd.extend(["--lockfile", f"/workspace/{lock}"])
            result = await self.sandbox.exec(cmd, **options)
            if (
                result.exit_code not in (0, 1)
                and "panic:" in result.stderr
                and any(lock.endswith("pnpm-lock.yaml") for lock in lockfiles)
            ):
                safe_locks = [lock for lock in lockfiles if not lock.endswith("pnpm-lock.yaml")]
                if not safe_locks:
                    raise _Skip("osv-scanner skipped unsupported pnpm-lock.yaml format")
                retry_cmd = [*base_cmd]
                for lock in safe_locks:
                    retry_cmd.extend(["--lockfile", f"/workspace/{lock}"])
                result = await self.sandbox.exec(retry_cmd, **options)
            if (
                "could not load db" in result.stderr.lower()
                or "no offline version" in result.stderr.lower()
            ):
                raise _Skip("Offline OSV vulnerability database unavailable")
        elif tool == "bandit":
            excluded = ",".join(f"*/{name}/*" for name in sorted(SKIP_DIRS))
            result = await self.sandbox.exec(
                ["bandit", "-r", "/workspace", "-f", "json", "-q", "-x", excluded], **options
            )
        elif tool == "gosec":
            result = await self.sandbox.exec(
                ["gosec", "-fmt=json", "./..."], env={"GOPROXY": "off", "GOSUMDB": "off"}, **options
            )
        elif tool == "flawfinder":
            result = await self.sandbox.exec(
                ["flawfinder", "--sarif", "--minlevel=1", "--quiet", "/workspace"],
                **options,
            )
        elif tool == "phpstan":
            result = await self.sandbox.exec(
                [
                    "phpstan",
                    "analyse",
                    "--no-progress",
                    "--error-format=json",
                    "--level=0",
                    "/workspace",
                ],
                workdir="/work",
                **options,
            )
        else:
            result = await self.sandbox.exec(
                [
                    "cppcheck",
                    "--enable=warning,style,performance,portability",
                    "--xml",
                    "--xml-version=2",
                    "/workspace",
                ],
                **options,
            )
        # Bandit, OSV, Gosec and PHPStan use exit 1 for a completed scan with findings.
        check_result(tool, result, (0,) if tool in {*SAST_ENGINES, "cppcheck"} else (0, 1))
        if tool == "cppcheck":
            return normalize_report(tool, result.stderr), []
        data = json.loads(result.stdout)
        return normalize_report(tool, data), _diagnostics(data)

    async def run(self, languages: Iterable[str] | None = None) -> BaselineScanReport:
        started = time.monotonic()
        report = BaselineScanReport()
        try:
            detected, lockfiles = await self._inventory()
        except Exception as exc:
            report.errors.append(f"workspace inventory: {exc}")
            detected, lockfiles = set(), []
        if languages is not None:
            detected = {lang.casefold() for lang in languages}
        if "tsx" in detected:
            detected.add("typescript")

        sast_tool = self.engine
        if sast_tool == "opengrep":
            installed = await self.sandbox.exec(["sh", "-c", 'command -v "$1"', "sh", "opengrep"])
            if installed.exit_code or installed.timed_out:
                report.tools_skipped["opengrep"] = (
                    "opengrep is unavailable in this sandbox image; falling back to semgrep"
                )
                sast_tool = "semgrep"

        async def scan(tool: str):
            weight = SEMGREP_JOBS if tool in SAST_ENGINES else 1
            tool_started = time.monotonic()
            for _ in range(weight):
                await self._slots.acquire()
            try:
                try:
                    signals, errors = await self._scan(tool, detected, lockfiles)
                except _Skip as exc:
                    report.tools_skipped[tool] = str(exc)
                    report.tool_stats[tool] = {
                        "skipped": str(exc),
                        "duration_ms": round((time.monotonic() - tool_started) * 1000),
                    }
                    return
                except Exception as exc:
                    report.errors.append(f"{tool}: {exc}")
                    report.tool_stats[tool] = {
                        "signals": 0,
                        "errors": 1,
                        "duration_ms": round((time.monotonic() - tool_started) * 1000),
                    }
                else:
                    filtered = [
                        item
                        for item in signals
                        if not (
                            SKIP_DIRS.intersection(PurePosixPath(item.file_path).parts)
                            or TEST_PATH.search(item.file_path)
                            or item.file_path.endswith(".min.js")
                        )
                    ]
                    report.signals.extend(filtered)
                    report.errors.extend(f"{tool}: {msg}" for msg in errors)
                    report.tool_stats[tool] = {
                        "signals": len(filtered),
                        "errors": len(errors),
                        "duration_ms": round((time.monotonic() - tool_started) * 1000),
                    }
                report.tools_executed.append(tool)
            finally:
                for _ in range(weight):
                    self._slots.release()

        await asyncio.gather(
            *(scan(tool) for tool in (sast_tool, "gitleaks", "osv-scanner", *TOOL_LANGUAGES))
        )
        report.signals = deduplicate_signals(report.signals)
        report.tools_executed.sort()
        report.errors.sort()
        report.workspace_files = self._workspace_file_count
        report.languages = sorted(detected)
        report.duration_ms = round((time.monotonic() - started) * 1000)
        return report
