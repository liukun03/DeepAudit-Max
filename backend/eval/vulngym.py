"""Run DeepAudit engine modes against the Tencent VulnGym benchmark.

The harness is deliberately separate from ``eval.runner`` because VulnGym uses
project snapshots identified by ``(repo_url, commit)`` and its matcher evaluates
an ``entry_point -> critical_operation`` pair rather than the local fixture
schema. It materializes pinned GitHub source snapshots, invokes the same
database-free v2 audit pipeline used by the application, projects DeepAudit
findings onto VulnGym's endpoint schema, and delegates recall accounting to
VulnGym's own evaluator.
"""

from __future__ import annotations

import argparse
import asyncio
import importlib.util
import json
import os
import shutil
import tarfile
import tempfile
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

DEFAULT_EXCLUDE_PATTERNS = [
    "node_modules/**",
    ".git/**",
    ".venv/**",
    "dist/**",
    "build/**",
    "target/**",
    "*.log",
]
EXTENSIONS_BY_LANGUAGE = {
    "python": {".py"},
    "typescript": {".ts", ".tsx"},
    "javascript": {".js", ".jsx", ".mjs", ".cjs"},
    "go": {".go"},
    "java": {".java"},
    "kotlin": {".kt", ".kts"},
    "php": {".php"},
    "c": {".c", ".h"},
    "cpp": {".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx"},
    "csharp": {".cs"},
    "ruby": {".rb"},
    "rust": {".rs"},
    "vue": {".vue"},
}
ENGINES = ("standard", "deep_joern", "deep_codeql")


@dataclass(slots=True)
class SnapshotCase:
    case_id: str
    repo_url: str
    commit: str
    entries: list[dict[str, Any]]


def load_entries(vulngym_dir: str | Path, *, include_unverified: bool = False) -> list[dict[str, Any]]:
    path = Path(vulngym_dir) / "data" / "entries.jsonl"
    if not path.is_file():
        raise FileNotFoundError(f"VulnGym entries not found: {path}")
    entries: list[dict[str, Any]] = []
    for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"{path}:{line_no}: invalid JSON: {exc}") from exc
        if not include_unverified and row.get("verify") != 1:
            continue
        for field in ("entry_id", "report_id", "repo_url", "commit", "entry_point", "critical_operation"):
            if not row.get(field):
                raise ValueError(f"{path}:{line_no}: missing {field}")
        entries.append(row)
    if not entries:
        raise ValueError(f"No usable entries in {path}")
    return entries


def entry_language(entry: dict[str, Any]) -> str:
    suffix = Path(str(entry.get("critical_operation", {}).get("file", ""))).suffix.lower()
    for language, suffixes in EXTENSIONS_BY_LANGUAGE.items():
        if suffix in suffixes:
            return language
    return "other"


def select_entries(
    entries: Sequence[dict[str, Any]],
    *,
    advisory_ids: Iterable[str] = (),
    repos: Iterable[str] = (),
    languages: Iterable[str] = (),
) -> list[dict[str, Any]]:
    advisories = {item.strip().upper() for item in advisory_ids if item.strip()}
    repo_filters = {item.strip().rstrip("/").removesuffix(".git").lower() for item in repos if item.strip()}
    language_filters = {item.strip().lower() for item in languages if item.strip()}
    selected = []
    for entry in entries:
        if advisories and str(entry["report_id"]).upper() not in advisories:
            continue
        repo = str(entry["repo_url"]).rstrip("/").removesuffix(".git").lower()
        if repo_filters and repo not in repo_filters:
            continue
        if language_filters and entry_language(entry) not in language_filters:
            continue
        selected.append(entry)
    return selected


def _slug(value: str) -> str:
    return "".join(ch.lower() if ch.isalnum() else "-" for ch in value).strip("-")


def snapshot_case_id(repo_url: str, commit: str) -> str:
    owner, repo = _github_parts(repo_url)
    return f"{_slug(owner)}-{_slug(repo)}-{commit[:12].lower()}"


def group_snapshots(entries: Sequence[dict[str, Any]]) -> list[SnapshotCase]:
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for entry in entries:
        grouped[(str(entry["repo_url"]).rstrip("/"), str(entry["commit"]).lower())].append(entry)
    cases = [
        SnapshotCase(
            case_id=snapshot_case_id(repo_url, commit),
            repo_url=repo_url,
            commit=commit,
            entries=sorted(rows, key=lambda item: item["entry_id"]),
        )
        for (repo_url, commit), rows in grouped.items()
    ]
    return sorted(cases, key=lambda case: (case.repo_url.lower(), case.commit))


def _github_parts(repo_url: str) -> tuple[str, str]:
    parsed = urllib.parse.urlparse(repo_url)
    if parsed.scheme not in {"http", "https"} or parsed.netloc.lower() not in {"github.com", "www.github.com"}:
        raise ValueError(f"Only github.com snapshot URLs are supported: {repo_url}")
    parts = [part for part in parsed.path.split("/") if part]
    if len(parts) < 2:
        raise ValueError(f"Invalid GitHub repository URL: {repo_url}")
    return parts[0], parts[1].removesuffix(".git")


def _download(url: str, destination: Path, *, retries: int = 3, timeout: float = 120.0) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "DeepAudit-VulnGym-Eval/1.0"})
    last_error: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response, destination.open("wb") as out:
                shutil.copyfileobj(response, out, length=1024 * 1024)
            return
        except Exception as exc:  # network errors and HTTP errors are retried
            last_error = exc
            if attempt < retries:
                time.sleep(min(8, attempt * 2))
    raise RuntimeError(f"Failed to download {url}: {last_error}") from last_error


def materialize_snapshot(repo_url: str, commit: str, snapshots_dir: str | Path) -> Path:
    """Download and extract the exact GitHub commit snapshot without git history."""
    cache = Path(snapshots_dir).resolve()
    cache.mkdir(parents=True, exist_ok=True)
    owner, repo = _github_parts(repo_url)
    destination = cache / f"{_slug(owner)}__{_slug(repo)}__{commit[:12].lower()}"
    if destination.is_dir() and any(destination.iterdir()):
        return destination
    archive = cache / f".{destination.name}.{os.getpid()}.tar.gz"
    staging = Path(tempfile.mkdtemp(prefix=f".{destination.name}-", dir=cache))
    url = f"https://codeload.github.com/{owner}/{repo}/tar.gz/{commit}"
    try:
        _download(url, archive)
        with tarfile.open(archive, mode="r:gz") as bundle:
            bundle.extractall(staging, filter="data")
        roots = [path for path in staging.iterdir() if path.is_dir()]
        if len(roots) != 1:
            raise RuntimeError(f"Unexpected snapshot layout for {repo_url}@{commit}: {roots}")
        if destination.exists():
            shutil.rmtree(destination)
        os.replace(roots[0], destination)
        return destination
    except Exception:
        shutil.rmtree(destination, ignore_errors=True)
        raise
    finally:
        archive.unlink(missing_ok=True)
        shutil.rmtree(staging, ignore_errors=True)


def _get(value: Any, key: str, default: Any = None) -> Any:
    if isinstance(value, dict):
        return value.get(key, default)
    return getattr(value, key, default)


def finding_to_vulngym(
    finding: Any,
    *,
    repo_url: str,
    commit: str,
) -> dict[str, Any]:
    """Project one DeepAudit finding onto VulnGym's endpoint-oriented schema."""
    steps = list(_get(finding, "evidence_chain", None) or [])
    source = next((step for step in steps if _get(step, "role") == "source"), None)
    if source is None and steps:
        source = steps[0]
    sink = next((step for step in reversed(steps) if _get(step, "role") == "sink"), None)

    critical_file = _get(finding, "file_path") or (_get(sink, "file_path") if sink is not None else None)
    critical_line = _get(finding, "line_start") or (_get(sink, "line_start") if sink is not None else None)
    entry_file = (_get(source, "file_path") if source is not None else None) or critical_file
    entry_line = (_get(source, "line_start") if source is not None else None) or critical_line
    # VulnGym ignores trace, but keeping the normalized evidence chain makes the
    # projection auditable and useful for post-hoc analysis.
    trace = [
        {
            "file": _get(step, "file_path"),
            "line": _get(step, "line_start"),
            "line_start": _get(step, "line_start"),
            "line_end": _get(step, "line_end") or _get(step, "line_start"),
            "role": _get(step, "role"),
            "symbol": _get(step, "symbol"),
        }
        for step in steps
    ]
    return {
        "finding_id": _get(finding, "finding_id"),
        "repo_url": repo_url,
        "commit": commit,
        "entry_point": {"file": entry_file or "", "line": int(entry_line or 0)},
        "critical_operation": {"file": critical_file or "", "line": int(critical_line or 0)},
        "trace": trace,
        "title": _get(finding, "title"),
        "vulnerability_type": _get(finding, "vulnerability_type"),
        "cwe_id": _get(finding, "cwe_id"),
        "severity": _get(finding, "severity"),
        "critic_verdict": _get(finding, "critic_verdict"),
        "verification_status": _get(finding, "verification_status", "unverified"),
        "verification_tier": _get(finding, "verification_tier"),
    }


def _load_evaluator(vulngym_dir: Path) -> Callable[[list[dict], list[dict], int], dict]:
    path = vulngym_dir / "examples" / "evaluate.py"
    if not path.is_file():
        raise FileNotFoundError(f"VulnGym evaluator not found: {path}")
    module_spec = importlib.util.spec_from_file_location("_deepaudit_vulngym_evaluate", path)
    if module_spec is None or module_spec.loader is None:
        raise RuntimeError(f"Could not load VulnGym evaluator: {path}")
    module = importlib.util.module_from_spec(module_spec)
    module_spec.loader.exec_module(module)
    return module.evaluate


def evaluate_engine(
    entries: Sequence[dict[str, Any]],
    findings: Sequence[dict[str, Any]],
    *,
    vulngym_dir: Path,
    tolerance: int,
) -> dict[str, Any]:
    evaluator = _load_evaluator(vulngym_dir)
    official = evaluator(list(entries), list(findings), tolerance)
    finding_details = official.get("findings", [])
    matched_indices = {item["index"] for item in finding_details if item.get("matched_entry_ids")}
    matched_findings = [findings[index] for index in sorted(matched_indices)]
    confirmed = [finding for finding in findings if finding.get("verification_status") == "confirmed"]
    matched_confirmed = [finding for finding in matched_findings if finding.get("verification_status") == "confirmed"]
    total = len(findings)
    return {
        "official": official,
        "overall": {
            "findings": total,
            "matched_findings": len(matched_findings),
            "unmatched_findings": total - len(matched_findings),
            "match_rate": (len(matched_findings) / total) if total else 0.0,
            "confirmed_findings": len(confirmed),
            "matched_confirmed_findings": len(matched_confirmed),
        },
    }


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(path)


async def _load_user_bundle(user_id: str, profile_id: str | None) -> dict[str, Any]:
    from app.db.session import AsyncSessionLocal
    from app.services.llm.config_profiles import load_frozen_user_config_dict

    async with AsyncSessionLocal() as db:
        return await load_frozen_user_config_dict(db, user_id, profile_id)


async def run_case(
    case: SnapshotCase,
    *,
    engine_mode: str,
    snapshot_dir: Path,
    llm_bundle: dict[str, Any],
    verification_level: str,
    timeout_seconds: float,
    audit_profile: str = "deep",
    max_slices: int | None = None,
    max_auto_retries: int = 0,
    sandbox_memory_mb: int = 1024,
    sandbox_cpu_limit: float = 2.0,
    max_concurrency: int = 4,
    progress_path: Path | None = None,
) -> dict[str, Any]:
    from app.services.audit_engine.pipeline import AuditPipelineConfig, run_standalone_audit
    from app.services.llm import LLMService

    started = time.monotonic()
    service = LLMService(user_config=llm_bundle)
    service.log_context = {
        "task_id": f"vulngym-{engine_mode}-{case.case_id}",
        "purpose": "benchmark",
    }
    last_progress = ""

    async def on_progress(snapshot) -> None:
        nonlocal last_progress
        summary = {
            "case_id": case.case_id,
            "engine_mode": engine_mode,
            "phase": snapshot.phase,
            "status": snapshot.status,
            "slices_total": snapshot.coverage.slices_total,
            "slices_completed": snapshot.coverage.slices_completed,
            "signals_total": snapshot.coverage.signals_total,
            "signals_triaged": snapshot.coverage.signals_triaged,
            "findings": len(snapshot.findings),
            "tokens": snapshot.usage.total_tokens,
        }
        marker = (
            summary["phase"],
            summary["status"],
            summary["slices_completed"],
            summary["signals_triaged"],
            summary["findings"],
        )
        if progress_path is not None:
            _write_json(progress_path, summary)
        if str(marker) != last_progress:
            last_progress = str(marker)
            print(
                f"[progress] {engine_mode} {case.case_id}: {summary['phase']} "
                f"slices={summary['slices_completed']}/{summary['slices_total']} "
                f"signals={summary['signals_triaged']}/{summary['signals_total']} "
                f"findings={summary['findings']} tokens={summary['tokens']}",
                flush=True,
            )

    config = AuditPipelineConfig(
        project_root=snapshot_dir,
        task_id=f"vulngym-{engine_mode}-{case.case_id}",
        audit_profile=audit_profile,
        engine_mode=engine_mode,
        exclude_patterns=DEFAULT_EXCLUDE_PATTERNS,
        use_sandbox=True,
        sandbox_memory_limit_mb=sandbox_memory_mb,
        sandbox_cpu_limit=sandbox_cpu_limit,
        enable_verifier=True,
        verification_level=verification_level,
        max_concurrency=max_concurrency,
        max_slices=max_slices,
        timeout_seconds=timeout_seconds,
        max_auto_retries=max_auto_retries,
        automatic_resume=False,
    )
    try:
        async with asyncio.timeout(timeout_seconds + 60):
            result = await run_standalone_audit(config, service, on_state_sync=on_progress)
        status = result.status
        error = result.error
    except TimeoutError:
        status = "timed_out"
        error = f"Exceeded {timeout_seconds:g}s case timeout"
        result = None
    except Exception as exc:
        status = "error"
        error = f"{type(exc).__name__}: {exc}"
        result = None
    finally:
        await service.close()

    findings = list(result.findings) if result is not None else []
    active = [finding for finding in findings if getattr(finding, "critic_verdict", None) != "rejected_fp"]
    rejected = [finding for finding in findings if getattr(finding, "critic_verdict", None) == "rejected_fp"]
    projected = [
        finding_to_vulngym(finding, repo_url=case.repo_url, commit=case.commit) for finding in active
    ]
    return {
        "case_id": case.case_id,
        "repo_url": case.repo_url,
        "commit": case.commit,
        "engine_mode": engine_mode,
        "status": status,
        "error": error,
        "duration_seconds": round(time.monotonic() - started, 3),
        "advisories": sorted({entry["report_id"] for entry in case.entries}),
        "usage": result.usage.model_dump(mode="json") if result is not None else {},
        "coverage": result.coverage.model_dump(mode="json") if result is not None else {},
        "warnings": list(result.warnings) if result is not None else [],
        "findings": [finding.model_dump(mode="json") for finding in findings],
        "active_finding_count": len(active),
        "rejected_finding_count": len(rejected),
        "verified_finding_count": sum(
            getattr(finding, "verification_status", None) == "confirmed" for finding in active
        ),
        "vulngym_findings": projected,
    }


async def run_benchmark(args: argparse.Namespace) -> int:
    vulngym_dir = Path(args.vulngym).resolve()
    all_entries = load_entries(vulngym_dir, include_unverified=args.include_unverified)
    entries = select_entries(
        all_entries,
        advisory_ids=args.advisories or (),
        repos=args.repos or (),
        languages=args.languages or (),
    )
    if args.limit:
        selected_ids = {entry["report_id"] for entry in entries}
        # Limit advisories deterministically instead of cutting an arbitrary entry list.
        keep_ids = sorted(selected_ids)[: args.limit]
        entries = [entry for entry in entries if entry["report_id"] in keep_ids]
    if not entries:
        raise ValueError("No VulnGym entries matched the requested selection")
    cases = group_snapshots(entries)
    results_dir = Path(args.results_dir).resolve()
    runs_dir = results_dir / "runs"
    runs_dir.mkdir(parents=True, exist_ok=True)

    bundle = await _load_user_bundle(args.user_id, args.llm_profile_id)
    engines = [item.strip() for item in args.engines.split(",") if item.strip()]
    unknown = set(engines) - set(ENGINES)
    if unknown:
        raise ValueError(f"Unknown engine(s): {', '.join(sorted(unknown))}")

    selected_ids = sorted({entry["report_id"] for entry in entries})
    print(f"VulnGym benchmark: {len(cases)} snapshots, {len(selected_ids)} advisories, {len(entries)} entries")
    print(f"engines={engines} verification={args.verification_level} concurrency={args.case_concurrency}")

    semaphore = asyncio.Semaphore(max(1, args.case_concurrency))
    run_records: list[dict[str, Any]] = []

    async def run_one(case: SnapshotCase, engine_mode: str) -> dict[str, Any]:
        output = runs_dir / engine_mode / f"{case.case_id}.json"
        if output.is_file() and not args.force:
            record = json.loads(output.read_text(encoding="utf-8"))
            if record.get("status") == "completed" and record.get("engine_mode") == engine_mode:
                print(f"[cached] {engine_mode} {case.case_id}")
                return record
        async with semaphore:
            print(f"[run] {engine_mode} {case.case_id} ({len(case.entries)} entries)")
            snapshot = await asyncio.to_thread(materialize_snapshot, case.repo_url, case.commit, args.snapshots)
            record = await run_case(
                case,
                engine_mode=engine_mode,
                snapshot_dir=snapshot,
                llm_bundle=bundle,
                verification_level=args.verification_level,
                timeout_seconds=args.case_timeout,
                audit_profile=args.audit_profile,
                max_slices=args.max_slices,
                max_auto_retries=args.max_auto_retries,
                progress_path=results_dir / "progress" / engine_mode / f"{case.case_id}.json",
                sandbox_memory_mb=args.sandbox_memory_mb,
                sandbox_cpu_limit=args.sandbox_cpu_limit,
                max_concurrency=args.agent_concurrency,
            )
            _write_json(output, record)
            print(
                f"[done] {engine_mode} {case.case_id}: {record['status']} "
                f"{record['active_finding_count']} active findings ({record['duration_seconds']:.1f}s)"
            )
            return record

    # Run engines in a stable order within each case, while allowing multiple
    # independent snapshots to execute concurrently when requested.
    async def run_case_pair(case: SnapshotCase) -> list[dict[str, Any]]:
        records = []
        for engine_mode in engines:
            records.append(await run_one(case, engine_mode))
        return records

    nested = await asyncio.gather(*(run_case_pair(case) for case in cases))
    run_records = [record for group in nested for record in group]

    report: dict[str, Any] = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "dataset": str(vulngym_dir),
        "selection": {
            "advisories": selected_ids,
            "entry_count": len(entries),
            "snapshots": [
                {
                    "case_id": case.case_id,
                    "repo_url": case.repo_url,
                    "commit": case.commit,
                    "advisories": sorted({entry["report_id"] for entry in case.entries}),
                    "entries": [entry["entry_id"] for entry in case.entries],
                }
                for case in cases
            ],
            "verification_level": args.verification_level,
            "line_tolerance": args.line_tolerance,
            "exclude_patterns": DEFAULT_EXCLUDE_PATTERNS,
        },
        "engines": {},
    }

    for engine_mode in engines:
        records = [record for record in run_records if record["engine_mode"] == engine_mode]
        projected = [finding for record in records for finding in record.get("vulngym_findings", [])]
        engine_report = evaluate_engine(
            entries,
            projected,
            vulngym_dir=vulngym_dir,
            tolerance=args.line_tolerance,
        )
        engine_report.update(
            {
                "engine_mode": engine_mode,
                "cases": records,
                "summary": {
                    "cases_total": len(records),
                    "cases_completed": sum(record.get("status") == "completed" for record in records),
                    "cases_failed": sum(record.get("status") not in {"completed"} for record in records),
                    "wall_duration_seconds": round(sum(record.get("duration_seconds", 0) for record in records), 3),
                    "active_findings": sum(record.get("active_finding_count", 0) for record in records),
                    "rejected_findings": sum(record.get("rejected_finding_count", 0) for record in records),
                    "verified_findings": sum(record.get("verified_finding_count", 0) for record in records),
                    "tokens_total": sum(record.get("usage", {}).get("total_tokens", 0) for record in records),
                },
            }
        )
        report["engines"][engine_mode] = engine_report

    _write_json(results_dir / "vulngym-report.json", report)
    markdown = render_markdown(report)
    (results_dir / "vulngym-report.md").write_text(markdown, encoding="utf-8")
    print(markdown)
    return int(any(record.get("status") != "completed" for record in run_records))


def render_markdown(report: dict[str, Any]) -> str:
    selection = report["selection"]
    lines = [
        "# VulnGym DeepAudit Engine Benchmark",
        "",
        f"- Generated: `{report['generated_at']}`",
        f"- Selection: `{len(selection['advisories'])}` advisories, `{selection['entry_count']}` entries, `{len(selection['snapshots'])}` snapshots",
        f"- Verification: `{selection['verification_level']}`",
        f"- Line tolerance: `±{selection['line_tolerance']}`",
        "",
        "## Advisory and entry recall",
        "",
        "| Engine | Cases | Advisory recall | Entry recall | Active findings | Matched findings | Match rate | Confirmed findings | Tokens | Wall time (s) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for _, item in report["engines"].items():
        recall = item["official"]["recall"]
        overall = item["overall"]
        summary = item["summary"]
        adv = recall["advisory_level"]
        ent = recall["entry_level"]
        lines.append(
            "| {engine} | {done}/{total} | {an}/{ad} ({ap:.1f}%) | {en}/{ed} ({ep:.1f}%) | {findings} | {matched} | {rate:.1f}% | {verified} | {tokens:,} | {wall:,.1f} |".format(
                engine=item["engine_mode"],
                done=summary["cases_completed"],
                total=summary["cases_total"],
                an=adv["numerator"],
                ad=adv["denominator"],
                ap=adv["value"] * 100,
                en=ent["numerator"],
                ed=ent["denominator"],
                ep=ent["value"] * 100,
                findings=overall["findings"],
                matched=overall["matched_findings"],
                rate=overall["match_rate"] * 100,
                verified=overall["confirmed_findings"],
                tokens=summary["tokens_total"],
                wall=summary["wall_duration_seconds"],
            )
        )
    lines.extend(["", "## Per-case status", "", "| Case | Repo | Commit | Engine | Status | Findings | Matched entries | Duration (s) |", "|---|---|---|---|---|---:|---:|---:|"])
    for engine, item in report["engines"].items():
        official_by_index = item["official"].get("findings", [])
        for case in item["cases"]:
            matched = sum(1 for detail in official_by_index if detail.get("matched_entry_ids") and detail.get("repo_url") == case["repo_url"] and detail.get("commit") == case["commit"])
            lines.append(
                f"| {case['case_id']} | {case['repo_url']} | `{case['commit'][:12]}` | {engine} | {case['status']} | {case.get('active_finding_count', 0)} | {matched} | {case.get('duration_seconds', 0):.1f} |"
            )
    lines.extend(["", "## Notes", "", "- Advisory recall and entry recall are computed by VulnGym's official evaluator over the selected entries only.", "- `Match rate` is an over-reporting proxy (`matched findings / active findings`); unmatched findings may include real vulnerabilities not present in the selected VulnGym labels.", "- The same source snapshot, model profile, verification level, and exclusion patterns are used for every engine.", ""])
    return "\n".join(lines)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vulngym", type=Path, required=True, help="Local checkout of Tencent/VulnGym")
    parser.add_argument("--snapshots", type=Path, required=True, help="Cache directory for materialized source snapshots")
    parser.add_argument("--results-dir", type=Path, required=True, help="Directory for per-run JSON and aggregate report")
    parser.add_argument("--engines", default="standard,deep_joern", help="Comma-separated engines (standard, deep_joern, deep_codeql)")
    parser.add_argument("--advisories", nargs="*", help="VulnGym report/ advisory IDs")
    parser.add_argument("--repos", nargs="*", help="Repo URL filters")
    parser.add_argument("--languages", nargs="*", help="Language filters")
    parser.add_argument("--limit", type=int, help="Limit number of advisories (sorted by ID)")
    parser.add_argument("--include-unverified", action="store_true")
    parser.add_argument("--force", action="store_true", help="Re-run cached case/engine results")
    parser.add_argument("--verification-level", choices=["static", "sandbox"], default="static")
    parser.add_argument("--audit-profile", choices=["standard", "deep"], default="deep")
    parser.add_argument("--max-slices", type=int, default=None, help="Cap planned slices for large benchmark snapshots")
    parser.add_argument("--max-auto-retries", type=int, choices=[0, 1, 2, 3], default=0)
    parser.add_argument("--case-timeout", type=float, default=1800.0)
    parser.add_argument("--agent-concurrency", type=int, default=4)
    parser.add_argument("--case-concurrency", type=int, default=1)
    parser.add_argument("--sandbox-memory-mb", type=int, default=1024)
    parser.add_argument("--sandbox-cpu-limit", type=float, default=2.0)
    parser.add_argument("--line-tolerance", type=int, default=5)
    parser.add_argument("--llm-profile-id", default=os.environ.get("VULNGYM_LLM_PROFILE_ID"))
    parser.add_argument("--user-id", default=os.environ.get("VULNGYM_USER_ID"))
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _parser()
    args = parser.parse_args(argv)
    if not args.llm_profile_id or not args.user_id:
        parser.error("--llm-profile-id and --user-id are required (or set VULNGYM_* env vars)")
    if args.line_tolerance < 0:
        parser.error("--line-tolerance must be >= 0")
    return asyncio.run(run_benchmark(args))


if __name__ == "__main__":
    raise SystemExit(main())
