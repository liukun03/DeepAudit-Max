import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import InstantAnalysis from "@/pages/InstantAnalysis";
import PromptManager from "@/pages/PromptManager";
import { apiClient } from "@/shared/api/serverClient";
import { api } from "@/shared/config/database";

const auth = { user: { id: "member", is_superuser: false }, isAdmin: false };
vi.mock("@/shared/context/AuthContext", () => ({ useAuth: () => auth }));

beforeEach(async () => {
  await i18n.changeLanguage("zh");
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("opens prompt management from instant analysis and reloads templates on return", async () => {
  const promptRequests: string[] = [];
  vi.spyOn(api, "getInstantAnalysisHistoryPage").mockResolvedValue({
    items: [],
    total: 0,
    analyzingCount: 0,
    queuedCount: 0,
  });
  vi.spyOn(api, "getLLMConfigs").mockResolvedValue([]);
  vi.spyOn(apiClient, "get").mockImplementation(async url => {
    promptRequests.push(String(url));
    return { data: { items: [], total: 0 } } as never;
  });

  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/instant-analysis"]}>
      <Routes>
        <Route path="/instant-analysis" element={<InstantAnalysis />} />
        <Route path="/prompts" element={<PromptManager />} />
      </Routes>
    </MemoryRouter>,
  );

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
