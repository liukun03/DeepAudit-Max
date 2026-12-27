"""Unified log center: recording helpers, route naming and request middleware."""

from __future__ import annotations

import json
import logging
import time
import traceback
from typing import Any

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings
from app.db.session import AsyncSessionLocal
from app.models.log_entry import LogEntry
from app.models.user import User

logger = logging.getLogger(__name__)

_MAX_DETAIL_CHARS = 8000
_MAX_ERROR_CHARS = 2000
_DISABLE_WRITES_SECONDS = 30.0
_write_disabled_until = 0.0
_model_calls_enabled = False

_SECRET_FIELD_MARKERS = (
    "key",
    "secret",
    "token",
    "password",
    "authorization",
    "header",
)


def reset_log_write_breaker() -> None:
    """Reset the post-failure write breaker (used by tests and diagnostics)."""
    global _write_disabled_until
    _write_disabled_until = 0.0


def set_runtime_model_calls_enabled(enabled: bool) -> None:
    global _model_calls_enabled
    _model_calls_enabled = bool(enabled)


def is_model_calls_enabled() -> bool:
    return _model_calls_enabled


_MODULE_NAMES = {
    "agent-tasks": "agent_tasks",
    "ssh-keys": "ssh_keys",
}

# (method, route path relative to API_V1_STR) -> stable action code translated by the UI.
_ROUTE_ACTIONS: dict[tuple[str, str], str] = {
    ("POST", "/users"): "user.create",
    ("PUT", "/users/me"): "user.update_me",
    ("PUT", "/users/{user_id}"): "user.update",
    ("DELETE", "/users/{user_id}"): "user.delete",
    ("POST", "/users/{user_id}/toggle-status"): "user.toggle_status",
    ("POST", "/users/{user_id}/approve"): "user.approve",
    ("POST", "/projects"): "project.create",
    ("PUT", "/projects/{id}"): "project.update",
    ("DELETE", "/projects/{id}"): "project.delete",
    ("POST", "/projects/{id}/restore"): "project.restore",
    ("DELETE", "/projects/{id}/permanent"): "project.delete_permanent",
    ("POST", "/projects/{id}/zip"): "project.upload_zip",
    ("DELETE", "/projects/{id}/zip"): "project.delete_zip",
    ("POST", "/projects/{project_id}/members"): "member.add",
    ("PUT", "/projects/{project_id}/members/{member_id}"): "member.update",
    ("DELETE", "/projects/{project_id}/members/{member_id}"): "member.remove",
    ("PUT", "/config/system-settings"): "config.update_system_settings",
    ("PUT", "/config/me"): "config.update_user_settings",
    ("DELETE", "/config/me"): "config.reset_user_settings",
    ("POST", "/config/llm-configs"): "config.create_llm_profile",
    ("PUT", "/config/llm-configs/{profile_id}"): "config.update_llm_profile",
    ("DELETE", "/config/llm-configs/{profile_id}"): "config.delete_llm_profile",
    ("POST", "/config/test-llm"): "config.test_llm",
    ("POST", "/database/import"): "database.import",
    ("DELETE", "/database/clear"): "database.clear",
    ("POST", "/prompts"): "prompt.create",
    ("PUT", "/prompts/{template_id}"): "prompt.update",
    ("DELETE", "/prompts/{template_id}"): "prompt.delete",
    ("POST", "/prompts/test"): "prompt.test",
    ("POST", "/prompts/{template_id}/set-default"): "prompt.set_default",
    ("POST", "/rules"): "rule_set.create",
    ("PUT", "/rules/{rule_set_id}"): "rule_set.update",
    ("DELETE", "/rules/{rule_set_id}"): "rule_set.delete",
    ("POST", "/rules/import"): "rule_set.import",
    ("POST", "/rules/{rule_set_id}/rules"): "rule.create",
    ("PUT", "/rules/{rule_set_id}/rules/{rule_id}"): "rule.update",
    ("DELETE", "/rules/{rule_set_id}/rules/{rule_id}"): "rule.delete",
    ("PUT", "/rules/{rule_set_id}/rules/{rule_id}/toggle"): "rule.toggle",
    ("PATCH", "/agent-tasks/{task_id}/findings/{finding_id}"): "finding.update",
    ("POST", "/agent-tasks/{task_id}/findings/{finding_id}/translate"): "finding.translate",
    ("POST", "/agent-tasks"): "task.create",
    ("POST", "/agent-tasks/{task_id}/start"): "task.start",
    ("POST", "/agent-tasks/{task_id}/resume"): "task.resume",
    ("POST", "/agent-tasks/{task_id}/cancel"): "task.cancel",
    ("DELETE", "/agent-tasks/{task_id}"): "task.delete",
    ("POST", "/scan/instant"): "instant_analysis.create",
    ("POST", "/scan/instant/history/{analysis_id}/cancel"): "instant_analysis.cancel",
    ("DELETE", "/scan/instant/history/{analysis_id}"): "instant_analysis.delete",
    ("DELETE", "/scan/instant/history"): "instant_analysis.clear_history",
    ("POST", "/ssh-keys/generate"): "ssh_key.generate",
    ("DELETE", "/ssh-keys"): "ssh_key.delete",
    ("POST", "/ssh-keys/test"): "ssh_key.test",
    ("DELETE", "/ssh-keys/known-hosts"): "ssh_key.clear_known_hosts",
    ("POST", "/admin/runtime/containers/{container_id}/start"): "runtime.container_start",
    ("POST", "/admin/runtime/containers/{container_id}/stop"): "runtime.container_stop",
    ("POST", "/admin/runtime/containers/{container_id}/restart"): "runtime.container_restart",
}

_PARAM_RESOURCE_TYPES = {
    "task_id": "task",
    "finding_id": "finding",
    "rule_set_id": "rule_set",
    "rule_id": "rule",
    "template_id": "template",
    "user_id": "user",
    "project_id": "project",
    "member_id": "member",
    "analysis_id": "analysis",
    "container_id": "container",
}

_SKIP_LOG_PATHS = ("/api/v1/logs", "/health", "/docs", "/openapi.json", "/redoc")
_SKIP_MUTATION_PATHS = {
    "/api/v1/auth/login",
    "/api/v1/auth/register",
    "/api/v1/config/llm-models",
}


def display_username(user: Any | None) -> str | None:
    if user is None:
        return None
    for attribute in ("username", "email", "full_name", "id"):
        value = getattr(user, attribute, None)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _clean(value: Any, limit: int) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    return text[:limit]


def request_ip(request: Request | None) -> str | None:
    if request is None:
        return None
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",", 1)[0].strip()
        if first:
            return _clean(first, 64)
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return _clean(real_ip, 64)
    client = getattr(request, "client", None)
    return _clean(getattr(client, "host", None), 64) if client is not None else None


def request_user_agent(request: Request | None) -> str | None:
    if request is None:
        return None
    return _clean(request.headers.get("user-agent"), 500)


def _strip_api_prefix(path: str) -> str:
    prefix = settings.API_V1_STR.rstrip("/")
    if path.startswith(prefix):
        path = path[len(prefix) :]
    path = "/" + path.lstrip("/")
    if len(path) > 1:
        path = path.rstrip("/")
    return path


def module_for_path(path: str | None) -> str | None:
    if not path:
        return None
    stripped = _strip_api_prefix(path)
    segments = [part for part in stripped.split("/") if part]
    if not segments:
        return None
    first = segments[0]
    if first == "admin" and len(segments) > 1:
        return _MODULE_NAMES.get(segments[1], segments[1])
    return _MODULE_NAMES.get(first, first)


def action_for_route(method: str, route_template: str | None) -> str:
    method = method.upper()
    if route_template:
        key = (method, _strip_api_prefix(route_template))
        mapped = _ROUTE_ACTIONS.get(key)
        if mapped:
            return mapped
    return f"api.{method.lower()}"


def resource_for_route(
    route_template: str | None, path: str | None
) -> tuple[str | None, str | None]:
    if not route_template or not path:
        return None, None
    template_parts = _strip_api_prefix(route_template).strip("/").split("/")
    path_parts = _strip_api_prefix(path).strip("/").split("/")
    if len(template_parts) != len(path_parts):
        return None, None
    resource_type: str | None = None
    resource_id: str | None = None
    for template_part, actual_part in zip(template_parts, path_parts, strict=False):
        if not (template_part.startswith("{") and template_part.endswith("}")):
            continue
        param = template_part[1:-1]
        resource_type = _PARAM_RESOURCE_TYPES.get(param)
        if resource_type is None and param == "id":
            module = module_for_path(path) or ""
            resource_type = module[:-1] if module.endswith("s") else module or None
        resource_id = _clean(actual_part, 160)
    return resource_type, resource_id


async def _write_entry(session: AsyncSession, entry: LogEntry, *, commit: bool = True) -> None:
    session.add(entry)
    if commit:
        await session.commit()
    else:
        await session.flush()


async def record_log(
    *,
    category: str,
    action: str,
    level: str = "info",
    success: bool = True,
    user: Any | None = None,
    user_id: str | None = None,
    username: str | None = None,
    module: str | None = None,
    resource_type: str | None = None,
    resource_id: str | None = None,
    status_code: int | None = None,
    method: str | None = None,
    path: str | None = None,
    ip_address: str | None = None,
    duration_ms: int | None = None,
    detail: Any = None,
    request: Request | None = None,
    db: AsyncSession | None = None,
    session_factory: Any | None = None,
    commit: bool = True,
) -> None:
    """Persist one log entry. Logging must never break the caller's request."""
    global _write_disabled_until
    if db is None and session_factory is None and time.monotonic() < _write_disabled_until:
        return
    try:
        if request is not None:
            method = method or request.method.upper()
            path = path or request.url.path
            ip_address = ip_address or request_ip(request)
        resolved_user_id = user_id or getattr(user, "id", None)
        resolved_username = username or display_username(user)

        resolved_module = module or module_for_path(path)
        payload: dict[str, Any] = {
            "category": category,
            "level": level,
            "success": bool(success),
            "user_id": _clean(resolved_user_id, 36),
            "username": _clean(resolved_username, 150),
            "module": _clean(resolved_module, 64),
            "action": _clean(action, 160) or "unknown",
            "resource_type": _clean(resource_type, 64),
            "resource_id": _clean(resource_id, 160),
            "status_code": status_code if isinstance(status_code, int) else None,
            "method": _clean(method, 10),
            "path": _clean(path, 500),
            "ip_address": _clean(ip_address, 64),
            "user_agent": request_user_agent(request),
            "duration_ms": duration_ms if isinstance(duration_ms, int) else None,
        }
        if detail is not None:
            try:
                encoded = json.dumps(detail, ensure_ascii=False, default=str)
            except Exception:
                encoded = json.dumps({"value": str(detail)}, ensure_ascii=False)
            payload["detail"] = encoded[:_MAX_DETAIL_CHARS]

        if db is not None:
            if payload["username"] is None and payload["user_id"]:
                payload["username"] = await _lookup_username(db, payload["user_id"])
            await _write_entry(db, LogEntry(**payload), commit=commit)
        else:
            factory = session_factory or AsyncSessionLocal
            async with factory() as session:
                if payload["username"] is None and payload["user_id"]:
                    payload["username"] = await _lookup_username(session, payload["user_id"])
                await _write_entry(session, LogEntry(**payload), commit=commit)
    except Exception:
        if db is None:
            _write_disabled_until = time.monotonic() + _DISABLE_WRITES_SECONDS
        logger.warning("Could not persist log center entry %s", action, exc_info=True)
        if db is not None:
            try:
                await db.rollback()
            except Exception:
                pass


async def _lookup_username(db: AsyncSession, user_id: str) -> str | None:
    user = await db.get(User, user_id)
    return _clean(display_username(user), 150)


async def record_task_log(
    *,
    task: Any,
    action: str,
    level: str = "info",
    success: bool = True,
    extra: dict[str, Any] | None = None,
    session_factory: Any | None = None,
    db: AsyncSession | None = None,
) -> None:
    """Record one task lifecycle event for an AgentTask/file-scan task."""
    detail = {
        "task_name": getattr(task, "name", None),
        "analysis_mode": getattr(task, "analysis_mode", None),
        "status": getattr(task, "status", None),
        **(extra or {}),
    }
    await record_log(
        category="task",
        action=action,
        level=level,
        success=success,
        user_id=getattr(task, "created_by", None),
        module="agent_tasks",
        resource_type="task",
        resource_id=getattr(task, "id", None),
        method=None,
        path=None,
        detail=detail,
        session_factory=session_factory,
        db=db,
    )


def _mask_value(value: Any) -> Any:
    if isinstance(value, str):
        if len(value) > 12:
            return "***"
        return "***" if value else ""
    if isinstance(value, (dict, list)):
        return "***"
    return value


def _is_secret_key(key: Any) -> bool:
    lowered = str(key).lower()
    return any(marker in lowered for marker in _SECRET_FIELD_MARKERS)


def _mask_secrets(data: dict[str, Any]) -> dict[str, Any]:
    masked: dict[str, Any] = {}
    for key, value in data.items():
        masked[key] = _mask_value(value) if _is_secret_key(key) else value
    return masked


def config_diff(before: dict[str, Any] | None, after: dict[str, Any]) -> dict[str, Any]:
    """Return changed fields with masked before/after values for config audit logs."""
    previous = before if isinstance(before, dict) else {}
    changes: dict[str, Any] = {}
    for key in sorted(set(previous) | set(after)):
        old_raw = previous.get(key)
        new_raw = after.get(key)
        if _is_secret_key(key):
            if old_raw != new_raw:
                changes[key] = {"before": _mask_value(old_raw), "after": _mask_value(new_raw)}
            continue
        if old_raw != new_raw:
            changes[key] = {"before": old_raw, "after": new_raw}
    return changes


def _scrub_keys(data: dict[str, Any]) -> dict[str, Any]:
    return _mask_secrets(data)


def set_request_log_detail(request: Request | None, detail: Any) -> None:
    """Attach extra detail for the middleware entry of the current request."""
    if request is None:
        return
    try:
        request.state.log_detail = detail
    except Exception:
        pass


async def record_model_call_log(
    *,
    action: str,
    level: str = "info",
    success: bool = True,
    provider: str | None = None,
    model: str | None = None,
    purpose: str | None = None,
    stream: bool = False,
    duration_ms: int | None = None,
    usage: dict[str, Any] | None = None,
    finish_reason: str | None = None,
    error: str | None = None,
    log_context: dict[str, Any] | None = None,
) -> None:
    """Record model invocation logs; skipped entirely unless enabled in system settings."""
    if not _model_calls_enabled:
        return
    context = dict(log_context or {})
    task_id = context.get("task_id")
    user_id = context.get("user_id")
    resource_type = "task" if task_id else "analysis" if context.get("analysis_id") else "model"
    resource_id = task_id or context.get("analysis_id") or model
    detail: dict[str, Any] = {
        "provider": provider,
        "model": model,
        "purpose": purpose or context.get("purpose"),
        "stream": bool(stream),
        "finish_reason": finish_reason,
        "usage": usage,
    }
    if error:
        detail["error"] = _clean(error, _MAX_ERROR_CHARS)
    await record_log(
        category="model",
        action=action,
        level=level,
        success=success,
        user_id=user_id,
        module="model",
        resource_type=resource_type,
        resource_id=resource_id,
        duration_ms=duration_ms,
        detail=detail,
    )


async def record_sandbox_log(
    *,
    task_id: str | None,
    action: str,
    level: str = "info",
    success: bool = True,
    user_id: str | None = None,
    profile: str | None = None,
    image: str | None = None,
    duration_ms: int | None = None,
    error: str | None = None,
    extra: dict[str, Any] | None = None,
    session_factory: Any | None = None,
) -> None:
    detail: dict[str, Any] = {
        "profile": profile,
        "image": image,
        **(extra or {}),
    }
    if error:
        detail["error"] = _clean(error, _MAX_ERROR_CHARS)
    await record_log(
        category="sandbox",
        action=action,
        level=level,
        success=success,
        user_id=user_id,
        module="sandbox",
        resource_type="task" if task_id else None,
        resource_id=task_id,
        duration_ms=duration_ms,
        detail=detail,
        session_factory=session_factory,
    )


class LogCenterMiddleware(BaseHTTPMiddleware):
    """Record mutating API calls and server errors into the log center."""

    async def dispatch(self, request: Request, call_next):
        method = request.method.upper()
        path = request.url.path
        normalized_path = path.rstrip("/") or "/"
        should_log = (
            method not in {"GET", "HEAD", "OPTIONS"}
            and not normalized_path.startswith(_SKIP_LOG_PATHS)
            and normalized_path not in _SKIP_MUTATION_PATHS
        )
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception as exc:
            await record_log(
                category="system",
                action="system.unhandled_exception",
                level="error",
                success=False,
                module=module_for_path(path),
                method=method,
                path=path,
                status_code=500,
                duration_ms=int((time.perf_counter() - started) * 1000),
                detail={
                    "error_type": type(exc).__name__,
                    "error": _clean(str(exc), _MAX_ERROR_CHARS),
                    "traceback": traceback.format_exc(limit=12)[:3000],
                },
                request=request,
            )
            raise

        if not should_log:
            return response

        status_code = response.status_code
        route = request.scope.get("route")
        route_template = getattr(route, "path", None) if route is not None else None
        action = action_for_route(method, route_template)
        resource_type, resource_id = resource_for_route(route_template, path)
        user = getattr(request.state, "user", None)

        if status_code >= 500:
            category, level = "system", "error"
        elif status_code in {401, 403, 429}:
            category, level = "security", "warning"
        else:
            category, level = "operation", "info" if status_code < 400 else "warning"

        detail: dict[str, Any] | None = None
        if not route_template or action.startswith("api."):
            detail = {
                "route": _strip_api_prefix(route_template) if route_template else normalized_path
            }
        extra_detail = getattr(request.state, "log_detail", None)
        if isinstance(extra_detail, dict):
            detail = {**(detail or {}), **extra_detail}
        elif extra_detail is not None:
            detail = {**(detail or {}), "extra": extra_detail}

        await record_log(
            category=category,
            action=action,
            level=level,
            success=status_code < 400,
            user=user,
            module=module_for_path(path),
            resource_type=resource_type,
            resource_id=resource_id,
            status_code=status_code,
            method=method,
            path=path,
            duration_ms=int((time.perf_counter() - started) * 1000),
            detail=detail,
            request=request,
        )
        return response


def build_export_rows(entries: list[LogEntry]) -> list[list[str]]:
    """Serialize entries for CSV export (header first)."""
    rows = [
        [
            "created_at",
            "category",
            "level",
            "success",
            "user_id",
            "username",
            "module",
            "action",
            "resource_type",
            "resource_id",
            "status_code",
            "method",
            "path",
            "ip_address",
            "duration_ms",
            "detail",
        ]
    ]
    for entry in entries:
        created = entry.created_at
        rows.append(
            [
                created.isoformat() if created is not None else "",
                entry.category or "",
                entry.level or "",
                "true" if entry.success else "false",
                entry.user_id or "",
                entry.username or "",
                entry.module or "",
                entry.action or "",
                entry.resource_type or "",
                entry.resource_id or "",
                str(entry.status_code) if entry.status_code is not None else "",
                entry.method or "",
                entry.path or "",
                entry.ip_address or "",
                str(entry.duration_ms) if entry.duration_ms is not None else "",
                entry.detail or "",
            ]
        )
    return rows
