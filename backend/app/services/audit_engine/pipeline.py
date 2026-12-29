"""Public database-free entry point and phase snapshots for audit workers."""

import asyncio
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, DirectoryPath, Field, field_validator

from app.services.llm import LLMService

from .blackboard import AuditSlice, CandidateFinding, SastSignal
from .runtime import TaskEventBus
from .runtime.gateway import ModelRole, TokenTotals

Phase = Literal["baseline", "architect", "hunting", "critic", "verification", "reporting"]
AuditStatus = Literal[
    "running", "completed", "partial", "failed", "cancelled", "budget_exhausted", "timed_out"
]


class AuditPipelineConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_root: DirectoryPath
    task_id: str = Field(default_factory=lambda: str(uuid4()), min_length=1)
    created_by: str | None = None
    run_id: str | None = None
    task_dir: Path | None = Field(
        None, description="Optional task-owned directory for retained tool artifacts."
    )
    audit_profile: Literal["standard", "deep"] = "standard"
    engine_mode: Literal["standard", "deep_joern", "deep_codeql"] = "standard"
    role_model_overrides: dict[str, str] = Field(default_factory=dict)
    exclude_patterns: list[str] = Field(default_factory=list)
    target_files: list[str] | None = None
    target_vulnerabilities: list[str] | None = None
    use_sandbox: bool = True
    # Container limits for this task's sandbox; the worker fills them from system settings.
    sandbox_memory_limit_mb: int = Field(1024, ge=256, le=65536)
    sandbox_cpu_limit: float = Field(2.0, ge=0.5, le=16.0, allow_inf_nan=False)
    sandbox_pids_limit: int = Field(256, ge=32, le=4096)
    enable_verifier: bool = True
    verification_level: Literal["static", "sandbox"] = "sandbox"
    max_concurrency: int = Field(6, ge=1, le=16)
    max_slices: int | None = Field(None, ge=0)
    token_budget: int | None = Field(None, ge=0)
    timeout_seconds: float | None = Field(None, gt=0, allow_inf_nan=False)
    tool_timeout_seconds: float = Field(60.0, gt=0, allow_inf_nan=False)
    agent_timeout_seconds: float = Field(1800, gt=0, allow_inf_nan=False)
    resume_state: dict | None = None
    max_auto_retries: int = Field(1, ge=0, le=3)
    raise_on_error: bool = False
    automatic_resume: bool = False
    # Cross-task cache scope. Callbacks persist baseline SAST and Architect plans;
    # keys include project, source fingerprint and all rule/engine options.
    project_id: str | None = None
    source_fingerprint: str | None = None
    streaming_critic: bool = True
    cache_reader: Callable[[str], Awaitable[dict[str, Any] | None]] | None = None
    cache_writer: Callable[[str, dict[str, Any]], Awaitable[None]] | None = None
    # T14/T15: deterministic, non-destructive outline hints in Hunter tasks and
    # severity ordering of signals (never a hard filter).
    deterministic_preload: bool = True
    # A/B flags: Critic triage card, root-cause variant expansion, variant seed context.
    critic_triage_card: bool = True
    root_variant_expansion: bool = True
    variant_seed_context: bool = True

    @field_validator("timeout_seconds", mode="before")
    @classmethod
    def unlimited_timeout(cls, value):
        if isinstance(value, str):
            value = float(value)
        return None if value == 0 else value

    @field_validator("target_files")
    @classmethod
    def empty_selection_is_full_repo(cls, value):
        return value or None

    @field_validator("role_model_overrides", mode="before")
    @classmethod
    def normalize_role_model_overrides(cls, value):
        if value is None:
            return {}
        if not isinstance(value, dict):
            raise ValueError("role_model_overrides must be a mapping of role to model")
        allowed = {"architect", "hunter", "critic", "verifier"}
        normalized = {}
        for role, model in value.items():
            key = str(role).strip().lower()
            if key not in allowed:
                raise ValueError(f"Unsupported model role: {role}")
            if model is None:
                continue
            name = str(model).strip()
            if name:
                normalized[key] = name
        return normalized


def _compact_agent_checkpoint(ckpt: dict, status: str = "completed") -> dict:
    return {
        "version": ckpt.get("version", 1),
        "task_id": ckpt.get("task_id"),
        "agent_id": ckpt.get("agent_id"),
        "role": ckpt.get("role"),
        "status": status,
        "slice_id": ckpt.get("slice_id"),
        "finding_ids": ckpt.get("finding_ids", []),
        "auto_retry_count": ckpt.get("auto_retry_count", 0),
    }


class AgentTreeNodeRecord(BaseModel):
    agent_id: str
    parent_agent_id: str | None = None
    role: str
    name: str
    slice_id: str | None = None
    depth: int = 0
    status: str = "running"
    iterations: int = 0
    tool_calls: int = 0
    tokens_used: int = 0
    findings_count: int = 0
    duration_ms: int = 0
    result_summary: str = ""
    checkpoint_state: dict = Field(default_factory=dict)

    def orchestrator_checkpoint(self) -> dict:
        ckpt = self.checkpoint_state
        if self.agent_id != "orchestrator" and (
            (self.role == "hunter" and self.slice_id is not None)
            or self.status in {"running", "completed", "superseded"}
        ):
            ckpt = _compact_agent_checkpoint(ckpt, self.status)
        return {**self.model_dump(exclude={"checkpoint_state"}), "checkpoint_state": ckpt}


class AuditCoverage(BaseModel):
    slices_total: int = 0
    slices_completed: int = 0
    slices_skipped_budget: int = 0
    signals_total: int = 0
    signals_triaged: int = 0
    findings_confirmed: int = 0
    findings_rejected_fp: int = 0


class AuditUsage(TokenTotals):
    cost_usd: float | None = Field(None, ge=0)


class AuditPipelineResult(BaseModel):
    task_id: str
    phase: Phase
    status: AuditStatus
    repo_stats: dict
    blackboard_notes: dict
    slices: list[AuditSlice]
    signals: list[SastSignal]
    findings: list[CandidateFinding]
    agent_nodes: list[AgentTreeNodeRecord]
    coverage: AuditCoverage
    usage: AuditUsage
    security_score: float | None = None
    warnings: list[str]
    error: str | None = None


StateSync = Callable[[AuditPipelineResult], Awaitable[None]]
CheckpointSaver = Callable[[dict], Awaitable[None]]


async def run_standalone_audit(
    config: AuditPipelineConfig,
    llm_service: LLMService,
    *,
    role_llm_services: dict[ModelRole, LLMService] | None = None,
    event_bus: TaskEventBus | None = None,
    cancel_event: asyncio.Event | None = None,
    on_state_sync: StateSync | None = None,
    on_checkpoint: CheckpointSaver | None = None,
) -> AuditPipelineResult:
    """Await on_state_sync(snapshot) at each phase boundary and after resource teardown.

    Snapshots contain every candidate, including rejections and outstanding reviews. A set
    cancel_event returns a cancelled result. Cancelling the calling task propagates after cleanup.
    """
    from .agents.orchestrator import AuditOrchestrator

    return await AuditOrchestrator(
        config,
        llm_service,
        role_llm_services=role_llm_services,
        event_bus=event_bus,
        cancel_event=cancel_event,
        on_state_sync=on_state_sync,
        on_checkpoint=on_checkpoint,
    ).run()
