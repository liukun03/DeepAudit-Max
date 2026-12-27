import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "@/shared/api/serverClient";
import AgentTasks from "../AgentTasks";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const tasks = [
  {
    id: "t1", project_name: "Alpha", name: "Alpha Audit", analysis_mode: "agent_audit",
    status: "completed", created_at: "2026-01-03T00:00:00Z", completed_at: "2026-01-03T00:10:00Z",
    quality_score: 91, findings_count: 2, critical_count: 1, high_count: 1,
    creator: { id: "u1", username: "alice", full_name: "Alice Admin", email: "alice@example.com" },
  },
  {
    id: "t2", project_name: "Beta", name: "Beta Scan", analysis_mode: "file_scan",
    status: "running", created_at: "2026-01-04T00:00:00Z", progress_percentage: 40, findings_count: 0,
    creator: { id: "u2", username: "bob", full_name: "Bob Builder", email: "bob@example.com" },
  },
  {
    id: "t3", project_name: "Gamma", name: "Gamma Failed", analysis_mode: "agent_audit",
    status: "failed", created_at: "2026-01-02T00:00:00Z", findings_count: 0,
  },
];

function renderTasks(list: unknown[]) {
  const get = vi.spyOn(apiClient, "get").mockImplementation(async url => {
    if (url === "/agent-tasks/") return { data: list };
    return { data: null };
  });
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><AgentTasks /></MemoryRouter>);
  return get;
}

it("lists all audit tasks with status filters, search, and workbench links", async () => {
  const get = renderTasks(tasks);
  expect(await screen.findByRole("heading", { level: 1, name: "任务列表" })).toBeVisible();
  const alphaHeading = await screen.findByText("Alpha Audit");
  expect(alphaHeading.closest("a")).toHaveAttribute("href", "/agent-audit/t1");
  expect(screen.getByText("Beta Scan")).toBeVisible();
  expect(screen.getByText("Gamma Failed")).toBeVisible();

  const alphaLink = alphaHeading.closest("a")!;
  expect(within(alphaLink).getByText("Alice Admin")).toBeVisible();
  expect(within(alphaLink).getByText("@alice")).toBeVisible();
  expect(within(alphaLink).getByText("严重 1")).toBeVisible();
  expect(within(alphaLink).getByText("高危 1")).toBeVisible();
  const betaLink = screen.getByText("Beta Scan").closest("a")!;
  expect(within(betaLink).getByText("Bob Builder")).toBeVisible();
  expect(betaLink).toHaveTextContent(/任务进度\s*40%/);
  expect(within(betaLink).getByText("未发现问题")).toBeVisible();
  expect(within(betaLink).getByText("快速扫描")).toBeVisible();
  const gammaLink = screen.getByText("Gamma Failed").closest("a")!;
  expect(within(gammaLink).getByText("未知用户")).toBeVisible();
  expect(screen.getByText("创建人")).not.toBeNull();
  expect(screen.getByText("创建时间")).not.toBeNull();
  expect(screen.getByText("漏洞")).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /^已完成/ }));
  expect(screen.getByText("Alpha Audit")).toBeVisible();
  expect(screen.queryByText("Beta Scan")).toBeNull();
  expect(screen.queryByText("Gamma Failed")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /^全部任务/ }));
  const search = screen.getByRole("searchbox", { name: "搜索任务或项目名称..." });
  fireEvent.change(search, { target: { value: "beta" } });
  expect(screen.getByText("Beta Scan")).toBeVisible();
  expect(screen.queryByText("Alpha Audit")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  await waitFor(() => expect(screen.getByText("Alpha Audit")).toBeVisible());
  expect(screen.getByText("Gamma Failed")).toBeVisible();
  expect(get.mock.calls.some(([url]) => url === "/agent-tasks/")).toBe(true);
});

it("shows empty states for an empty task history and unmatched filters", async () => {
  renderTasks(tasks);
  await screen.findByText("Alpha Audit");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no-such-task" } });
  expect(screen.getByText("没有匹配的任务")).toBeVisible();

  cleanup();
  renderTasks([]);
  expect(await screen.findByText("暂无审计任务")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "新建任务" }).length).toBeGreaterThan(0);
});