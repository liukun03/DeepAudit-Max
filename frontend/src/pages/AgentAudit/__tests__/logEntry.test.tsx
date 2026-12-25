import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LogEntry } from "../components/LogEntry";
import { emptyTrace, reduceTrace } from "../trace";

afterEach(cleanup);

it("expands each full block independently of its 2,000-character preview", async () => {
  const user = userEvent.setup();
  const input = "input ".repeat(500);
  const output = "output ".repeat(500);
  const payload = { explanation: "detail ".repeat(500) };
  const { rows } = reduceTrace(emptyTrace(), [
    { type: "tool_call", tool_name: "read", tool_input: input },
    { type: "tool_result", tool_name: "read", tool_output: output },
    { type: "info", message: "event", payload },
  ]);
  const props = { agentId: "", agentName: "", onAgent: vi.fn(), onFinding: vi.fn() };
  const [tool, event] = rows;
  render(<ol>
    <LogEntry {...props} row={tool} call={tool.kind === "tools" ? tool.calls[0] : undefined} />
    <LogEntry {...props} row={event} />
  </ol>);
  expect(document.querySelector("pre")).toBeNull();
  await user.click(screen.getByRole("button", { name: "展开 read" }));
  await user.click(screen.getByRole("button", { name: "展开 event" }));
  const contents = [input, output, JSON.stringify(payload, null, 2)];
  const blocks = Array.from(document.querySelectorAll("pre"));
  expect(blocks.map(block => block.textContent)).toEqual(contents.map(text => text.slice(0, 2_000)));
  for (const [index, block] of blocks.entries()) {
    const actions = within(block.parentElement!);
    await user.click(actions.getByRole("button", { name: "显示完整内容" }));
    expect(block.textContent).toBe(contents[index]);
    await user.click(actions.getByRole("button", { name: "收起" }));
    expect(block.textContent).toBe(contents[index].slice(0, 2_000));
  }
});

it("localizes fixed phase, agent, and warning messages without changing raw detail", () => {
  const { rows } = reduceTrace(emptyTrace(), [
    { event_type: "phase_start", message: "baseline" },
    { event_type: "warning", message: "Sandbox unavailable. Continuing with the source index. Docker timeout" },
    { event_type: "phase_start", message: "architect" },
    { event_type: "agent_start", message: "Architect" },
    { event_type: "warning", message: "Repeated identical tool calls" },
  ]);
  const props = { agentId: "", agentName: "", onAgent: vi.fn(), onFinding: vi.fn() };
  render(<ol>{rows.map(row => <LogEntry key={row.key} {...props} row={row} />)}</ol>);

  expect(screen.getByText("基线分析")).toBeVisible();
  expect(screen.getByText("沙箱不可用，将基于源码索引继续分析。 Docker timeout")).toBeVisible();
  expect(screen.getByText("架构规划")).toBeVisible();
  expect(screen.getByText("架构分析")).toBeVisible();
  expect(screen.getByText("重复调用相同工具")).toBeVisible();
});

it("localizes the fixed orchestration result summary", async () => {
  const user = userEvent.setup();
  const message = "6/6 slices completed, 12 findings accepted, 1 rejected.";
  const { rows } = reduceTrace(emptyTrace(), [
    { event_type: "task_complete", message, payload: { status: "completed" } },
  ]);
  const props = { agentId: "", agentName: "", onAgent: vi.fn(), onFinding: vi.fn() };
  render(<LogEntry {...props} row={rows[0]} />);

  expect(screen.getByText("已完成 6/6 个切片，采纳 12 个发现，拒绝 1 个。")).toBeVisible();
  await user.click(screen.getByRole("button", { name: /展开 已完成 6\/6 个切片/ }));
  expect(screen.getAllByText("已完成 6/6 个切片，采纳 12 个发现，拒绝 1 个。")).toHaveLength(2);
  expect(screen.getByText(/"status": "completed"/)).toBeVisible();
});

it("expands and collapses completed thoughts and Agent output", async () => {
  const user = userEvent.setup();
  const { rows } = reduceTrace(emptyTrace(), [
    { event_type: "thinking", message: "分析调用链", payload: { channel: "reasoning" } },
    { event_type: "thinking", message: "最终审计结论", payload: { channel: "thinking" } },
  ]);
  const props = { agentId: "", agentName: "", onAgent: vi.fn(), onFinding: vi.fn() };
  render(<ol>{rows.map(row => <LogEntry key={row.key} {...props} row={row} />)}</ol>);

  expect(screen.queryByText("分析调用链")).not.toBeInTheDocument();
  expect(screen.queryByText("最终审计结论")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "展开 推理记录" }));
  expect(screen.getByText("分析调用链")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "收起 推理记录" }));
  expect(screen.queryByText("分析调用链")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "展开 Agent 输出" }));
  expect(screen.getByText("最终审计结论")).toBeVisible();
});

it("keeps a streaming thought expanded until the user collapses it", async () => {
  const user = userEvent.setup();
  const { rows } = reduceTrace(emptyTrace(), [
    { event_type: "reasoning_delta", payload: { accumulated: "正在定位危险汇点" } },
  ]);
  const props = { agentId: "", agentName: "", onAgent: vi.fn(), onFinding: vi.fn() };
  render(<LogEntry {...props} row={rows[0]} />);

  expect(screen.getByText("正在定位危险汇点")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "收起 推理记录" }));
  expect(screen.queryByText("正在定位危险汇点")).not.toBeInTheDocument();
});

it("localizes file scan events without presenting Agent identity or verification semantics", () => {
  const { rows } = reduceTrace(emptyTrace(), [
    { event_type: "agent_start", agent_id: "orchestrator", message: "File scan started for 3 file(s)" },
    { event_type: "progress", agent_id: "orchestrator", message: "Scanned src/a.ts: 2 issue(s)", payload: { file: "src/a.ts", issues: 2 } },
    { event_type: "warning", agent_id: "orchestrator", message: "File scan failed for src/b.ts: timeout" },
    { event_type: "agent_complete", agent_id: "orchestrator", message: "File scan completed: 2 finding(s)" },
    { event_type: "error", agent_id: "orchestrator", message: "File scan failed" },
    { event_type: "error", agent_id: "orchestrator", message: "File scan cancelled" },
    { event_type: "task_complete", agent_id: "orchestrator", message: "File scan partial", payload: { status: "partial" } },
  ]);
  const props = { agentId: "orchestrator", agentName: "File Scan", fileScan: true, onAgent: vi.fn(), onFinding: vi.fn() };
  render(<ol>{rows.map(row => <LogEntry key={row.key} {...props} row={row} />)}</ol>);

  expect(screen.getByText("文件扫描已开始：3 个文件")).toBeVisible();
  expect(screen.getByText("已扫描 src/a.ts：2 个问题")).toBeVisible();
  expect(screen.getByText("文件扫描失败（src/b.ts）：timeout")).toBeVisible();
  expect(screen.getByText("文件扫描完成：共 2 个发现")).toBeVisible();
  expect(screen.getByText("文件扫描失败")).toBeVisible();
  expect(screen.getByText("文件扫描已取消")).toBeVisible();
  expect(screen.getByText("文件扫描部分完成")).toBeVisible();
  expect(screen.getAllByText("扫描").length).toBeGreaterThan(0);
  expect(screen.queryByText("智能体")).toBeNull();
  expect(screen.queryByRole("button", { name: /筛选 Agent File Scan/ })).toBeNull();
});
