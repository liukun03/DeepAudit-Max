"""Focused coverage for the standard-engine optimization batch."""

import json

import pytest
from pydantic import BaseModel
from test_pipeline import FIXTURE, ScriptedLLM, plan, submit
from test_runtime import ScriptedService, call, config, turn

from app.services.audit_engine.agents.orchestrator import AuditOrchestrator
from app.services.audit_engine.agents.slicer import RiskWeightedSlicer
from app.services.audit_engine.blackboard import AuditSlice
from app.services.audit_engine.cache import (
    build_cache_key,
    cache_enabled,
    read_cache,
    write_cache,
)
from app.services.audit_engine.pipeline import AuditPipelineConfig
from app.services.audit_engine.runtime import (
    AgentRunner,
    BaseAuditTool,
    ContextManager,
    LLMGateway,
    TaskEventBus,
    ToolExecutionResult,
)
from app.services.audit_engine.tools.blackboard import SummaryInput
from app.services.audit_engine.tools.source import ReadCodeArgs
from app.services.audit_engine.tools.submissions import FindingInput
from app.services.llm.reasoning_policy import (
    apply_reasoning_history_policy,
    keeps_reasoning_history,
    requires_reasoning_echo,
    resolve_policy,
)
from app.services.llm.types import LLMConfig, LLMProvider


class LookupArgs(BaseModel):
    value: int = 1


class LookupTool(BaseAuditTool[LookupArgs]):
    name = "lookup"
    description = "Test lookup"
    args_model = LookupArgs

    async def execute(self, args):
        return ToolExecutionResult(content=f"v{args.value}")


def reasoning_text_turns():
    return [
        {
            "type": "done",
            "content": "",
            "finish_reason": "tool_calls",
            "tool_calls": [call("r1", "lookup")],
            "reasoning_content": "first",
        },
        {
            "type": "done",
            "content": "",
            "finish_reason": "tool_calls",
            "tool_calls": [call("r2", "lookup")],
            "reasoning_content": "second",
        },
        turn(text="done"),
    ]


def test_reasoning_policy_drops_for_plain_providers_and_keeps_recent_for_deepseek():
    history = [
        {"role": "system", "content": "sys"},
        {"role": "assistant", "content": "a1", "tool_calls": [], "reasoning_content": "r1"},
        {"role": "tool", "content": "t1"},
        {"role": "assistant", "content": "a2", "tool_calls": [], "reasoning_content": "r2"},
    ]
    dropped = apply_reasoning_history_policy(
        history, provider=LLMProvider.OPENAI, model="gpt-4", policy="auto"
    )
    assert all("reasoning_content" not in m for m in dropped)
    assert history[1]["reasoning_content"] == "r1"
    recent = apply_reasoning_history_policy(
        history,
        provider=LLMProvider.DEEPSEEK,
        model="deepseek-reasoner",
        policy="auto",
        recent_turns=1,
    )
    assert "reasoning_content" not in recent[1] and recent[3]["reasoning_content"] == "r2"
    assert apply_reasoning_history_policy(
        history, provider=LLMProvider.OPENAI, model="gpt-4", policy="keep"
    )[1]["reasoning_content"] == "r1"
    assert requires_reasoning_echo("deepseek", "deepseek-reasoner")
    assert requires_reasoning_echo("openrouter", "deepseek/deepseek-v4.1-flash")
    assert not requires_reasoning_echo("openai", "gpt-4")
    assert keeps_reasoning_history("deepseek", "deepseek-chat", "auto")
    assert not keeps_reasoning_history("claude", "claude-sonnet", "auto")
    with pytest.raises(ValueError):
        resolve_policy("unknown")
    assert (
        LLMConfig(LLMProvider.OPENAI, "k", "gpt-4", reasoning_history_policy="drop")
        .reasoning_history_policy
        == "drop"
    )
    with pytest.raises(ValueError):
        LLMConfig(LLMProvider.OPENAI, "k", "gpt-4", reasoning_history_policy="bad")


async def test_runner_stores_reasoning_only_per_provider_policy():
    openai = ScriptedService(*reasoning_text_turns())
    openai.config = LLMConfig(LLMProvider.OPENAI, "k", "gpt-4", max_tokens=128)
    await AgentRunner(config(), LLMGateway(openai), TaskEventBus("t"), [LookupTool()]).run("task")
    for messages, _ in openai.requests:
        assert all("reasoning_content" not in m for m in messages)

    deepseek = ScriptedService(*reasoning_text_turns())
    deepseek.config = LLMConfig(LLMProvider.DEEPSEEK, "k", "deepseek-reasoner", max_tokens=128)
    await AgentRunner(config(), LLMGateway(deepseek), TaskEventBus("t"), [LookupTool()]).run("task")
    third = deepseek.requests[2][0]
    assistants = [m for m in third if m["role"] == "assistant"]
    assert "reasoning_content" not in assistants[0]
    assert assistants[-1]["reasoning_content"] == "second"


def test_finding_input_exposes_only_hunter_fields_and_ignores_downstream():
    assert set(FindingInput.model_fields) == {
        "finding_id", "slice_id", "signal_id", "title", "vulnerability_type", "cwe_id",
        "severity", "file_path", "line_start", "line_end", "symbol_name", "summary",
        "evidence_chain", "attack_preconditions",
    }
    model = FindingInput.model_validate(
        {
            "finding_id": "f1",
            "title": "t",
            "vulnerability_type": "SQL injection",
            "severity": "high",
            "evidence_chain": [
                {
                    "step": 1, "role": "source", "file_path": "a.py",
                    "line_start": 1, "line_end": 1, "code_snippet": "x", "explanation": "e",
                }
            ],
            "critic_verdict": "accepted",
            "poc_output": "injected",
        }
    )
    assert model.finding_id == "f1"
    dumped = model.model_dump()
    assert "critic_verdict" not in dumped and "poc_output" not in dumped
    assert "author_agent_id" not in SummaryInput.model_fields
    assert SummaryInput.model_validate(
        {"symbol_key": "s", "file_path": "a.py", "signature": "s()", "author_agent_id": "x"}
    ).model_dump().get("author_agent_id") is None


def test_read_code_args_accepts_batch_and_rejects_mixed_modes():
    batch = ReadCodeArgs.model_validate(
        {
            "batch": [
                {"file_path": "a.py", "start_line": 1, "end_line": 3},
                {"file_path": "b.py", "mode": "symbol", "symbol_name": "f"},
            ]
        }
    )
    assert len(batch.batch) == 2
    assert ReadCodeArgs.model_validate({"file_path": "a.py"}).batch is None
    with pytest.raises(ValueError):
        ReadCodeArgs.model_validate({"file_path": "a.py", "batch": [{"file_path": "b.py"}]})
    with pytest.raises(ValueError):
        ReadCodeArgs.model_validate({"batch": [], "mode": "outline"})


async def test_parallel_tool_calls_flag_is_propagated_and_native_skipped():
    service = ScriptedService(turn(call("c1", "lookup")), turn(text="done"))
    await AgentRunner(config(), LLMGateway(service), TaskEventBus("t"), [LookupTool()]).run("a")
    assert service.requests[0][1].get("parallel_tool_calls") is True

    native = ScriptedService(turn(text="done"))
    native.config = LLMConfig(LLMProvider.BAIDU, "k", "ernie-4.5", max_tokens=128)
    await AgentRunner(config(), LLMGateway(native), TaskEventBus("t"), [LookupTool()]).run("a")
    assert "parallel_tool_calls" not in native.requests[0][1]


async def test_context_spills_exploration_earlier_and_compacts_assistant_history():
    context = ContextManager("sys", "task")
    await context.append_tool_result("read_code", "c1", "line\n" * 70)
    assert "read_artifact(artifact_id=" in context.messages[-1]["content"]
    large = "x" * 5000
    await context.append_tool_result("sandbox_exec", "c2", large)
    assert context.messages[-1]["content"] == large

    context = ContextManager("sys", "task", max_context_tokens=100, recent_turns=1)
    context.messages.append(
        {
            "role": "assistant",
            "content": "reasoning text " * 80,
            "reasoning_content": "hidden thought " * 80,
            "tool_calls": [],
        }
    )
    await context.append_tool_result("lookup", "c3", "recent\n" * 80)
    context.messages.append({"role": "assistant", "content": "latest", "tool_calls": []})
    await context.compact()
    compacted = context.messages[2]
    assert len(compacted["content"]) < 300
    assert len(compacted["reasoning_content"]) <= 240
    assert compacted["tool_calls"] == []


async def test_read_only_tool_results_coalesce_checkpoints():
    saves = []

    async def save(ckpt):
        saves.append(ckpt["state"]["tool_calls"])

    reads = [call(str(i), "lookup", json.dumps({"value": i})) for i in range(3)]
    service = ScriptedService(turn(*reads), turn(text="done"))
    runner = AgentRunner(
        config(), LLMGateway(service), TaskEventBus("t"), [LookupTool()], on_checkpoint=save
    )
    result = await runner.run("task")
    assert result.status == "completed"
    assert saves.count(0) == 1
    assert saves[-1] == 3
    assert len(saves) <= 5


async def test_stop_check_forces_terminal_tool_call():
    calls = []

    class SubmitTool(BaseAuditTool[LookupArgs]):
        name = "submit_artifact"
        description = "Submit"
        args_model = LookupArgs

        async def execute(self, args):
            calls.append(args.value)
            return ToolExecutionResult(content="submitted", terminal=True)

    service = ScriptedService(
        turn(call("c1", "lookup"), text=""),
        turn(call("s1", "submit_artifact"), text=""),
    )

    async def stop_check():
        return "All assigned findings already have submissions."

    runner = AgentRunner(
        config(require_terminal_tool=True),
        LLMGateway(service),
        TaskEventBus("t"),
        [LookupTool(), SubmitTool()],
        stop_check=stop_check,
    )
    result = await runner.run("task")
    assert result.status == "completed" and calls == [1]
    seen_second_request = service.requests[1]
    assert any(
        m["role"] == "user" and "All assigned findings already have submissions." in m["content"]
        for m in seen_second_request[0]
    )
    assert seen_second_request[1].get("tool_choice") == "required"


async def test_signal_packet_truncation_and_cache_roundtrip(tmp_path):
    from app.services.audit_engine.blackboard import AuditBlackboard

    orch = AuditOrchestrator(
        AuditPipelineConfig(project_root=FIXTURE, use_sandbox=False),
        ScriptedLLM(lambda *_: []),
    )
    orch.task_dir = tmp_path
    orch.board = AuditBlackboard("t", tmp_path)
    signal = {
        "signal_id": "s", "tool_name": "semgrep", "rule_id": "r", "cwe_id": "CWE-89",
        "severity": "high", "file_path": "a.py", "line_start": 1, "line_end": 2,
        "message": "m" * 1000, "snippet": "\n".join(f"line{i}" for i in range(50)),
        "triage_status": "pending",
    }
    summary = orch._signal_summary(signal)
    assert len(summary["message"]) == 281 and len(summary["snippet"]) <= 300
    assert summary["snippet"].count("\n") <= 2
    big = [dict(summary, signal_id=str(i)) for i in range(600)]
    packet = await orch._packet(big)
    assert isinstance(packet, dict) and packet["artifact_id"]
    assert await orch._packet([summary]) == [summary]

    key = build_cache_key("test", value=1)
    await write_cache(key, {"a": 1})
    assert cache_enabled() and await read_cache(key) == {"a": 1}
    assert await read_cache(build_cache_key("test", value=2)) is None


async def test_baseline_and_architect_cache_reuse(tmp_path):
    (tmp_path / "main.py").write_text("def handler():\n    return 1\n")
    cache = {}
    reads, writes = [], []

    async def reader(key):
        reads.append(key)
        return cache.get(key)

    async def writer(key, value):
        writes.append(key)
        cache[key] = json.loads(json.dumps(value))

    config = AuditPipelineConfig(
        project_root=tmp_path,
        use_sandbox=False,
        project_id="p1",
        source_fingerprint="fp1",
        cache_reader=reader,
        cache_writer=writer,
        streaming_critic=False,
    )
    calls = []

    async def script(system, task, turn, messages):
        from app.services.audit_engine.agents import prompts

        if system == prompts.ARCHITECT_SYSTEM_PROMPT:
            calls.append("architect")
            return [plan()]
        return [submit("slice_complete", slice_id=task["slice"]["slice_id"], summary="ok")]

    from app.services.audit_engine import run_standalone_audit

    first = await run_standalone_audit(config, ScriptedLLM(script))
    assert first.status == "completed"
    assert cache and "architect" in calls
    calls.clear()
    second = await run_standalone_audit(config, ScriptedLLM(script))
    assert second.status == "completed"
    assert second.repo_stats.get("architect_cache_hit") is True
    assert "architect" not in calls
    assert reads and writes


def test_finding_variants_expand_call_sites_from_references():
    snapshot = {
        "custom_rules": [],
        "signals": {},
        "slices": {},
        "findings": {
            "f1": {
                "finding_id": "f1", "hard_gate_passed": True, "critic_verdict": "accepted",
                "severity": "high", "symbol_name": "run_query", "file_path": "a.py",
            }
        },
    }
    initial = [
        AuditSlice(
            slice_id="s1", slice_type="entrypoint_module", title="Main", priority="P0",
            target_files=["a.py"],
        )
    ]
    variants = RiskWeightedSlicer().variants(
        snapshot, initial, references={"run_query": ["b.py", "c.py", "tests/test_b.py"]}
    )
    assert len(variants) == 1
    parent, item = variants[0]
    assert parent == "orchestrator" and item.slice_type == "variant_expansion"
    assert item.title == "Call sites like run_query"
    assert item.target_files == ["b.py", "c.py"]


async def test_preload_hints_add_bounded_outlines_to_hunter_task(tmp_path):
    (tmp_path / "main.py").write_text(
        "def handler(value):\n    return value\n\ndef helper():\n    return 1\n"
    )
    seen = []

    async def script(system, task, turn, messages):
        from app.services.audit_engine.agents import prompts

        if system == prompts.ARCHITECT_SYSTEM_PROMPT:
            return [plan()]
        seen.append(task)
        return [submit("slice_complete", slice_id=task["slice"]["slice_id"], summary="ok")]

    from app.services.audit_engine import run_standalone_audit

    result = await run_standalone_audit(
        AuditPipelineConfig(project_root=tmp_path, use_sandbox=False), ScriptedLLM(script)
    )
    assert result.status == "completed"
    assert seen and seen[0]["code_hints"]["outlines"]["main.py"]
    assert "signal_priority" in seen[0]


def test_root_variants_generate_seeded_reference_slices():
    snapshot = {
        "custom_rules": [],
        "signals": {},
        "slices": {},
        "findings": {
            "f1": {
                "finding_id": "f1", "hard_gate_passed": True, "critic_verdict": "accepted",
                "severity": "high", "symbol_name": "run_query", "file_path": "a.py",
                "line_start": 10, "vulnerability_type": "sql_injection", "cwe_id": "CWE-89",
                "title": "SQL injection in run_query", "summary": "Unparameterized SQL.",
                "evidence_chain": [
                    {"role": "sink", "file_path": "a.py", "line_start": 10,
                     "code_snippet": "cur.execute(sql)"}
                ],
            }
        },
    }
    initial = [
        AuditSlice(
            slice_id="s1", slice_type="entrypoint_module", title="Main", priority="P0",
            target_files=["a.py"],
        )
    ]
    variants = RiskWeightedSlicer().variants(
        snapshot,
        initial,
        references_by_root={"f1": ["b.py", "c.py", "tests/test_b.py"]},
    )
    assert len(variants) == 1
    _, item = variants[0]
    assert item.slice_type == "variant_expansion"
    assert item.title == "Variants of sql_injection"
    assert item.target_files == ["b.py", "c.py"]
    seed = item.variant_context
    assert seed["finding_id"] == "f1" and seed["cwe_id"] == "CWE-89"
    assert seed["sink_snippet"] == "cur.execute(sql)"
    assert seed["root_cause"] == "Unparameterized SQL."


def test_variant_expansion_prompt_includes_ladder_and_critic_card_is_selectable():
    from app.services.audit_engine.agents import prompts

    guide = prompts.HUNTER_SYSTEM_PROMPTS["variant_expansion"]
    assert "variant_seeds" in guide and "Incomplete fix" in guide
    assert "Semantically related identifiers" in guide
    assert "null equality" in guide.lower()
    assert prompts.CRITIC_SYSTEM_PROMPT_BASE in prompts.CRITIC_SYSTEM_PROMPT
    assert "Triage card" in prompts.CRITIC_SYSTEM_PROMPT
    assert "Threat model" in prompts.CRITIC_SYSTEM_PROMPT
    assert "Triage card" not in prompts.CRITIC_SYSTEM_PROMPT_BASE


async def test_root_variant_expansion_and_triage_card_flags_toggle(tmp_path):
    from app.services.audit_engine import run_standalone_audit
    from app.services.audit_engine.agents import prompts

    (tmp_path / "a.py").write_text(
        "def handler(user_input):\n    return eval(user_input)\n", encoding="utf-8"
    )
    (tmp_path / "b.py").write_text(
        "def other(user_input):\n    return eval(user_input)\n", encoding="utf-8"
    )
    (tmp_path / "c.py").write_text(
        "def sibling(value):\n    return eval(value)\n", encoding="utf-8"
    )
    seen_critic_prompts: list[str] = []
    seen_variant_tasks: list[dict] = []

    async def script(system, task, turn, messages):
        if system == prompts.ARCHITECT_SYSTEM_PROMPT:
            return [plan([
                {
                    "slice_id": "main", "slice_type": "entrypoint_module", "title": "Main",
                    "priority": "P0", "target_files": ["a.py"],
                }
            ])]
        if system == prompts.CRITIC_SYSTEM_PROMPT or system == prompts.CRITIC_SYSTEM_PROMPT_BASE:
            seen_critic_prompts.append(system)
            return [
                submit(
                    "critic_review", finding_id=fid, verdict="accepted", confidence=0.9,
                    reasoning="Confirmed eval.",
                )
                for fid in task["finding_ids"]
            ]
        if task["slice"]["slice_type"] == "variant_expansion":
            seen_variant_tasks.append(task)
            return [submit("slice_complete", slice_id=task["slice"]["slice_id"], summary="No more.")]
        if turn == 0:
            return [
                submit(
                    "candidate_finding",
                    finding_id="f-a",
                    slice_id=task["slice"]["slice_id"],
                    title="Eval injection",
                    vulnerability_type="code_injection",
                    cwe_id="CWE-94",
                    severity="high",
                    file_path="a.py",
                    line_start=2,
                    line_end=2,
                    symbol_name="handler",
                    summary="Direct eval.",
                    evidence_chain=[
                        {
                            "step": 1, "role": "source", "file_path": "a.py",
                            "line_start": 1, "line_end": 1, "symbol": "handler",
                            "code_snippet": "def handler(user_input):",
                            "explanation": "Input.",
                        },
                        {
                            "step": 2, "role": "sink", "file_path": "a.py",
                            "line_start": 2, "line_end": 2, "symbol": "handler",
                            "code_snippet": "return eval(user_input)",
                            "explanation": "Sink.",
                        },
                    ],
                )
            ]
        return [submit("slice_complete", slice_id=task["slice"]["slice_id"], summary="Done.")]

    result = await run_standalone_audit(
        AuditPipelineConfig(
            project_root=tmp_path, use_sandbox=False, enable_verifier=False,
            streaming_critic=False,
            root_variant_expansion=True, variant_seed_context=True,
        ),
        ScriptedLLM(script),
    )
    assert result.status == "completed", (result.error, result.warnings)
    variants = [s for s in result.slices if s.slice_type == "variant_expansion"]
    assert variants, "root variant expansion should find sibling eval call sites"
    assert "b.py" in {p for s in variants for p in s.target_files}
    assert seen_variant_tasks and "variant_seeds" in seen_variant_tasks[0]
    assert any("Triage card" in prompt for prompt in seen_critic_prompts)

    seen_variant_tasks.clear()
    seen_critic_prompts.clear()
    control = await run_standalone_audit(
        AuditPipelineConfig(
            project_root=tmp_path, use_sandbox=False, enable_verifier=False,
            streaming_critic=False,
            root_variant_expansion=False, variant_seed_context=False,
            critic_triage_card=False,
        ),
        ScriptedLLM(script),
    )
    assert control.status == "completed", (control.error, control.warnings)
    assert not [s for s in control.slices if s.slice_type == "variant_expansion"]
    assert seen_critic_prompts and all(
        "Triage card" not in prompt for prompt in seen_critic_prompts
    )


def test_eval_run_config_ab_flags_and_cli_default(monkeypatch):
    from eval.runner import _parser
    from eval.schema import RunConfig

    defaults = RunConfig()
    assert (
        defaults.critic_triage_card,
        defaults.root_variant_expansion,
        defaults.variant_seed_context,
    ) == (True, True, True)
    args = _parser().parse_args(["--no-critic-triage-card", "--no-root-variant-expansion"])
    assert args.no_critic_triage_card and args.no_root_variant_expansion
    assert not args.no_variant_seed_context
