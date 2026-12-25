import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import InstantAnalysis from "@/pages/InstantAnalysis";
import PromptManager from "@/pages/PromptManager";
import { apiClient } from "@/shared/api/serverClient";
import { api } from "@/shared/config/database";
import type { InstantAnalysis as InstantAnalysisRecord } from "@/shared/types";

const auth = { user: { id: "member", is_superuser: false }, isAdmin: false };
vi.mock("@/shared/context/AuthContext", () => ({ useAuth: () => auth }));

beforeEach(async () => {
  await i18n.changeLanguage("zh");
});

afterEach(() => {
  vi.restoreAllMocks();
});

function historyRecord(
  overrides: Partial<InstantAnalysisRecord> = {},
): InstantAnalysisRecord {
  return {
    id: "analysis-completed",
    user_id: "member",
    username: "member",
    full_name: "测试成员",
    sequence: 7,
    language: "python",
    analysis_result: "{}",
    issues_count: 2,
    quality_score: 91,
    analysis_time: 1.2,
    created_at: "2026-01-01T08:00:00Z",
    status: "completed",
    ...overrides,
  };
}

function renderInstantAnalysisPage() {
  return render(
    <MemoryRouter initialEntries={["/instant-analysis"]}>
      <Routes>
        <Route path="/instant-analysis" element={<InstantAnalysis />} />
        <Route path="/prompts" element={<PromptManager />} />
      </Routes>
    </MemoryRouter>,
  );
}

it("opens prompt management from instant analysis and reloads templates on return", async () => {
  const promptRequests: string[] = [];
  vi.spyOn(api, "getInstantAnalysisHistoryPage").mockResolvedValue({
    items: [],
    total: 0,
    analyzingCount: 0,
    queuedCount: 0,
    nonDeletableCount: 0,
  });
  vi.spyOn(api, "getLLMConfigs").mockResolvedValue([]);
  vi.spyOn(apiClient, "get").mockImplementation(async url => {
    promptRequests.push(String(url));
    return { data: { items: [], total: 0 } } as never;
  });

  const user = userEvent.setup();
  renderInstantAnalysisPage();

  await waitFor(() =>
    expect(promptRequests).toContain("/prompts?is_active=true"),
  );
  const manageLink = await screen.findByRole("link", { name: "管理提示词" });
  expect(manageLink).toHaveAttribute("href", "/prompts?returnTo=instant-analysis");

  await user.click(manageLink);
  const backLink = await screen.findByRole("link", { name: "返回即时分析" });
  expect(backLink).toHaveAttribute("href", "/instant-analysis");
  expect(promptRequests).toContain("/prompts");

  await user.click(backLink);
  await waitFor(() =>
    expect(
      promptRequests.filter(url => url === "/prompts?is_active=true"),
    ).toHaveLength(2),
  );
  expect(await screen.findByRole("link", { name: "管理提示词" })).toBeVisible();
});

it("confirms completed analysis deletion in a custom dialog before deleting", async () => {
  const completed = historyRecord();
  vi.spyOn(api, "getInstantAnalysisHistoryPage")
    .mockResolvedValueOnce({
      items: [completed],
      total: 1,
      analyzingCount: 0,
      queuedCount: 0,
      nonDeletableCount: 0,
    })
    .mockResolvedValue({
      items: [],
      total: 0,
      analyzingCount: 0,
      queuedCount: 0,
      nonDeletableCount: 0,
    });
  vi.spyOn(api, "getLLMConfigs").mockResolvedValue([]);
  vi.spyOn(apiClient, "get").mockResolvedValue({
    data: { items: [], total: 0 },
  } as never);
  const deleteAnalysis = vi.spyOn(api, "deleteInstantAnalysis").mockResolvedValue();
  const browserConfirm = vi.spyOn(window, "confirm");
  const user = userEvent.setup();

  renderInstantAnalysisPage();
  await user.click(
    await screen.findByRole("button", { name: "删除分析记录" }),
  );

  const dialog = await screen.findByRole("alertdialog");
  const dialogScope = within(dialog);
  expect(browserConfirm).not.toHaveBeenCalled();
  expect(
    dialogScope.getByRole("heading", { name: "删除分析记录" }),
  ).toBeVisible();
  expect(dialogScope.getByText("记录编号")).toBeVisible();
  expect(dialogScope.getByText("#7")).toBeVisible();
  expect(dialogScope.getByText("python")).toBeVisible();
  expect(dialogScope.getByText("已完成")).toBeVisible();
  expect(
    dialogScope.getByText(
      "删除后，该记录的分析结果和问题明细将无法恢复。",
    ),
  ).toBeVisible();
  expect(
    dialogScope.getByText(
      "仅已完成、已停止或已暂停的分析任务可以删除；排队、分析中或失败的分析任务不可删除。",
    ),
  ).toBeVisible();
  expect(deleteAnalysis).not.toHaveBeenCalled();

  await user.click(
    dialogScope.getByRole("button", { name: "确认删除" }),
  );

  expect(deleteAnalysis).toHaveBeenCalledWith(completed.id);
  await waitFor(() =>
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "删除分析记录" }),
    ).not.toBeInTheDocument(),
  );
});

it("keeps the analysis record when confirmed deletion fails", async () => {
  const completed = historyRecord({ id: "analysis-delete-fails" });
  vi.spyOn(api, "getInstantAnalysisHistoryPage").mockResolvedValue({
    items: [completed],
    total: 1,
    analyzingCount: 0,
    queuedCount: 0,
    nonDeletableCount: 0,
  });
  vi.spyOn(api, "getLLMConfigs").mockResolvedValue([]);
  vi.spyOn(apiClient, "get").mockResolvedValue({
    data: { items: [], total: 0 },
  } as never);
  vi.spyOn(api, "deleteInstantAnalysis").mockRejectedValue(
    new Error("delete failed"),
  );
  const toastError = vi.spyOn(toast, "error");
  const user = userEvent.setup();

  renderInstantAnalysisPage();
  await user.click(
    await screen.findByRole("button", { name: "删除分析记录" }),
  );
  const dialog = await screen.findByRole("alertdialog");
  await user.click(
    within(dialog).getByRole("button", { name: "确认删除" }),
  );

  await waitFor(() => expect(toastError).toHaveBeenCalledWith("删除失败"));
  await waitFor(() =>
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
  );
  expect(
    screen.getByRole("button", { name: "删除分析记录" }),
  ).toBeVisible();
});
