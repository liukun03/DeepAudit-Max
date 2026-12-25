import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import AnalysisHistoryPanel from "@/pages/instant-analysis/AnalysisHistoryPanel";
import type { InstantAnalysis } from "@/shared/types";

beforeEach(async () => {
  await i18n.changeLanguage("zh");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function record(index: number): InstantAnalysis {
  return {
    id: `analysis-${index}`,
    user_id: "member",
    username: "member",
    full_name: "测试成员",
    sequence: index,
    language: "python",
    analysis_result: "{}",
    issues_count: 0,
    quality_score: 100,
    analysis_time: 1,
    created_at: "2026-01-01T00:00:00Z",
    status: "completed",
  };
}

function renderPanel(
  page: number,
  total: number,
  records: InstantAnalysis[],
  options: {
    analyzingCount?: number;
    queuedCount?: number;
    onCancel?: (record: InstantAnalysis) => void;
    onDelete?: (record: InstantAnalysis) => void;
  } = {},
) {
  const onPageChange = vi.fn();
  render(
    <AnalysisHistoryPanel
      records={records}
      total={total}
      page={page}
      pageSize={10}
      analyzingCount={options.analyzingCount ?? 0}
      queuedCount={options.queuedCount ?? 0}
      loading={false}
      error={null}
      scope="mine"
      isAdmin={false}
      currentUserId="member"
      pendingActions={{}}
      onScopeChange={vi.fn()}
      onPageChange={onPageChange}
      onRefresh={vi.fn()}
      onClear={vi.fn()}
      onCancel={options.onCancel ?? vi.fn()}
      onDelete={options.onDelete ?? vi.fn()}
      onViewReport={vi.fn()}
    />,
  );
  return onPageChange;
}

it("paginates when history has more than ten records", async () => {
  const firstPage = Array.from({ length: 10 }, (_, index) => record(index + 1));
  const onPageChange = renderPanel(1, 12, firstPage);
  const user = userEvent.setup();

  expect(screen.getByText("共 12 个任务")).toBeVisible();
  const nav = within(screen.getByRole("navigation", { name: "分页" }));
  expect(nav.getByText("第 1 页，共 2 页")).toBeVisible();
  expect(nav.getByRole("button", { name: "转到上一页" })).toBeDisabled();

  await user.click(nav.getByRole("button", { name: "转到下一页" }));
  expect(onPageChange).toHaveBeenCalledWith(2);
});

it("keeps pagination hidden at ten records or fewer", () => {
  renderPanel(1, 10, Array.from({ length: 10 }, (_, index) => record(index + 1)));

  expect(screen.queryByRole("navigation", { name: "分页" })).toBeNull();
});

it("allows deleting only terminal records and blocks clearing while tasks are active", async () => {
  const queued = { ...record(1), status: "queued" as const };
  const analyzing = { ...record(2), status: "analyzing" as const };
  const completed = record(3);
  const failed = { ...record(4), status: "failed" as const };
  const cancelled = { ...record(5), status: "cancelled" as const };
  const paused = { ...record(6), status: "paused" as const };
  const onCancel = vi.fn();
  const onDelete = vi.fn();
  renderPanel(1, 6, [queued, analyzing, completed, failed, cancelled, paused], {
    analyzingCount: 1,
    queuedCount: 1,
    onCancel,
    onDelete,
  });
  const user = userEvent.setup();

  const deleteButtons = screen.getAllByRole("button", { name: "删除分析记录" });
  expect(deleteButtons[0]).toBeDisabled();
  expect(deleteButtons[1]).toBeDisabled();
  expect(deleteButtons[2]).toBeEnabled();
  expect(deleteButtons[3]).toBeEnabled();
  expect(deleteButtons[4]).toBeEnabled();
  expect(deleteButtons[5]).toBeEnabled();
  expect(deleteButtons[0]).toHaveAttribute(
    "title",
    "排队或分析中的记录不能删除，请先停止分析或等待分析结束",
  );
  expect(deleteButtons[1]).toHaveAttribute(
    "title",
    "排队或分析中的记录不能删除，请先停止分析或等待分析结束",
  );

  await user.click(deleteButtons[2]);
  expect(onDelete).toHaveBeenCalledWith(completed);
  await user.click(deleteButtons[3]);
  expect(onDelete).toHaveBeenCalledWith(failed);
  await user.click(deleteButtons[4]);
  expect(onDelete).toHaveBeenCalledWith(cancelled);
  await user.click(deleteButtons[5]);
  expect(onDelete).toHaveBeenCalledWith(paused);

  const clearButton = screen.getByRole("button", { name: "清空我的记录" });
  expect(clearButton).toBeDisabled();
  expect(clearButton).toHaveAttribute(
    "title",
    "存在排队或分析中的任务，请先停止分析或等待分析结束后再清空历史记录",
  );

  const stopButtons = screen.getAllByRole("button", { name: "停止" });
  expect(stopButtons).toHaveLength(2);
  await user.click(stopButtons[0]);
  expect(onCancel).toHaveBeenCalledWith(queued);
  await user.click(stopButtons[1]);
  expect(onCancel).toHaveBeenCalledWith(analyzing);
});

it("enables clearing when all records are in terminal states", () => {
  renderPanel(1, 2, [
    record(1),
    { ...record(2), status: "paused" as const },
  ]);

  const clearButton = screen.getByRole("button", { name: "清空我的记录" });
  expect(clearButton).toBeEnabled();
  expect(clearButton).toHaveAttribute("title", "清空我的记录");
});
