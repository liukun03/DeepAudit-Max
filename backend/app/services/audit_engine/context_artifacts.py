"""Externalize large context artifacts out of checkpoint JSON documents."""

from __future__ import annotations

import hashlib
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.agent_task import AgentContextArtifact

logger = logging.getLogger(__name__)

_ARTIFACT_MARKER = "$artifact"


def _is_context_snapshot(value: Any) -> bool:
    return (
        isinstance(value, dict)
        and isinstance(value.get("messages"), list)
        and isinstance(value.get("artifacts"), dict)
    )


def _iter_context_snapshots(value: Any):
    if _is_context_snapshot(value):
        yield value
    if isinstance(value, dict):
        for child in value.values():
            yield from _iter_context_snapshots(child)
    elif isinstance(value, list):
        for child in value:
            yield from _iter_context_snapshots(child)


async def externalize_context_artifacts(db: AsyncSession, task_id: str, state: Any) -> int:
    """Replace inline artifact text with compact content-addressed references."""
    pending: dict[str, str] = {}
    for snapshot in _iter_context_snapshots(state):
        artifacts = snapshot.get("artifacts")
        for handle, content in list(artifacts.items()):
            if isinstance(content, str):
                content_hash = hashlib.sha256(content.encode("utf-8")).hexdigest()
                pending[content_hash] = content
                artifacts[handle] = {_ARTIFACT_MARKER: content_hash}
    if not pending:
        return 0
    for content_hash, content in pending.items():
        artifact_id = f"{task_id}:{content_hash}"
        if await db.get(AgentContextArtifact, artifact_id) is None:
            db.add(
                AgentContextArtifact(
                    id=artifact_id,
                    task_id=task_id,
                    content_hash=content_hash,
                    content=content,
                )
            )
    return len(pending)


async def rehydrate_context_artifacts(db: AsyncSession, task_id: str, state: Any) -> Any:
    """Replace content-addressed markers with their stored artifact text in-place."""
    needed: set[str] = set()
    for snapshot in _iter_context_snapshots(state):
        for value in snapshot["artifacts"].values():
            if isinstance(value, dict) and isinstance(value.get(_ARTIFACT_MARKER), str):
                needed.add(value[_ARTIFACT_MARKER])
    if not needed:
        return state
    rows = (
        await db.scalars(
            select(AgentContextArtifact).where(
                AgentContextArtifact.task_id == task_id,
                AgentContextArtifact.content_hash.in_(sorted(needed)),
            )
        )
    ).all()
    content_by_hash = {row.content_hash: row.content for row in rows}
    missing = needed - set(content_by_hash)
    if missing:
        logger.warning(
            "Checkpoint for task %s references %d missing context artifact(s)",
            task_id,
            len(missing),
        )
    for snapshot in _iter_context_snapshots(state):
        for handle, value in list(snapshot["artifacts"].items()):
            if isinstance(value, dict) and isinstance(value.get(_ARTIFACT_MARKER), str):
                content_hash = value[_ARTIFACT_MARKER]
                snapshot["artifacts"][handle] = content_by_hash.get(content_hash, "")
    return state
