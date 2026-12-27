import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { cloneElement, type ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "@/shared/api/serverClient";
import Dashboard from "../Dashboard";

// JSDOM has no layout. Give the real charts a measured width for SVG and hover events.
vi.mock("recharts", async importOriginal => ({
  ...await importOriginal<typeof import("recharts")>(),
  ResponsiveContainer: ({ children, height }: { children: ReactElement<{ width: number; height: number }>; height: number }) =>
    cloneElement(children, { width: 480, height }),
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const emptyStats = {
  total_projects: 0, active_projects: 0, total_tasks: 0, completed_tasks: 0,
  total_issues: 0, resolved_issues: 0, avg_quality_score: 0, issues_by_type: {},
};

function renderDashboard(responses: Record<string, unknown>) {
  const data: Record<string, unknown> = {
    "/projects/stats": emptyStats,
    "/rules": { items: [] },
    "/prompts": { items: [] },
    "/projects/": [],
    "/agent-tasks/": [],
    ...responses,
  };
  const get = vi.spyOn(apiClient, "get").mockImplementation(async url => ({ data: await data[url] }));
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Dashboard /></MemoryRouter>);
  return get;
}

it("renders the risk overview, severity distribution and top risk types independently of config statistics", async () => {
  let finishRules!: (value: { items: { rules_count: number; enabled_rules_count: number }[] }) => void;
  const responses: Record<string, unknown> = {
    "/projects/stats": {
      ...emptyStats,
      total_projects: 41, active_projects: 12, total_tasks: 11, completed_tasks: 10,
      total_issues: 16, resolved_issues: 2, avg_quality_score: 88.5,
      issues_by_type: { bug: 5, security: 4, sql_injection: 3, custom: 2, performance: 1, style: 1 },
    },
    "/rules": new Promise(resolve => { finishRules = resolve; }),
    "/prompts": { items: [] },
    "/projects/": [
      {
        id: "p1", name: "Payment API", description: "Public payment endpoints", is_active: true,
        created_at: "2026-01-02T00:00:00Z", issue_count: 9, task_count: 3, avg_quality_score: 76.5,
      },
      {
        id: "p2", name: "Docs site", description: "Documentation", is_active: true,
        created_at: "2026-01-01T00:00:00Z", issue_count: 0, task_count: 1, avg_quality_score: 0,
      },
    ],
    "/agent-tasks/": [
      {
        id: "t1", name: "Task completed", status: "completed", analysis_mode: "agent_audit",
        created_at: "2026-01-03T00:00:00Z", completed_at: "2026-01-03T10:00:00Z", quality_score: 90,
        findings_count: 5, verified_count: 2,
        critical_count: 1, high_count: 2, medium_count: 1, low_count: 1,
      },
      {
        id: "t2", name: "Task running", status: "running", analysis_mode: "file_scan",
        created_at: "2026-01-04T00:00:00Z", quality_score: 0,
        findings_count: 0, critical_count: 0, high_count: 0, medium_count: 0, low_count: 0,
      },
    ],
  };
  const get = renderDashboard(responses);

  expect(await screen.findByText("41")).toBeVisible();
  expect(await screen.findByText("14")).toBeVisible();

  const severityLegend = await screen.findByRole("list", { name: "风险等级分布" });
  const severityRows = within(severityLegend).getAllByRole("listitem");
  expect(severityRows).toHaveLength(4);
  expect(within(severityRows[0]).getByText("严重")).toBeVisible();
  expect(within(severityRows[0]).getByText("1 (20%)")).toBeVisible();
  expect(severityRows[0].querySelector('[aria-hidden="true"]')).toHaveStyle({ backgroundColor: "#dc2626" });
  expect(within(severityRows[1]).getByText("高危")).toBeVisible();
  expect(within(severityRows[1]).getByText("2 (40%)")).toBeVisible();
  expect(within(severityRows[3]).getByText("低危")).toBeVisible();

  const riskTypes = await screen.findByRole("list", { name: "主要漏洞类型" });
  const riskRows = within(riskTypes).getAllByRole("listitem");
  expect(riskRows).toHaveLength(5);
  expect(within(riskRows[0]).getByText("潜在Bug")).toBeVisible();
  expect(within(riskRows[0]).getByText("5")).toBeVisible();
  expect(within(riskRows[1]).getByText("安全问题")).toBeVisible();
  expect(within(riskRows[2]).getByText("sql_injection")).toBeVisible();
  expect(within(riskRows[3]).getByText("custom")).toBeVisible();
  expect(within(riskRows[4]).getByText("性能问题")).toBeVisible();
  expect(screen.getByText("共 6 类")).toBeVisible();

  const paymentLink = (await screen.findByText("Payment API")).closest("a");
  expect(paymentLink).not.toBeNull();
  expect(paymentLink).toHaveAttribute("href", "/projects/p1");
  expect(within(paymentLink!).getByTitle("发现问题")).toHaveTextContent("9");
  expect(within(paymentLink!).getByTitle("审计任务")).toHaveTextContent("3");
  expect(within(paymentLink!).getByTitle("质量评分")).toHaveTextContent("76.5");

  const completedTaskLink = (await screen.findByText("Task completed")).closest("a");
  expect(completedTaskLink).toHaveAttribute("href", "/agent-audit/t1");
  expect(within(completedTaskLink!).getByText("严重 1")).toBeVisible();
  expect(within(completedTaskLink!).getByText("高危 2")).toBeVisible();
  const runningTaskLink = (await screen.findByText("Task running")).closest("a");
  expect(within(runningTaskLink!).getByText("未发现问题")).toBeVisible();

  const recentTasksSection = screen.getByRole("heading", { name: "最近任务" }).closest("section")!;
  expect(within(recentTasksSection).getByRole("link", { name: /查看全部/ })).toHaveAttribute("href", "/agent-audit/tasks");

  expect(screen.queryByText("数据库模式")).toBeNull();
  expect(screen.queryByText("最新活动")).toBeNull();

  finishRules({ items: [{ rules_count: 5, enabled_rules_count: 2 }] });
  expect(await screen.findByText("2/5")).toBeVisible();
  expect(get.mock.calls.map(([url]) => url).sort()).toEqual(Object.keys(responses).sort());
});

it("shows a single severity in the legend and tooltip with a seamless, unlabeled donut", async () => {
  renderDashboard({
    "/agent-tasks/": [{
      id: "t1", name: "Critical task", status: "completed", analysis_mode: "agent_audit",
      created_at: "2026-01-01T00:00:00Z", critical_count: 42, high_count: 0, medium_count: 0, low_count: 0,
    }],
  });
  const legend = await screen.findByRole("list", { name: "风险等级分布" });
  const row = within(legend).getByRole("listitem");
  expect(within(row).getByText("严重")).toBeVisible();
  expect(within(row).getByText("42 (100%)")).toBeVisible();
  expect(row.querySelector('[aria-hidden="true"]')).toHaveStyle({ backgroundColor: "#dc2626" });

  await waitFor(() => {
    const slice = screen.getByRole("img");
    expect(slice).toHaveAttribute("stroke", "none");
    expect(slice).toHaveAttribute("stroke-width", "0");
    expect(slice.getAttribute("d")).toContain("A 44,44");
    const svg = slice.closest("svg");
    expect(svg).not.toBeNull();
    expect(svg!.querySelector("text")).toBeNull();
  });

  fireEvent.mouseEnter(screen.getByRole("img"));
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip).toHaveClass("bg-popover", "text-popover-foreground");
  expect(tooltip).toHaveTextContent(/^严重42 \(100%\)$/);
  expect(tooltip.querySelector('[aria-hidden="true"]')).toHaveStyle({ backgroundColor: "#dc2626" });
});

it("aggregates completed tasks per day and shows the average and task count in the quality tooltip", async () => {
  renderDashboard({
    "/agent-tasks/": [
      {
        id: "0", name: "Task 0", status: "completed", analysis_mode: "agent_audit",
        created_at: "2026-01-06T09:15:04", completed_at: "2026-01-06T09:15:04", quality_score: 95.54,
      },
      {
        id: "1", name: "Task 1", status: "completed", analysis_mode: "agent_audit",
        created_at: "2026-01-06T09:15:20", completed_at: "2026-01-06T09:15:20", quality_score: 100,
      },
      {
        id: "2", name: "Task 2", status: "completed", analysis_mode: "agent_audit",
        created_at: "2026-01-07T12:00:00", completed_at: "2026-01-07T12:00:00", quality_score: 80,
      },
    ],
  });
  const completedAt = "2026-01-06T09:15:04";
  const day = new Date(completedAt).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
  const tickLabels = await screen.findAllByText(day);
  const tickLabel = tickLabels.find(node => node.closest(".recharts-xAxis"));
  expect(tickLabel).toBeDefined();
  const chart = tickLabel!.closest(".recharts-wrapper")!;
  const tick = tickLabel!.closest("text")!;
  fireEvent.mouseMove(chart, { clientX: Number(tick.getAttribute("x")), clientY: 40 });
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip).toHaveClass("bg-popover", "text-popover-foreground");
  expect(within(tooltip).getByText(
    new Date(completedAt).toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" })
  )).toBeVisible();
  expect(tooltip).toHaveTextContent("质量分: 97.8");
  expect(tooltip).toHaveTextContent("2 个任务");
});

it("links unified tasks to the Agent workspace and labels each analysis mode", async () => {
  renderDashboard({
    "/agent-tasks/": [
      {
        id: "scan-task", project_name: "Quick repo", name: "Quick scan", analysis_mode: "file_scan",
        status: "completed", created_at: "2026-01-02T00:00:00Z", completed_at: "2026-01-02T00:05:00Z",
        quality_score: 88, findings_count: 1,
      },
      {
        id: "audit-task", project_name: "Audit repo", name: "Deep audit", analysis_mode: "agent_audit",
        status: "completed", created_at: "2026-01-03T00:00:00Z", completed_at: "2026-01-03T00:05:00Z",
        quality_score: 92, findings_count: 2,
      },
    ],
  });

  const scanName = await screen.findByText("Quick scan");
  const scanLinks = screen.getAllByRole("link").filter(link => link.getAttribute("href") === "/agent-audit/scan-task");
  const auditLinks = screen.getAllByRole("link").filter(link => link.getAttribute("href") === "/agent-audit/audit-task");

  expect(scanLinks).not.toHaveLength(0);
  expect(auditLinks).not.toHaveLength(0);
  expect(scanLinks.every(link => within(link).queryByText("快速扫描") !== null)).toBe(true);
  expect(auditLinks.every(link => within(link).queryByText("Agent 审计") !== null)).toBe(true);
  expect(scanName.closest("a")).toHaveAttribute("href", "/agent-audit/scan-task");
});