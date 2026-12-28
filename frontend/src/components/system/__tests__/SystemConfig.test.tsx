import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { api, type SystemSettings } from "@/shared/api/database";
import type { EngineMode } from "@/shared/api/agentTasks";
import { apiClient } from "@/shared/api/serverClient";
import * as ssh from "@/shared/api/sshKeys";
import { SystemConfig } from "../SystemConfig";
import { GitIntegrationConfig } from "../GitIntegrationConfig";
import type { LLMConfigProfile, UserConfigResponse } from "@/shared/api/llmConfig";

const auth = { isAdmin: false };
vi.mock("@/shared/context/AuthContext", () => ({ useAuth: () => auth }));

const initial: UserConfigResponse = {
  id: "", user_id: "test", created_at: "", envProvider: "openrouter", hasEnvApiKey: true,
  llmConfig: { llmProvider: "openrouter", llmModel: "openrouter/auto", llmApiKey: "" },
  otherConfig: { outputLanguage: "zh-CN" }, allowCustomEndpoints: false,
};
const defaultLimits = {
  sandboxMemoryLimitMb: 1024,
  sandboxCpuLimit: 2,
  sandboxPidsLimit: 256,
  findingTranslationEnabled: false,
  findingTranslationLlmConfigId: "",
  logModelCallsEnabled: false,
  logRetentionDays: 30,
  enabledEngines: ["standard"] as EngineMode[],
};

function profile(overrides: Partial<LLMConfigProfile> = {}): LLMConfigProfile {
  return {
    id: "profile-1", name: "Default", owner_id: "test", isOwner: true,
    isEnabled: true, isPublic: false, isDefault: false, hasApiKey: false,
    llmConfig: { llmProvider: "openrouter", llmModel: "openrouter/auto", llmApiKey: "" },
    created_at: "", updated_at: null,
    ...overrides,
  };
}

function mockProfiles(initialProfiles: LLMConfigProfile[]) {
  let items = initialProfiles.map(item => ({ ...item }));
  vi.spyOn(api, "getLLMConfigs").mockImplementation(async () => items.map(item => ({ ...item })));
  vi.spyOn(api, "createLLMConfig").mockImplementation(async payload => {
    const created = profile({
      id: `profile-${items.length + 1}`,
      name: payload.name,
      llmConfig: payload.llmConfig,
      isEnabled: payload.isEnabled ?? true,
      isPublic: payload.isPublic ?? false,
    });
    items = [created, ...items];
    return created;
  });
  vi.spyOn(api, "updateLLMConfig").mockImplementation(async (id, patch) => {
    const current = items.find(item => item.id === id)!;
    const updated = { ...current, ...patch, llmConfig: { ...current.llmConfig, ...(patch.llmConfig || {}) } };
    items = items.map(item => (item.id === id ? updated : item));
    return updated;
  });
  vi.spyOn(api, "deleteLLMConfig").mockImplementation(async id => {
    items = items.filter(item => item.id !== id);
  });
  return { items: () => items };
}

beforeEach(async () => {
  auth.isAdmin = false;
  await i18n.changeLanguage("en-US");
  vi.spyOn(api, "getUserConfig").mockResolvedValue(initial);
  vi.spyOn(api, "getDefaultConfig").mockResolvedValue(null);
  vi.spyOn(api, "getLLMProviders").mockRejectedValue(new Error("offline"));
  vi.spyOn(api, "updateUserConfig").mockImplementation(async patch => ({ ...initial, ...patch }));
  vi.spyOn(api, "testLLMConnection").mockResolvedValue({ success: true, message: "OK" });
  vi.spyOn(api, "getLLMModels").mockResolvedValue({
    success: true, message: "", models: ["fetched-model-a", "fetched-model-b"],
  });
  vi.spyOn(ssh, "getSSHKey").mockResolvedValue({ has_key: false });
});
afterEach(() => { vi.restoreAllMocks(); });

async function openSettings(profiles = [profile()]) {
  mockProfiles(profiles);
  if (!vi.isMockFunction(api.getSystemSettings)) {
    vi.spyOn(api, "getSystemSettings").mockResolvedValue({
      publicRegistrationEnabled: false,
      registrationApprovalRequired: false,
      modelAllowedEndpoints: [],
      instantAnalysisMaxConcurrentPerProfile: 1,
      ...defaultLimits,
    });
  }
  render(<SystemConfig />);
  await screen.findByText("LLM Configured (Server Env)");
  return userEvent.setup();
}

it.each([true, false])("restricts clearing global SSH hosts to administrators (admin=%s)", async isAdmin => {
  auth.isAdmin = isAdmin;
  vi.mocked(ssh.getSSHKey).mockResolvedValue({ has_key: true, public_key: "public" });
  render(<GitIntegrationConfig />);
  expect(await screen.findByRole("button", { name: "Delete key" })).toBeEnabled();
  const clear = screen.queryByRole("button", { name: "Clear known_hosts" });
  if (isAdmin) expect(clear).toBeEnabled();
  else expect(clear).toBeNull();
});

it("returns null only for a missing configuration and propagates server and network failures", async () => {
  vi.mocked(api.getUserConfig).mockRestore();
  const get = vi.spyOn(apiClient, "get").mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
  await expect(api.getUserConfig()).resolves.toBeNull();
  for (const error of [{ isAxiosError: true, response: { status: 503 } }, new Error("offline")]) {
    get.mockRejectedValueOnce(error);
    await expect(api.getUserConfig()).rejects.toBe(error);
  }
});

it("saves only analysis parameters from system settings", async () => {
  const user = await openSettings();
  await user.click(screen.getByRole("tab", { name: "Analysis & engines" }));
  expect(screen.getByText("File-by-File Scan only")).toBeVisible();
  expect(screen.getByText("File-by-File Scan parameters")).toBeVisible();
  expect(
    screen.getByText(/These three settings only affect file scope, request concurrency/)
  ).toBeVisible();
  fireEvent.change(screen.getByLabelText("Maximum files to analyze"), { target: { value: "8" } });
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(api.updateUserConfig).toHaveBeenCalledWith({
    otherConfig: { maxAnalyzeFiles: 8, llmConcurrency: 3, llmGapMs: 2000, outputLanguage: "zh-CN" },
  });
});

it("saves repository tokens from personal git integration settings", async () => {
  render(<GitIntegrationConfig />);
  const user = userEvent.setup();
  const input = await screen.findByLabelText("GitHub token (optional)");
  fireEvent.change(input, { target: { value: "personal-token" } });
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(api.updateUserConfig).toHaveBeenCalledWith({
    otherConfig: expect.objectContaining({ githubToken: "personal-token" }),
  });
});

it("keeps runtime database diagnostics out of system settings", async () => {
  await openSettings();
  expect(screen.queryByRole("tab", { name: "Database health" })).not.toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Access control" })).toBeVisible();
});

it("lists multiple profiles and saves changes to the selected profile", async () => {
  const user = await openSettings([
    profile(),
    profile({ id: "profile-2", name: "DeepSeek Private", llmConfig: { llmProvider: "deepseek", llmModel: "deepseek-chat", llmApiKey: "key" }, hasApiKey: true }),
  ]);
  expect(screen.getByText("Default")).toBeVisible();
  expect(screen.getByText("DeepSeek Private")).toBeVisible();
  await user.click(screen.getByText("DeepSeek Private"));
  fireEvent.change(screen.getByLabelText("Model name"), { target: { value: "deepseek-reasoner" } });
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(api.updateLLMConfig).toHaveBeenCalledWith("profile-2", expect.objectContaining({
    name: "DeepSeek Private",
    llmConfig: expect.objectContaining({ llmProvider: "deepseek", llmModel: "deepseek-reasoner" }),
  }));
});

it("toggles enable, keeps new member profiles private, and deletes profiles", async () => {
  const user = await openSettings();
  await user.click(screen.getByRole("switch", { name: "Default Enable" }));
  expect(api.updateLLMConfig).toHaveBeenCalledWith("profile-1", { isEnabled: false });
  expect(screen.queryByRole("switch", { name: "Default Public" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Add model configuration" }));
  fireEvent.change(screen.getByLabelText("Configuration name"), { target: { value: "New Config" } });
  expect(screen.queryByRole("switch", { name: "Public" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(api.createLLMConfig).toHaveBeenCalledWith(expect.objectContaining({
    name: "New Config", isEnabled: true, isPublic: false,
  }));

  await user.click(screen.getByRole("button", { name: "New Config Delete model configuration" }));
  await user.click(await screen.findByRole("button", { name: "Confirm deletion" }));
  await waitFor(() => expect(api.deleteLLMConfig).toHaveBeenCalledWith(expect.any(String)));
});

it("lets administrators change public visibility on existing profiles", async () => {
  auth.isAdmin = true;
  const user = await openSettings();
  const publicSwitch = screen.getByRole("switch", { name: "Default Public" });
  await user.click(publicSwitch);
  await waitFor(() => expect(api.updateLLMConfig).toHaveBeenLastCalledWith("profile-1", { isPublic: true }));
  await waitFor(() => expect(publicSwitch).toBeEnabled());
  await user.click(publicSwitch);
  await waitFor(() => expect(api.updateLLMConfig).toHaveBeenLastCalledWith("profile-1", { isPublic: false }));
});

it("lets administrators create public profiles", async () => {
  auth.isAdmin = true;
  const user = await openSettings();
  await user.click(screen.getByRole("button", { name: "Add model configuration" }));
  fireEvent.change(screen.getByLabelText("Configuration name"), { target: { value: "Team Config" } });
  await user.click(screen.getByRole("switch", { name: "Public" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(api.createLLMConfig).toHaveBeenCalledWith(expect.objectContaining({
    name: "Team Config", isEnabled: true, isPublic: true,
  }));
});

it("fetches provider models and selects one from a dialog", async () => {
  const user = await openSettings();
  expect(screen.getByLabelText("Model name")).toBeVisible();
  expect(screen.queryByRole("combobox", { name: "Select a model from the list" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Fetch model list" }));
  expect(api.getLLMModels).toHaveBeenCalledWith(expect.objectContaining({
    provider: "openrouter", configId: "profile-1",
  }));

  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Choose one of the 2 available models to fill the model name.")).toBeVisible();
  await user.type(within(dialog).getByRole("searchbox", { name: "Search models" }), "model-b");
  expect(within(dialog).queryByRole("checkbox", { name: "Select fetched-model-a" })).toBeNull();
  const option = within(dialog).getByRole("checkbox", { name: "Select fetched-model-b" });
  await user.click(option);
  expect(option).toBeChecked();
  await user.click(within(dialog).getByRole("button", { name: "Use selected model" }));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Model name")).toHaveValue("fetched-model-b");
});

it("marks a profile as the default model configuration", async () => {
  const user = await openSettings();
  const star = screen.getByRole("button", { name: "Default Set as default" });
  await user.click(star);
  expect(api.updateLLMConfig).toHaveBeenCalledWith("profile-1", { isDefault: true });
});

it("renders public profiles from other users as read-only", async () => {
  await openSettings([
    profile({ id: "shared", name: "Team Shared", isOwner: false, isPublic: true, llmConfig: { llmProvider: "openai", llmModel: "gpt-4o", llmApiKey: "" }, hasApiKey: true }),
  ]);
  expect(screen.getByText("Team Shared")).toBeVisible();
  expect(screen.getByText(/read-only/)).toBeVisible();
  expect(screen.getByLabelText("Configuration name")).toBeDisabled();
  expect(screen.queryByRole("switch", { name: /Team Shared/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("tests the selected saved profile with the server-side config id", async () => {
  const user = await openSettings();
  await user.click(screen.getByRole("button", { name: "Test Connection" }));
  expect(api.testLLMConnection).toHaveBeenCalledWith(expect.objectContaining({
    provider: "openrouter", configId: "profile-1",
  }));
});

it("shows a localized endpoint policy diagnostic when the connection is blocked", async () => {
  vi.spyOn(api, "testLLMConnection").mockResolvedValue({
    success: false,
    message: "Endpoint is not authorized.",
    debug: { error_category: "endpoint_blocked", policy_reason: "private_endpoint" },
  });
  const user = await openSettings();
  await user.click(screen.getByRole("button", { name: "Test Connection" }));
  await waitFor(() => expect(api.testLLMConnection).toHaveBeenCalled());

  expect(await screen.findByText(/Blocked by endpoint policy/)).toBeVisible();
  expect(screen.getByText(/Error category:/)).toBeVisible();
});

it("saves registration approval together with public registration", async () => {
  let settings: SystemSettings = {
    publicRegistrationEnabled: false,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  };
  vi.spyOn(api, "getSystemSettings").mockImplementation(async () => ({ ...settings }));
  const update = vi.spyOn(api, "updateSystemSettings").mockImplementation(async changes => {
    settings = {
      publicRegistrationEnabled: changes.publicRegistrationEnabled ?? settings.publicRegistrationEnabled,
      registrationApprovalRequired: changes.registrationApprovalRequired ?? settings.registrationApprovalRequired,
      modelAllowedEndpoints: changes.modelAllowedEndpoints ?? settings.modelAllowedEndpoints,
      instantAnalysisMaxConcurrentPerProfile:
        changes.instantAnalysisMaxConcurrentPerProfile ??
        settings.instantAnalysisMaxConcurrentPerProfile,
      sandboxMemoryLimitMb: changes.sandboxMemoryLimitMb ?? settings.sandboxMemoryLimitMb,
      sandboxCpuLimit: changes.sandboxCpuLimit ?? settings.sandboxCpuLimit,
      sandboxPidsLimit: changes.sandboxPidsLimit ?? settings.sandboxPidsLimit,
      enabledEngines: changes.enabledEngines ?? settings.enabledEngines,
      findingTranslationEnabled: changes.findingTranslationEnabled ?? settings.findingTranslationEnabled,
      findingTranslationLlmConfigId: changes.findingTranslationLlmConfigId ?? settings.findingTranslationLlmConfigId,
    };
    return { ...settings, modelAllowedEndpoints: [...settings.modelAllowedEndpoints] };
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Access control" }));
  const publicSwitch = await screen.findByRole("switch", { name: "Public registration" });
  const approvalSwitch = screen.getByRole("switch", {
    name: "Require administrator approval after registration",
  });
  expect(publicSwitch).not.toBeChecked();
  expect(approvalSwitch).not.toBeChecked();

  await user.click(publicSwitch);
  await waitFor(() => expect(update).toHaveBeenLastCalledWith({
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
  }));
  await waitFor(() => expect(approvalSwitch).toBeEnabled());

  await user.click(approvalSwitch);
  await waitFor(() => expect(update).toHaveBeenLastCalledWith({
    publicRegistrationEnabled: true,
    registrationApprovalRequired: true,
  }));
  expect(screen.getByText("Approval required")).toBeVisible();
});

it("saves, normalizes, resets, and clears the model endpoint allowlist", async () => {
  let settings: SystemSettings = {
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: ["https://existing.example.com/v1"],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  };
  vi.spyOn(api, "getSystemSettings").mockImplementation(async () => ({
    ...settings,
    modelAllowedEndpoints: [...settings.modelAllowedEndpoints],
  }));
  const update = vi.spyOn(api, "updateSystemSettings").mockImplementation(async changes => {
    const requested = changes.modelAllowedEndpoints ?? settings.modelAllowedEndpoints;
    const normalized = [...new Set(requested.map(item => item.trim().replace(/\/+$/, "")))];
    settings = { ...settings, ...changes, modelAllowedEndpoints: normalized };
    return { ...settings, modelAllowedEndpoints: [...settings.modelAllowedEndpoints] };
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Access control" }));
  const textarea = await screen.findByLabelText("Allowed model service URLs");
  expect(textarea).toHaveValue("https://existing.example.com/v1");

  const privateEndpoint = "http://172.172.32.231:8080/proxy/api/v1";
  fireEvent.change(textarea, {
    target: {
      value: `  ${privateEndpoint}/  \n\nhttps://second.example.com/v1/\n${privateEndpoint}`,
    },
  });
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Reset" }));
  expect(textarea).toHaveValue("https://existing.example.com/v1");

  fireEvent.change(textarea, {
    target: {
      value: `  ${privateEndpoint}/  \n\nhttps://second.example.com/v1/\n${privateEndpoint}`,
    },
  });
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith({
    modelAllowedEndpoints: [
      `${privateEndpoint}/`,
      "https://second.example.com/v1/",
      privateEndpoint,
    ],
  }));
  await waitFor(() => expect(textarea).toHaveValue(
    `${privateEndpoint}\nhttps://second.example.com/v1`,
  ));
  expect(screen.getByText("2 saved")).toBeVisible();

  fireEvent.change(textarea, { target: { value: "" } });
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith({ modelAllowedEndpoints: [] }));
  await waitFor(() => expect(screen.getByText("0 saved")).toBeVisible());
});

it("shows the backend validation error when an allowlist entry is rejected", async () => {
  vi.spyOn(api, "getSystemSettings").mockResolvedValue({
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  });
  vi.spyOn(api, "updateSystemSettings").mockRejectedValue({
    isAxiosError: true,
    response: { data: { detail: "白名单地址格式无效" } },
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Access control" }));
  const textarea = await screen.findByLabelText("Allowed model service URLs");
  fireEvent.change(textarea, { target: { value: "not-a-url" } });
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("白名单地址格式无效");
  expect(textarea).toHaveAttribute("aria-invalid", "true");
});

it("saves, validates, and resets instant analysis concurrency in the queue tab", async () => {
  let settings: SystemSettings = {
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  };
  vi.spyOn(api, "getSystemSettings").mockImplementation(async () => ({ ...settings }));
  const update = vi.spyOn(api, "updateSystemSettings").mockImplementation(async changes => {
    settings = { ...settings, ...changes };
    return { ...settings, modelAllowedEndpoints: [...settings.modelAllowedEndpoints] };
  });
  const user = await openSettings();

  expect(screen.getAllByRole("tab")).toHaveLength(4);
  await user.click(screen.getByRole("tab", { name: "Runtime & resources" }));
  const input = await screen.findByLabelText(
    "Maximum concurrent analyses per user and model configuration",
  );
  expect(input).toHaveValue(1);
  expect(screen.getByText("1 concurrent")).toBeVisible();
  expect(screen.queryByText(/Current concurrency per user and model configuration/))
    .not.toBeInTheDocument();

  fireEvent.change(input, { target: { value: "2" } });
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Reset concurrency settings" }));
  expect(input).toHaveValue(1);

  fireEvent.change(input, { target: { value: "21" } });
  await user.click(screen.getByRole("button", { name: "Save concurrency settings" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Enter a whole number from 1 to 20.",
  );
  expect(update).not.toHaveBeenCalled();
  expect(input).toHaveAttribute("aria-invalid", "true");

  fireEvent.change(input, { target: { value: "3" } });
  await user.click(screen.getByRole("button", { name: "Save concurrency settings" }));
  await waitFor(() =>
    expect(update).toHaveBeenLastCalledWith({ instantAnalysisMaxConcurrentPerProfile: 3 }),
  );
  await waitFor(() => expect(input).toHaveValue(3));
  expect(screen.getByText("3 concurrent")).toBeVisible();
});

it("saves finding translation toggle and model source in the translation tab", async () => {
  let settings: SystemSettings = {
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  };
  vi.spyOn(api, "getSystemSettings").mockImplementation(async () => ({ ...settings }));
  const update = vi.spyOn(api, "updateSystemSettings").mockImplementation(async changes => {
    settings = { ...settings, ...changes };
    return { ...settings };
  });
  const user = await openSettings([
    profile(),
    profile({ id: "profile-2", name: "DeepSeek Private", llmConfig: { llmProvider: "deepseek", llmModel: "deepseek-chat", llmApiKey: "key" }, hasApiKey: true }),
  ]);

  await user.click(screen.getByRole("tab", { name: "Models & translation" }));
  const toggle = await screen.findByRole("switch", { name: "Enable finding translation" });
  const select = screen.getByLabelText("Translation model source");
  expect(toggle).not.toBeChecked();
  expect(select).toHaveValue("");

  await user.click(toggle);
  await user.selectOptions(select, "profile-2");
  await user.click(screen.getByRole("button", { name: "Save translation settings" }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith({
    findingTranslationEnabled: true,
    findingTranslationLlmConfigId: "profile-2",
  }));
  await waitFor(() => expect(screen.getByText("Translation enabled")).toBeVisible());

  await user.selectOptions(select, "");
  await user.click(screen.getByRole("button", { name: "Save translation settings" }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith({
    findingTranslationEnabled: true,
    findingTranslationLlmConfigId: "",
  }));
});

it("saves, validates, and resets sandbox resource limits in the sandbox tab", async () => {
  let settings: SystemSettings = {
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  };
  vi.spyOn(api, "getSystemSettings").mockImplementation(async () => ({ ...settings }));
  const update = vi.spyOn(api, "updateSystemSettings").mockImplementation(async changes => {
    settings = { ...settings, ...changes };
    return { ...settings };
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Runtime & resources" }));
  const memory = await screen.findByLabelText("Memory limit (MB)");
  const cpu = screen.getByLabelText("CPU limit (cores)");
  const pids = screen.getByLabelText("Process limit");
  expect(memory).toHaveValue("1024");
  expect(cpu).toHaveValue("2");
  expect(pids).toHaveValue("256");
  expect(screen.getByText("Current 1024 MB · 2 CPU · 256 processes")).toBeVisible();
  expect(screen.getByText("About 1 GB")).toBeVisible();

  fireEvent.change(memory, { target: { value: "4096" } });
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  expect(screen.getByText("About 4 GB")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Reset sandbox resource limits" }));
  expect(memory).toHaveValue("1024");

  fireEvent.change(cpu, { target: { value: "32" } });
  await user.click(screen.getByRole("button", { name: "Save sandbox resource limits" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "CPU limit must be a number from 0.5 to 16.",
  );
  expect(update).not.toHaveBeenCalled();
  expect(cpu).toHaveAttribute("aria-invalid", "true");

  fireEvent.change(cpu, { target: { value: "3.5" } });
  fireEvent.change(memory, { target: { value: "4096" } });
  fireEvent.change(pids, { target: { value: "512" } });
  await user.click(screen.getByRole("button", { name: "Save sandbox resource limits" }));
  await waitFor(() =>
    expect(update).toHaveBeenLastCalledWith({
      sandboxMemoryLimitMb: 4096,
      sandboxCpuLimit: 3.5,
      sandboxPidsLimit: 512,
    }),
  );
  await waitFor(() => expect(cpu).toHaveValue("3.5"));
  expect(screen.getByText("Current 4096 MB · 3.5 CPU · 512 processes")).toBeVisible();
});

it("shows the backend validation error when a sandbox limit is rejected", async () => {
  vi.spyOn(api, "getSystemSettings").mockResolvedValue({
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  });
  vi.spyOn(api, "updateSystemSettings").mockRejectedValue({
    isAxiosError: true,
    response: { data: { detail: "沙箱内存限额必须在 256 到 65536 之间（MB）" } },
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Runtime & resources" }));
  const memory = await screen.findByLabelText("Memory limit (MB)");
  fireEvent.change(memory, { target: { value: "2048" } });
  await user.click(screen.getByRole("button", { name: "Save sandbox resource limits" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "沙箱内存限额必须在 256 到 65536 之间（MB）",
  );
  expect(memory).toHaveAttribute("aria-invalid", "true");
});

it("opens page-specific help popovers from the title row", async () => {
  vi.spyOn(api, "getSystemSettings").mockResolvedValue({
    publicRegistrationEnabled: false,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Access control" }));
  expect(screen.queryByText(/authorizes every path on that scheme/)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "View model endpoint allowlist help" }));
  expect(await screen.findByText(/authorizes every path on that scheme/)).toBeVisible();
  expect(screen.getByText(/Origin entries never authorize another scheme/)).toBeVisible();
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByText(/authorizes every path on that scheme/)).not.toBeInTheDocument(),
  );

  await user.click(screen.getByRole("button", { name: "View registration settings help" }));
  expect(await screen.findByText(/the sign-in page shows a registration link/)).toBeVisible();
  expect(screen.getByText(/registration links are hidden/)).toBeVisible();

  await user.click(screen.getByRole("tab", { name: "Runtime & resources" }));
  await user.click(screen.getByRole("button", { name: "View queue and concurrency help" }));
  expect(await screen.findByText(/Extra tasks wait in the queue/)).toBeVisible();
  expect(screen.getByText(/applies to both the durable task queue/)).toBeVisible();
});

it("shows the exact model endpoint allowlist rule in the Chinese help popover", async () => {
  vi.spyOn(api, "getSystemSettings").mockResolvedValue({
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  });
  const user = await openSettings();
  await i18n.changeLanguage("zh-CN");

  await user.click(screen.getByRole("tab", { name: "访问控制" }));
  await user.click(screen.getByRole("button", { name: "查看模型地址白名单说明" }));
  expect(await screen.findByText(
    "仅填写服务器根地址（如 http://192.168.1.20:8080）时，会放行该协议、主机和端口下的全部路径；填写带路径的地址时，只精确放行该地址。地址末尾的斜杠会自动去除。",
  )).toBeVisible();
  expect(screen.getByText(
    "根地址不会放行其他协议、主机或端口；带路径地址仍按完整路径精确匹配。环境变量中的部署级白名单仍会保留。",
  )).toBeVisible();
});

it("toggles enabled analysis engines in the engines tab", async () => {
  let settings: SystemSettings = {
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  };
  vi.spyOn(api, "getSystemSettings").mockImplementation(async () => ({
    ...settings,
    enabledEngines: [...settings.enabledEngines],
    modelAllowedEndpoints: [...settings.modelAllowedEndpoints],
  }));
  const update = vi.spyOn(api, "updateSystemSettings").mockImplementation(async changes => {
    settings = {
      ...settings,
      ...changes,
      enabledEngines: [...(changes.enabledEngines ?? settings.enabledEngines)],
    };
    return {
      ...settings,
      enabledEngines: [...settings.enabledEngines],
      modelAllowedEndpoints: [...settings.modelAllowedEndpoints],
    };
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Analysis & engines" }));
  const standard = await screen.findByRole("switch", {
    name: "Standard engine (recommended)",
  });
  const joern = screen.getByRole("switch", { name: "Deep analysis / Joern" });
  const codeql = screen.getByRole("switch", { name: "Deep analysis / CodeQL" });
  expect(standard).toBeChecked();
  expect(standard).toBeDisabled();
  expect(joern).not.toBeChecked();
  expect(codeql).not.toBeChecked();
  expect(screen.getByText("1 of 3 enabled")).toBeVisible();

  await user.click(joern);
  await waitFor(() =>
    expect(update).toHaveBeenLastCalledWith({ enabledEngines: ["standard", "deep_joern"] }),
  );
  await waitFor(() => expect(joern).toBeChecked());
  expect(screen.getByText("2 of 3 enabled")).toBeVisible();

  await user.click(standard);
  await waitFor(() =>
    expect(update).toHaveBeenLastCalledWith({ enabledEngines: ["deep_joern"] }),
  );
  await waitFor(() => expect(standard).not.toBeChecked());
  expect(joern).toBeChecked();
  expect(joern).toBeDisabled();
});

it("saves model call logging and log retention from the log center settings card", async () => {
  let settings: SystemSettings = {
    publicRegistrationEnabled: true,
    registrationApprovalRequired: false,
    modelAllowedEndpoints: [],
    instantAnalysisMaxConcurrentPerProfile: 1,
    ...defaultLimits,
  };
  vi.spyOn(api, "getSystemSettings").mockImplementation(async () => ({ ...settings }));
  const update = vi.spyOn(api, "updateSystemSettings").mockImplementation(async changes => {
    settings = { ...settings, ...changes };
    return { ...settings };
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Runtime & resources" }));
  const modelSwitch = await screen.findByRole("switch", { name: "Record model call logs" });
  expect(modelSwitch).not.toBeChecked();
  await user.click(modelSwitch);
  const retention = screen.getByLabelText("Log retention days (0 disables cleanup)");
  fireEvent.change(retention, { target: { value: "14" } });
  await user.click(screen.getByRole("button", { name: "Save log center settings" }));

  await waitFor(() => expect(update).toHaveBeenLastCalledWith({
    logModelCallsEnabled: true,
    logRetentionDays: 14,
  }));
});
