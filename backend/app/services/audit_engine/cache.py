"""Project-scoped cross-task cache for deterministic baseline results.

Cache entries are keyed by project id, source fingerprint and every option that can
change the result (engine, rules version, image, scope). Entries are JSON files in a
private directory, written atomically with mode 0600, and expire after a TTL. A cache
reader/writer pair is injected into the pipeline config by the task worker so the
orchestrator itself stays storage agnostic.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import tempfile
from pathlib import Path
from time import time
from typing import Any

from app.core.config import settings

CACHE_VERSION = 2  # Bump when bundled deterministic scanner rule packs change.


def cache_root() -> Path:
    configured = (getattr(settings, "AUDIT_CACHE_PATH", "") or "").strip()
    return Path(configured) if configured else Path(tempfile.gettempdir()) / "deepaudit-audit-cache"


def cache_enabled() -> bool:
    return bool(getattr(settings, "AUDIT_CACHE_ENABLED", True))


def cache_ttl_seconds() -> int:
    hours = int(getattr(settings, "AUDIT_CACHE_TTL_HOURS", 168) or 0)
    return max(0, hours) * 3600


def build_cache_key(kind: str, **options: Any) -> str:
    payload = json.dumps(
        {"version": CACHE_VERSION, "kind": kind, **options},
        sort_keys=True,
        ensure_ascii=False,
        default=str,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _read_sync(path: Path) -> dict[str, Any] | None:
    try:
        with path.open("r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    expires_at = data.get("expires_at")
    if isinstance(expires_at, (int, float)) and expires_at < time():
        return None
    value = data.get("value")
    return value if isinstance(value, dict) else None


def _write_sync(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    payload = {"expires_at": time() + cache_ttl_seconds(), "value": value}
    with tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", dir=path.parent, delete=False
    ) as handle:
        temporary = Path(handle.name)
        try:
            json.dump(payload, handle, ensure_ascii=False)
            handle.flush()
            os.chmod(temporary, 0o600)
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


async def read_cache(key: str) -> dict[str, Any] | None:
    if not cache_enabled() or cache_ttl_seconds() <= 0:
        return None
    path = cache_root() / f"{key}.json"
    return await asyncio.to_thread(_read_sync, path)


async def write_cache(key: str, value: dict[str, Any]) -> None:
    if not cache_enabled() or cache_ttl_seconds() <= 0:
        return
    path = cache_root() / f"{key}.json"
    try:
        await asyncio.to_thread(_write_sync, path, value)
    except OSError:
        # Cache failures must never fail an audit task.
        return
