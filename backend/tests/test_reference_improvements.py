import asyncio
import logging
from dataclasses import replace
from unittest.mock import MagicMock

import pytest

from app.services.audit_engine.agents.assignments import assignment_tools
from app.services.audit_engine.agents.slicer import RiskWeightedSlicer
from app.services.audit_engine.blackboard import AuditBlackboard, AuditSlice
from app.services.audit_engine.intelligence import CodeIndex
from app.services.audit_engine.runtime import ContextManager
from app.services.audit_engine.sast.normalizer import make_signal
from app.services.audit_engine.tools import AuditToolContext
from app.services.llm.adapters import LiteLLMAdapter
from app.services.llm.types import LLMConfig, LLMMessage, LLMProvider, LLMRequest


def _signal(path="app.py", start=16, rule="department", cwe="CWE-89"):
    return make_signal("ast_grep", rule, path, start, start, "Review the binding", "warning", cwe)


def test_architect_proposal_is_split_to_slice_limits(tmp_path):
    paths = []
    signals = []
    for i in range(12):
        path = f"oversized/module_{i:02d}.py"
        paths.append(path)
        source = tmp_path / path
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_text(f"def handler_{i}(value):\n    return value\n")
        for j in range(3):
            signals.append(
                make_signal(
                    "semgrep",
                    f"rule-{i}-{j}",
                    path,
                    1 + j,
                    1 + j,
                    f"Signal {i}-{j}",
                    "high",
                )
            )

    proposal = AuditSlice(
        slice_id="architect-oversized",
        slice_type="entrypoint_module",
        title="Oversized proposal",
        priority="P0",
        target_files=paths,
        signal_ids=[signal.signal_id for signal in signals],
        entry_points=[
            *(f"{path}:1 handler_{i}" for i, path in enumerate(paths)),
            "Shared trust boundary",
        ],
    )

    with CodeIndex(tmp_path) as index:
        index.build()
        slices = RiskWeightedSlicer().plan(index, signals, [proposal])

    assert len(slices) == 2
    assert len({item.slice_id for item in slices}) == 2
    assert all(len(item.target_files) <= 10 for item in slices)
    assert all(len(item.signal_ids) <= 30 for item in slices)
    assert sorted(path for item in slices for path in item.target_files) == sorted(paths)
    assert sorted(sid for item in slices for sid in item.signal_ids) == sorted(
        signal.signal_id for signal in signals
    )
    assert [item.title for item in slices] == [
        "Oversized proposal (part 1/2)",
        "Oversized proposal (part 2/2)",
    ]
    assert all("Shared trust boundary" in item.entry_points for item in slices)
    assert any(hint.startswith(paths[0] + ":") for hint in slices[0].entry_points)
    assert not any(hint.startswith(paths[-1] + ":") for hint in slices[0].entry_points)
    assert any(hint.startswith(paths[-1] + ":") for hint in slices[1].entry_points)
    assert not any(hint.startswith(paths[0] + ":") for hint in slices[1].entry_points)


async def test_complete_slice_default_triage_status_bulk_triages_only_assigned_pending(tmp_path):
    ctx = AuditToolContext(
        task_id="bulk-triage",
        agent_id="hunter-1",
        role="hunter",
        project_root=tmp_path,
        intelligence=MagicMock(),
        blackboard=AuditBlackboard("bulk-triage", tmp_path),
        hard_gate=MagicMock(),
    )
    assigned = [_signal(start=20 + i, rule=f"bulk-{i}") for i in range(3)]
    outside = _signal(path="other.py", start=99, rule="outside")
    for item in [*assigned, outside]:
        await ctx.blackboard.add_signal(item)
    slice_ = AuditSlice(
        slice_id="slice-bulk",
        slice_type="entrypoint_module",
        priority="P1",
        title="Bulk review",
        target_files=["app.py"],
        signal_ids=[item.signal_id for item in assigned],
        assigned_agent_id=ctx.agent_id,
    )
    await ctx.blackboard.add_slice(slice_)
    registry = {
        tool.name: tool
        for tool in assignment_tools(
            ctx, slice_, [], False, ContextManager("review", "bulk-triage")
        )
    }
    finish = registry["complete_slice"]
    schema = finish.to_openai_schema()["function"]["parameters"]["properties"]
    assert set(schema["default_triage_status"]["enum"]) == {
        "false_positive",
        "duplicate",
        "skipped",
    }

    result = await finish.run(
        {
            "slice_id": slice_.slice_id,
            "summary": "Reviewed every assigned signal.",
            "default_triage_status": "false_positive",
            "triaged_signals": [{"signal_id": assigned[0].signal_id, "triage_status": "confirmed"}],
        }
    )

    assert not result.is_error, result.content
    assert result.terminal
    snapshot = await ctx.blackboard.to_snapshot()
    assert snapshot["signals"][assigned[0].signal_id]["triage_status"] == "confirmed"
    for item in assigned[1:]:
        assert snapshot["signals"][item.signal_id]["triage_status"] == "false_positive"
    assert snapshot["signals"][outside.signal_id]["triage_status"] == "pending"


@pytest.mark.parametrize(
    ("stage", "expected_stage", "expected_text"),
    [
        ("first", "first_token", "before first token (0.02s)"),
        ("gap", "stream", "between chunks (0.05s)"),
    ],
)
async def test_stream_timeout_reports_stage_limit_and_progress(
    monkeypatch, caplog, stage, expected_stage, expected_text
):
    import litellm

    monkeypatch.setenv("LITELLM_LOCAL_MODEL_COST_MAP", "True")
    cfg = replace(
        LLMConfig(LLMProvider.OPENAI, "user-key", "test-model"),
        llm_first_token_timeout=0.02,
        llm_stream_timeout=0.05,
    )
    adapter = LiteLLMAdapter(cfg)

    async def stream():
        yield {"choices": [{"delta": {"content": "partial"}, "finish_reason": None}]}
        await asyncio.Event().wait()

    async def complete(**kwargs):
        if stage == "first":
            await asyncio.Event().wait()
        return stream()

    monkeypatch.setattr(litellm, "acompletion", complete)
    monkeypatch.setattr(adapter, "_request_client", lambda: None)

    with caplog.at_level(logging.WARNING, logger="app.services.llm.adapters.litellm_adapter"):
        events = [
            event
            async for event in adapter.stream_complete(LLMRequest([LLMMessage("user", "hello")]))
        ]

    error = events[-1]
    assert error["type"] == "error" and error["error_type"] == "timeout"
    assert error["timeout_stage"] == expected_stage
    assert expected_text in error["error"]
    if stage == "first":
        assert error["accumulated"] == ""
        assert "首个 Token" in error["user_message"] and "0.02s" in error["user_message"]
    else:
        assert error["accumulated"] == "partial"
        assert "流式输出间隔" in error["user_message"] and "0.05s" in error["user_message"]
    assert f"Model stream timed out in {expected_stage} stage" in caplog.text
    assert f"model={cfg.model}" in caplog.text
