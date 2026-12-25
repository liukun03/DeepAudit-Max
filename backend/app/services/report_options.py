"""Shared server-side report export options and canonical payload filtering."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ReportOptions:
    include_code_snippets: bool = True
    include_remediation: bool = True
    include_metadata: bool = True
    compact: bool = False


CODE_FIELDS = frozenset(
    {"code", "snippet", "codesnippet", "fixcode", "patch", "diff", "poccode", "pocoutput"}
)
REMEDIATION_FIELDS = frozenset(
    {
        "suggestion",
        "suggestions",
        "remediation",
        "recommendation",
        "recommendations",
        "fixdescription",
        "fixcode",
        "patch",
        "diff",
    }
)
METADATA_FIELDS = frozenset(
    {
        "id",
        "task",
        "taskid",
        "project",
        "projectid",
        "projectname",
        "system",
        "systeminfo",
        "candidateid",
        "sliceid",
        "signalid",
        "file",
        "filepath",
        "filename",
        "location",
        "linestart",
        "lineend",
        "linenumber",
        "columnnumber",
        "symbol",
        "createdat",
        "updatedat",
    }
)
_SUMMARY_METADATA_FIELDS = (
    "security_score",
    "total_findings",
    "verified_findings",
    "findings_rejected_fp",
    "slices_total",
    "slices_completed",
    "signals_total",
    "signals_triaged",
    "severity_distribution",
)


def _normalized(key: str) -> str:
    return key.replace("_", "").lower()


def strip_code_fences(text: str) -> str:
    if "```" not in text and "~~~" not in text:
        return text
    fence = ""
    kept: list[str] = []
    marker = re.compile(r"^\s*(?:>\s*)*(?:(?:[-+*]|\d+[.)])\s+)?(`{3,}|~{3,})(.*)$")
    for line in text.splitlines():
        match = marker.match(line)
        if fence:
            if match and match.group(1).startswith(fence) and not match.group(2).strip():
                fence = ""
            continue
        if match:
            fence = match.group(1)
            continue
        kept.append(line)
    return "\n".join(kept)


def filter_report_payload(value: Any, options: ReportOptions) -> Any:
    """Recursively apply the same field filters the web export dialog uses."""
    if isinstance(value, dict):
        result: dict[str, Any] = {}
        for key, child in value.items():
            normalized = _normalized(str(key))
            if not options.include_metadata and (
                normalized in METADATA_FIELDS or normalized.endswith("metadata")
            ):
                continue
            if not options.include_remediation and normalized in REMEDIATION_FIELDS:
                continue
            if not options.include_code_snippets and normalized in CODE_FIELDS:
                continue
            result[key] = filter_report_payload(child, options)
        return result
    if isinstance(value, list):
        return [filter_report_payload(item, options) for item in value]
    if isinstance(value, str) and not options.include_code_snippets:
        return strip_code_fences(value)
    return value


def apply_json_report_options(document: dict[str, Any], options: ReportOptions) -> dict[str, Any]:
    report = document
    if not options.include_metadata:
        summary = report.get("summary") or {}
        report = {
            "summary": {
                key: summary.get(key) for key in _SUMMARY_METADATA_FIELDS if key in summary
            },
            "findings": report.get("findings") or [],
        }
    filtered = filter_report_payload(report, options)
    return filtered if isinstance(filtered, dict) else {"findings": []}


def compact_markdown(markdown: str) -> str:
    """Remove blank lines and horizontal rules outside fenced code blocks."""
    compacted: list[str] = []
    fence: str | None = None
    for line in markdown.splitlines():
        stripped = line.strip()
        if fence is not None:
            compacted.append(line)
            if stripped.startswith(fence) and stripped.strip(fence[0]) == "":
                fence = None
            continue
        if stripped.startswith("```") or stripped.startswith("~~~"):
            fence = stripped[:3]
            compacted.append(line)
            continue
        if not stripped or stripped == "---":
            continue
        compacted.append(line)
    return "\n".join(compacted) + "\n"
