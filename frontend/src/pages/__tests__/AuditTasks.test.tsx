import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import i18n from "@/i18n";
import * as agentTasksApi from "@/shared/api/agentTasks";
import type { AgentTask } from "@/shared/api/agentTasks";
import { api } from "@/shared/config/database";
import type { AuditTask, Project } from "@/shared/types";
import AuditTasks from "../AuditTasks";

vi.mock("@/components/audit/CreateTaskDialog", () => ({ default: () => null }));
vi.mock("@/components/reports/ExportReportDialog", () => ({ default: () => null }));
vi.mock("@/pages/AgentAudit/components/LazyReportExportDialog", () => ({ default: () => null }));
vi.mock("@/components/audit/TerminalProgressDialog", () => ({
  default: () => null,
  getTerminalTaskType: () => "repository",
}));

const project: Project = {
  id: "project-1",
  name: "Alpha Repository",
  source_type: "repository",
  default_branch: "main",
  programming_languages: "[]",
  owner_id: "owner-1",
  is_active: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const regularTask: AuditTask = {
  id: "regular-task-1",
  project_id: project.id,
  task_type: "repository",
  status: "completed",
  exclude_patterns: "[]",
  scan_config: "{}",
  total_files: 10,
  scanned_files: 10,
  total_lines: 200,
  issues_count: 1,
  quality_score: 88,
  created_by: "owner-1",
  created_at: "2026-01-02T00:00:00Z",
  completed_at: "2026-01-02T01:00:00Z",
  project,
  creator: {
    id: "owner-1",
    full_name: "Bob Smith",
    username: "bob",
    email: "bob@example.com",
  },
};

function makeAgentTask(overrides: Partial<AgentTask> = {}): AgentTask {
  return {
    id: "agent-task-1",
    project_id: project.id,
    project_name: project.name,
    created_by: "owner-1",
    creator: {
      id: "owner-1",
      full_name: "Alice Chen",
      username: "alice",
      email: "alice@example.com",
    },
    name: "Agent Alpha Audit",
    description: "Agent audit",
    task_type: "agent_audit",
    status: "completed",
    current_phase: "reporting",
    current_step: null,
    engine_version: "v2",
    engine_mode: "deep_joern",
    audit_profile: "deep",
    max_concurrency: 4,
    token_budget: 100000,
    timeout_seconds: 1800,
    repo_stats: null,
    attack_surface_summary: null,
    slices_total: 1,
    slices_completed: 1,
    signals_total: 1,
    signals_triaged: 1,
    findings_rejected_fp: 0,
    tokens_prompt: 100,
    tokens_completion: 50,
    tokens_cached: 10,
    estimated_cost_usd: 0.01,
    estimated_cost_cny: 0.072,
    total_files: 10,
    indexed_files: 10,
    analyzed_files: 10,
    files_with_findings: 1,
    total_chunks: 20,
    findings_count: 1,
    verified_count: 1,
    false_positive_count: 0,
    total_iterations: 2,
    tool_calls_count: 5,
    tokens_used: 150,
    critical_count: 0,
    high_count: 1,
    medium_count: 0,
    low_count: 0,
    quality_score: 90,
    security_score: 82,
    created_at: "2026-01-03T00:00:00Z",
    started_at: "2026-01-03T00:01:00Z",
    completed_at: "2026-01-03T00:10:00Z",
    active_duration_ms: 540000,
    run_started_at: "2026-01-03T00:01:00Z",
    progress_percentage: 100,
    audit_scope: null,
    target_vulnerabilities: null,
    verification_level: "sandbox",
    exclude_patterns: [],
    target_files: null,
    error_message: null,
    llm_config_id: null,
    ...overrides,
  };
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.spyOn(api, "getAuditTasks").mockResolvedValue([]);
  vi.spyOn(agentTasksApi, "getAgentTasks").mockResolvedValue([]);
  vi.spyOn(agentTasksApi, "cancelAgentTask").mockResolvedValue({ message: "cancelled", task_id: "" });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderPage({ agentRows = [], regularRows = [] }: {
  agentRows?: AgentTask[];
  regularRows?: AuditTask[];
}) {
  vi.mocked(api.getAuditTasks).mockResolvedValue(regularRows);
  vi.mocked(agentTasksApi.getAgentTasks).mockResolvedValue(agentRows);
  const user = userEvent.setup();
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuditTasks />
    </MemoryRouter>,
  );
  return user;
}

it("shows the project name and creator on Agent audit task cards", async () => {
  const task = makeAgentTask();
  await renderPage({ agentRows: [task] });

  expect(await screen.findByText(task.name!)).toBeVisible();
  expect(screen.getByText(project.name)).toBeVisible();
  expect(screen.getByText("Alice Chen (alice)")).toBeVisible();
  expect(screen.getByText("Project name:")).toBeVisible();
  expect(screen.getByText("Created by:")).toBeVisible();
});

it("searches Agent audit tasks by project name, username, and full name", async () => {
  const task = makeAgentTask();
  const otherTask = makeAgentTask({
    id: "agent-task-2",
    name: "Beta Repository Audit",
    project_name: "Beta Repository",
    creator: {
      id: "owner-2",
      full_name: "Carol Davis",
      username: "carol",
      email: "carol@example.com",
    },
  });
  const user = await renderPage({ agentRows: [task, otherTask] });
  const searchInput = await screen.findByPlaceholderText(
    "Search agent tasks, projects, usernames, or names…",
  );

  for (const query of ["Alpha Repository", "alice", "Alice Chen"]) {
    await user.clear(searchInput);
    await user.type(searchInput, query);
    expect(screen.getByText(task.name!)).toBeVisible();
    expect(screen.queryByText(otherTask.name!)).toBeNull();
  }
});

it("paginates Agent audit tasks with page navigation, page input, and 10/20/50 page sizes", async () => {
  const agentRows = Array.from({ length: 55 }, (_, index) => makeAgentTask({
    id: `agent-task-${index + 1}`,
    name: `Agent task ${String(index + 1).padStart(2, "0")}`,
  }));
  const user = await renderPage({ agentRows });
  const nav = within(await screen.findByRole("navigation", { name: "pagination" }));

  expect(screen.getByText("Agent task 01")).toBeVisible();
  expect(screen.queryByText("Agent task 21")).toBeNull();
  expect(nav.getByText("55 items")).toBeVisible();
  expect(nav.getByText("of 3")).toBeVisible();
  expect(nav.getByRole("textbox", { name: "Page" })).toHaveValue("1");
  expect(nav.getByRole("button", { name: "Previous" })).toBeDisabled();

  await user.click(nav.getByRole("button", { name: "Next" }));
  expect(await screen.findByText("Agent task 21")).toBeVisible();
  expect(screen.queryByText("Agent task 01")).toBeNull();
  expect(nav.getByRole("textbox", { name: "Page" })).toHaveValue("2");

  await user.click(nav.getByRole("button", { name: "Next" }));
  expect(await screen.findByText("Agent task 41")).toBeVisible();
  expect(nav.getByRole("button", { name: "Next" })).toBeDisabled();

  const pageSizeSelect = nav.getByRole("combobox", { name: "Per page" });
  await user.selectOptions(pageSizeSelect, "10");
  expect(await screen.findByText("Agent task 01")).toBeVisible();
  expect(screen.queryByText("Agent task 11")).toBeNull();
  expect(nav.getByText("of 6")).toBeVisible();

  const pageInput = nav.getByRole("textbox", { name: "Page" });
  await user.clear(pageInput);
  await user.type(pageInput, "3");
  await user.keyboard("{Enter}");
  expect(await screen.findByText("Agent task 21")).toBeVisible();
  expect(screen.queryByText("Agent task 11")).toBeNull();

  await user.selectOptions(pageSizeSelect, "50");
  expect(await screen.findByText("Agent task 50")).toBeVisible();
  expect(screen.queryByText("Agent task 51")).toBeNull();
  await waitFor(() => expect(pageInput).toHaveValue("1"));
});

it("paginates file-by-file scan tasks as well", async () => {
  const regularRows = Array.from({ length: 25 }, (_, index) => ({
    ...regularTask,
    id: `regular-task-${index + 1}`,
    project: { ...project, name: `Project ${String(index + 1).padStart(2, "0")}` },
  }));
  const user = await renderPage({ regularRows });

  await user.click(
    await screen.findByRole("button", { name: /File-by-File Scan Tasks/i }),
  );
  expect(await screen.findByText("Project 01")).toBeVisible();
  expect(screen.queryByText("Project 21")).toBeNull();

  const nav = within(screen.getByRole("navigation", { name: "pagination" }));
  expect(nav.getByText("25 items")).toBeVisible();
  await user.click(nav.getByRole("button", { name: "Next" }));
  expect(await screen.findByText("Project 21")).toBeVisible();
  expect(screen.queryByText("Project 01")).toBeNull();
});

it("shows large Agent token usage in a compact unit with the exact value on hover", async () => {
  const task = makeAgentTask({ tokens_used: 1_234_567 });
  await renderPage({ agentRows: [task] });

  const tokenUsage = await screen.findByText("1.2M tokens");
  expect(tokenUsage).toBeVisible();
  expect(tokenUsage).toHaveAttribute("title", "1,234,567 tokens");
});

it("shows fallbacks when an Agent task has no project or creator details", async () => {
  const task = makeAgentTask({ project_name: null, creator: null });
  await renderPage({ agentRows: [task] });

  expect(await screen.findByText("Unknown project")).toBeVisible();
  expect(screen.getByText("Unknown user")).toBeVisible();
});

it("shows the creator on regular audit task cards", async () => {
  const user = await renderPage({ regularRows: [regularTask] });

  await user.click(
    await screen.findByRole("button", { name: /File-by-File Scan Tasks/i }),
  );
  expect(await screen.findByText("Bob Smith (bob)")).toBeVisible();
  expect(screen.getByText("Created by:")).toBeVisible();
  expect(screen.getByText(project.name)).toBeVisible();
});

it("deletes an Agent audit task after confirmation", async () => {
  const task = makeAgentTask();
  const remove = vi.spyOn(agentTasksApi, "deleteAgentTask").mockResolvedValue({
    message: "Task deleted",
    task_id: task.id,
  });
  const success = vi.spyOn(toast, "success");
  const user = await renderPage({ agentRows: [task] });

  expect(await screen.findByText(task.name!)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Delete task" }));
  const dialog = within(screen.getByRole("alertdialog"));
  expect(dialog.getByText(/Agent Alpha Audit/)).toBeVisible();

  await user.click(dialog.getByRole("button", { name: "Confirm deletion" }));

  await waitFor(() => expect(remove).toHaveBeenCalledWith(task.id));
  await waitFor(() => expect(screen.queryByText(task.name!)).toBeNull());
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(success).toHaveBeenCalledWith("Task deleted");
});

it("deletes a regular audit task after confirmation", async () => {
  const remove = vi.spyOn(api, "deleteAuditTask").mockResolvedValue(undefined);
  const user = await renderPage({ regularRows: [regularTask] });

  await user.click(
    await screen.findByRole("button", { name: /File-by-File Scan Tasks/i }),
  );
  expect(await screen.findByText(project.name)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Delete task" }));
  const dialog = within(screen.getByRole("alertdialog"));
  expect(dialog.getByText(/Alpha Repository/)).toBeVisible();

  await user.click(dialog.getByRole("button", { name: "Confirm deletion" }));

  await waitFor(() => expect(remove).toHaveBeenCalledWith(regularTask.id));
  await waitFor(() => expect(screen.queryByText(project.name)).toBeNull());
  expect(screen.getByText("No audit tasks yet")).toBeVisible();
});

it("keeps the task when deletion is canceled", async () => {
  const task = makeAgentTask();
  const remove = vi.spyOn(agentTasksApi, "deleteAgentTask");
  const user = await renderPage({ agentRows: [task] });

  await screen.findByText(task.name!);
  await user.click(screen.getByRole("button", { name: "Delete task" }));
  const dialog = within(screen.getByRole("alertdialog"));
  await user.click(dialog.getByRole("button", { name: "Cancel" }));

  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(remove).not.toHaveBeenCalled();
  expect(screen.getByText(task.name!)).toBeVisible();
});

it("shows the backend error and keeps the task when deletion fails", async () => {
  const task = makeAgentTask();
  vi.spyOn(agentTasksApi, "deleteAgentTask").mockRejectedValue({
    response: { data: { detail: "Cannot delete this task" } },
  });
  const error = vi.spyOn(toast, "error");
  const user = await renderPage({ agentRows: [task] });

  await screen.findByText(task.name!);
  await user.click(screen.getByRole("button", { name: "Delete task" }));
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm deletion" }),
  );

  await waitFor(() => expect(error).toHaveBeenCalledWith("Cannot delete this task"));
  expect(screen.getByRole("alertdialog")).toBeVisible();
  expect(screen.getByText(task.name!)).toBeVisible();
});
