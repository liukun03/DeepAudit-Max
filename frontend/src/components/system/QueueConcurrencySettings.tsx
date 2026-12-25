/**
 * Administrator-managed concurrency limit for instant analyses per user and model profile.
 */

import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import {
  AlertCircle,
  CheckCircle2,
  Gauge,
  Loader2,
  RotateCcw,
  Save,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/shared/api/database";
import { SettingsHelpPopover } from "./SettingsHelpPopover";

const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 20;
const DEFAULT_CONCURRENCY = 1;

function parseConcurrency(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < MIN_CONCURRENCY || parsed > MAX_CONCURRENCY) {
    return null;
  }
  return parsed;
}

function errorMessage(error: unknown): string | null {
  if (isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }
  }
  return error instanceof Error && error.message ? error.message : null;
}

function normalizeSetting(value: unknown): number {
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_CONCURRENCY &&
    value <= MAX_CONCURRENCY
  ) {
    return value;
  }
  return DEFAULT_CONCURRENCY;
}

export function QueueConcurrencySettings() {
  const { t: translate } = useTranslation();
  const [saved, setSaved] = useState(DEFAULT_CONCURRENCY);
  const [draft, setDraft] = useState(String(DEFAULT_CONCURRENCY));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function loadSettings() {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await api.getSystemSettings();
      const value = normalizeSetting(data.instantAnalysisMaxConcurrentPerProfile);
      setSaved(value);
      setDraft(String(value));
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

  const parsedDraft = parseConcurrency(draft);
  const dirty =
    parsedDraft === null ? draft.trim() !== String(saved) : parsedDraft !== saved;

  function updateDraft(value: string) {
    setDraft(value);
    setSaveError(null);
  }

  function resetDraft() {
    setDraft(String(saved));
    setSaveError(null);
  }

  async function saveSettings() {
    if (saving || loading) return;
    if (parsedDraft === null) {
      setSaveError(translate("system:instantAnalysisConcurrencyRangeError"));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const data = await api.updateSystemSettings({
        instantAnalysisMaxConcurrentPerProfile: parsedDraft,
      });
      const value = normalizeSetting(data.instantAnalysisMaxConcurrentPerProfile);
      setSaved(value);
      setDraft(String(value));
      toast.success(translate("system:instantAnalysisConcurrencySaved"));
    } catch (error) {
      const detail = errorMessage(error);
      const message = detail ?? translate("system:instantAnalysisConcurrencySaveFailedUnknown");
      setSaveError(message);
      toast.error(translate("system:instantAnalysisConcurrencySaveFailed", { message }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cyber-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 px-6 py-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Gauge className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
                {translate("system:instantAnalysisConcurrency")}
              </h3>
              <SettingsHelpPopover label={translate("system:instantAnalysisConcurrencyHelp")}>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{translate("system:instantAnalysisConcurrencyHint")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Users className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>{translate("system:instantAnalysisConcurrencyScopeHint")}</span>
                </p>
              </SettingsHelpPopover>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {translate("system:instantAnalysisConcurrencyDescription")}
            </p>
          </div>
        </div>
        <Badge className="cyber-badge-primary shrink-0">
          {translate("system:instantAnalysisConcurrencyBadge", { count: saved })}
        </Badge>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="m-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <AlertCircle className="size-4 shrink-0 text-destructive" />
          <span>{translate("system:instantAnalysisConcurrencyLoadFailed")}</span>
          <Button onClick={() => void loadSettings()} size="sm" variant="outline" type="button">
            {translate("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-5 p-6">
          <div className="grid gap-4 rounded-lg border border-border bg-muted/20 p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="instant-analysis-concurrency"
                  className="text-sm font-semibold text-foreground"
                >
                  {translate("system:instantAnalysisConcurrencyLabel")}
                </label>
                {dirty && !loading && (
                  <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                    {translate("system:unsavedChanges")}
                  </span>
                )}
              </div>
              <p
                id="instant-analysis-concurrency-hint"
                className="text-xs leading-5 text-muted-foreground"
              >
                {translate("system:instantAnalysisConcurrencyRangeHint")}
              </p>
            </div>
            <Input
              id="instant-analysis-concurrency"
              aria-label={translate("system:instantAnalysisConcurrencyLabel")}
              aria-invalid={Boolean(saveError)}
              aria-describedby={
                saveError
                  ? "instant-analysis-concurrency-error"
                  : "instant-analysis-concurrency-hint"
              }
              className="cyber-input h-10 w-28 text-center font-mono text-base font-semibold md:justify-self-end"
              type="number"
              inputMode="numeric"
              min={MIN_CONCURRENCY}
              max={MAX_CONCURRENCY}
              step={1}
              disabled={loading || saving}
              value={draft}
              onChange={event => updateDraft(event.target.value)}
            />
          </div>
          {saveError && (
            <p
              id="instant-analysis-concurrency-error"
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{saveError}</span>
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-dashed border-border pt-4">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={resetDraft}
                disabled={loading || saving || !dirty}
              >
                <RotateCcw />
                {translate("common:reset")}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void saveSettings()}
                disabled={loading || saving || !dirty}
              >
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                {translate("common:save")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
