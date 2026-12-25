import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { DeleteAnalysisDialog } from "@/pages/instant-analysis/DeleteAnalysisDialog";
import type { InstantAnalysis } from "@/shared/types";

const stoppedRecord: InstantAnalysis = {
	id: "analysis-12345678",
	user_id: "member",
	sequence: 7,
	language: "python",
	analysis_result: "{}",
	issues_count: 0,
	quality_score: 100,
	analysis_time: 1,
	created_at: "2026-01-01T00:00:00Z",
	status: "cancelled",
};

beforeEach(async () => {
	await i18n.changeLanguage("zh");
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

it("shows the record summary and wires cancel and confirmation actions", async () => {
	const onOpenChange = vi.fn();
	const onConfirm = vi.fn();
	const user = userEvent.setup();

	render(
		<DeleteAnalysisDialog
			open
			record={stoppedRecord}
			deleting={false}
			onOpenChange={onOpenChange}
			onConfirm={onConfirm}
		/>,
	);

	const dialog = screen.getByRole("alertdialog");
	expect(dialog).toBeVisible();
	expect(screen.getByText("删除分析记录")).toBeVisible();
	expect(
		screen.getByText("删除后，该记录的分析结果和问题明细将无法恢复。"),
	).toBeVisible();
	expect(screen.getByText("#7")).toBeVisible();
	expect(screen.getByText("python")).toBeVisible();
	expect(screen.getByText("已停止")).toBeVisible();
	expect(screen.getByText(/仅已完成、已停止或已暂停/)).toBeVisible();

	await user.click(screen.getByRole("button", { name: "取消" }));
	expect(onOpenChange).toHaveBeenCalledWith(false);

	await user.click(screen.getByRole("button", { name: "确认删除" }));
	expect(onConfirm).toHaveBeenCalledTimes(1);
});

it("locks dismissal and shows progress while deletion is running", () => {
	render(
		<DeleteAnalysisDialog
			open
			record={stoppedRecord}
			deleting
			onOpenChange={vi.fn()}
			onConfirm={vi.fn()}
		/>,
	);

	expect(screen.getByRole("button", { name: "取消" })).toBeDisabled();
	expect(screen.getByRole("button", { name: "删除中..." })).toBeDisabled();
});

it("keeps confirmation disabled for statuses outside the deletion whitelist", () => {
	render(
		<DeleteAnalysisDialog
			open
			record={{ ...stoppedRecord, status: "failed" }}
			deleting={false}
			onOpenChange={vi.fn()}
			onConfirm={vi.fn()}
		/>,
	);

	expect(screen.getByText("失败")).toBeVisible();
	expect(screen.getByRole("button", { name: "确认删除" })).toBeDisabled();
});
