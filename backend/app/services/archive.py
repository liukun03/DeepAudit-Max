"""Bounded ZIP ingestion shared by uploads, repository downloads and workers."""

import asyncio
import os
import stat
import tempfile
import zipfile
from collections.abc import Callable
from pathlib import Path, PurePosixPath

from app.core.config import settings

MAX_ARCHIVE_BYTES = 500 * 1024 * 1024


class ArchiveError(ValueError):
    pass


def _entry_kind(entry: zipfile.ZipInfo) -> str | None:
    mode = entry.external_attr >> 16
    file_type = stat.S_IFMT(mode)
    if file_type not in (0, stat.S_IFREG, stat.S_IFDIR):
        return None
    return "directory" if file_type == stat.S_IFDIR or entry.is_dir() else "file"


def validate_zip(archive: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
    entries = archive.infolist()
    if len(entries) > settings.ZIP_MAX_ENTRIES:
        raise ArchiveError("ZIP contains too many entries")
    total = 0
    names = set()
    for entry in entries:
        name = entry.filename.replace("\\", "/")
        path = PurePosixPath(name)
        if (
            path.is_absolute()
            or ".." in path.parts
            or ":" in name
            or "\x00" in name
            or not path.parts
        ):
            raise ArchiveError("ZIP contains an unsafe path")
        canonical = str(path).casefold()
        if canonical in names:
            raise ArchiveError("ZIP contains duplicate paths")
        names.add(canonical)
        if entry.flag_bits & 1:
            raise ArchiveError("Encrypted ZIP files are not supported")
        if entry.file_size > settings.ZIP_MAX_FILE_BYTES:
            raise ArchiveError("ZIP entry exceeds the per-file quota")
        total += entry.file_size
        if total > settings.ZIP_MAX_EXTRACTED_BYTES:
            raise ArchiveError("ZIP exceeds the total extraction quota")
        if entry.file_size > max(entry.compress_size, 1) * settings.ZIP_MAX_COMPRESSION_RATIO:
            raise ArchiveError("ZIP compression ratio exceeds the quota")
    return entries


def extract_zip(
    archive: zipfile.ZipFile,
    destination: str,
    *,
    cancel_check: Callable[[], bool] | None = None,
) -> None:
    entries = validate_zip(archive)
    root = Path(destination).resolve()
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise ArchiveError("ZIP destination must be empty")
    useful = [
        entry
        for entry in entries
        if not entry.filename.startswith("__MACOSX/") and _entry_kind(entry) is not None
    ]
    # Stage writes so a corrupt archive, quota violation or cancellation leaves no partial tree.
    with tempfile.TemporaryDirectory(prefix=".extract-", dir=root.parent) as staging:
        stage = Path(staging)
        total = 0
        for entry in useful:
            if cancel_check and cancel_check():
                raise asyncio.CancelledError("ZIP extraction cancelled")
            path = PurePosixPath(entry.filename.replace("\\", "/"))
            target = stage.joinpath(*path.parts)
            if _entry_kind(entry) == "directory":
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            written = 0
            with archive.open(entry) as source, target.open("xb") as output:
                while chunk := source.read(64 * 1024):
                    if cancel_check and cancel_check():
                        raise asyncio.CancelledError("ZIP extraction cancelled")
                    written += len(chunk)
                    total += len(chunk)
                    if (
                        written > settings.ZIP_MAX_FILE_BYTES
                        or total > settings.ZIP_MAX_EXTRACTED_BYTES
                    ):
                        raise ArchiveError("ZIP extraction quota exceeded")
                    output.write(chunk)
        for child in stage.iterdir():
            os.replace(child, root / child.name)
