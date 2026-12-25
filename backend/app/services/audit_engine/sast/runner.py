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

REPORT_BYTES = 16 * 1024 * 1024
SCAN_TIMEOUT = 120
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
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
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
    "phpstan": {"php"},
}


@dataclass(slots=True)
class BaselineScanReport:
    signals: list[SastSignal] = field(default_factory=list)
    tools_executed: list[str] = field(default_factory=list)
    tools_skipped: dict[str, str] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    duration_ms: int = 0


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
) -> ExecResult:
    if engine not in SAST_ENGINES:
        raise ValueError(f"Unsupported SAST engine: {engine}")
    args = []
    for config in configs:
        args.extend(["--config", config])
    args.extend([
        "--json",
        "--no-git-ignore",
        f"--jobs={SEMGREP_JOBS}",
        "--no-rewrite-rule-ids",
    ])
    if baseline:
        args.append("--quiet")
        for name in sorted(SKIP_DIRS | {"*.min.js"}):
            args.extend(["--exclude", name])
    args.append("/workspace")
    options = {
        "timeout": SCAN_TIMEOUT,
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
        self._slots = asyncio.Semaphore(CPU_SLOTS)
        self._gitleaks = asyncio.Lock()

    async def _inventory(self):
        languages, lockfiles = set(), []
        for path in await workspace_files(self.sandbox, SKIP_DIRS):
            if TEST_PATH.search(path):
                continue
            file = PurePosixPath(path)
            if lang := LANGUAGE_BY_SUFFIX.get(file.suffix.lower()):
                languages.add(lang)
            if file.name in LOCKFILES:
                lockfiles.append(file.as_posix())
        return languages, sorted(lockfiles)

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
        return await run_sast(
            self.sandbox,
            dirs,
            baseline=True,
            engine=engine,
            interfile=self.interfile,
        )

    async def _scan(self, tool: str, languages: set[str], lockfiles: list[str]):
        required = TOOL_LANGUAGES.get(tool)
        if required and not required.intersection(languages):
            raise _Skip(f"No {'/'.join(sorted(required))} source files")
        if tool == "osv-scanner" and not lockfiles:
            raise _Skip("No supported dependency manifests or lockfiles")
        if tool in {"gosec", "phpstan", "cppcheck"}:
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
                "--experimental-offline",
                "--skip-git",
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
            for _ in range(weight):
                await self._slots.acquire()
            try:
                try:
                    signals, errors = await self._scan(tool, detected, lockfiles)
                except _Skip as exc:
                    report.tools_skipped[tool] = str(exc)
                    return
                except Exception as exc:
                    report.errors.append(f"{tool}: {exc}")
                else:
                    report.signals.extend(
                        item
                        for item in signals
                        if not (
                            SKIP_DIRS.intersection(PurePosixPath(item.file_path).parts)
                            or TEST_PATH.search(item.file_path)
                            or item.file_path.endswith(".min.js")
                        )
                    )
                    report.errors.extend(f"{tool}: {msg}" for msg in errors)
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
        report.duration_ms = round((time.monotonic() - started) * 1000)
        return report
