import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { api } from "@/shared/api/database";
import * as agents from "@/shared/api/agentTasks";
import * as reportJobs from "@/shared/api/reportJobs";
import { apiClient } from "@/shared/api/serverClient";
import type { Project } from "@/shared/types";
import { getProjectCapabilities } from "@/shared/utils/permissions";
import ProjectDetail from "../ProjectDetail";

vi.mock("@/shared/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "me", role: "member" } }) }));
vi.mock("@/components/audit/CreateTaskDialog", () => ({ default: () => null }));

const project: Project = {
  id: "p",
  name: "Example",
  owner_id: "owner",
  owner: { id: "owner", full_name: "Alex" },
  source_type: "repository",
  default_branch: "main",
  programming_languages: "[]",
  is_active: true,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};

function agentTask(overrides: Partial<agents.AgentTask> = {}): agents.AgentTask {
  return {
    id: "task",
    project_id: "p",
    created_by: "me",
    name: "Repository audit",
    description: null,
    task_type: "agent_audit",
    analysis_mode: "agent_audit",
    rule_set_id: null,
    prompt_template_id: null,
    status: "completed",
    current_phase: "reporting",
    current_step: null,
    engine_version: "v2",
    engine_mode: "standard",
    audit_profile: "standard",
    max_concurrency: 4,
    token_budget: null,
    timeout_seconds: null,
    repo_stats: null,
    attack_surface_summary: null,
    slices_total: 0,
    slices_completed: 0,
    signals_total: 0,
    signals_triaged: 0,
    findings_rejected_fp: 0,
    tokens_prompt: 0,
    tokens_completion: 0,
    tokens_cached: 0,
    estimated_cost_usd: null,
    estimated_cost_cny: null,
    total_files: 2,
    indexed_files: 2,
    analyzed_files: 2,
    files_with_findings: 1,
    total_chunks: 0,
    findings_count: 1,
    verified_count: 0,
    false_positive_count: 0,
    total_iterations: 0,
    tool_calls_count: 0,
    tokens_used: 0,
    critical_count: 0,
    high_count: 0,
    medium_count: 1,
    low_count: 0,
    quality_score: 90,
    security_score: null,
    created_at: "2026-01-02",
    started_at: "2026-01-02",
    completed_at: "2026-01-02",
    progress_percentage: 100,
    audit_scope: null,
    target_vulnerabilities: null,
    verification_level: null,
    exclude_patterns: null,
    target_files: null,
    error_message: null,
    llm_config_id: null,
    ...overrides,
  };
}

function agentFinding(overrides: Partial<agents.AgentFinding> = {}): agents.AgentFinding {
  return {
    id: "finding",
    task_id: "task",
    vulnerability_type: "security",
    severity: "medium",
    title: "Issue 1",
    description: "A finding from the unified task model.",
    file_path: "src/example.ts",
    line_start: 12,
    line_end: 12,
    code_snippet: null,
    status: "new",
    is_verified: false,
    has_poc: false,
    poc_code: null,
    suggestion: null,
    fix_code: null,
    ai_explanation: null,
    ai_confidence: null,
    cwe_id: null,
    original_severity: null,
    evidence_chain: null,
    hard_gate_passed: null,
    critic_verdict: null,
    critic_confidence: null,
    critic_reasoning: null,
    counter_evidence: null,
    attack_preconditions: null,
    verification_tier: "unverified",
    poc_output: null,
    poc_steps: null,
    slice_id: null,
    signal_id: null,
    fix_description: null,
    created_at: "2026-01-02T12:00:00Z",
    ...overrides,
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.spyOn(api, "getProjectById").mockResolvedValue(project);
  vi.spyOn(agents, "getAgentTasks").mockResolvedValue([agentTask()]);
  vi.spyOn(agents, "getAgentFindings").mockResolvedValue([agentFinding()]);
  vi.spyOn(agents, "getFindingTranslationEnabled").mockResolvedValue(false);
  vi.spyOn(reportJobs, "listReportJobs").mockResolvedValue([]);
  vi.spyOn(agents, "translateAgentFinding").mockResolvedValue({
    finding_id: "finding",
    locale: "zh-CN",
    cached: false,
    translation: { title: "中文标题", description: "中文描述" },
  });
  vi.spyOn(apiClient, "get").mockResolvedValue({ data: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function open(data: Project) {
  vi.mocked(api.getProjectById).mockResolvedValue(data);
  render(
    <MemoryRouter
      initialEntries={["/projects/p"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/projects/:id" element={<ProjectDetail />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByRole("heading", { name: "Example" });
  return userEvent.setup();
}

it.each([
  ["viewer", false, false],
  ["member", true, false],
  ["admin", true, true],
  ["owner", true, true],
] as const)("applies project %s rights across tabs and the header", async (role, contributor, manager) => {
  const user = await open({ ...project, current_user_role: role });

  expect(!!screen.queryByRole("button", { name: "Start audit" })).toBe(contributor);
  expect(!!screen.queryByRole("button", { name: "Edit" })).toBe(manager);
  expect(screen.getAllByRole("tab")).toHaveLength(4);
  expect(screen.getByRole("tablist")).toHaveClass("grid-cols-4");
  expect(screen.queryByRole("tab", { name: "Members" })).toBeNull();
  expect(screen.queryByRole("tab", { name: "Project settings" })).toBeNull();

  const overviewPanel = screen.getByRole("tabpanel", { name: "Project overview" });
  expect(screen.queryByText("A", { exact: true })).toBeNull();
  expect(within(overviewPanel).getAllByRole("listitem")[0]).toHaveTextContent("Alex");
  expect(!!within(overviewPanel).queryByRole("button", { name: "Add member" })).toBe(manager);
  expect(!!within(overviewPanel).queryByRole("heading", { name: "Project settings" })).toBe(manager);
  expect(!!within(overviewPanel).queryByRole("button", { name: "Save changes" })).toBe(manager);

  await user.click(screen.getByRole("tab", { name: "Audit Tasks" }));
  expect(!!screen.queryByRole("button", { name: "New task" })).toBe(contributor);
  expect(!!screen.queryByRole("button", { name: "Delete task" })).toBe(contributor);

  await user.click(screen.getByRole("tab", { name: "Issue management" }));
  expect(await screen.findByText("Issue 1")).toBeVisible();
  expect(!!screen.queryByRole("button", { name: "Pending" })).toBe(contributor);
  expect(screen.getByText("Pending")).toBeVisible();
});

it("uses explicit capabilities over role and removes the empty-state create action", async () => {
  vi.mocked(agents.getAgentTasks).mockResolvedValue([]);
  const capabilities = getProjectCapabilities({ ...project, current_user_role: "viewer" }, null);
  const user = await open({ ...project, current_user_role: "owner", capabilities });

  expect(screen.queryByRole("button", { name: "Start audit" })).toBeNull();
  await user.click(screen.getByRole("tab", { name: "Audit Tasks" }));
  expect(screen.getByText("No audit tasks yet")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Create task" })).toBeNull();
});

it("removes project settings from overview when refreshing settings removes edit permission", async () => {
  const user = await open({ ...project, current_user_role: "owner" });
  expect(screen.getByLabelText("Project name *")).toHaveValue(project.name);
  vi.spyOn(api, "updateProject").mockResolvedValue(project);
  vi.mocked(api.getProjectById).mockResolvedValue({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(screen.getByRole("tab", { name: "Project overview" })).toHaveAttribute("aria-selected", "true")
  );
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Project settings" })).toBeNull());
  expect(screen.getByRole("tab", { name: "Project overview" })).toHaveAttribute("aria-selected", "true");
});

it("rejects project names longer than 100 characters before saving settings", async () => {
  const user = await open({ ...project, current_user_role: "owner" });
  const update = vi.spyOn(api, "updateProject").mockResolvedValue(project);
  const nameInput = screen.getByLabelText("Project name *");

  expect(nameInput).toHaveAttribute("maxlength", "100");
  fireEvent.change(nameInput, { target: { value: "x".repeat(101) } });
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  expect(update).not.toHaveBeenCalled();
  expect(nameInput).toHaveFocus();
});

it("returns to overview and focuses the project name when editing from another tab", async () => {
  const user = await open({ ...project, current_user_role: "owner" });

  await user.click(screen.getByRole("tab", { name: "Audit Tasks" }));
  expect(screen.getByRole("tab", { name: "Audit Tasks" })).toHaveAttribute("aria-selected", "true");

  await user.click(screen.getByRole("button", { name: "Edit" }));

  expect(screen.getByRole("tab", { name: "Project overview" })).toHaveAttribute("aria-selected", "true");
  const nameInput = await screen.findByLabelText("Project name *");
  await waitFor(() => expect(nameInput).toHaveFocus());
});

it("deletes a unified task from the project task list", async () => {
  const remove = vi.spyOn(agents, "deleteAgentTask").mockResolvedValue({
    message: "Task deleted",
    task_id: "task",
  });
  const user = await open({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("tab", { name: "Audit Tasks" }));
  await user.click(screen.getByRole("button", { name: "Delete task" }));
  const dialog = within(screen.getByRole("alertdialog"));
  expect(dialog.getByText(/Repository audit/)).toBeVisible();

  await user.click(dialog.getByRole("button", { name: "Confirm deletion" }));

  await waitFor(() => expect(remove).toHaveBeenCalledWith("task"));
  expect(await screen.findByText("No audit tasks yet")).toBeVisible();
});

it("labels analysis modes and links every task to the Agent workspace", async () => {
  vi.mocked(agents.getAgentTasks).mockResolvedValue([
    agentTask({ id: "scan-task", name: "Quick scan", analysis_mode: "file_scan" }),
    agentTask({ id: "audit-task", name: "Deep audit", analysis_mode: "agent_audit" }),
  ]);
  const user = await open({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("tab", { name: "Audit Tasks" }));
  const scanCard = screen.getByRole("heading", { level: 4, name: "Quick scan" }).closest<HTMLElement>(".cyber-card");
  const auditCard = screen.getByRole("heading", { level: 4, name: "Deep audit" }).closest<HTMLElement>(".cyber-card");
  expect(scanCard).not.toBeNull();
  expect(auditCard).not.toBeNull();
  expect(within(scanCard!).getByText("Quick Scan")).toBeVisible();
  expect(within(auditCard!).getByText("Agent Audit")).toBeVisible();
  expect(within(scanCard!).getByRole("link", { name: "View details" })).toHaveAttribute(
    "href",
    "/agent-audit/scan-task"
  );
  expect(within(auditCard!).getByRole("link", { name: "View details" })).toHaveAttribute(
    "href",
    "/agent-audit/audit-task"
  );
});

it("carries file-scan mode into findings and updates triage through the Agent API", async () => {
  const scanTask = agentTask({ id: "scan-12345678", name: "Quick scan", analysis_mode: "file_scan" });
  vi.mocked(agents.getAgentTasks).mockResolvedValue([scanTask]);
  vi.mocked(agents.getAgentFindings).mockResolvedValue([
    agentFinding({ id: "finding-1", task_id: scanTask.id }),
  ]);
  const update = vi.spyOn(agents, "updateAgentFinding").mockResolvedValue({
    finding_id: "finding-1",
    status: "fixed",
  });
  const user = await open({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("tab", { name: "Issue management" }));
  expect(await screen.findByText("Issue 1")).toBeVisible();
  expect(screen.getByText(/Quick Scan scan-123/)).toBeVisible();
  expect(screen.getByRole("link", { name: "View details" })).toHaveAttribute(
    "href",
    "/agent-audit/scan-12345678?finding=finding-1"
  );

  await user.click(screen.getByRole("button", { name: "Pending" }));
  await user.click(await screen.findByRole("menuitem", { name: "Fixed" }));

  await waitFor(() =>
    expect(update).toHaveBeenCalledWith("scan-12345678", "finding-1", { status: "fixed" })
  );
});

it("loads findings only for completed Agent tasks", async () => {
  vi.mocked(agents.getAgentTasks).mockResolvedValue([
    agentTask({ id: "complete", analysis_mode: "file_scan" }),
    agentTask({ id: "running", status: "running" }),
  ]);
  const user = await open({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("tab", { name: "Issue management" }));
  await waitFor(() => expect(agents.getAgentFindings).toHaveBeenCalledTimes(1));
  expect(agents.getAgentFindings).toHaveBeenCalledWith("complete");
});

it("hides deletion from a member for another creator's task", async () => {
  vi.mocked(agents.getAgentTasks).mockResolvedValue([agentTask({ created_by: "owner" })]);
  const user = await open({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("tab", { name: "Audit Tasks" }));

  expect(screen.queryByRole("button", { name: "Delete task" })).toBeNull();
});

it("numbers audit tasks newest first and filters them by search and status", async () => {
  vi.mocked(agents.getAgentTasks).mockResolvedValue([
    agentTask({ id: "older", name: "Older audit", status: "completed", created_at: "2026-01-01" }),
    agentTask({ id: "failed", name: "Failed audit", status: "failed", created_at: "2026-01-03" }),
    agentTask({ id: "newer", name: "Newer audit", status: "completed", created_at: "2026-01-04" }),
  ]);
  const user = await open({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("tab", { name: "Audit Tasks" }));
  const headings = screen.getAllByRole("heading", { level: 4 }).map(node => node.textContent);
  expect(headings).toEqual(["Newer audit", "Failed audit", "Older audit"]);
  const newerCard = screen.getByRole("heading", { level: 4, name: "Newer audit" }).closest<HTMLElement>(".cyber-card")!;
  const failedCard = screen.getByRole("heading", { level: 4, name: "Failed audit" }).closest<HTMLElement>(".cyber-card")!;
  expect(within(newerCard).getByText("#1")).toBeVisible();
  expect(within(failedCard).getByText("#2")).toBeVisible();

  await user.click(screen.getByRole("button", { name: /Failed/ }));
  expect(screen.queryByRole("heading", { level: 4, name: "Newer audit" })).toBeNull();
  expect(screen.getByRole("heading", { level: 4, name: "Failed audit" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  await user.type(screen.getByRole("searchbox", { name: "Search task name, creator, or task ID…" }), "older");
  expect(screen.getByRole("heading", { level: 4, name: "Older audit" })).toBeVisible();
  expect(screen.queryByRole("heading", { level: 4, name: "Newer audit" })).toBeNull();
  expect(within(screen.getByRole("heading", { level: 4, name: "Older audit" }).closest<HTMLElement>(".cyber-card")!).getByText("#3")).toBeVisible();
});

it("filters project issues by severity and toggles long descriptions", async () => {
  vi.mocked(agents.getAgentFindings).mockResolvedValue([
    agentFinding({ id: "low-issue", title: "Issue 1" }),
    agentFinding({
      id: "critical-issue",
      title: "Critical issue",
      severity: "critical",
      description: "Long description ".repeat(20),
    }),
  ]);
  const user = await open({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("tab", { name: "Issue management" }));
  expect(await screen.findByText("Critical issue")).toBeVisible();
  expect(screen.getByText("Issue 1")).toBeVisible();

  await user.click(screen.getByRole("button", { name: /Critical/ }));
  expect(screen.getByText("Critical issue")).toBeVisible();
  expect(screen.queryByText("Issue 1")).toBeNull();

  const expand = screen.getByRole("button", { name: "Expand" });
  expect(expand).toHaveAttribute("aria-expanded", "false");
  await user.click(expand);
  expect(screen.getByRole("button", { name: "Collapse" })).toHaveAttribute("aria-expanded", "true");

  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByText("Issue 1")).toBeVisible();
});

it("exposes report export from project audit tasks", async () => {
  const user = await open({ ...project, current_user_role: "member" });
  await user.click(screen.getByRole("tab", { name: "Audit Tasks" }));
  await user.click(screen.getByRole("button", { name: "Export report" }));
  expect(await screen.findByText("Export audit report")).toBeVisible();
  expect(agents.getAgentFindings).toHaveBeenCalledWith("task", { include_rejected: true });
});

it("translates issue titles and descriptions from issue management when enabled", async () => {
  vi.mocked(agents.getFindingTranslationEnabled).mockResolvedValue(true);
  const user = await open({ ...project, current_user_role: "member" });
  await user.click(screen.getByRole("tab", { name: "Issue management" }));
  expect(await screen.findByText("Issue 1")).toBeVisible();
  expect(screen.getByText("A finding from the unified task model.")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Translate to Chinese" }));
  expect(agents.translateAgentFinding).toHaveBeenCalledWith("task", "finding");
  expect(await screen.findByText("中文标题")).toBeVisible();
  expect(screen.getByText("中文描述")).toBeVisible();
  expect(screen.getByText("Machine translation")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Show original" }));
  expect(screen.getByText("Issue 1")).toBeVisible();
  expect(screen.queryByText("中文标题")).toBeNull();
});

it("shows background report jobs and their status in report management", async () => {
  vi.mocked(reportJobs.listReportJobs).mockResolvedValue([
    {
      id: "job-1", task_id: "task", task_name: "Repository audit", project_id: "p",
      format: "markdown", locale: "zh-CN", status: "translating", progress_current: 2,
      progress_total: 5, error_message: null, filename: null, media_type: null,
      created_at: "2026-01-02", completed_at: null,
    },
    {
      id: "job-2", task_id: "task", task_name: "Repository audit", project_id: "p",
      format: "html", locale: "zh-CN", status: "completed", progress_current: 5,
      progress_total: 5, error_message: null, filename: "report.html",
      media_type: "text/html", created_at: "2026-01-02", completed_at: "2026-01-02",
    },
  ]);
  const user = await open({ ...project, current_user_role: "member" });

  await user.click(screen.getByRole("tab", { name: "Report management" }));
  expect(await screen.findByText("Translating")).toBeVisible();
  expect(screen.getByText("Translated 2/5")).toBeVisible();
  expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Download report" })).toBeVisible();
});
