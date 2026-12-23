import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { api } from "@/shared/api/database";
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
  await user.click(screen.getByRole("tab", { name: "Analysis parameters" }));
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

it("lists multiple profiles and saves changes to the selected profile", async () => {
  const user = await openSettings([
    profile(),
    profile({ id: "profile-2", name: "DeepSeek Private", llmConfig: { llmProvider: "deepseek", llmModel: "deepseek-chat", llmApiKey: "key" }, hasApiKey: true }),
  ]);
  expect(screen.getByText("Default")).toBeVisible();
  expect(screen.getByText("DeepSeek Private")).toBeVisible();
  await user.click(screen.getByText("DeepSeek Private"));
  fireEvent.change(screen.getByLabelText("Model name (optional)"), { target: { value: "deepseek-reasoner" } });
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

it("fetches provider models and lets the user select one", async () => {
  const user = await openSettings();
  await user.click(screen.getByRole("button", { name: "Fetch model list" }));
  expect(api.getLLMModels).toHaveBeenCalledWith(expect.objectContaining({
    provider: "openrouter", configId: "profile-1",
  }));
  const select = await screen.findByRole("combobox", { name: "Select a model from the list" });
  HTMLElement.prototype.scrollIntoView ??= () => {};
  fireEvent.keyDown(select, { key: "ArrowDown" });
  await user.click(await screen.findByRole("option", { name: "fetched-model-b" }));
  expect(screen.getByLabelText("Model name (optional)")).toHaveValue("fetched-model-b");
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
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("tests the selected saved profile with the server-side config id", async () => {
  const user = await openSettings();
  await user.click(screen.getByRole("button", { name: "Test Connection" }));
  expect(api.testLLMConnection).toHaveBeenCalledWith(expect.objectContaining({
    provider: "openrouter", configId: "profile-1",
  }));
});

it("saves registration approval together with public registration", async () => {
  let settings = { publicRegistrationEnabled: false, registrationApprovalRequired: false };
  vi.spyOn(api, "getSystemSettings").mockImplementation(async () => ({ ...settings }));
  const update = vi.spyOn(api, "updateSystemSettings").mockImplementation(async changes => {
    settings = {
      publicRegistrationEnabled: changes.publicRegistrationEnabled ?? settings.publicRegistrationEnabled,
      registrationApprovalRequired: changes.registrationApprovalRequired ?? settings.registrationApprovalRequired,
    };
    return { ...settings };
  });
  const user = await openSettings();

  await user.click(screen.getByRole("tab", { name: "Registration settings" }));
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
