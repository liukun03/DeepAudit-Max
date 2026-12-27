import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { api } from "@/shared/config/database";
import { apiClient } from "@/shared/api/serverClient";
import AuditConfig from "../AuditConfig";

const auth = { isAdmin: false, user: { is_superuser: false } };
vi.mock("@/shared/context/AuthContext", () => ({ useAuth: () => auth }));

const template = {
  id: "template-1",
  name: "Baseline",
  description: "Baseline security prompt",
  template_type: "system",
  content_zh: "分析代码安全问题",
  content_en: "Analyze code for security issues",
  variables: {},
  is_default: true,
  is_system: true,
  is_active: true,
  sort_order: 0,
};

const llmConfigs = [
  {
    id: "config-first",
    name: "Fallback model",
    owner_id: "user-1",
    isOwner: true,
    isEnabled: true,
    isPublic: false,
    isDefault: false,
    llmConfig: {},
    hasApiKey: true,
    created_at: "",
  },
  {
    id: "config-default",
    name: "Default model",
    owner_id: "user-1",
    isOwner: true,
    isEnabled: true,
    isPublic: false,
    isDefault: true,
    llmConfig: {},
    hasApiKey: true,
    created_at: "",
  },
  {
    id: "config-backup",
    name: "Backup model",
    owner_id: "admin",
    isOwner: false,
    isEnabled: true,
    isPublic: true,
    isDefault: false,
    llmConfig: {},
    hasApiKey: true,
    created_at: "",
  },
];

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.spyOn(apiClient, "get").mockResolvedValue({ data: { items: [template], total: 1 } });
});

afterEach(() => vi.restoreAllMocks());

it("loads model configs, defaults to the default profile, and tests with the selected config", async () => {
  vi.spyOn(api, "getLLMConfigs").mockResolvedValue(llmConfigs);
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { success: true, result: { quality_score: 96 }, execution_time: 0.2 },
  });
  const user = userEvent.setup();

  render(
    <MemoryRouter initialEntries={["/prompts"]}>
      <AuditConfig />
    </MemoryRouter>,
  );
  await screen.findByText("Baseline");
  await user.click(screen.getByRole("button", { name: "Test" }));

  const modelSelect = screen.getByRole("combobox", { name: "Select model configuration" });
  await waitFor(() => expect(modelSelect).toHaveTextContent("Default model"));
  expect(api.getLLMConfigs).toHaveBeenCalledWith({ enabled_only: true });

  await user.click(modelSelect);
  await user.click(await screen.findByRole("option", { name: /Backup model/ }));
  expect(modelSelect).toHaveTextContent("Backup model");

  await user.click(screen.getByRole("button", { name: "Run test" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith(
    "/prompts/test",
    expect.objectContaining({
      content: "分析代码安全问题",
      language: "python",
      output_language: "zh",
      llm_config_id: "config-backup",
    }),
  ));
});

it("keeps default model fallback when no enabled model configs are available", async () => {
  vi.spyOn(api, "getLLMConfigs").mockResolvedValue([]);
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { success: true, result: {}, execution_time: 0.1 },
  });
  const user = userEvent.setup();

  render(
    <MemoryRouter initialEntries={["/prompts"]}>
      <AuditConfig />
    </MemoryRouter>,
  );
  await screen.findByText("Baseline");
  await user.click(screen.getByRole("button", { name: "Test" }));

  const modelSelect = screen.getByRole("combobox", { name: "Select model configuration" });
  await waitFor(() => expect(modelSelect).toBeDisabled());
  expect(modelSelect).toHaveTextContent("No enabled model configurations");

  await user.click(screen.getByRole("button", { name: "Run test" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith(
    "/prompts/test",
    expect.not.objectContaining({ llm_config_id: expect.anything() }),
  ));
});

it("shows a return link only when opened from instant analysis", async () => {
  const { unmount } = render(
    <MemoryRouter initialEntries={["/prompts"]}>
      <AuditConfig />
    </MemoryRouter>,
  );
  await screen.findByText("Baseline");
  expect(screen.queryByRole("link", { name: "Back to instant analysis" })).toBeNull();

  unmount();
  render(
    <MemoryRouter initialEntries={["/prompts?returnTo=instant-analysis"]}>
      <AuditConfig />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("link", { name: "Back to instant analysis" }))
    .toHaveAttribute("href", "/instant-analysis");
});

it("shows rule sets and prompt templates under one page and switches tabs by path", async () => {
  const ruleSet = {
    id: "rule-set-1",
    name: "OWASP Core",
    description: "Core security rules",
    language: "all",
    rule_type: "security",
    severity_weights: {},
    is_default: false,
    is_system: true,
    is_active: true,
    sort_order: 0,
    rules: [],
    rules_count: 3,
    enabled_rules_count: 2,
  };
  const get = vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
    if (url.startsWith("/rules")) return { data: { items: [ruleSet], total: 1 } };
    return { data: { items: [template], total: 1 } };
  });
  const user = userEvent.setup();

  render(
    <MemoryRouter initialEntries={["/audit-rules"]}>
      <AuditConfig />
    </MemoryRouter>,
  );

  expect(await screen.findByText("OWASP Core")).toBeVisible();
  expect(screen.getByRole("tab", { name: "Rule sets" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByText("Baseline")).toBeNull();

  await user.click(screen.getByRole("tab", { name: "Prompt templates" }));

  expect(await screen.findByText("Baseline")).toBeVisible();
  expect(screen.getByRole("tab", { name: "Prompt templates" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByText("OWASP Core")).toBeNull();
  expect(get).toHaveBeenCalledWith("/prompts");
});
