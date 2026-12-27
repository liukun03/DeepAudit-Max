/**
 * Administrator-managed analysis engine availability.
 * Disabled engines stay hidden from new audit tasks; saved changes apply immediately.
 */

import { isAxiosError } from "axios";
import { AlertCircle, Bot, CheckCircle2, Info } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  ENGINE_MODES,
  type EngineMode,
  normalizeEnabledEngines,
} from "@/shared/api/agentTasks";
import { api } from "@/shared/api/database";
import { SettingsHelpPopover } from "./SettingsHelpPopover";

const ENGINE_ITEMS: { id: EngineMode; labelKey: string; detailKey: string }[] =
  [
    {
      id: "standard",
      labelKey: "agent:standardEngineRecommended",
      detailKey: "agent:treeSitterOfflineSastAndOnDemandLspLayer",
    },
    {
      id: "deep_joern",
      labelKey: "agent:deepAnalysisJoern",
      detailKey: "agent:layerAAndCrossFileTaintAnalysisWithJoern",
    },
    {
      id: "deep_codeql",
      labelKey: "agent:deepAnalysisCodeql",
      detailKey: "agent:layerAWithGithubCodeqlCli",
    },
  ];

function errorMessage(error: unknown): string | null {
  if (isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }
  }
  return error instanceof Error && error.message ? error.message : null;
}

export function AgentEngineSettings() {
  const { t: translate } = useTranslation();
  const [saved, setSaved] = useState<EngineMode[]>(() =>
    normalizeEnabledEngines(undefined),
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function loadSettings() {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await api.getSystemSettings();
      setSaved(normalizeEnabledEngines(data.enabledEngines));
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

  async function toggleEngine(id: EngineMode, checked: boolean) {
    if (loading || saving || loadError) return;
    const next = checked
      ? ENGINE_MODES.filter((mode) => mode === id || saved.includes(mode))
      : saved.filter((mode) => mode !== id);
    if (!next.length) {
      setSaveError(translate("system:analysisEnginesAtLeastOne"));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const data = await api.updateSystemSettings({ enabledEngines: next });
      setSaved(normalizeEnabledEngines(data.enabledEngines));
      toast.success(translate("system:analysisEnginesSaved"));
    } catch (error) {
      const message =
        errorMessage(error) ??
        translate("system:analysisEnginesSaveFailedUnknown");
      setSaveError(message);
      toast.error(translate("system:analysisEnginesSaveFailed", { message }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cyber-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 px-6 py-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
            <Bot className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
                {translate("system:analysisEngines")}
              </h3>
              <SettingsHelpPopover
                label={translate("system:analysisEnginesHelp")}
              >
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{translate("system:analysisEnginesHint")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>{translate("system:analysisEnginesDefaultHint")}</span>
                </p>
              </SettingsHelpPopover>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {translate("system:analysisEnginesDescription")}
            </p>
          </div>
        </div>
        <Badge className="cyber-badge-primary shrink-0">
          {translate("system:analysisEnginesBadge", {
            count: saved.length,
            total: ENGINE_MODES.length,
          })}
        </Badge>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="m-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <AlertCircle className="size-4 shrink-0 text-destructive" />
          <span>{translate("system:analysisEnginesLoadFailed")}</span>
          <Button
            onClick={() => void loadSettings()}
            size="sm"
            variant="outline"
            type="button"
          >
            {translate("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-4 p-6">
          <div className="space-y-2">
            {ENGINE_ITEMS.map((item) => {
              const checked = saved.includes(item.id);
              const isLastEnabled = checked && saved.length === 1;
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-muted/20 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-foreground">
                        {translate(item.labelKey)}
                      </p>
                      <Badge
                        className={
                          checked ? "cyber-badge-success" : "cyber-badge-muted"
                        }
                      >
                        {translate(
                          checked
                            ? "system:analysisEngineEnabledStatus"
                            : "system:disabledLabel",
                        )}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {translate(item.detailKey)}
                    </p>
                  </div>
                  <Switch
                    aria-label={translate(item.labelKey)}
                    checked={checked}
                    disabled={loading || saving || loadError || isLastEnabled}
                    onCheckedChange={(next) => void toggleEngine(item.id, next)}
                  />
                </div>
              );
            })}
          </div>
          <div className="space-y-2 border-t border-dashed border-border pt-4">
            <p className="text-xs text-muted-foreground">
              {translate("system:analysisEnginesAtLeastOneHint")}
            </p>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{translate("system:settingsAutoSavedHint")}</span>
            </p>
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
        </div>
      )}
    </div>
  );
}
