/**
 * Multi-profile LLM Configuration Manager
 * Cyberpunk Terminal Aesthetic
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Star,
  Trash2,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/shared/api/database";
import { extractApiErrorMessage } from "@/shared/utils/apiError";
import type { LLMConfigProfile, LLMSettings, UserConfigResponse } from "@/shared/api/llmConfig";
import { useAuth } from "@/shared/context/AuthContext";
import { fallbackProviders } from "./providerCatalog";

const defaultLlm: LLMSettings = {
  llmProvider: "openai",
  llmApiKey: "",
  llmModel: "",
  llmBaseUrl: "",
  ollamaBaseUrl: "",
  llmReasoningEffort: "",
  llmCustomHeaders: "",
  llmTimeout: 150000,
  llmTemperature: 0.1,
  llmTopP: null,
  llmMaxTokens: 4096,
  llmFirstTokenTimeout: 30,
  llmStreamTimeout: 60,
  subAgentTimeout: 600,
  toolTimeout: 60,
  agentTimeout: 1800,
};

function readSection<T extends object>(defaults: T, data?: Partial<T>): T {
  const section = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    section[key] = data?.[key] ?? defaults[key];
  }
  return section;
}

function headersValid(value: string) {
  if (!value.trim()) return true;
  try {
    const headers = JSON.parse(value);
    return headers !== null && typeof headers === "object" && !Array.isArray(headers)
      && Object.values(headers).every(header => typeof header === "string");
  } catch {
    return false;
  }
}

const endpoint = (url?: string) => (url ?? "").trim().replace(/\/+$/, "");
const categories = ["international", "aggregator", "china", "local", "custom"] as const;
const providerFields = {
  llmModel: "",
  llmBaseUrl: "",
  llmApiKey: "",
  llmCustomHeaders: "",
  llmReasoningEffort: "" as LLMSettings["llmReasoningEffort"],
};

function pickProviderFields(config: LLMSettings) {
  return {
    llmModel: config.llmModel,
    llmBaseUrl: config.llmBaseUrl,
    llmApiKey: config.llmApiKey,
    llmCustomHeaders: config.llmCustomHeaders,
    llmReasoningEffort: config.llmReasoningEffort,
  };
}

function providerLabel(translate: (key: string, options?: Record<string, unknown>) => string, id: string) {
  const provider = fallbackProviders.find(item => item.id === id);
  return translate(`system:provider_${id}`, { defaultValue: provider?.name ?? id });
}

export function LLMConfigManager() {
  const { t: translate } = useTranslation();
  const { isAdmin } = useAuth();
  const [profiles, setProfiles] = useState<LLMConfigProfile[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState(defaultLlm);
  const [savedDraft, setSavedDraft] = useState(defaultLlm);
  const [savedName, setSavedName] = useState("");
  const [isEnabled, setIsEnabled] = useState(true);
  const [isPublic, setIsPublic] = useState(false);
  const [savedEnabled, setSavedEnabled] = useState(true);
  const [savedPublic, setSavedPublic] = useState(false);
  const [providers, setProviders] = useState(fallbackProviders);
  const [metadata, setMetadata] = useState<Pick<UserConfigResponse, "hasEnvApiKey" | "envProvider" | "allowCustomEndpoints">>({});
  const [envEndpoint, setEnvEndpoint] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<LLMConfigProfile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [testingLLM, setTestingLLM] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[] | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [selectedModelCandidate, setSelectedModelCandidate] = useState<string | null>(null);
  const [llmTestResult, setLlmTestResult] = useState<{
    success: boolean;
    message: string;
    model?: string;
    response?: string;
    debug?: Record<string, unknown>;
  } | null>(null);
  const drafts = useRef(new Map<string, typeof providerFields>());

  const selectedProfile = useMemo(
    () => profiles.find(profile => profile.id === selectedId),
    [profiles, selectedId],
  );
  const isOwner = isNew || !selectedProfile || selectedProfile.isOwner;
  const dirtyDraft = (Object.keys(draft) as (keyof LLMSettings)[]).some(key => draft[key] !== savedDraft[key]);
  const dirtyFlags = isEnabled !== savedEnabled || (isAdmin && isPublic !== savedPublic);
  const hasChanges = isNew || name !== savedName || dirtyDraft || dirtyFlags;

  function resetModelPicker() {
    setModelPickerOpen(false);
    setFetchedModels(null);
    setModelQuery("");
    setSelectedModelCandidate(null);
  }

  function applyProfile(profile: LLMConfigProfile) {
    const config = readSection(defaultLlm, profile.llmConfig);
    setName(profile.name);
    setSavedName(profile.name);
    setDraft(config);
    setSavedDraft(config);
    setIsEnabled(profile.isEnabled);
    setSavedEnabled(profile.isEnabled);
    const publicState = isAdmin && profile.isPublic;
    setIsPublic(publicState);
    setSavedPublic(publicState);
    setIsNew(false);
    setLlmTestResult(null);
    setShowApiKey(false);
    resetModelPicker();
    drafts.current.clear();
  }

  function resetEditor() {
    setName("");
    setSavedName("");
    setDraft(defaultLlm);
    setSavedDraft(defaultLlm);
    setIsEnabled(true);
    setIsPublic(false);
    setSavedEnabled(true);
    setSavedPublic(false);
    setIsNew(false);
    setLlmTestResult(null);
    setShowApiKey(false);
    resetModelPicker();
    drafts.current.clear();
  }

  async function loadProfiles(preferredId?: string) {
    setLoading(true);
    try {
      const items = await api.getLLMConfigs();
      setProfiles(items);
      const activeId = preferredId ?? selectedId;
      const active = items.find(profile => profile.id === activeId) ?? items[0];
      if (active) {
        setSelectedId(active.id);
        applyProfile(active);
      } else if (!isNew) {
        setSelectedId("");
        resetEditor();
      }
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    api.getLLMProviders().then(({ providers: items }) => {
      if (active && items.length) setProviders(items);
    }).catch(() => { /* keep offline catalog */ });
    api.getUserConfig().then(data => {
      if (active && data) {
        setMetadata({
          hasEnvApiKey: data.hasEnvApiKey,
          envProvider: data.envProvider,
          allowCustomEndpoints: data.allowCustomEndpoints,
        });
      }
    }).catch(() => { /* server metadata is optional */ });
    api.getDefaultConfig().then(data => {
      if (active) setEnvEndpoint(endpoint(data?.llmConfig?.llmBaseUrl));
    }).catch(() => { /* only known provider endpoints use server key */ });
    void loadProfiles();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startNewProfile() {
    resetEditor();
    setIsNew(true);
    setSelectedId("");
    setDraft({ ...defaultLlm, llmProvider: metadata.envProvider || defaultLlm.llmProvider });
  }

  function selectProfile(profile: LLMConfigProfile) {
    if (!isNew && profile.id === selectedId) return;
    setSelectedId(profile.id);
    applyProfile(profile);
  }

  const currentProvider = providers.find(provider => provider.id === draft.llmProvider);
  const filteredModels = useMemo(() => {
    const query = modelQuery.trim().toLowerCase();
    return (fetchedModels ?? []).filter(model => model.toLowerCase().includes(query));
  }, [fetchedModels, modelQuery]);
  const isOllama = draft.llmProvider === "ollama";
  const baseUrl = isOllama ? draft.llmBaseUrl || draft.ollamaBaseUrl : draft.llmBaseUrl;
  const url = endpoint(baseUrl);
  const officialUrl = endpoint(currentProvider?.defaultBaseUrl);
  const serverKey = !draft.llmApiKey && metadata.hasEnvApiKey && !isOllama
    && draft.llmProvider === savedDraft.llmProvider
    && (!url || url === officialUrl || (draft.llmProvider === metadata.envProvider && url === envEndpoint));
  const requiresUrl = currentProvider?.requiresBaseUrl && !url;
  const configuredForDraft = !!currentProvider && !requiresUrl
    && (!currentProvider.requiresApiKey || !!draft.llmApiKey.trim() || serverKey);
  const isConfigured = selectedProfile && !selectedProfile.isOwner && !isNew
    ? (selectedProfile.hasApiKey || !currentProvider?.requiresApiKey)
    : configuredForDraft;
  const invalidHeaders = !headersValid(draft.llmCustomHeaders);
  const invalidTopP = draft.llmTopP != null && (draft.llmTopP < 0 || draft.llmTopP > 1);
  const canTestLlm = configuredForDraft && !invalidHeaders && !invalidTopP && isOwner;
  const editedTopP = draft.llmTopP !== savedDraft.llmTopP ? draft.llmTopP : undefined;

  function updateConfig<K extends keyof LLMSettings>(key: K, value: LLMSettings[K]) {
    setLlmTestResult(null);
    setDraft(previous => ({ ...previous, [key]: value }));
  }

  function selectProvider(id: string) {
    drafts.current.set(draft.llmProvider, pickProviderFields(draft));
    setDraft({
      ...draft,
      ...(drafts.current.get(id) ?? providerFields),
      llmProvider: id,
    });
    setShowApiKey(false);
    setLlmTestResult(null);
    resetModelPicker();
  }

  async function saveConfig() {
    if (saving || loading || (!isOwner && !isNew)) return;
    if (!name.trim()) {
      toast.error(translate("system:configNameRequired"));
      return;
    }
    if (invalidHeaders || requiresUrl) {
      toast.error(translate(invalidHeaders ? "system:invalidHeaders" : "system:baseUrlRequired"));
      return;
    }
    if (invalidTopP) {
      toast.error(translate("system:topPRangeError"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        llmConfig: { ...draft },
        isEnabled,
        isPublic: isAdmin ? isPublic : false,
      };
      const saved = isNew
        ? await api.createLLMConfig(payload)
        : await api.updateLLMConfig(selectedId, payload);
      const items = await api.getLLMConfigs().catch(() =>
        profiles.some(profile => profile.id === saved.id)
          ? profiles.map(profile => (profile.id === saved.id ? saved : profile))
          : [saved, ...profiles],
      );
      setProfiles(items);
      setSelectedId(saved.id);
      applyProfile(items.find(profile => profile.id === saved.id) ?? saved);
      toast.success(translate("system:modelConfigSaved"));
    } catch (error) {
      toast.error(translate("system:modelConfigSaveFailed", {
        value1: extractApiErrorMessage(error, translate("common:unknownError")),
      }));
    } finally {
      setSaving(false);
    }
  }

  function resetConfig() {
    if (isNew) {
      resetEditor();
      return;
    }
    if (selectedProfile) applyProfile(selectedProfile);
  }

  async function toggleFlag(profile: LLMConfigProfile, field: "isEnabled" | "isPublic") {
    if (!profile.isOwner || busyId) return;
    if (field === "isPublic" && !isAdmin) return;
    setBusyId(profile.id);
    try {
      const updated = await api.updateLLMConfig(profile.id, { [field]: !profile[field] });
      setProfiles(previous => previous.map(item => (item.id === updated.id ? updated : item)));
      if (selectedId === updated.id) {
        if (field === "isEnabled") {
          setIsEnabled(updated.isEnabled);
          setSavedEnabled(updated.isEnabled);
        } else {
          setIsPublic(updated.isPublic);
          setSavedPublic(updated.isPublic);
        }
      }
    } catch (error) {
      toast.error(translate("system:modelConfigSaveFailed", {
        value1: extractApiErrorMessage(error, translate("common:unknownError")),
      }));
    } finally {
      setBusyId("");
    }
  }

  async function setDefaultProfile(profile: LLMConfigProfile) {
    if (!profile.isOwner || busyId || profile.isDefault) return;
    setBusyId(profile.id);
    try {
      const updated = await api.updateLLMConfig(profile.id, { isDefault: true });
      setProfiles(previous => previous.map(item => {
        if (item.id === updated.id) return updated;
        if (item.isOwner && item.owner_id === updated.owner_id) {
          return { ...item, isDefault: false };
        }
        return item;
      }));
      toast.success(translate("system:defaultModelConfigSet"));
    } catch (error) {
      toast.error(translate("system:modelConfigSaveFailed", {
        value1: extractApiErrorMessage(error, translate("common:unknownError")),
      }));
    } finally {
      setBusyId("");
    }
  }

  async function deleteProfile() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await api.deleteLLMConfig(deleteTarget.id);
      const remaining = profiles.filter(profile => profile.id !== deleteTarget.id);
      const items = await api.getLLMConfigs().catch(() => remaining);
      setProfiles(items);
      if (selectedId === deleteTarget.id) {
        const next = items[0];
        setSelectedId(next?.id ?? "");
        if (next) applyProfile(next);
        else resetEditor();
      }
      toast.success(translate("system:modelConfigDeleted"));
      setDeleteTarget(null);
    } catch (error) {
      toast.error(translate("system:modelConfigDeleteFailed", {
        value1: extractApiErrorMessage(error, translate("common:unknownError")),
      }));
    } finally {
      setDeleting(false);
    }
  }

  async function fetchModels() {
    if (fetchingModels) return;
    if (invalidHeaders) {
      toast.error(translate("system:invalidHeaders"));
      return;
    }
    if (requiresUrl) {
      toast.error(translate("system:baseUrlRequired"));
      return;
    }
    resetModelPicker();
    setFetchingModels(true);
    try {
      const result = await api.getLLMModels({
        provider: draft.llmProvider,
        apiKey: draft.llmApiKey,
        baseUrl,
        customHeaders: draft.llmCustomHeaders,
        ...(!isNew && selectedId ? { configId: selectedId } : {}),
      });
      if (!result.success) {
        toast.error(translate("system:modelsFetchFailed", { message: result.message }));
        return;
      }
      if (!result.models?.length) {
        toast.error(translate("system:noModelsReturned"));
        return;
      }
      const models = result.models;
      setFetchedModels(models);
      setSelectedModelCandidate(models.includes(draft.llmModel) ? draft.llmModel : null);
      setModelPickerOpen(true);
      toast.success(translate("system:modelsFetched", { count: result.models.length }));
    } catch (error) {
      toast.error(translate("system:modelsFetchFailed", {
        message: extractApiErrorMessage(error, translate("common:unknownError")),
      }));
    } finally {
      setFetchingModels(false);
    }
  }

  function applySelectedModel() {
    if (!selectedModelCandidate) return;
    updateConfig("llmModel", selectedModelCandidate);
    resetModelPicker();
  }

  async function testLLMConnection() {
    if (!canTestLlm) return;
    setTestingLLM(true);
    setLlmTestResult(null);
    try {
      const result = await api.testLLMConnection({
        provider: draft.llmProvider,
        apiKey: draft.llmApiKey,
        model: draft.llmModel,
        baseUrl,
        ...(editedTopP !== undefined && { topP: editedTopP }),
        reasoningEffort: draft.llmReasoningEffort,
        customHeaders: draft.llmCustomHeaders,
        ...(!isNew && selectedId ? { configId: selectedId } : {}),
      });
      setLlmTestResult(result);
      if (result.success) toast.success(translate("system:connectedToModel", { model: result.model }));
      else toast.error(translate("system:connectionFailed", { message: result.message }));
    } catch (error) {
      const msg = extractApiErrorMessage(error, translate("common:unknownError"));
      setLlmTestResult({ success: false, message: msg });
      toast.error(translate("system:connectionTestFailed", { msg }));
    } finally {
      setTestingLLM(false);
    }
  }

  const enabledCount = profiles.filter(profile => profile.isEnabled).length;
  const editing = isNew || !!selectedProfile;

  return (
    <div className="min-w-0">
      <div className={`cyber-card min-w-0 ${loadError ? "border-destructive/50" : isConfigured ? "border-emerald-500/30" : "border-amber-500/30"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/20 px-4 py-3">
          {loadError ? (
            <div role="alert" className="flex items-center gap-3 text-sm">
              <AlertCircle className="size-4 shrink-0 text-destructive" />
              <span>{translate("system:modelConfigLoadFailed")}</span>
              <Button onClick={() => loadProfiles()} size="sm" variant="outline">{translate("common:retry")}</Button>
            </div>
          ) : (
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-mono text-sm">
                {isConfigured ? (
                  <span className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="size-4 shrink-0" />
                    {serverKey
                      ? translate("system:envConfigured")
                      : translate("system:providerConfigured", {
                        provider: providerLabel(translate, draft.llmProvider),
                      })}
                  </span>
                ) : (
                  <span className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
                    <AlertCircle className="size-4 shrink-0" />
                    {translate(requiresUrl ? "system:baseUrlRequired" : "system:configureAnLlmApiKey")}
                  </span>
                )}
              </span>
              <Badge className="cyber-badge-muted font-mono text-[11px] normal-case tracking-normal">
                {translate("system:enabledConfigsCount", { count: enabledCount })}
              </Badge>
            </div>
          )}
          <Button onClick={startNewProfile} size="sm" variant="outline" className="cyber-btn-outline h-8">
            <Plus className="size-4" /> {translate("system:addModelConfig")}
          </Button>
        </div>

        {loading ? (
          <div className="flex min-h-64 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" />
            {translate("common:loading")}
          </div>
        ) : (
          <div className="grid min-w-0 xl:grid-cols-[240px_minmax(0,1fr)] 2xl:grid-cols-[292px_minmax(0,1fr)]">
            <aside className="min-w-0 border-b border-border xl:border-b-0 xl:border-r">
              <div className="flex items-center justify-between gap-2 px-4 py-3">
                <div className="flex min-w-0 items-center gap-2">
                  <Settings2 className="size-4 shrink-0 text-primary" />
                  <h2 className="truncate text-xs font-semibold tracking-normal text-foreground">
                    {translate("system:modelConfigurations")}
                  </h2>
                </div>
                <Badge className="cyber-badge-muted shrink-0 font-mono text-[10px] normal-case tracking-normal">
                  {profiles.length}
                </Badge>
              </div>

              {profiles.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                  {translate("system:noModelConfigs")}
                </p>
              ) : (
                <div className="flex gap-2 overflow-x-auto p-3 xl:flex-col xl:overflow-visible">
                  {profiles.map(profile => {
                    const profileProvider = fallbackProviders.find(item => item.id === profile.llmConfig.llmProvider);
                    const modelName = profile.llmConfig.llmModel
                      || profileProvider?.defaultModel
                      || "";
                    const active = !isNew && profile.id === selectedId;
                    return (
                      <div
                        key={profile.id}
                        className={`flex w-[264px] shrink-0 items-stretch rounded-md border transition-colors xl:w-auto xl:min-w-0 ${
                          active
                            ? "border-primary/60 bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]"
                            : "border-border bg-muted/20 hover:border-border/90 hover:bg-muted/40"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => selectProfile(profile)}
                          aria-current={active ? "true" : undefined}
                          className="focus-ring min-w-0 flex-1 rounded-md px-3 py-2.5 text-left"
                        >
                          <span className="flex items-center gap-2">
                            <span
                              className={`size-2 shrink-0 rounded-full ${
                                profile.isEnabled ? "bg-emerald-500" : "bg-muted-foreground/50"
                              }`}
                            />
                            <span className="truncate font-mono text-sm font-semibold text-foreground">
                              {profile.name}
                            </span>
                          </span>
                          <span className="mt-1 block truncate text-[11px] font-mono text-muted-foreground">
                            {providerLabel(translate, profile.llmConfig.llmProvider || defaultLlm.llmProvider)}
                            {modelName ? ` / ${modelName}` : ""}
                          </span>
                          {(profile.isDefault || profile.isPublic || !profile.isEnabled) && (
                            <span className="mt-1.5 flex flex-wrap gap-1">
                              {profile.isDefault && (
                                <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                  {translate("system:defaultBadge")}
                                </span>
                              )}
                              {profile.isPublic && (
                                <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                  {translate("system:publicConfig")}
                                </span>
                              )}
                              {!profile.isEnabled && (
                                <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                  {translate("system:disabledLabel")}
                                </span>
                              )}
                            </span>
                          )}
                        </button>
                        {profile.isOwner && (
                          <div className="flex shrink-0 flex-col justify-center gap-0.5 pr-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`${profile.name} ${translate(profile.isDefault ? "system:defaultBadge" : "system:setAsDefault")}`}
                              title={translate(profile.isDefault ? "system:defaultBadge" : "system:setAsDefault")}
                              disabled={busyId === profile.id || profile.isDefault || !profile.isEnabled}
                              onClick={() => void setDefaultProfile(profile)}
                              className={`h-7 w-7 rounded-md ${profile.isDefault ? "text-amber-500" : "text-muted-foreground hover:text-amber-500"}`}
                            >
                              <Star className={`size-3.5 ${profile.isDefault ? "fill-amber-400 text-amber-400" : ""}`} />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`${profile.name} ${translate("system:deleteModelConfig")}`}
                              title={translate("system:deleteModelConfig")}
                              onClick={() => setDeleteTarget(profile)}
                              className="h-7 w-7 rounded-md text-muted-foreground hover:text-rose-600"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="hidden border-t border-border px-4 py-3 text-[11px] leading-4 text-muted-foreground xl:block">
                {translate("system:publicConfigHint")} · {translate("system:privateConfigHint")}
              </p>
            </aside>

            <section className="min-w-0">
              {editing ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Zap className="size-4 shrink-0 text-primary" />
                        <h3 className="text-sm font-semibold tracking-normal text-foreground">
                          {translate(isNew ? "system:newModelConfig" : "system:editModelConfig")}
                        </h3>
                        {!isNew && selectedProfile?.isDefault && (
                          <Badge className="border border-amber-500/30 bg-amber-500/10 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            {translate("system:defaultBadge")}
                          </Badge>
                        )}
                        {!isNew && selectedProfile && !selectedProfile.isOwner && (
                          <Badge className="border border-sky-500/30 bg-sky-500/10 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                            {translate("system:publicConfig")}
                          </Badge>
                        )}
                      </div>
                      <p className={`text-xs leading-5 ${
                        !isNew && selectedProfile && !selectedProfile.isOwner
                          ? "text-amber-700 dark:text-amber-400"
                          : hasChanges
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-muted-foreground"
                      }`}>
                        {!isNew && selectedProfile && !selectedProfile.isOwner
                          ? translate("system:readOnlyPublicConfig")
                          : hasChanges
                            ? translate("system:unsavedChanges")
                            : translate("system:profileProviderModel", {
                              provider: providerLabel(translate, draft.llmProvider),
                              model: draft.llmModel || currentProvider?.defaultModel || "auto",
                            })}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isOwner && (
                        <Button
                          type="button"
                          onClick={testLLMConnection}
                          disabled={testingLLM || !canTestLlm}
                          variant="outline"
                          size="sm"
                          className="cyber-btn-outline h-8"
                        >
                          {testingLLM
                            ? <Loader2 className="size-3.5 animate-spin" />
                            : <PlayCircle className="size-3.5" />}
                          {translate(testingLLM ? "system:testing" : "system:testConnection")}
                        </Button>
                      )}
                      {isOwner && !isNew && hasChanges && (
                        <Button
                          type="button"
                          onClick={resetConfig}
                          disabled={saving}
                          variant="outline"
                          size="sm"
                          className="cyber-btn-ghost h-8"
                        >
                          <RotateCcw className="size-3.5" />
                          {translate("common:reset")}
                        </Button>
                      )}
                      {isOwner && (hasChanges || isNew) && (
                        <Button
                          type="button"
                          onClick={saveConfig}
                          disabled={saving || loading || !name.trim()}
                          size="sm"
                          className="cyber-btn-primary h-8"
                        >
                          <Save className="size-3.5" />
                          {translate("common:save")}
                        </Button>
                      )}
                    </div>
                  </div>

                  <fieldset
                    disabled={loading || saving || testingLLM || fetchingModels || !isOwner}
                    aria-busy={loading || saving || fetchingModels}
                    className="min-w-0 space-y-5 p-4 sm:p-5"
                  >
                    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor="model-config-name" className="text-xs font-semibold text-muted-foreground">
                          {translate("system:configName")}
                        </Label>
                        <Input
                          id="model-config-name"
                          value={name}
                          onChange={event => setName(event.target.value)}
                          placeholder={translate("system:configNamePlaceholder")}
                          className="cyber-input h-10 font-mono text-sm"
                        />
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor="llm-provider" className="text-xs font-semibold text-muted-foreground">
                          {translate("system:selectLlmProvider")}
                        </Label>
                        <Select value={draft.llmProvider} onValueChange={selectProvider}>
                          <SelectTrigger
                            id="llm-provider"
                            aria-label={translate("system:selectLlmProvider")}
                            className="cyber-input h-10 font-mono text-sm"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="cyber-dialog max-h-80 border-border">
                            {categories.map(category => (
                              <SelectGroup key={category}>
                                <SelectLabel className="px-2 py-1.5 text-xs font-semibold tracking-normal text-muted-foreground">
                                  {translate(`system:category_${category}`)}
                                </SelectLabel>
                                {providers.filter(provider => provider.category === category).map(provider => (
                                  <SelectItem key={provider.id} value={provider.id} className="font-mono text-sm py-1.5">
                                    {providerLabel(translate, provider.id)}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md border border-border/70 bg-muted/20 px-3 py-2.5">
                      {isNew ? (
                        <>
                          <label className="flex items-center gap-2 text-xs font-mono">
                            <Switch
                              aria-label={translate("system:enableConfig")}
                              checked={isEnabled}
                              onCheckedChange={setIsEnabled}
                            />
                            <span className={isEnabled
                              ? "font-semibold text-emerald-700 dark:text-emerald-400"
                              : "font-semibold text-muted-foreground"}>
                              {translate(isEnabled ? "system:enabledLabel" : "system:disabledLabel")}
                            </span>
                          </label>
                          {isAdmin && (
                            <label className="flex items-center gap-2 text-xs font-mono">
                              <Switch
                                aria-label={translate("system:publicConfig")}
                                checked={isPublic}
                                onCheckedChange={setIsPublic}
                              />
                              <span className={isPublic
                                ? "font-semibold text-sky-700 dark:text-sky-400"
                                : "font-semibold text-muted-foreground"}>
                                {translate(isPublic ? "system:publicConfig" : "system:privateConfig")}
                              </span>
                            </label>
                          )}
                        </>
                      ) : selectedProfile?.isOwner ? (
                        <>
                          <label className="flex items-center gap-2 text-xs font-mono">
                            <Switch
                              aria-label={`${selectedProfile.name} ${translate("system:enableConfig")}`}
                              checked={isEnabled}
                              disabled={busyId === selectedProfile.id}
                              onCheckedChange={() => void toggleFlag(selectedProfile, "isEnabled")}
                            />
                            <span className={isEnabled
                              ? "font-semibold text-emerald-700 dark:text-emerald-400"
                              : "font-semibold text-muted-foreground"}>
                              {translate(isEnabled ? "system:enabledLabel" : "system:disabledLabel")}
                            </span>
                          </label>
                          {isAdmin && (
                            <label className="flex items-center gap-2 text-xs font-mono">
                              <Switch
                                aria-label={`${selectedProfile.name} ${translate("system:publicConfig")}`}
                                checked={isPublic}
                                disabled={busyId === selectedProfile.id}
                                onCheckedChange={() => void toggleFlag(selectedProfile, "isPublic")}
                              />
                              <span className={isPublic
                                ? "font-semibold text-sky-700 dark:text-sky-400"
                                : "font-semibold text-muted-foreground"}>
                                {translate(isPublic ? "system:publicConfig" : "system:privateConfig")}
                              </span>
                            </label>
                          )}
                        </>
                      ) : null}
                    </div>

                    {currentProvider?.requiresApiKey && (
                      <div className="space-y-1.5">
                        <Label htmlFor="llm-api-key" className="text-xs font-semibold text-muted-foreground">
                          API Key
                        </Label>
                        <div className="flex min-w-0 gap-2">
                          <Input
                            id="llm-api-key"
                            type={showApiKey ? "text" : "password"}
                            aria-label="API Key"
                            value={draft.llmApiKey}
                            onChange={event => updateConfig("llmApiKey", event.target.value)}
                            placeholder={draft.llmProvider === "baidu"
                              ? translate("system:apiKeySecretKeyFormat")
                              : (selectedProfile && !selectedProfile.isOwner
                                ? (selectedProfile.hasApiKey ? translate("system:apiKeyConfiguredByOwner") : translate("system:enterYourApiKey"))
                                : translate("system:enterYourApiKey"))}
                            className="cyber-input h-10 min-w-0 font-mono text-sm"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            aria-label={translate(showApiKey ? "system:hideKey" : "system:showKey")}
                            onClick={() => setShowApiKey(!showApiKey)}
                            className="cyber-btn-ghost h-10 w-10 shrink-0"
                          >
                            {showApiKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                          </Button>
                        </div>
                      </div>
                    )}

                    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor="llm-base-url" className="text-xs font-semibold text-muted-foreground">
                          {isOllama
                            ? translate("system:ollamaUrl")
                            : currentProvider?.requiresBaseUrl
                              ? "API Base URL *"
                              : translate("system:apiBaseUrlOptional")}
                        </Label>
                        <Input
                          id="llm-base-url"
                          value={baseUrl}
                          required={currentProvider?.requiresBaseUrl}
                          onChange={event => {
                            const value = event.target.value;
                            if (isOllama) {
                              setDraft(previous => ({ ...previous, llmBaseUrl: "", ollamaBaseUrl: value }));
                              setLlmTestResult(null);
                            } else updateConfig("llmBaseUrl", value);
                          }}
                          placeholder={currentProvider?.defaultBaseUrl || "https://your-relay.com/v1"}
                          className="cyber-input h-10 font-mono text-sm"
                        />
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor="llm-model" className="text-xs font-semibold text-muted-foreground">
                          {translate("system:modelName")}
                        </Label>
                        <div className="flex min-w-0 items-center gap-2">
                          <Input
                            id="llm-model"
                            value={draft.llmModel}
                            onChange={event => updateConfig("llmModel", event.target.value)}
                            placeholder={translate("system:default", { value1: currentProvider?.defaultModel || "auto" })}
                            className="cyber-input h-10 min-w-0 flex-1 font-mono text-sm"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={fetchModels}
                            disabled={fetchingModels}
                            className="cyber-btn-outline h-10 shrink-0 px-2.5 font-mono text-[11px]"
                          >
                            {fetchingModels
                              ? <Loader2 className="size-3.5 animate-spin" />
                              : <RefreshCw className="size-3.5" />}
                            {translate(fetchingModels ? "system:fetchingModels" : "system:fetchModelList")}
                          </Button>
                        </div>
                      </div>
                    </div>

                    <details className="rounded-md bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                      <summary className="cursor-pointer select-none font-medium text-muted-foreground transition-colors hover:text-foreground">
                        {translate("system:endpointRules")}
                      </summary>
                      <div className="mt-2 space-y-1 leading-5">
                        <p>{translate("system:publicRelayHelp")}</p>
                        <p>{translate("system:privateRelayHelp")}</p>
                      </div>
                    </details>
                    {metadata.allowCustomEndpoints === false && (
                      <p role="note" className="flex items-start gap-2 text-xs font-medium leading-5 text-amber-700 dark:text-amber-400">
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                        {translate("system:restrictedEndpoints")}
                      </p>
                    )}

                    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor="llm-effort" className="text-xs font-semibold text-muted-foreground">
                          {translate("system:reasoningEffort")}
                        </Label>
                        <Select
                          value={draft.llmReasoningEffort || "default"}
                          disabled={!currentProvider?.supportsReasoningEffort}
                          onValueChange={value => updateConfig(
                            "llmReasoningEffort",
                            value === "default" ? "" : value as LLMSettings["llmReasoningEffort"],
                          )}
                        >
                          <SelectTrigger id="llm-effort" className="cyber-input h-10 font-mono text-sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="cyber-dialog border-border">
                            {(["default", "none", "low", "medium", "high", "xhigh", "max"] as const).map(value => (
                              <SelectItem key={value} value={value} className="py-1.5 font-mono text-sm">
                                {translate(`system:effort_${value}`)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor="llm-headers" className="text-xs font-semibold text-muted-foreground">
                          {translate("system:customHeaders")}
                        </Label>
                        <Textarea
                          id="llm-headers"
                          rows={1}
                          className="cyber-input min-h-10 font-mono text-sm"
                          value={draft.llmCustomHeaders}
                          aria-invalid={invalidHeaders}
                          aria-describedby={invalidHeaders ? "llm-headers-error" : undefined}
                          placeholder='{"X-Gateway-ID": "example"}'
                          onChange={event => updateConfig("llmCustomHeaders", event.target.value)}
                        />
                        {invalidHeaders && (
                          <p role="alert" id="llm-headers-error" className="text-xs text-destructive">
                            {translate("system:invalidHeaders")}
                          </p>
                        )}
                      </div>
                    </div>

                    {llmTestResult && (
                      <div
                        role={llmTestResult.success ? "status" : "alert"}
                        className={`flex items-start gap-2 rounded-md border px-3 py-2.5 text-xs leading-5 ${
                          llmTestResult.success
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        {llmTestResult.success ? (
                          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                        ) : (
                          <AlertCircle className="mt-0.5 size-4 shrink-0" />
                        )}
                        <span className="min-w-0 break-words">
                          {llmTestResult.message}
                          {typeof llmTestResult.debug?.error_category === "string" && (
                            <span className="mt-1 block text-muted-foreground">
                              {translate("system:errorCategory")}{" "}
                              {translate(
                                `system:errorCategory_${llmTestResult.debug.error_category}`,
                                { defaultValue: llmTestResult.debug.error_category },
                              )}
                            </span>
                          )}
                        </span>
                      </div>
                    )}

                    <details className="group overflow-hidden rounded-md border border-border/80 bg-muted/15">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-xs font-semibold text-foreground marker:hidden transition-colors hover:bg-muted/35 [&::-webkit-details-marker]:hidden">
                        <span>{translate("system:advancedParameters")}</span>
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="space-y-5 border-t border-border/70 px-3 py-4">
                        <div>
                          <span className="text-xs font-semibold tracking-normal text-muted-foreground">
                            {translate("system:llmParameters")}
                          </span>
                          <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-4">
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="llmTimeout" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:requestTimeoutMs")}
                              </Label>
                              <Input
                                id="llmTimeout"
                                type="number"
                                value={draft.llmTimeout}
                                onChange={event => updateConfig("llmTimeout", Number(event.target.value))}
                                className="h-10 cyber-input"
                              />
                              <p className="text-xs leading-4 text-muted-foreground">{translate("system:timeLimitForASingleLlmRequest")}</p>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="llmTemperature" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:temperature02")}
                              </Label>
                              <Input
                                id="llmTemperature"
                                type="number"
                                step="0.1"
                                min="0"
                                max="2"
                                value={draft.llmTemperature}
                                onChange={event => updateConfig("llmTemperature", Number(event.target.value))}
                                className="h-10 cyber-input"
                              />
                              <p className="text-xs leading-4 text-muted-foreground">{translate("system:lowerValuesMakeOutputMoreDeterministic")}</p>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="llmTopP" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:topP")}
                              </Label>
                              <Input
                                id="llmTopP"
                                type="number"
                                min="0"
                                max="1"
                                step="0.05"
                                value={draft.llmTopP ?? ""}
                                onChange={event => updateConfig("llmTopP", event.target.value === "" ? null : event.target.valueAsNumber)}
                                aria-invalid={invalidTopP}
                                aria-describedby="llmTopP-help"
                                className="h-10 cyber-input"
                              />
                              <p id="llmTopP-help" className={invalidTopP ? "text-xs leading-4 text-destructive" : "text-xs leading-4 text-muted-foreground"}>
                                {translate(invalidTopP ? "system:topPRangeError" : "system:topPDefault")}
                              </p>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="llmMaxTokens" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:maxOutputTokens")}
                              </Label>
                              <Input
                                id="llmMaxTokens"
                                type="number"
                                value={draft.llmMaxTokens}
                                onChange={event => updateConfig("llmMaxTokens", Number(event.target.value))}
                                className="h-10 cyber-input"
                              />
                              <p className="text-xs leading-4 text-muted-foreground">{translate("system:maximumOutputTokensPerRequest")}</p>
                            </div>
                          </div>
                        </div>

                        <div className="border-t border-border/60 pt-4">
                          <span className="text-xs font-semibold tracking-normal text-muted-foreground">
                            {translate("system:agentTimeouts")}
                          </span>
                          <p className="mt-1 text-xs leading-4 text-muted-foreground">{translate("system:engineTimeouts")}</p>
                          <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="llmFirstTokenTimeout" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:firstTokenTimeoutSeconds")}
                              </Label>
                              <Input
                                id="llmFirstTokenTimeout"
                                type="number"
                                value={draft.llmFirstTokenTimeout}
                                onChange={event => updateConfig("llmFirstTokenTimeout", Number(event.target.value))}
                                className="h-10 cyber-input"
                              />
                              <p className="text-xs leading-4 text-muted-foreground">{translate("system:timeToWaitForTheFirstToken")}</p>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="llmStreamTimeout" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:streamTimeoutSeconds")}
                              </Label>
                              <Input
                                id="llmStreamTimeout"
                                type="number"
                                value={draft.llmStreamTimeout}
                                onChange={event => updateConfig("llmStreamTimeout", Number(event.target.value))}
                                className="h-10 cyber-input"
                              />
                              <p className="text-xs leading-4 text-muted-foreground">{translate("system:maximumTimeBetweenStreamedTokens")}</p>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="toolTimeout" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:toolTimeoutSeconds")}
                              </Label>
                              <Input
                                id="toolTimeout"
                                type="number"
                                value={draft.toolTimeout}
                                onChange={event => updateConfig("toolTimeout", Number(event.target.value))}
                                className="h-10 cyber-input"
                              />
                              <p className="text-xs leading-4 text-muted-foreground">{translate("system:defaultTimeLimitForOneToolInvocation")}</p>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="subAgentTimeout" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:subAgentTimeoutArchitectHunterCriticVerifier")}
                              </Label>
                              <Input
                                id="subAgentTimeout"
                                type="number"
                                value={draft.subAgentTimeout}
                                onChange={event => updateConfig("subAgentTimeout", Number(event.target.value))}
                                className="h-10 cyber-input"
                              />
                              <p className="text-xs leading-4 text-muted-foreground">{translate("system:subAgentSeconds")}</p>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <Label htmlFor="agentTimeout" className="text-xs font-semibold text-muted-foreground">
                                {translate("system:totalTimeoutSeconds")}
                              </Label>
                              <Input
                                id="agentTimeout"
                                type="number"
                                value={draft.agentTimeout}
                                onChange={event => updateConfig("agentTimeout", Number(event.target.value))}
                                className="h-10 cyber-input"
                              />
                              <p className="text-xs leading-4 text-muted-foreground">{translate("system:maximumDurationOfTheAuditTask")}</p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </details>
                  </fieldset>
                </>
              ) : (
                <div className="flex min-h-72 flex-col items-center justify-center px-6 py-10 text-center">
                  <div className="flex size-11 items-center justify-center rounded-md border border-border bg-muted/30 text-muted-foreground">
                    <Settings2 className="size-5" />
                  </div>
                  <p className="mt-3 text-sm text-muted-foreground">
                    {translate("system:noModelConfigs")}
                  </p>
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent className="cyber-card border-rose-500/30 cyber-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-bold uppercase text-foreground flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-rose-400" />
              {translate("system:deleteModelConfig")}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              {deleteTarget
                ? `${deleteTarget.name} — ${translate("system:deleteModelConfigConfirm")}`
                : translate("system:deleteModelConfigConfirm")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cyber-btn-outline" disabled={deleting}>
              {translate("common:cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={deleteProfile}
              disabled={deleting}
              className="bg-rose-500/20 hover:bg-rose-500/30 text-rose-400 border border-rose-500/30"
            >
              {deleting ? (
                <>
                  <div className="loading-spinner w-4 h-4 mr-2" />
                  {translate("system:deleting")}
                </>
              ) : translate("common:confirmDeletion")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={modelPickerOpen} onOpenChange={open => { if (open) setModelPickerOpen(true); else resetModelPicker(); }}>
        <DialogContent className="!w-[min(92vw,34rem)] !max-w-none max-h-[90dvh] flex flex-col gap-0 overflow-hidden p-0 cyber-dialog border-border">
          <DialogHeader className="border-b border-border px-5 py-4">
            <DialogTitle className="text-base font-bold tracking-normal text-foreground">
              {translate("system:modelPickerTitle")}
            </DialogTitle>
            <DialogDescription className="font-sans text-xs text-muted-foreground">
              {translate("system:modelPickerDescription", { count: fetchedModels?.length ?? 0 })}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-3 px-5 py-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                aria-label={translate("system:modelPickerSearch")}
                value={modelQuery}
                onChange={event => setModelQuery(event.target.value)}
                placeholder={translate("system:modelPickerSearchPlaceholder")}
                className="cyber-input h-10 pl-9 font-mono text-sm"
              />
            </div>

            <div
              role="group"
              aria-label={translate("system:modelPickerTitle")}
              className="max-h-[min(52dvh,22rem)] space-y-1 overflow-y-auto rounded-md border border-border bg-muted/10 p-1.5"
            >
              {filteredModels.length > 0 ? (
                filteredModels.map(model => {
                  const selected = selectedModelCandidate === model;
                  return (
                    <label
                      key={model}
                      className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 transition-colors ${
                        selected
                          ? "border-primary/60 bg-primary/10"
                          : "border-transparent hover:border-border hover:bg-muted/40"
                      }`}
                    >
                      <Checkbox
                        checked={selected}
                        onCheckedChange={checked => setSelectedModelCandidate(checked ? model : null)}
                        aria-label={translate("system:modelPickerOption", { model })}
                        className="size-4"
                      />
                      <span className="min-w-0 flex-1 break-all font-mono text-sm text-foreground">
                        {model}
                      </span>
                    </label>
                  );
                })
              ) : (
                <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                  {translate("system:modelPickerNoMatches")}
                </p>
              )}
            </div>
          </div>

          <DialogFooter className="items-center border-t border-border bg-muted/30 px-5 py-3">
            <Button
              type="button"
              variant="outline"
              onClick={resetModelPicker}
              className="cyber-btn-outline"
            >
              {translate("common:cancel")}
            </Button>
            <Button
              type="button"
              onClick={applySelectedModel}
              disabled={!selectedModelCandidate}
              className="cyber-btn-primary"
            >
              <CheckCircle2 className="size-4" />
              {translate("system:modelPickerConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
