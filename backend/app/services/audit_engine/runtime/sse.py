"""Serialization of runtime events into SSE-compatible frames."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from .events import RuntimeEvent


def runtime_event_to_sse_dict(event: RuntimeEvent) -> dict[str, Any]:
    """Serialize a live RuntimeEvent into the exact JSON frame expected by frontend useAgentAuditState."""
    payload = dict(event.payload or {})
    artifact = payload.get("artifact") if isinstance(payload.get("artifact"), dict) else {}
    event_type = event.event_type
    message = event.message
    if event_type == "progress" and event.message in {
        "baseline",
        "architect",
        "hunting",
        "critic",
        "verification",
        "reporting",
    }:
        sse_type = "phase_start"
    elif event_type == "artifact_submitted":
        art = payload.get("artifact_type") or artifact.get("artifact_type") or ""
        if art == "candidate_finding":
            sse_type = "finding_new"
            message = payload.get("title") or artifact.get("title") or message
        elif art == "slice_complete":
            sse_type = "slice_complete"
            message = artifact.get("summary") or message
        elif art == "critic_review":
            verdict = payload.get("verdict") or artifact.get("verdict") or ""
            sse_type = "finding_rejected_fp" if verdict == "rejected_fp" else "finding_update"
            fid = payload.get("finding_id") or artifact.get("finding_id") or ""
            message = f"{verdict.upper()} · {fid}" if verdict else message
        elif art == "verification_record":
            sse_type = "finding_verified"
            tier = payload.get("verification_tier") or artifact.get("verification_tier") or ""
            status = payload.get("verification_status") or artifact.get("verification_status") or ""
            fid = payload.get("finding_id") or artifact.get("finding_id") or ""
            message = f"{status.upper()} ({tier}) · {fid}" if (status or tier) else message
        else:
            sse_type = event_type
    else:
        sse_type = event_type

    finding_id = payload.get("finding_id") or artifact.get("finding_id")
    return {
        "id": f"{event.task_id}-{event.sequence}",
        "task_id": event.task_id,
        "event_type": sse_type,
        "type": sse_type,
        "agent_id": event.agent_id,
        "agent_role": event.agent_role,
        "phase": event.phase,
        "message": message,
        "payload": payload,
        "tool_name": payload.get("tool_name") or payload.get("name"),
        "tool_input": payload.get("arguments") or payload.get("input"),
        "tool_output": payload.get("output") or payload.get("preview"),
        "tool_duration_ms": payload.get("duration_ms"),
        "finding_id": finding_id,
        "tokens_used": payload.get("tokens_used") or 0,
        "metadata": payload,
        "sequence": event.sequence,
        "timestamp": event.timestamp.isoformat()
        if event.timestamp
        else datetime.now(UTC).isoformat(),
    }
