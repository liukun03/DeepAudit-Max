/**
 * Administrator-managed runtime allowlist for private model endpoints.
 */

import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import { AlertCircle, CheckCircle2, Loader2, RotateCcw, Save, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/shared/api/database";
import { SettingsHelpPopover } from "./SettingsHelpPopover";

function parseEndpointLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
}

function formatEndpoints(endpoints: string[]): string {
  return endpoints.join("\n");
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

export function ModelEndpointAllowlist() {
  const { t: translate } = useTranslation();
  const [savedEndpoints, setSavedEndpoints] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function loadSettings() {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await api.getSystemSettings();
      const endpoints = Array.isArray(data.modelAllowedEndpoints) ? data.modelAllowedEndpoints : [];
      setSavedEndpoints(endpoints);
      setDraft(formatEndpoints(endpoints));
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

  const draftEndpoints = parseEndpointLines(draft);
  const dirty = formatEndpoints(draftEndpoints) !== formatEndpoints(savedEndpoints);

  function updateDraft(value: string) {
    setDraft(value);
    setSaveError(null);
  }

  function resetDraft() {
    setDraft(formatEndpoints(savedEndpoints));
    setSaveError(null);
  }

  async function saveEndpoints() {
    if (saving || loading) return;
    setSaving(true);
    setSaveError(null);
    try {
      const data = await api.updateSystemSettings({ modelAllowedEndpoints: draftEndpoints });
      const endpoints = Array.isArray(data.modelAllowedEndpoints) ? data.modelAllowedEndpoints : [];
      setSavedEndpoints(endpoints);
      setDraft(formatEndpoints(endpoints));
      toast.success(translate("system:modelAllowlistSaved"));
    } catch (error) {
      const detail = errorMessage(error);
      const message = detail ?? translate("system:modelAllowlistSaveFailedUnknown");
      setSaveError(message);
      toast.error(translate("system:modelAllowlistSaveFailed", { message }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cyber-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 px-6 py-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-11 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <ShieldCheck className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
                {translate("system:modelEndpointAllowlist")}
              </h3>
              <SettingsHelpPopover label={translate("system:modelEndpointAllowlistHelp")}>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{translate("system:modelEndpointAllowlistHint")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>{translate("system:modelEndpointAllowlistSecurityHint")}</span>
                </p>
              </SettingsHelpPopover>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {translate("system:modelEndpointAllowlistDescription")}
            </p>
          </div>
        </div>
        <Badge className="cyber-badge-primary shrink-0">
          {translate("system:modelAllowlistCount", { count: savedEndpoints.length })}
        </Badge>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="m-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <AlertCircle className="size-4 shrink-0 text-destructive" />
          <span>{translate("system:modelEndpointAllowlistLoadFailed")}</span>
          <Button onClick={() => void loadSettings()} size="sm" variant="outline" type="button">
            {translate("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-5 p-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="model-endpoint-allowlist"
                className="text-xs font-bold uppercase text-muted-foreground"
              >
                {translate("system:allowedModelEndpoints")}
              </label>
              {dirty && !loading && (
                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  {translate("system:unsavedChanges")}
                </span>
              )}
            </div>
            <Textarea
              id="model-endpoint-allowlist"
              aria-label={translate("system:allowedModelEndpoints")}
              aria-invalid={Boolean(saveError)}
              aria-describedby={saveError ? "model-endpoint-allowlist-error" : "model-endpoint-allowlist-hint"}
              className="cyber-input min-h-44 w-full resize-y font-mono text-sm leading-6"
              disabled={loading || saving}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              value={draft}
              placeholder={"http://192.168.1.20:8080\nhttps://relay.example.com/v1"}
              onChange={event => updateDraft(event.target.value)}
            />
            <p id="model-endpoint-allowlist-hint" className="text-xs text-muted-foreground">
              {translate("system:modelEndpointLineFormatHint")}
            </p>
            {saveError && (
              <p
                id="model-endpoint-allowlist-error"
                role="alert"
                className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span>{saveError}</span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-border pt-4">
            <p className="text-xs text-muted-foreground">
              {loading
                ? translate("common:loading")
                : translate("system:modelEndpointUnsavedCount", { count: draftEndpoints.length })}
            </p>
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
                onClick={() => void saveEndpoints()}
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
