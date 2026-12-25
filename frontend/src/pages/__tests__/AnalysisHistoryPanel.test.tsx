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
    nonDeletableCount?: number;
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
      nonDeletableCount={options.nonDeletableCount ?? 0}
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

it("does not display the analyzing capacity badge in history", () => {
  renderPanel(1, 1, [record(1)]);

  expect(screen.queryByText(/分析中 \d+\/2/)).toBeNull();
});

it("only enables deletion for completed, stopped, and paused records", async () => {
  const analyzing = { ...record(1), status: "analyzing" as const };
  const queued = { ...record(2), status: "queued" as const };
  const completed = { ...record(3), status: "completed" as const };
  const stopped = { ...record(4), status: "cancelled" as const };
  const paused = { ...record(5), status: "paused" as const };
  const failed = { ...record(6), status: "failed" as const };
  const onCancel = vi.fn();
  const onDelete = vi.fn();
  renderPanel(1, 6, [analyzing, queued, completed, stopped, paused, failed], {
    analyzingCount: 1,
    queuedCount: 1,
    nonDeletableCount: 3,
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
  expect(deleteButtons[0]).toHaveAttribute(
    "title",
    "排队或分析中的任务不能删除，请先停止分析或等待分析结束",
  );
  expect(deleteButtons[1]).toHaveAttribute(
    "title",
    "排队或分析中的任务不能删除，请先停止分析或等待分析结束",
  );
  expect(deleteButtons[5]).toBeDisabled();
  expect(deleteButtons[5]).toHaveAttribute(
    "title",
    "仅已完成、已停止或已暂停的分析任务可以删除",
  );
  for (const deleteButton of deleteButtons.slice(2, 5)) {
    expect(deleteButton).toBeEnabled();
  }

  await user.click(deleteButtons[2]);
  expect(onDelete).toHaveBeenCalledWith(completed);
  await user.click(deleteButtons[3]);
  expect(onDelete).toHaveBeenCalledWith(stopped);
  await user.click(deleteButtons[4]);
  expect(onDelete).toHaveBeenCalledWith(paused);

  const clearButton = screen.getByRole("button", { name: "清空我的记录" });
  expect(clearButton).toBeDisabled();
  expect(clearButton).toHaveAttribute(
    "title",
    "仅当分析记录均为已完成、已停止或已暂停状态时才可清空历史；请先停止排队或分析中的任务",
  );

  const queuedRecord = screen.getByText("排队等待空闲分析槽位").closest("article");
  expect(queuedRecord).not.toBeNull();
  await user.click(within(queuedRecord as HTMLElement).getByRole("button", { name: "停止" }));
  expect(onCancel).toHaveBeenCalledWith(queued);

  const analyzingRecord = screen.getByText("AI正在分析您的代码").closest("article");
  expect(analyzingRecord).not.toBeNull();
  await user.click(within(analyzingRecord as HTMLElement).getByRole("button", { name: "停止" }));
  expect(onCancel).toHaveBeenCalledWith(analyzing);
});

it("enables clearing when all records are in eligible states", () => {
  renderPanel(1, 2, [record(1), { ...record(2), status: "paused" as const }]);

  const clearButton = screen.getByRole("button", { name: "清空我的记录" });
  expect(clearButton).toBeEnabled();
  expect(clearButton).toHaveAttribute("title", "清空我的记录");
});

it("blocks clearing history when failed records remain", () => {
  const failed = { ...record(1), status: "failed" as const };

  renderPanel(1, 1, [failed], { nonDeletableCount: 1 });

  const clearButton = screen.getByRole("button", { name: "清空我的记录" });
  expect(clearButton).toBeDisabled();
  expect(clearButton).toHaveAttribute(
    "title",
    "仅当分析记录均为已完成、已停止或已暂停状态时才可清空历史；请先停止排队或分析中的任务",
  );
});

it("hides the analyzing badge at zero and shows only the running count when positive", () => {
  renderPanel(1, 0, []);
  expect(screen.queryByText(/分析中/)).toBeNull();

  cleanup();
  renderPanel(1, 1, [{ ...record(1), status: "analyzing" as const }], {
    analyzingCount: 3,
  });
  expect(screen.getByText("分析中 3")).toBeVisible();
  expect(screen.queryByText("分析中 3/2")).toBeNull();
});
