"""Stable, filesystem-safe report filenames containing subject, time and language."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import quote

_INVALID_CHARS = re.compile(r'[\\/:*?"<>|\x00-\x1f\x7f]+')
_WHITESPACE = re.compile(r"\s+")
_UNSAFE_RUN = re.compile(r"[^A-Za-z0-9._-]+")
_REPEATED_UNDERSCORE = re.compile(r"_+")
MAX_SUBJECT_LENGTH = 80


def normalize_report_locale(locale: str | None) -> str:
    """Return the canonical report language tag (zh-CN or en-US)."""
    if isinstance(locale, str) and locale.strip().lower().startswith("en"):
        return "en-US"
    return "zh-CN"


def report_extension(format_name: str) -> str:
    """Map report format names to their canonical file extension."""
    normalized = (format_name or "").strip().lower().lstrip(".")
    if normalized in {"markdown", "md"}:
        return "md"
    if normalized in {"html", "json", "pdf"}:
        return normalized
    return normalized or "txt"


def sanitize_filename_subject(value: str | None, fallback: str = "audit-report") -> str:
    if not isinstance(value, str):
        return fallback
    cleaned = _INVALID_CHARS.sub("_", value.strip())
    cleaned = _WHITESPACE.sub("_", cleaned)
    cleaned = cleaned.strip("._ ")
    if not cleaned:
        return fallback
    cleaned = cleaned[:MAX_SUBJECT_LENGTH].rstrip("._ ")
    return cleaned or fallback


def _ascii_subject(value: str, fallback: str) -> str:
    cleaned = _UNSAFE_RUN.sub("_", value)
    cleaned = _REPEATED_UNDERSCORE.sub("_", cleaned).strip("._-")
    return cleaned or fallback


def format_report_timestamp(moment: datetime | None = None) -> str:
    current = moment or datetime.now(UTC)
    if current.tzinfo is None:
        current = current.replace(tzinfo=UTC)
    return current.astimezone(UTC).strftime("%Y%m%d-%H%M%S")


@dataclass(frozen=True)
class ReportFilename:
    name: str
    ascii_name: str

    def content_disposition(self) -> str:
        if self.ascii_name == self.name:
            return f'attachment; filename="{self.name}"'
        return f"attachment; filename=\"{self.ascii_name}\"; filename*=UTF-8''{quote(self.name)}"


def build_report_filename(
    *,
    subject: str | None,
    locale: str | None,
    extension: str,
    moment: datetime | None = None,
    fallback_subject: str = "audit-report",
) -> ReportFilename:
    """Build a report filename like ``Project_20261228-153045_zh-CN.pdf``."""
    timestamp = format_report_timestamp(moment)
    language = normalize_report_locale(locale)
    ext = report_extension(extension)
    safe_subject = sanitize_filename_subject(subject, fallback_subject)
    ascii_subject = _ascii_subject(safe_subject, fallback_subject)
    return ReportFilename(
        name=f"{safe_subject}_{timestamp}_{language}.{ext}",
        ascii_name=f"{ascii_subject}_{timestamp}_{language}.{ext}",
    )


def content_disposition(filename: str, ascii_filename: str | None = None) -> str:
    """RFC 5987 attachment header with an ASCII fallback filename."""
    fallback = ascii_filename or _ascii_subject(filename, "report")
    if fallback == filename and filename.isascii():
        return f'attachment; filename="{filename}"'
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(filename)}"
