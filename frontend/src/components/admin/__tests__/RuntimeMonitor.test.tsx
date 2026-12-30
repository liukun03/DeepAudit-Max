import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cloneElement, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import i18n from "@/i18n";
import type { AdminRuntimeSnapshot } from "@/shared/api/adminRuntime";
import { api } from "@/shared/api/database";
import { apiClient } from "@/shared/api/serverClient";
import { RuntimeMonitor } from "../RuntimeMonitor";
import {
  postgresService,
  redisService,
  runningContainer,
  runtimeSnapshot,
  stoppedContainer,
} from "./runtimeFixture";

const databaseHealth = {
  status: "healthy" as const,
  database_connected: true,
  total_records: 1234,
  issues: [],
  warnings: [],
};

vi.mock("recharts", async importOriginal => ({
  ...await importOriginal<typeof import("recharts")>(),
  ResponsiveContainer: ({
    children,
    height,
  }: {
    children: ReactElement<{ width: number; height: number }>;
    height: number;
  }) => cloneElement(children, { width: 480, height }),
}));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.spyOn(api, "checkDatabaseHealth").mockResolvedValue(databaseHealth);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function mockSnapshot(data: AdminRuntimeSnapshot = runtimeSnapshot) {
  return vi.spyOn(apiClient, "get").mockResolvedValue({ data });
}

async function openTab(name: string | RegExp) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name }));
}

it("places the refresh controls in the runtime monitoring header", async () => {
  mockSnapshot();
  render(<RuntimeMonitor />);

  const heading = await screen.findByRole("heading", { name: "Runtime Monitoring" });
  const header = heading.closest("header");
  expect(header).not.toBeNull();

  const headerScope = within(header as HTMLElement);
  expect(headerScope.getByText("Last updated", { exact: false })).toBeVisible();
  expect(headerScope.getByRole("switch", { name: "Auto-refresh every 15s" })).toBeVisible();
  expect(headerScope.getByRole("button", { name: "Refresh" })).toBeVisible();
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
});

it("groups runtime data into operational tabs and exposes status counts", async () => {
  const get = mockSnapshot();
  render(<RuntimeMonitor />);

  expect(await screen.findByRole("heading", { name: "Analysis Engine" })).toBeVisible();
  const tabs = screen.getByRole("tablist", { name: "Runtime monitoring sections" });
  expect(within(tabs).getByRole("tab", { name: /^Overview/ })).toHaveAttribute(
    "data-state",
    "active",
  );
  expect(within(tabs).getByRole("tab", { name: "Overview, 1 runtime issue" }))
    .toHaveTextContent("1");
  expect(within(tabs).getByRole("tab", { name: "Containers, 1 unhealthy service" }))
    .toHaveTextContent("1");
  expect(within(tabs).getByRole("tab", { name: "Active tasks, 1 active task" }))
    .toHaveTextContent("1");
  expect(screen.queryByText("sandbox-runner-1")).not.toBeInTheDocument();

  expect(screen.getByText("Current backend process")).toBeVisible();
  expect(screen.getByText("v2")).toBeVisible();
  expect(screen.getByText("4242")).toBeVisible();
  expect(
    within(screen.getByRole("region", { name: "Analysis Engine" }))
      .getByText("Joern deep analysis"),
  ).toBeVisible();
  expect(screen.getByText("Docker available")).toBeVisible();
  expect(screen.getByText("Running services").nextElementSibling).toHaveTextContent("1");
  expect(screen.getByText("Stopped services").nextElementSibling).toHaveTextContent("1");
  expect(screen.getByText("Unhealthy services").nextElementSibling).toHaveTextContent("1");
  expect(screen.getByText("Running sandboxes").nextElementSibling).toHaveTextContent("1");
  expect(screen.getByText("Stopped sandboxes").nextElementSibling).toHaveTextContent("1");

  const queue = within(await screen.findByRole("region", { name: "Task Queue" }));
  expect(queue.getByText("Queued jobs").nextElementSibling).toHaveTextContent("2");
  expect(queue.getByText("Running jobs").nextElementSibling).toHaveTextContent("1");
  expect(queue.getByText("Succeeded jobs (all time)").nextElementSibling).toHaveTextContent("7");
  expect(queue.getByText("Failed jobs (all time)").nextElementSibling).toHaveTextContent("1");
  expect(queue.getByText("Cancelled jobs (all time)").nextElementSibling).toHaveTextContent("0");
  expect(queue.getByText("Oldest wait").nextElementSibling).toHaveTextContent("30s");
  expect(queue.getByText("Cumulative history")).toBeVisible();
  expect(queue.getByText("By job kind")).toBeVisible();
  const agentKind = queue.getByText("1 queued · 1 running").closest("div");
  expect(agentKind).toHaveAttribute(
    "title",
    "1 queued · 1 running · 5 succeeded · 1 failed · 0 cancelled",
  );
  expect(queue.queryByText("Fast scan")).not.toBeInTheDocument();
  expect(queue.getByRole("columnheader", { name: "Priority" })).toBeVisible();
  expect(queue.getByText("worker-a · 1")).toBeVisible();
  const queueRow = within(queue.getByText("task-1").closest("tr")!);
  expect(queueRow.getByText("Agent audit")).toBeVisible();
  expect(queueRow.getByRole("link", { name: "task-1" }))
    .toHaveAttribute("href", "/agent-audit/task-1");
  expect(queueRow.getByText("worker-a")).toBeVisible();
  expect(queueRow.getByText("Expired")).toBeVisible();
  expect(queueRow.getByText("1")).toBeVisible();

  const database = within(
    await screen.findByRole("region", { name: "Database health" }),
  );
  expect(database.getAllByText("Healthy")).toHaveLength(1);
  expect(database.getByText("Healthy")).toBeVisible();
  expect(database.getByText("Project/task/analysis records:")).toBeVisible();
  expect(database.getByText("1,234")).toBeVisible();

  await openTab(/^Containers/);
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  const services = within(screen.getByRole("region", { name: "Service Containers" }));
  expect(services.getByText("1 unhealthy")).toBeVisible();
  const redisRow = within(services.getByText("Redis").closest("tr")!);
  expect(redisRow.getByText("8-task-redis-1")).toBeVisible();
  expect(redisRow.getByText("Running")).toBeVisible();
  expect(redisRow.getByText("Unhealthy")).toBeVisible();
  expect(redisRow.getByText("redis:7-alpine")).toBeVisible();
  expect(redisRow.getByText("3.3%")).toBeVisible();
  expect(redisRow.getByText("64 MB")).toBeVisible();
  expect(redisRow.getByText("12.5% / 512 MB")).toBeVisible();
  expect(redisRow.getByText("1h")).toBeVisible();
  expect(redisRow.getByRole("button", { name: "Restart" })).toBeEnabled();
  expect(redisRow.getByRole("button", { name: "Restart" })).toHaveClass("cyber-btn-outline-info");
  expect(redisRow.getByRole("button", { name: "Stop" })).toBeEnabled();
  expect(redisRow.getByRole("button", { name: "Stop" })).toHaveClass("cyber-btn-outline-danger");

  const postgresRow = within(services.getByText("PostgreSQL").closest("tr")!);
  expect(postgresRow.getByText("Stopped")).toBeVisible();
  expect(postgresRow.getByText("Start")).toBeVisible();
  expect(postgresRow.getByRole("button", { name: "Start" })).toBeEnabled();
  expect(postgresRow.getByRole("button", { name: "Start" })).toHaveClass("cyber-btn-outline-success");

  const runningRow = within(screen.getByText("sandbox-runner-1").closest("tr")!);
  expect(runningRow.getByText("deepaudit/sandbox:latest")).toBeVisible();
  expect(runningRow.getByText("Payment API audit")).toBeVisible();
  expect(runningRow.getByText("task-1")).toBeVisible();
  expect(runningRow.getByText("Project")).toBeVisible();
  expect(runningRow.getByText("Payments")).toBeVisible();
  expect(runningRow.getByText("Submitted by")).toBeVisible();
  expect(runningRow.getByText("Liu Kun")).toBeVisible();
  expect(runningRow.getByText("run-1")).toBeVisible();
  expect(runningRow.getByText("42.5%")).toBeVisible();
  expect(runningRow.getByText("512 MB")).toBeVisible();
  expect(runningRow.getByText("50% / 1 GB")).toBeVisible();
  expect(runningRow.getByText("2h 1m")).toBeVisible();
  expect(runningRow.getByText("2")).toBeVisible();
  expect(runningRow.getByRole("button", { name: "Stop" })).toBeEnabled();

  const stoppedRow = within(screen.getByText("sandbox-runner-2").closest("tr")!);
  expect(stoppedRow.getByText("No task linked")).toBeVisible();
  expect(stoppedRow.getByText("Resource metrics unavailable: stats unavailable")).toBeVisible();
  expect(stoppedRow.getByText("Exit code 1")).toBeVisible();
  expect(stoppedRow.getByRole("button", { name: "Start" })).toBeEnabled();

  await openTab("Performance");
  await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
  const resources = within(screen.getByRole("region", { name: "Runtime Resources" }));
  expect(resources.getByText("Linux")).toBeVisible();
  expect(resources.getByText("CPU usage").nextElementSibling).toHaveTextContent("36.5%");
  expect(resources.getByText("8 logical cores")).toBeVisible();
  expect(resources.getByText("Memory usage").nextElementSibling).toHaveTextContent("37.5%");
  expect(resources.getByText("12 GB used / 32 GB total")).toBeVisible();
  expect(resources.getByText("Disk usage").nextElementSibling).toHaveTextContent("50%");
  expect(resources.getByText("1 TB used / 2 TB total · /")).toBeVisible();
  expect(resources.getByText("System load").nextElementSibling).toHaveTextContent("1.23 / 0.99 / 0.88");
  expect(resources.getByText("Backend process")).toBeVisible();
  expect(resources.getByText("PID 5252")).toBeVisible();
  expect(resources.getByText("Process CPU").nextElementSibling).toHaveTextContent("1.2%");
  expect(resources.getByText("Resident memory").nextElementSibling).toHaveTextContent("512 MB");
  expect(resources.getByText("Threads").nextElementSibling).toHaveTextContent("18");
  expect(resources.getByText("Uptime").nextElementSibling).toHaveTextContent("1h");

  const performance = within(screen.getByRole("region", { name: "Last 24 Hours" }));
  expect(performance.getByText("Avg. active duration").nextElementSibling)
    .toHaveTextContent("1m 30s");
  expect(performance.getByText("Avg. output speed").nextElementSibling)
    .toHaveTextContent("10 tokens/s");
  expect(performance.getByText("Avg. output speed").nextElementSibling)
    .toHaveAttribute("title", "10 tokens/s");
  expect(
    performance.getByText("18K output tokens · 41.2K tokens/min total (input + output)"),
  ).toHaveAttribute(
    "title",
    "18,000 output tokens · 41,152.2 tokens/min total (input + output)",
  );
  expect(performance.getByText("Estimated cost").nextElementSibling).toHaveTextContent("¥90.00");
  expect(performance.getByText("Converted at 1 USD = ¥7.20")).toBeVisible();
  expect(performance.getByText("Total token usage").nextElementSibling).toHaveTextContent("1.2M");
  expect(performance.getByText("Now: 1 running · 1 queued")).toBeVisible();
  expect(performance.getByText("Tool calls").nextElementSibling).toHaveTextContent("342");
  expect(performance.getByText("Avg. tool latency").nextElementSibling).toHaveTextContent("125 ms");
  expect(screen.getByRole("img", { name: "24-hour Trend" })).toBeVisible();

  await openTab(/^Active tasks/);
  await waitFor(() => expect(get).toHaveBeenCalledTimes(4));
  expect(screen.getByText("Gateway API audit")).toBeVisible();
  expect(screen.getByText("Gateway")).toBeVisible();
  expect(screen.getByText("64.5%")).toBeVisible();
  expect(screen.getByText("2m 5s")).toBeVisible();
  const activeTasks = within(screen.getByRole("region", { name: "Active Tasks" }));
  const gatewayTask = within(activeTasks.getByText("Gateway API audit").closest("tr")!);
  expect(gatewayTask.getByRole("link", { name: "Gateway API audit" }))
    .toHaveAttribute("href", "/agent-audit/task-active");
  expect(gatewayTask.getByText("Analysis")).toBeVisible();
  expect(gatewayTask.getByText("4.3K")).toHaveAttribute("title", "4,321 tokens");

  expect(get.mock.calls.map(([url]) => url)).toEqual([
    "/admin/runtime",
    "/admin/runtime",
    "/admin/runtime",
    "/admin/runtime",
  ]);
});

it("keeps performance and trend on the same time window", async () => {
  const get = mockSnapshot();
  const user = userEvent.setup();
  render(<RuntimeMonitor />);

  await openTab("Performance");
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  const performancePanel = within(
    screen.getByRole("region", { name: "Last 24 Hours" }),
  );
  const trendPanel = within(
    screen.getByRole("region", { name: "24-hour Trend" }),
  );

  expect(performancePanel.getByRole("button", { name: "24 hours" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(performancePanel.getByRole("button", { name: "7 days" }))
    .toHaveAttribute("aria-pressed", "false");
  expect(trendPanel.getByRole("button", { name: "24 hours" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(trendPanel.getByRole("button", { name: "7 days" }))
    .toHaveAttribute("aria-pressed", "false");
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenCalledWith("/admin/runtime");

  await user.click(performancePanel.getByRole("button", { name: "7 days" }));

  expect(performancePanel.getByText("Tasks in 7d").nextElementSibling)
    .toHaveTextContent("32");
  expect(
    performancePanel.getByText("Completed 24 · Failed 6 · Cancelled 2 · 75% success rate"),
  ).toBeVisible();
  expect(trendPanel.getByRole("heading", { name: "7-day Trend" })).toBeVisible();
  expect(screen.getByRole("img", { name: "7-day Trend" })).toBeVisible();
  expect(trendPanel.getByRole("button", { name: "7 days" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(get).toHaveBeenCalledTimes(2);

  await user.click(trendPanel.getByRole("button", { name: "24 hours" }));

  expect(screen.getByRole("heading", { name: "Last 24 Hours" })).toBeVisible();
  expect(screen.getByRole("img", { name: "24-hour Trend" })).toBeVisible();
  expect(performancePanel.getByRole("button", { name: "24 hours" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(trendPanel.getByRole("button", { name: "7 days" }))
    .toHaveAttribute("aria-pressed", "false");
  expect(get).toHaveBeenCalledTimes(2);
});

it("refreshes the snapshot when entering containers, performance and active task tabs", async () => {
  const get = vi.spyOn(apiClient, "get")
    .mockResolvedValueOnce({ data: runtimeSnapshot })
    .mockResolvedValueOnce({
      data: {
        ...runtimeSnapshot,
        services: [{ ...redisService, name: "8-task-redis-1-refreshed" }, postgresService],
      },
    })
    .mockResolvedValueOnce({
      data: {
        ...runtimeSnapshot,
        resources: { ...runtimeSnapshot.resources, cpu_percent: 12.5 },
      },
    })
    .mockResolvedValueOnce({
      data: {
        ...runtimeSnapshot,
        active_task_count: 2,
        active_tasks: [
          ...runtimeSnapshot.active_tasks,
          {
            ...runtimeSnapshot.active_tasks[0],
            id: "task-refreshed",
            name: "Refreshed active task",
          },
        ],
      },
    });
  const user = userEvent.setup();
  render(<RuntimeMonitor />);

  expect(await screen.findByText("Current backend process")).toBeVisible();
  expect(get).toHaveBeenCalledTimes(1);

  await openTab(/^Containers/);
  expect(await screen.findByText("8-task-redis-1-refreshed")).toBeVisible();
  expect(get).toHaveBeenCalledTimes(2);

  await openTab("Performance");
  const resources = within(await screen.findByRole("region", { name: "Runtime Resources" }));
  await waitFor(() =>
    expect(resources.getByText("CPU usage").nextElementSibling).toHaveTextContent("12.5%"),
  );
  expect(get).toHaveBeenCalledTimes(3);

  await openTab(/^Active tasks/);
  const activeTasks = within(await screen.findByRole("region", { name: "Active Tasks" }));
  expect(await activeTasks.findByText("Refreshed active task")).toBeVisible();
  expect(get).toHaveBeenCalledTimes(4);
});

it("translates active task phase values into Chinese", async () => {
  await i18n.changeLanguage("zh");
  mockSnapshot({
    ...runtimeSnapshot,
    active_task_count: 2,
    active_tasks: [
      {
        ...runtimeSnapshot.active_tasks[0],
        id: "task-baseline",
        name: "基线审计任务",
        current_phase: "baseline",
      },
      {
        ...runtimeSnapshot.active_tasks[0],
        id: "task-hunt",
        name: "并行挖掘任务",
        current_phase: "hunting",
      },
    ],
  });
  render(<RuntimeMonitor />);

  await openTab(/^活跃任务/);
  const activeTasks = within(
    screen.getByRole("region", { name: "活跃任务" }),
  );
  const baselineRow = within(activeTasks.getByText("基线审计任务").closest("tr")!);
  expect(baselineRow.getByText("基线分析")).toBeVisible();
  expect(baselineRow.queryByText("baseline")).not.toBeInTheDocument();

  const huntingRow = within(activeTasks.getByText("并行挖掘任务").closest("tr")!);
  expect(huntingRow.getByText("并行挖掘")).toBeVisible();
  expect(huntingRow.queryByText("hunting")).not.toBeInTheDocument();
});

it("shows explicit unknown ownership when a sandbox task record no longer exists", async () => {
  const orphanedContainer = {
    ...stoppedContainer,
    task_id: "deleted-task",
    task_name: null,
    project_id: null,
    project_name: null,
    created_by: null,
    created_by_name: null,
    run_id: "run-orphaned",
  };
  mockSnapshot({
    ...runtimeSnapshot,
    containers: [orphanedContainer],
  });
  render(<RuntimeMonitor />);

  await openTab(/^Containers/);
  const row = within(
    screen.getByText(orphanedContainer.name).closest("tr")!,
  );
  expect(row.getByText("deleted-task")).toBeVisible();
  expect(row.getByText("Unknown project")).toBeVisible();
  expect(row.getByText("Unknown user")).toBeVisible();
  expect(row.getByText("run-orphaned")).toBeVisible();
});

it("keeps auto-refresh disabled by default and starts a 15-second cadence only when enabled", async () => {
  const get = mockSnapshot();
  render(<RuntimeMonitor />);

  expect(await screen.findByText("Current backend process")).toBeVisible();
  const autoRefresh = screen.getByRole("switch", { name: "Auto-refresh every 15s" });
  expect(autoRefresh).not.toBeChecked();
  expect(get).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(api.checkDatabaseHealth).toHaveBeenCalledTimes(1));

  vi.useFakeTimers();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(get).toHaveBeenCalledTimes(1);
  expect(api.checkDatabaseHealth).toHaveBeenCalledTimes(1);

  fireEvent.click(autoRefresh);
  expect(autoRefresh).toBeChecked();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(get).toHaveBeenCalledTimes(2);
  expect(api.checkDatabaseHealth).toHaveBeenCalledTimes(2);
});

it("shows a resource probe failure without hiding other runtime data", async () => {
  mockSnapshot({
    ...runtimeSnapshot,
    resources: {
      ...runtimeSnapshot.resources,
      available: false,
      error: "memory probe failed",
      cpu_percent: null,
      memory_used_bytes: null,
      memory_percent: null,
      disk_used_bytes: null,
      disk_percent: null,
      load_average: null,
    },
  });
  render(<RuntimeMonitor />);

  expect(await screen.findByRole("heading", { name: "Analysis Engine" })).toBeVisible();
  await openTab("Performance");
  const resources = within(await screen.findByRole("region", { name: "Runtime Resources" }));
  expect(resources.getByRole("note")).toHaveTextContent(
    "Some resource metrics could not be collected: memory probe failed",
  );
  expect(
    resources.getByText("CPU, memory and disk metrics are unavailable in this runtime environment."),
  ).toBeVisible();
  expect(resources.getByText("PID 5252")).toBeVisible();
});

it.each([
  {
    action: "Stop",
    button: "Stop",
    container: runningContainer,
    endpoint: "/admin/runtime/containers/container-1/stop",
    title: "Stop sandbox container",
    success: "Sandbox container stopped",
  },
  {
    action: "Start",
    button: "Start",
    container: stoppedContainer,
    endpoint: "/admin/runtime/containers/container-2/start",
    title: "Start sandbox container",
    success: "Sandbox container started",
  },
] as const)(
  "confirms $action, sends the request and reloads the runtime snapshot",
  async ({ action, button, container, endpoint, title, success }) => {
    const get = mockSnapshot();
    const post = vi.spyOn(apiClient, "post").mockResolvedValue({
      data: { message: "ok", container },
    });
    const successToast = vi.spyOn(toast, "success");
    const user = userEvent.setup();
    render(<RuntimeMonitor />);

    await openTab(/^Containers/);
    const row = within(screen.getByText(container.name).closest("tr")!);
    await user.click(row.getByRole("button", { name: button }));
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText(title)).toBeVisible();
    if (action === "Stop") {
      expect(dialog.getByText(/interrupts any sandbox task/)).toBeVisible();
    }
    if (action === "Stop" && container.kind === "service") {
      expect(dialog.getByText(/Core service warning/)).toBeVisible();
    }
    expect(post).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(2);

    await user.click(dialog.getByRole("button", { name: button }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(endpoint));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    expect(successToast).toHaveBeenCalledWith(success);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  },
);

it.each([
  {
    action: "Restart",
    button: "Restart",
    confirmationClass: "cyber-btn-info",
    container: redisService,
    endpoint: "/admin/runtime/containers/service-redis/restart",
    title: "Restart service container",
    description: /briefly interrupts its connections/,
    success: "Service container restarted",
  },
  {
    action: "Stop",
    button: "Stop",
    confirmationClass: "cyber-btn-danger",
    container: redisService,
    endpoint: "/admin/runtime/containers/service-redis/stop",
    title: "Stop service container",
    description: /may interrupt tasks and requests that depend on it/,
    success: "Service container stopped",
  },
  {
    action: "Start",
    button: "Start",
    confirmationClass: "cyber-btn-success",
    container: postgresService,
    endpoint: "/admin/runtime/containers/service-postgres/start",
    title: "Start service container",
    description: /runtime overview will refresh after it starts/,
    success: "Service container started",
  },
] as const)(
  "confirms $action for a managed service and refreshes the runtime snapshot",
  async ({
    button,
    confirmationClass,
    container,
    endpoint,
    title,
    description,
    success,
  }) => {
    const get = mockSnapshot();
    const post = vi.spyOn(apiClient, "post").mockResolvedValue({
      data: { message: "ok", container },
    });
    const successToast = vi.spyOn(toast, "success");
    const user = userEvent.setup();
    render(<RuntimeMonitor />);

    await openTab(/^Containers/);
    const row = within(screen.getByText(container.name).closest("tr")!);
    await user.click(row.getByRole("button", { name: button }));
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText(title)).toBeVisible();
    expect(dialog.getByText(description)).toBeVisible();
    if (button === "Stop") {
      expect(dialog.getByText(/Core service warning/)).toBeVisible();
    }
    expect(dialog.getByRole("button", { name: button })).toHaveClass(confirmationClass);
    expect(post).not.toHaveBeenCalled();

    await user.click(dialog.getByRole("button", { name: button }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(endpoint));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    expect(successToast).toHaveBeenCalledWith(success);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  },
);

it("keeps the action result visible when the follow-up refresh fails", async () => {
  const get = vi.spyOn(apiClient, "get")
    .mockResolvedValueOnce({ data: runtimeSnapshot })
    .mockRejectedValue({
      response: { status: 503, data: { detail: "PostgreSQL is unavailable" } },
    });
  const stoppedRedis = {
    ...redisService,
    status: "exited",
    health_status: null,
    uptime_seconds: null,
    cpu_percent: null,
    memory_usage_bytes: null,
    memory_percent: null,
    can_start: true,
    can_stop: false,
    can_restart: false,
  };
  vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { message: "ok", container: stoppedRedis },
  });
  const user = userEvent.setup();
  render(<RuntimeMonitor />);

  await openTab(/^Containers/);
  const row = within(screen.getByText(redisService.name).closest("tr")!);
  await user.click(row.getByRole("button", { name: "Stop" }));
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Stop" }),
  );

  await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Refresh failed. Showing the last successful snapshot.",
  );
  expect(screen.getByText("PostgreSQL is unavailable")).toBeVisible();
  const updatedRow = within(
    screen.getByText(redisService.name).closest("tr")!,
  );
  expect(updatedRow.getByText("Stopped")).toBeVisible();
  expect(updatedRow.getByRole("button", { name: "Start" })).toBeEnabled();
});

it("preserves sandbox ownership when an action response omits task metadata", async () => {
  const get = vi.spyOn(apiClient, "get")
    .mockResolvedValueOnce({ data: runtimeSnapshot })
    .mockRejectedValue(new Error("refresh unavailable"));
  const stoppedWithoutOwnership = {
    ...runningContainer,
    status: "exited",
    health_status: null,
    uptime_seconds: null,
    cpu_percent: null,
    memory_usage_bytes: null,
    memory_percent: null,
    task_name: null,
    project_id: null,
    project_name: null,
    created_by: null,
    created_by_name: null,
    can_start: true,
    can_stop: false,
    can_restart: false,
  };
  vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { message: "ok", container: stoppedWithoutOwnership },
  });
  const user = userEvent.setup();
  render(<RuntimeMonitor />);

  await openTab(/^Containers/);
  const row = within(
    screen.getByText(runningContainer.name).closest("tr")!,
  );
  await user.click(row.getByRole("button", { name: "Stop" }));
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Stop" }),
  );

  await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
  const updatedRow = within(
    screen.getByText(runningContainer.name).closest("tr")!,
  );
  expect(updatedRow.getByText("Stopped")).toBeVisible();
  expect(updatedRow.getByText("Payment API audit")).toBeVisible();
  expect(updatedRow.getByText("Payments")).toBeVisible();
  expect(updatedRow.getByText("Liu Kun")).toBeVisible();
  expect(updatedRow.getByRole("button", { name: "Start" })).toBeEnabled();
});

it("keeps the confirmation open and shows the backend detail when a container action fails", async () => {
  mockSnapshot();
  vi.spyOn(apiClient, "post").mockRejectedValue({
    response: { status: 409, data: { detail: "Container cannot be stopped right now" } },
  });
  const errorToast = vi.spyOn(toast, "error");
  const user = userEvent.setup();
  render(<RuntimeMonitor />);

  await openTab(/^Containers/);
  const row = within(screen.getByText(runningContainer.name).closest("tr")!);
  await user.click(row.getByRole("button", { name: "Stop" }));
  const dialog = within(screen.getByRole("alertdialog"));
  await user.click(dialog.getByRole("button", { name: "Stop" }));

  expect(await dialog.findByRole("alert")).toHaveTextContent("Container cannot be stopped right now");
  expect(screen.getByRole("alertdialog")).toBeVisible();
  expect(errorToast).toHaveBeenCalledWith("Container cannot be stopped right now");
});

it("degrades to readable engine and performance data while Docker is unavailable", async () => {
  mockSnapshot({
    ...runtimeSnapshot,
    docker: {
      available: false,
      error: "Cannot connect to Docker daemon",
      running_containers: 0,
      stopped_containers: 0,
      running_services: 0,
      stopped_services: 0,
      unhealthy_services: 0,
    },
    containers: [],
    services: [],
  });
  render(<RuntimeMonitor />);

  expect(await screen.findByRole("heading", { name: "Analysis Engine" })).toBeVisible();
  expect(screen.getByText("Docker unavailable")).toBeVisible();
  expect(screen.getByText("Cannot connect to Docker daemon")).toBeVisible();
  await openTab("Performance");
  expect(
    within(screen.getByRole("region", { name: "Last 24 Hours" }))
      .getByText("Completed 9 · Failed 2 · Cancelled 1 · 75% success rate"),
  ).toBeVisible();
  await openTab(/^Containers/);
  expect(screen.getByText("Docker is unavailable, so managed containers cannot be listed.")).toBeVisible();
  expect(screen.getByText("Docker is unavailable, so service containers cannot be listed.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
});

it("preserves the last snapshot when a manual refresh fails", async () => {
  const get = vi.spyOn(apiClient, "get")
    .mockResolvedValueOnce({ data: runtimeSnapshot })
    .mockRejectedValue({
      response: { status: 503, data: { detail: "Runtime collector timed out" } },
    });
  const user = userEvent.setup();
  render(<RuntimeMonitor />);

  expect(await screen.findByText("Current backend process")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Refresh failed. Showing the last successful snapshot.",
  );
  expect(screen.getByText("Runtime collector timed out")).toBeVisible();
  expect(screen.getByText("Current backend process")).toBeVisible();
  await waitFor(() => expect(api.checkDatabaseHealth).toHaveBeenCalledTimes(2));
  await openTab(/^Containers/);
  expect(await screen.findByText(runningContainer.name)).toBeVisible();
  await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
});

it("shows an initial load alert and recovers on retry", async () => {
  vi.spyOn(apiClient, "get")
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: runtimeSnapshot });
  const user = userEvent.setup();
  render(<RuntimeMonitor />);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Could not load runtime status");
  await user.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Current backend process")).toBeVisible();
});

it("reports missing cost and sample coverage instead of zeros", async () => {
  const perf24 = runtimeSnapshot.performance_windows["24h"].performance;
  const perf7d = runtimeSnapshot.performance_windows["7d"].performance;
  mockSnapshot({
    ...runtimeSnapshot,
    performance_windows: {
      "24h": {
        ...runtimeSnapshot.performance_windows["24h"],
        performance: {
          ...perf24,
          total_tasks: 1,
          costed_tasks: 0,
          estimated_cost_usd: 0,
          estimated_cost_cny: 0,
          avg_active_duration_ms: null,
          duration_sample_count: 0,
          avg_tool_duration_ms: null,
          tool_latency_samples: 0,
        },
      },
      "7d": {
        ...runtimeSnapshot.performance_windows["7d"],
        performance: {
          ...perf7d,
          total_tasks: 5,
          costed_tasks: 4,
          avg_active_duration_ms: 90_000,
          duration_sample_count: 3,
          avg_tool_duration_ms: 125.4,
          tool_latency_samples: 2,
        },
      },
    },
  });
  const user = userEvent.setup();
  render(<RuntimeMonitor />);
  await openTab("Performance");
  const performance = within(screen.getByRole("region", { name: "Last 24 Hours" }));

  expect(performance.getByText("Estimated cost").nextElementSibling).toHaveTextContent("—");
  expect(performance.getByText("No task cost data in this window")).toBeVisible();
  expect(performance.getByText("Avg. active duration").nextElementSibling).toHaveTextContent("—");
  expect(performance.getByText("Avg. tool latency").nextElementSibling).toHaveTextContent("—");

  await user.click(performance.getByRole("button", { name: "7 days" }));

  expect(performance.getByText("Estimated cost").nextElementSibling).toHaveTextContent("¥406.80");
  expect(
    performance.getByText("Cost recorded for 4/5 tasks · converted at 1 USD = ¥7.20"),
  ).toBeVisible();
  expect(performance.getByText("Duration samples: 3/5 tasks")).toBeVisible();
  expect(performance.getByText("Based on 2 tool-call samples")).toBeVisible();
});

it("shows a truncation notice when more running jobs exist than displayed", async () => {
  mockSnapshot({
    ...runtimeSnapshot,
    queue: { ...runtimeSnapshot.queue, running_jobs_total: 120 },
  });
  render(<RuntimeMonitor />);
  const queue = within(await screen.findByRole("region", { name: "Task Queue" }));
  expect(queue.getByRole("status")).toHaveTextContent(
    "Showing the first 1 of 120 running jobs",
  );
});
