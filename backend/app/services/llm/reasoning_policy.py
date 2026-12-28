"""Provider-aware policy for replaying historical assistant reasoning_content.

Reasoning traces are valuable while streaming a turn for display and monitoring, but
replaying them on every later request inflates prompt tokens and invalidates prefix
caches. Some DeepSeek thinking routes require the previous assistant reasoning_content
to be echoed back when tool calls are issued; other providers do not. ``auto`` applies
that provider rule, keeping only the most recent turns for routes that require it.
"""

from __future__ import annotations

from typing import Any, Literal

from .types import LLMProvider

ReasoningHistoryPolicy = Literal["auto", "keep", "drop", "recent"]

_VALID_POLICIES = {"auto", "keep", "drop", "recent"}
_ECHO_PROVIDERS = {LLMProvider.DEEPSEEK, LLMProvider.OPENROUTER, LLMProvider.SILICONFLOW,
                   LLMProvider.TOGETHER, LLMProvider.FIREWORKS, LLMProvider.OPENAI_COMPATIBLE,
                   LLMProvider.OLLAMA}


def requires_reasoning_echo(provider: LLMProvider | str, model: str | None) -> bool:
    """True for DeepSeek thinking routes that require reasoning_content on tool turns."""
    try:
        provider = LLMProvider(provider)
    except ValueError:
        provider = str(provider).lower()
    name = (model or "").lower()
    if provider == LLMProvider.DEEPSEEK:
        return True
    return "deepseek" in name and provider in _ECHO_PROVIDERS


def resolve_policy(policy: str | None) -> str:
    value = (policy or "auto").strip().lower()
    if value not in _VALID_POLICIES:
        raise ValueError(
            f"Unsupported reasoning_history_policy: {policy!r}; choose one of {sorted(_VALID_POLICIES)}"
        )
    return value


def apply_reasoning_history_policy(
    messages: list[dict[str, Any]],
    *,
    provider: LLMProvider | str,
    model: str | None,
    policy: str | None = "auto",
    recent_turns: int = 1,
) -> list[dict[str, Any]]:
    """Return a copy of messages with historical reasoning_content filtered."""
    resolved = resolve_policy(policy)
    if resolved == "auto":
        resolved = "recent" if requires_reasoning_echo(provider, model) else "drop"
    if resolved == "keep":
        return messages
    if recent_turns < 0:
        recent_turns = 0
    reasoning_indices = [
        index
        for index, message in enumerate(messages)
        if message.get("role") == "assistant" and message.get("reasoning_content")
    ]
    keep = set()
    if resolved == "recent" and recent_turns:
        keep = set(reasoning_indices[-recent_turns:])
    if len(keep) == len(reasoning_indices):
        return messages
    cleaned: list[dict[str, Any]] = []
    for index, message in enumerate(messages):
        if index in reasoning_indices and index not in keep:
            message = {key: value for key, value in message.items() if key != "reasoning_content"}
        cleaned.append(message)
    return cleaned


def keeps_reasoning_history(
    provider: LLMProvider | str, model: str | None, policy: str | None = "auto"
) -> bool:
    """Whether the model-facing history should retain any reasoning_content at all."""
    resolved = resolve_policy(policy)
    if resolved == "keep":
        return True
    if resolved == "recent":
        return True
    if resolved == "drop":
        return False
    return requires_reasoning_echo(provider, model)
