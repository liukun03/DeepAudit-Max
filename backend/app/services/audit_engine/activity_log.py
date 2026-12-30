"""Streaming activity-log queries and JSON/Markdown rendering."""

from __future__ import annotations

import json
import re
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any, Literal

from app.models.agent_task import AgentEvent, AgentTask, AgentTreeNode
from app.utils.redaction import redact_log_value
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

_EVENT_EXPORT_BATCH_SIZE = 250


def _activity_log_query(task_id: str, agent_id: str | None):
    def recorded(key: str):
        return func.coalesce(
            func.nullif(AgentEvent.payload[key].as_string(), ""),
            func.nullif(AgentEvent.event_metadata[key].as_string(), ""),
        )

    stored_id = func.coalesce(func.nullif(AgentEvent.agent_id, ""), recorded("agent_id"))
    stored_name = func.coalesce(recorded("agent_name"), recorded("agent"))
    actor = func.coalesce(stored_id, stored_name)
    # LiveTrace maps a legacy name to a tree ID only if that name identifies one agent.
    unique_names = (
        select(AgentTreeNode.agent_name, func.min(AgentTreeNode.agent_id).label("agent_id"))
        .where(AgentTreeNode.task_id == task_id)
        .group_by(AgentTreeNode.agent_name)
        .having(func.count() == 1)
        .subquery()
    )
    resolved_id = func.coalesce(AgentTreeNode.agent_id, unique_names.c.agent_id, stored_id)
    query = (
        select(
            AgentEvent.sequence,
            AgentEvent.created_at.label("timestamp"),
            AgentEvent.event_type,
            AgentEvent.phase,
            resolved_id.label("agent_id"),
            func.coalesce(stored_name, AgentTreeNode.agent_name, unique_names.c.agent_name).label(
                "agent_name"
            ),
            AgentEvent.message,
            AgentEvent.tool_name,
            AgentEvent.tool_input,
            AgentEvent.tool_output,
            AgentEvent.tool_duration_ms,
            AgentEvent.tokens_used,
            AgentEvent.event_metadata.label("metadata"),
        )
        .select_from(AgentEvent)
        .outerjoin(
            AgentTreeNode, and_(AgentTreeNode.task_id == task_id, AgentTreeNode.agent_id == actor)
        )
        .outerjoin(unique_names, unique_names.c.agent_name == actor)
        .where(AgentEvent.task_id == task_id)
    )
    if agent_id is not None:
        query = query.where(func.coalesce(resolved_id, stored_name) == agent_id)
    # The count and cursor see the same rows even when a running audit appends events.
    total = query.with_only_columns(func.count()).correlate(None).scalar_subquery()
    return query.add_columns(total.label("total_events")).order_by(
        AgentEvent.sequence.asc(), AgentEvent.id.asc()
    )


def _backticks(text: str, minimum: int) -> str:
    longest = max((len(match[0]) for match in re.finditer(r"`+", text)), default=0)
    return "`" * max(minimum, longest + 1)


def _log_inline(value: Any) -> str:
    if value is None or value == "":
        return "—"
    text = " ".join(str(value).splitlines())
    fence = _backticks(text, 1)
    pad = " " if text.startswith("`") or text.endswith("`") else ""
    return f"{fence}{pad}{text}{pad}{fence}"


def _markdown_log_event(event: dict[str, Any]) -> str:
    agent = _log_inline(event["agent_name"] or event["agent_id"])
    if event["agent_id"] and event["agent_name"] and event["agent_name"] != event["agent_id"]:
        agent += f" ({_log_inline(event['agent_id'])})"
    lines = [
        f"\n## Event #{event['sequence']} — {_log_inline(event['event_type'])}\n",
        f"- Timestamp: {_log_inline(event['timestamp'])}",
        f"- Phase: {_log_inline(event['phase'])}",
        f"- Agent: {agent}",
    ]
    if event["tool_name"] is not None:
        lines.append(f"- Tool: {_log_inline(event['tool_name'])}")
    if event["tool_duration_ms"] is not None:
        lines.append(f"- Duration: {event['tool_duration_ms']} ms")
    if event["tokens_used"] is not None:
        lines.append(f"- Tokens used: {event['tokens_used']}")
    for field, label in (
        ("message", "Message"),
        ("tool_input", "Tool input"),
        ("tool_output", "Tool output"),
        ("metadata", "Metadata"),
    ):
        value = event[field]
        if value is not None:
            is_text = isinstance(value, str)
            content = value if is_text else json.dumps(value, ensure_ascii=False, indent=2)
            fence = _backticks(content, 3)
            lines.extend(
                ["", f"**{label}**", "", fence + ("text" if is_text else "json"), content, fence]
            )
    return "\n".join(lines) + "\n"


async def stream_activity_log(
    db: AsyncSession,
    task: AgentTask,
    format: Literal["json", "markdown"],
    agent_id: str | None,
    *,
    batch_size: int | None = None,
) -> AsyncIterator[str]:
    query = _activity_log_query(task.id, agent_id).execution_options(
        yield_per=batch_size or _EVENT_EXPORT_BATCH_SIZE
    )
    rows = (await db.stream(query)).mappings()
    try:
        row = await anext(rows, None)
        metadata = redact_log_value(
            {
                "task_id": task.id,
                "task_status": task.status,
                "exported_at": datetime.now(UTC).isoformat(),
                "filter_agent_id": agent_id,
                "total_events": row["total_events"] if row else 0,
            }
        )
        if format == "json":
            yield '{"metadata": ' + json.dumps(metadata, ensure_ascii=False) + ', "events": ['
        else:
            yield (
                "# DEEPAUDIT Activity Log\n\n"
                f"- Task ID: {_log_inline(metadata['task_id'])}\n"
                f"- Status: {_log_inline(metadata['task_status'])}\n"
                f"- Exported at: {_log_inline(metadata['exported_at'])}\n"
                f"- Agent filter: {_log_inline(metadata['filter_agent_id']) if agent_id is not None else 'All agents'}\n"
                f"- Total events: {metadata['total_events']}\n"
            )
        separator = "\n"
        while row is not None:
            event = dict(row)
            del event["total_events"]
            timestamp = event["timestamp"]
            if timestamp is not None:
                event["timestamp"] = (
                    timestamp if timestamp.tzinfo else timestamp.replace(tzinfo=UTC)
                ).isoformat()
            event = redact_log_value(event)
            if format == "json":
                yield separator + json.dumps(event, ensure_ascii=False)
                separator = ",\n"
            else:
                yield _markdown_log_event(event)
            row = await anext(rows, None)
        if format == "json":
            yield "\n]}\n"
    finally:
        await rows.close()
