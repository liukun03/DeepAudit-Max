/**
 * Multi-profile LLM Configuration Manager
 * Cyberpunk Terminal Aesthetic
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  Star,
  Trash2,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/shared/api/database";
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
  const [llmTestResult, setLlmTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const drafts = useRef(new Map<string, typeof providerFields>());

  const selectedProfile = useMemo(
    () => profiles.find(profile => profile.id === selectedId),
    [profiles, selectedId],
  );
  const isOwner = isNew || !selectedProfile || selectedProfile.isOwner;
  const dirtyDraft = (Object.keys(draft) as (keyof LLMSettings)[]).some(key => draft[key] !== savedDraft[key]);
  const dirtyFlags = isEnabled !== savedEnabled || (isAdmin && isPublic !== savedPublic);
  const hasChanges = isNew || name !== savedName || dirtyDraft || dirtyFlags;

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
    setFetchedModels(null);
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
    setFetchedModels(null);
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
  const availableModels = fetchedModels ?? currentProvider?.models ?? [];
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
    setFetchedModels(null);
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
        value1: error instanceof Error ? error.message : translate("common:unknownError"),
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
        value1: error instanceof Error ? error.message : translate("common:unknownError"),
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
        value1: error instanceof Error ? error.message : translate("common:unknownError"),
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
        value1: error instanceof Error ? error.message : translate("common:unknownError"),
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
      setFetchedModels(result.models);
      toast.success(translate("system:modelsFetched", { count: result.models.length }));
    } catch (error) {
      toast.error(translate("system:modelsFetchFailed", {
        message: error instanceof Error ? error.message : translate("common:unknownError"),
      }));
    } finally {
      setFetchingModels(false);
    }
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
      const msg = error instanceof Error ? error.message : translate("common:unknownError");
      setLlmTestResult({ success: false, message: msg });
      toast.error(translate("system:connectionTestFailed", { msg }));
    } finally {
      setTestingLLM(false);
    }
  }

  const enabledCount = profiles.filter(profile => profile.isEnabled).length;
  const editing = isNew || !!selectedProfile;

  return (
    <div className="space-y-6 min-w-0">
      {/* Status / actions bar */}
      <div className={`cyber-card p-4 ${loadError ? "border-destructive/50" : isConfigured ? "border-emerald-500/30" : "border-amber-500/30"}`}>
        <div className="flex items-center justify-between flex-wrap gap-4">
          {loadError ? (
            <div role="alert" className="flex items-center gap-3 text-sm">
              <AlertCircle className="h-5 w-5 shrink-0 text-destructive" />
              <span>{translate("system:modelConfigLoadFailed")}</span>
              <Button onClick={() => loadProfiles()} size="sm" variant="outline">{translate("common:retry")}</Button>
            </div>
          ) : (
            <div className="flex items-center gap-4 flex-wrap">
              <Info className="h-5 w-5 text-sky-700 dark:text-sky-400" />
              <span className="font-mono text-sm">
                {isConfigured ? (
                  <span className="text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" />
                    {serverKey
                      ? translate("system:envConfigured")
                      : translate("system:providerConfigured", {
                        provider: providerLabel(translate, draft.llmProvider),
                      })}
                  </span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4" />
                    {translate(requiresUrl ? "system:baseUrlRequired" : "system:configureAnLlmApiKey")}
                  </span>
                )}
              </span>
              <Badge className="cyber-badge-muted font-mono text-xs">
                {translate("system:enabledConfigsCount", { count: enabledCount })}
              </Badge>
            </div>
          )}
          <div className="flex gap-2">
            <Button onClick={startNewProfile} size="sm" variant="outline" className="cyber-btn-outline h-8">
              <Plus className="w-3 h-3 mr-2" /> {translate("system:addModelConfig")}
            </Button>
            {editing && isOwner && (hasChanges || isNew) && (
              <Button onClick={saveConfig} disabled={saving || loading || !name.trim()} size="sm" className="cyber-btn-primary h-8">
                <Save className="w-3 h-3 mr-2" /> {translate("common:save")}
              </Button>
            )}
            {editing && isOwner && !isNew && hasChanges && (
              <Button onClick={resetConfig} disabled={saving} variant="outline" size="sm" className="cyber-btn-ghost h-8">
                <RotateCcw className="w-3 h-3 mr-2" /> {translate("common:reset")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Configuration list */}
      <div className="cyber-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Settings2 className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-foreground">
            {translate("system:modelConfigurations")}
          </h3>
        </div>
        {loading ? (
          <div className="flex items-center justify-center py-6 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : profiles.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">
            {translate("system:noModelConfigs")}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {profiles.map(profile => {
              const profileProvider = fallbackProviders.find(item => item.id === profile.llmConfig.llmProvider);
              const modelName = profile.llmConfig.llmModel
                || profileProvider?.defaultModel
                || "";
              const active = !isNew && profile.id === selectedId;
              return (
                <div
                  key={profile.id}
                  className={`rounded-lg border p-3 space-y-3 transition-colors ${
                    active ? "border-primary/60 bg-primary/10" : "border-border bg-muted/30"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => selectProfile(profile)}
                      className="flex-1 min-w-0 text-left focus-ring rounded"
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-bold text-foreground truncate">
                          {profile.name}
                        </span>
                        <Badge className={profile.isPublic
                          ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 font-mono text-[10px]"
                          : "bg-muted text-muted-foreground border border-border font-mono text-[10px]"}>
                          {translate(profile.isPublic ? "system:publicConfig" : "system:privateConfig")}
                        </Badge>
                        {profile.isDefault && (
                          <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-mono text-[10px]">
                            {translate("system:defaultBadge")}
                          </Badge>
                        )}
                        <Badge className={profile.isEnabled
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-mono text-[10px]"
                          : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-mono text-[10px]"}>
                          {translate(profile.isEnabled ? "system:enabledLabel" : "system:disabledLabel")}
                        </Badge>
                      </div>
                      <div className="mt-1 text-xs font-mono text-muted-foreground truncate">
                        {providerLabel(translate, profile.llmConfig.llmProvider || defaultLlm.llmProvider)}
                        {modelName ? ` / ${modelName}` : ""}
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {profile.isOwner && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`${profile.name} ${translate(profile.isDefault ? "system:defaultBadge" : "system:setAsDefault")}`}
                          title={translate(profile.isDefault ? "system:defaultBadge" : "system:setAsDefault")}
                          disabled={busyId === profile.id || profile.isDefault || !profile.isEnabled}
                          onClick={() => void setDefaultProfile(profile)}
                          className={`h-8 w-8 ${profile.isDefault ? "text-amber-500" : "text-muted-foreground hover:text-amber-500"}`}
                        >
                          <Star className={`h-4 w-4 ${profile.isDefault ? "fill-amber-400 text-amber-400" : ""}`} />
                        </Button>
                      )}
                      {profile.isOwner && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`${profile.name} ${translate("system:deleteModelConfig")}`}
                          onClick={() => setDeleteTarget(profile)}
                          className="h-8 w-8 shrink-0 text-muted-foreground hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                  {profile.isOwner && (
                    <div className="flex flex-wrap items-center gap-4 border-t border-border/60 pt-3">
                      <label className="flex items-center gap-2 text-xs font-mono">
                        <Switch
                          aria-label={`${profile.name} ${translate("system:enableConfig")}`}
                          checked={profile.isEnabled}
                          disabled={busyId === profile.id}
                          onCheckedChange={() => void toggleFlag(profile, "isEnabled")}
                        />
                        <span className={profile.isEnabled
                          ? "font-bold text-emerald-700 dark:text-emerald-400"
                          : "font-bold text-muted-foreground"}>
                          {translate(profile.isEnabled ? "system:enabledLabel" : "system:disabledLabel")}
                        </span>
                      </label>
                      {isAdmin && (
                        <label className="flex items-center gap-2 text-xs font-mono">
                          <Switch
                            aria-label={`${profile.name} ${translate("system:publicConfig")}`}
                            checked={profile.isPublic}
                            disabled={busyId === profile.id}
                            onCheckedChange={() => void toggleFlag(profile, "isPublic")}
                          />
                          <span className={profile.isPublic
                            ? "font-bold text-sky-700 dark:text-sky-400"
                            : "font-bold text-muted-foreground"}>
                            {translate(profile.isPublic ? "system:publicConfig" : "system:privateConfig")}
                          </span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {translate("system:publicConfigHint")} · {translate("system:privateConfigHint")}
        </p>
      </div>

      {/* Editor */}
      {editing && (
        <div className="cyber-card p-6 space-y-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-bold uppercase tracking-wider text-foreground">
                {translate(isNew ? "system:newModelConfig" : "system:modelConfigurations")}
              </h3>
            </div>
            {!isNew && selectedProfile && !selectedProfile.isOwner && (
              <span className="text-xs font-mono text-amber-700 dark:text-amber-400">
                {translate("system:readOnlyPublicConfig")}
              </span>
            )}
          </div>

          <fieldset
            disabled={loading || saving || testingLLM || fetchingModels || !isOwner}
            aria-busy={loading || saving || fetchingModels}
            className="space-y-6 min-w-0"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="model-config-name" className="text-xs font-bold text-muted-foreground uppercase">
                  {translate("system:configName")}
                </Label>
                <Input
                  id="model-config-name"
                  value={name}
                  onChange={event => setName(event.target.value)}
                  placeholder={translate("system:configNamePlaceholder")}
                  className="h-10 cyber-input font-mono text-sm"
                />
              </div>
              {isNew && (
                <div className="flex items-end gap-6 pb-1">
                  <label className="flex items-center gap-2 text-xs font-mono">
                    <Switch
                      aria-label={translate("system:enableConfig")}
                      checked={isEnabled}
                      onCheckedChange={setIsEnabled}
                    />
                    <span className={isEnabled
                      ? "font-bold text-emerald-700 dark:text-emerald-400"
                      : "font-bold text-muted-foreground"}>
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
                        ? "font-bold text-sky-700 dark:text-sky-400"
                        : "font-bold text-muted-foreground"}>
                        {translate(isPublic ? "system:publicConfig" : "system:privateConfig")}
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">
                {translate("system:selectLlmProvider")}
              </Label>
              <Select value={draft.llmProvider} onValueChange={selectProvider}>
                <SelectTrigger aria-label={translate("system:selectLlmProvider")} className="h-10 cyber-input font-mono text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="cyber-dialog border-border max-h-80">
                  {categories.map(category => (
                    <SelectGroup key={category}>
                      <SelectLabel className="px-2 py-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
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

            {currentProvider?.requiresApiKey && (
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">API Key</Label>
                <div className="flex gap-2">
                  <Input
                    type={showApiKey ? "text" : "password"}
                    aria-label="API Key"
                    value={draft.llmApiKey}
                    onChange={event => updateConfig("llmApiKey", event.target.value)}
                    placeholder={draft.llmProvider === "baidu"
                      ? translate("system:apiKeySecretKeyFormat")
                      : (selectedProfile && !selectedProfile.isOwner
                        ? (selectedProfile.hasApiKey ? translate("system:apiKeyConfiguredByOwner") : translate("system:enterYourApiKey"))
                        : translate("system:enterYourApiKey"))}
                    className="h-10 cyber-input font-mono text-sm"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={translate(showApiKey ? "system:hideKey" : "system:showKey")}
                    onClick={() => setShowApiKey(!showApiKey)}
                    className="h-10 w-10 shrink-0 cyber-btn-ghost"
                  >
                    {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="llm-model" className="text-xs font-bold text-muted-foreground uppercase">
                    {translate("system:modelNameOptional")}
                  </Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={fetchModels}
                    disabled={fetchingModels}
                    className="cyber-btn-outline h-7 px-2 font-mono text-[11px]"
                  >
                    {fetchingModels
                      ? <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      : <RefreshCw className="mr-1 h-3 w-3" />}
                    {translate(fetchingModels ? "system:fetchingModels" : "system:fetchModelList")}
                  </Button>
                </div>
                <Input
                  id="llm-model"
                  value={draft.llmModel}
                  onChange={event => updateConfig("llmModel", event.target.value)}
                  placeholder={translate("system:default", { value1: currentProvider?.defaultModel || "auto" })}
                  className="h-10 cyber-input font-mono text-sm"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="llm-base-url" className="text-xs font-bold text-muted-foreground uppercase">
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
                  className="h-10 cyber-input font-mono text-sm"
                />
              </div>
            </div>

            {availableModels.length > 0 && (
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">
                  {translate("system:selectModelFromList")}
                </Label>
                <Select
                  value={availableModels.includes(draft.llmModel) ? draft.llmModel : ""}
                  onValueChange={value => updateConfig("llmModel", value)}
                >
                  <SelectTrigger aria-label={translate("system:selectModelFromList")} className="h-10 cyber-input font-mono text-sm">
                    <SelectValue placeholder={translate("system:selectModelFromList")} />
                  </SelectTrigger>
                  <SelectContent className="cyber-dialog border-border max-h-72">
                    {availableModels.map(model => (
                      <SelectItem key={model} value={model} className="font-mono text-sm py-1.5">
                        {model}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1 text-xs text-muted-foreground">
              <p>{translate("system:publicRelayHelp")}</p>
              <p>{translate("system:privateRelayHelp")}</p>
              {metadata.allowCustomEndpoints === false && (
                <p role="note" className="font-semibold text-amber-500">
                  {translate("system:restrictedEndpoints")}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="llm-effort" className="text-xs font-bold text-muted-foreground uppercase">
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
                  <SelectTrigger id="llm-effort" className="h-10 cyber-input font-mono text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">
                    {(["default", "none", "low", "medium", "high", "xhigh", "max"] as const).map(value => (
                      <SelectItem key={value} value={value} className="font-mono text-sm py-1.5">
                        {translate(`system:effort_${value}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="llm-headers" className="text-xs font-bold text-muted-foreground uppercase">
                  {translate("system:customHeaders")}
                </Label>
                <Textarea
                  id="llm-headers"
                  rows={1}
                  className="min-h-10 cyber-input font-mono text-sm"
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

            {isOwner && (
              <div className="pt-4 border-t border-border border-dashed flex items-center justify-between flex-wrap gap-4">
                <div className="text-sm">
                  <span className="font-bold text-foreground">{translate("system:testConnection")}</span>
                  <span className="text-muted-foreground ml-2">{translate("system:verifyYourConfiguration")}</span>
                </div>
                <Button
                  type="button"
                  onClick={testLLMConnection}
                  disabled={testingLLM || !canTestLlm}
                  className="cyber-btn-primary h-10"
                >
                  {testingLLM ? (
                    <>
                      <div className="loading-spinner w-4 h-4 mr-2" />
                      {translate("system:testing")}
                    </>
                  ) : (
                    <>
                      <PlayCircle className="w-4 h-4 mr-2" />
                      {translate("system:testConnection")}
                    </>
                  )}
                </Button>
              </div>
            )}
            {llmTestResult && (
              <div className={`p-3 rounded-lg ${llmTestResult.success ? "bg-emerald-500/10 border border-emerald-500/30" : "bg-rose-500/10 border border-rose-500/30"}`}>
                <div className="flex items-center gap-2 text-sm">
                  {llmTestResult.success ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-rose-700 dark:text-rose-400" />
                  )}
                  <span className={llmTestResult.success
                    ? "text-emerald-700 dark:text-emerald-300/90"
                    : "text-rose-700 dark:text-rose-300/90"}>
                    {llmTestResult.message}
                  </span>
                </div>
              </div>
            )}

            <details open className="pt-4 border-t border-border border-dashed">
              <summary className="font-bold uppercase cursor-pointer hover:text-primary text-muted-foreground text-sm">
                {translate("system:advancedParameters")}
              </summary>
              <div className="mt-4 mb-2">
                <span className="text-xs text-muted-foreground uppercase font-semibold">
                  {translate("system:llmParameters")}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="llmTimeout" className="text-xs text-muted-foreground uppercase">
                    {translate("system:requestTimeoutMs")}
                  </Label>
                  <Input id="llmTimeout" type="number" value={draft.llmTimeout}
                    onChange={event => updateConfig("llmTimeout", Number(event.target.value))}
                    className="h-10 cyber-input" />
                  <p className="text-xs text-muted-foreground">{translate("system:timeLimitForASingleLlmRequest")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="llmTemperature" className="text-xs text-muted-foreground uppercase">
                    {translate("system:temperature02")}
                  </Label>
                  <Input id="llmTemperature" type="number" step="0.1" min="0" max="2"
                    value={draft.llmTemperature}
                    onChange={event => updateConfig("llmTemperature", Number(event.target.value))}
                    className="h-10 cyber-input" />
                  <p className="text-xs text-muted-foreground">{translate("system:lowerValuesMakeOutputMoreDeterministic")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="llmTopP" className="text-xs text-muted-foreground uppercase">
                    {translate("system:topP")}
                  </Label>
                  <Input id="llmTopP" type="number" min="0" max="1" step="0.05"
                    value={draft.llmTopP ?? ""}
                    onChange={event => updateConfig("llmTopP", event.target.value === "" ? null : event.target.valueAsNumber)}
                    aria-invalid={invalidTopP} aria-describedby="llmTopP-help" className="h-10 cyber-input" />
                  <p id="llmTopP-help" className={invalidTopP ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                    {translate(invalidTopP ? "system:topPRangeError" : "system:topPDefault")}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="llmMaxTokens" className="text-xs text-muted-foreground uppercase">
                    {translate("system:maxOutputTokens")}
                  </Label>
                  <Input id="llmMaxTokens" type="number" value={draft.llmMaxTokens}
                    onChange={event => updateConfig("llmMaxTokens", Number(event.target.value))}
                    className="h-10 cyber-input" />
                  <p className="text-xs text-muted-foreground">{translate("system:maximumOutputTokensPerRequest")}</p>
                </div>
              </div>

              <div className="mt-6 mb-2">
                <span className="text-xs text-muted-foreground uppercase font-semibold">
                  {translate("system:agentTimeouts")}
                </span>
                <p className="mt-1 text-xs text-muted-foreground">{translate("system:engineTimeouts")}</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="llmFirstTokenTimeout" className="text-xs text-muted-foreground uppercase">
                    {translate("system:firstTokenTimeoutSeconds")}
                  </Label>
                  <Input id="llmFirstTokenTimeout" type="number" value={draft.llmFirstTokenTimeout}
                    onChange={event => updateConfig("llmFirstTokenTimeout", Number(event.target.value))}
                    className="h-10 cyber-input" />
                  <p className="text-xs text-muted-foreground">{translate("system:timeToWaitForTheFirstToken")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="llmStreamTimeout" className="text-xs text-muted-foreground uppercase">
                    {translate("system:streamTimeoutSeconds")}
                  </Label>
                  <Input id="llmStreamTimeout" type="number" value={draft.llmStreamTimeout}
                    onChange={event => updateConfig("llmStreamTimeout", Number(event.target.value))}
                    className="h-10 cyber-input" />
                  <p className="text-xs text-muted-foreground">{translate("system:maximumTimeBetweenStreamedTokens")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="toolTimeout" className="text-xs text-muted-foreground uppercase">
                    {translate("system:toolTimeoutSeconds")}
                  </Label>
                  <Input id="toolTimeout" type="number" value={draft.toolTimeout}
                    onChange={event => updateConfig("toolTimeout", Number(event.target.value))}
                    className="h-10 cyber-input" />
                  <p className="text-xs text-muted-foreground">{translate("system:defaultTimeLimitForOneToolInvocation")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="subAgentTimeout" className="text-xs text-muted-foreground uppercase">
                    {translate("system:subAgentTimeoutArchitectHunterCriticVerifier")}
                  </Label>
                  <Input id="subAgentTimeout" type="number" value={draft.subAgentTimeout}
                    onChange={event => updateConfig("subAgentTimeout", Number(event.target.value))}
                    className="h-10 cyber-input" />
                  <p className="text-xs text-muted-foreground">{translate("system:subAgentSeconds")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="agentTimeout" className="text-xs text-muted-foreground uppercase">
                    {translate("system:totalTimeoutSeconds")}
                  </Label>
                  <Input id="agentTimeout" type="number" value={draft.agentTimeout}
                    onChange={event => updateConfig("agentTimeout", Number(event.target.value))}
                    className="h-10 cyber-input" />
                  <p className="text-xs text-muted-foreground">{translate("system:maximumDurationOfTheAuditTask")}</p>
                </div>
              </div>
            </details>
          </fieldset>
        </div>
      )}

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
    </div>
  );
}
