/**
 * Administrator-managed finding translation: feature toggle and model source.
 */

import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import { AlertCircle, CheckCircle2, Languages, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/shared/api/database";
import type { LLMConfigProfile } from "@/shared/api/llmConfig";
import { SettingsActionBar } from "./SettingsActionBar";
import { SettingsHelpPopover } from "./SettingsHelpPopover";

interface TranslationSettings {
  enabled: boolean;
  configId: string;
}

const DEFAULT_SETTINGS: TranslationSettings = { enabled: false, configId: "" };

function errorMessage(error: unknown): string | null {
  if (isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  return error instanceof Error && error.message ? error.message : null;
}

function normalizeSettings(data: { findingTranslationEnabled?: unknown; findingTranslationLlmConfigId?: unknown }): TranslationSettings {
  return {
    enabled: data.findingTranslationEnabled === true,
    configId: typeof data.findingTranslationLlmConfigId === "string" ? data.findingTranslationLlmConfigId : "",
  };
}

function profileModel(profile: LLMConfigProfile): string {
  const model = profile.llmConfig?.llmModel?.trim();
  return model || profile.llmConfig?.llmProvider || "—";
}

export function FindingTranslationSettings() {
  const { t: translate } = useTranslation();
  const [saved, setSaved] = useState<TranslationSettings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<TranslationSettings>(DEFAULT_SETTINGS);
  const [profiles, setProfiles] = useState<LLMConfigProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function loadSettings() {
    setLoading(true);
    setLoadError(false);
    try {
      const [settings, configs] = await Promise.all([
        api.getSystemSettings(),
        api.getLLMConfigs(),
      ]);
      const normalized = normalizeSettings(settings);
      setSaved(normalized);
      setDraft(normalized);
      setProfiles(Array.isArray(configs) ? configs : []);
      setSaveError(null);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  const enabledProfiles = profiles
    .filter(profile => profile.isEnabled)
    .sort((a, b) => a.name.localeCompare(b.name));
  const savedProfileUnavailable = Boolean(
    draft.configId && !enabledProfiles.some(profile => profile.id === draft.configId)
  );
  const dirty =
    draft.enabled !== saved.enabled || draft.configId !== saved.configId;

  function updateDraft(patch: Partial<TranslationSettings>) {
    setDraft(current => ({ ...current, ...patch }));
    setSaveError(null);
  }

  function resetDraft() {
    setDraft(saved);
    setSaveError(null);
  }

  async function saveSettings() {
    if (saving || loading) return;
    setSaving(true);
    setSaveError(null);
    try {
      const data = await api.updateSystemSettings({
        findingTranslationEnabled: draft.enabled,
        findingTranslationLlmConfigId: draft.configId,
      });
      const normalized = normalizeSettings(data);
      setSaved(normalized);
      setDraft(normalized);
      toast.success(translate("system:findingTranslationSaved"));
    } catch (error) {
      const detail = errorMessage(error);
      const message = detail ?? translate("system:findingTranslationSaveFailedUnknown");
      setSaveError(message);
      toast.error(translate("system:findingTranslationSaveFailed", { message }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cyber-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 px-6 py-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-violet-500/40 bg-violet-500/10 text-violet-600 dark:text-violet-400">
            <Languages className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
                {translate("system:findingTranslation")}
              </h3>
              <SettingsHelpPopover label={translate("system:findingTranslation")}>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{translate("system:findingTranslationEnabledHint")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Sparkles className="mt-0.5 size-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
                  <span>{translate("system:findingTranslationModelSourceHint")}</span>
                </p>
              </SettingsHelpPopover>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {translate("system:findingTranslationDescription")}
            </p>
          </div>
        </div>
        <Badge className={saved.enabled ? "cyber-badge-success shrink-0" : "cyber-badge-muted shrink-0"}>
          {translate(saved.enabled ? "system:findingTranslationBadgeEnabled" : "system:findingTranslationBadgeDisabled")}
        </Badge>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="m-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <AlertCircle className="size-4 shrink-0 text-destructive" />
          <span>{translate("system:findingTranslationLoadFailed")}</span>
          <Button onClick={() => void loadSettings()} size="sm" variant="outline" type="button">
            {translate("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-5 p-6">
          <div className="grid gap-4 rounded-lg border border-border bg-muted/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <label
                  htmlFor="finding-translation-enabled"
                  className="text-sm font-semibold text-foreground"
                >
                  {translate("system:findingTranslationEnabledLabel")}
                </label>
                <p
                  id="finding-translation-enabled-hint"
                  className="text-xs leading-5 text-muted-foreground"
                >
                  {translate("system:findingTranslationEnabledHint")}
                </p>
              </div>
              <Switch
                id="finding-translation-enabled"
                aria-label={translate("system:findingTranslationEnabledLabel")}
                checked={draft.enabled}
                onCheckedChange={checked => updateDraft({ enabled: checked })}
                disabled={loading || saving}
              />
            </div>
          </div>

          <div className="grid gap-4 rounded-lg border border-border bg-muted/20 p-4">
            <div className="min-w-0 space-y-1">
              <label
                htmlFor="finding-translation-model-source"
                className="text-sm font-semibold text-foreground"
              >
                {translate("system:findingTranslationModelSourceLabel")}
              </label>
              <p
                id="finding-translation-model-source-hint"
                className="text-xs leading-5 text-muted-foreground"
              >
                {translate("system:findingTranslationModelSourceHint")}
              </p>
            </div>
            <select
              id="finding-translation-model-source"
              aria-label={translate("system:findingTranslationModelSourceLabel")}
              aria-describedby="finding-translation-model-source-hint"
              value={draft.configId}
              disabled={loading || saving}
              onChange={event => updateDraft({ configId: event.target.value })}
              className="h-10 w-full max-w-xl rounded-md border border-input bg-background px-3 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              <option value="">{translate("system:findingTranslationFollowUser")}</option>
              {enabledProfiles.map(profile => (
                <option key={profile.id} value={profile.id}>
                  {translate("system:findingTranslationProfileLabel", {
                    name: profile.name,
                    model: profileModel(profile),
                  })}
                </option>
              ))}
              {savedProfileUnavailable && (
                <option value={draft.configId} disabled>
                  {translate("system:findingTranslationProfileUnavailable")}
                </option>
              )}
            </select>
            {profiles.some(profile => !profile.isEnabled && profile.id === draft.configId) && (
              <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                {translate("system:findingTranslationProfileUnavailable")}
              </p>
            )}
          </div>

          {saveError && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{saveError}</span>
            </p>
          )}
          <SettingsActionBar
            dirty={dirty}
            loading={loading}
            saving={saving}
            onReset={resetDraft}
            onSave={() => void saveSettings()}
            resetAriaLabel={translate("system:findingTranslationResetAction")}
            saveAriaLabel={translate("system:findingTranslationSaveAction")}
          />
        </div>
      )}
    </div>
  );
}