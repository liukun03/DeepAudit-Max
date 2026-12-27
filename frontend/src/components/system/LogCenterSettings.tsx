/**
 * Administrator-managed log center options: model call logging toggle and retention window.
 * Saved values apply to new log entries and the next scheduled cleanup run.
 */

import { useEffect, useId, useState } from "react";
import { isAxiosError } from "axios";
import { AlertCircle, CheckCircle2, FileClock, ScrollText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api, type SystemSettings } from "@/shared/api/database";
import { SettingsActionBar } from "./SettingsActionBar";
import { SettingsHelpPopover } from "./SettingsHelpPopover";

const RETENTION = { min: 0, max: 3650, fallback: 30 };

interface LogSettings {
  modelCallsEnabled: boolean;
  retentionDays: number;
}

const DEFAULT_SETTINGS: LogSettings = {
  modelCallsEnabled: false,
  retentionDays: RETENTION.fallback,
};

function normalizeSettings(data: Partial<SystemSettings>): LogSettings {
  const days = data.logRetentionDays;
  return {
    modelCallsEnabled: data.logModelCallsEnabled === true,
    retentionDays:
      typeof days === "number" && Number.isInteger(days) && days >= RETENTION.min && days <= RETENTION.max
        ? days
        : RETENTION.fallback,
  };
}

function parseRetention(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return parsed >= RETENTION.min && parsed <= RETENTION.max ? parsed : null;
}

function errorMessage(error: unknown): string | null {
  if (isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  return error instanceof Error && error.message ? error.message : null;
}

export function LogCenterSettings() {
  const { t: translate } = useTranslation();
  const modelCallsId = useId();
  const retentionId = useId();
  const [saved, setSaved] = useState<LogSettings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<LogSettings>(DEFAULT_SETTINGS);
  const [retentionText, setRetentionText] = useState(String(RETENTION.fallback));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function loadSettings() {
    setLoading(true);
    setLoadError(false);
    try {
      const normalized = normalizeSettings(await api.getSystemSettings());
      setSaved(normalized);
      setDraft(normalized);
      setRetentionText(String(normalized.retentionDays));
      setSaveError(null);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const parsedRetention = parseRetention(retentionText);
  const dirty =
    draft.modelCallsEnabled !== saved.modelCallsEnabled ||
    parsedRetention !== saved.retentionDays;

  function updateDraft(patch: Partial<LogSettings>) {
    setDraft(current => ({ ...current, ...patch }));
    setSaveError(null);
  }

  function resetDraft() {
    setDraft(saved);
    setRetentionText(String(saved.retentionDays));
    setSaveError(null);
  }

  async function saveSettings() {
    if (saving || loading) return;
    if (parsedRetention === null) {
      setSaveError(translate("system:logRetentionRangeError"));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const data = await api.updateSystemSettings({
        logModelCallsEnabled: draft.modelCallsEnabled,
        logRetentionDays: parsedRetention,
      });
      const normalized = normalizeSettings(data);
      setSaved(normalized);
      setDraft(normalized);
      setRetentionText(String(normalized.retentionDays));
      toast.success(translate("system:logSettingsSaved"));
    } catch (error) {
      const detail = errorMessage(error);
      const message = detail ?? translate("system:logSettingsSaveFailedUnknown");
      setSaveError(message);
      toast.error(translate("system:logSettingsSaveFailed", { message }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cyber-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 px-6 py-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-violet-500/40 bg-violet-500/10 text-violet-600 dark:text-violet-400">
            <ScrollText className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
                {translate("system:logCenterSettings")}
              </h3>
              <SettingsHelpPopover label={translate("system:logCenterSettingsHelp")}>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{translate("system:logModelCallsHint")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <FileClock className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>{translate("system:logRetentionHint")}</span>
                </p>
              </SettingsHelpPopover>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {translate("system:logCenterSettingsDescription")}
            </p>
          </div>
        </div>
        <Badge className={saved.modelCallsEnabled ? "cyber-badge-success" : "cyber-badge-muted"}>
          {translate(saved.modelCallsEnabled ? "system:logModelCallsOn" : "system:logModelCallsOff")}
        </Badge>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="m-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <AlertCircle className="size-4 shrink-0 text-destructive" />
          <span>{translate("system:logSettingsLoadFailed")}</span>
          <Button onClick={() => void loadSettings()} size="sm" variant="outline" type="button">
            {translate("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-5 p-6">
          <div className="flex flex-col gap-4 rounded-lg border border-border bg-muted/20 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <Label htmlFor={modelCallsId} className="text-sm font-semibold text-foreground">
                {translate("system:logModelCallsEnabled")}
              </Label>
              <p className="text-xs text-muted-foreground">
                {translate("system:logModelCallsDescription")}
              </p>
            </div>
            <Switch
              id={modelCallsId}
              checked={draft.modelCallsEnabled}
              disabled={loading || saving}
              onCheckedChange={checked => updateDraft({ modelCallsEnabled: checked })}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor={retentionId} className="text-sm font-semibold text-foreground">
              {translate("system:logRetentionDaysLabel")}
            </Label>
            <Input
              id={retentionId}
              value={retentionText}
              disabled={loading || saving}
              inputMode="numeric"
              onChange={event => {
                setRetentionText(event.target.value);
                setSaveError(null);
              }}
              className="cyber-input max-w-[180px]"
              aria-invalid={parsedRetention === null}
            />
            <p className="text-xs text-muted-foreground">
              {parsedRetention === null
                ? translate("system:logRetentionRangeError")
                : translate("system:logRetentionDaysDescription")}
            </p>
          </div>

          {saveError && (
            <p role="alert" className="flex items-center gap-2 text-xs text-destructive">
              <AlertCircle className="size-3.5 shrink-0" />
              {saveError}
            </p>
          )}

          <SettingsActionBar
            dirty={dirty}
            loading={loading}
            saving={saving}
            onReset={resetDraft}
            onSave={() => void saveSettings()}
            resetAriaLabel={translate("system:logSettingsResetAction")}
            saveAriaLabel={translate("system:logSettingsSaveAction")}
          />
        </div>
      )}
    </div>
  );
}