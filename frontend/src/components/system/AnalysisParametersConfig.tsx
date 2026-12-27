/**
 * Analysis Parameters Component (per-user analysis settings)
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, FileCode2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/shared/api/database";
import type { OtherSettings } from "@/shared/api/llmConfig";
import { SettingsActionBar } from "./SettingsActionBar";

type AnalysisSettings = Pick<
  OtherSettings,
  "maxAnalyzeFiles" | "llmConcurrency" | "llmGapMs" | "outputLanguage"
>;

const defaultAnalysis: AnalysisSettings = {
  maxAnalyzeFiles: 0,
  llmConcurrency: 3,
  llmGapMs: 2000,
  outputLanguage: "zh-CN",
};

function readAnalysis(section: Partial<OtherSettings> | undefined): AnalysisSettings {
  return {
    maxAnalyzeFiles: section?.maxAnalyzeFiles ?? defaultAnalysis.maxAnalyzeFiles,
    llmConcurrency: section?.llmConcurrency ?? defaultAnalysis.llmConcurrency,
    llmGapMs: section?.llmGapMs ?? defaultAnalysis.llmGapMs,
    outputLanguage: section?.outputLanguage ?? defaultAnalysis.outputLanguage,
  };
}

export function AnalysisParametersConfig() {
  const { t: translate } = useTranslation();
  const [saved, setSaved] = useState(defaultAnalysis);
  const [analysis, setAnalysis] = useState(defaultAnalysis);
  const dirty = (Object.keys(analysis) as (keyof AnalysisSettings)[]).some(key => analysis[key] !== saved[key]);
  const [loading, setLoading] = useState(true);
  const [configLoadError, setConfigLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  async function loadConfig() {
    setLoading(true);
    try {
      const data = await api.getUserConfig();
      const section = readAnalysis(data?.otherConfig);
      setSaved(section);
      setAnalysis(section);
      setConfigLoadError(false);
    } catch {
      setConfigLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadConfig();
  }, []);

  function updateConfig<K extends keyof AnalysisSettings>(key: K, value: AnalysisSettings[K]) {
    setAnalysis(previous => ({ ...previous, [key]: value }));
  }

  const saveConfig = async () => {
    if (loading || configLoadError || saving || !dirty) return;
    setSaving(true);
    try {
      const data = await api.updateUserConfig({ otherConfig: analysis });
      const section = readAnalysis(data?.otherConfig);
      setSaved(section);
      setAnalysis(section);
      toast.success(translate("system:settingsSaved"));
    } catch (error) {
      toast.error(translate("system:saveFailed", {
        value1: error instanceof Error ? error.message : translate("common:unknownError"),
      }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset disabled={loading || saving} aria-busy={loading || saving} className="min-w-0">
      <div className="cyber-card overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 px-6 py-5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400">
              <FileCode2 className="size-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
                {translate("system:analysisParameters")}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {translate("system:fileByFileScanParametersDescription")}
              </p>
            </div>
          </div>
          <Badge
            variant="outline"
            className="w-fit shrink-0 border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
          >
            {translate("system:fileByFileScanOnly")}
          </Badge>
        </div>

        {configLoadError ? (
          <div
            role="alert"
            className="m-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
          >
            <AlertCircle className="size-4 shrink-0 text-destructive" />
            <span>{translate("system:configLoadFailed")}</span>
            <Button onClick={loadConfig} size="sm" variant="outline" type="button">
              {translate("common:retry")}
            </Button>
          </div>
        ) : (
          <div className="space-y-5 p-6">
            <h4 className="text-sm font-semibold text-foreground">
              {translate("system:fileByFileScanParameters")}
            </h4>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="space-y-2">
                <Label htmlFor="maxAnalyzeFiles" className="text-xs font-bold text-muted-foreground uppercase">
                  {translate("system:maximumFilesToAnalyze")}
                </Label>
                <Input
                  id="maxAnalyzeFiles"
                  type="number"
                  value={analysis.maxAnalyzeFiles}
                  onChange={event => updateConfig("maxAnalyzeFiles", Number(event.target.value))}
                  className="h-10 cyber-input"
                />
                <p className="text-xs leading-5 text-muted-foreground">
                  {translate("system:maximumFilesPerTaskSetTo0ForUnlimited")}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="llmConcurrency" className="text-xs font-bold text-muted-foreground uppercase">
                  {translate("system:llmConcurrency")}
                </Label>
                <Input
                  id="llmConcurrency"
                  type="number"
                  value={analysis.llmConcurrency}
                  onChange={event => updateConfig("llmConcurrency", Number(event.target.value))}
                  className="h-10 cyber-input"
                />
                <p className="text-xs leading-5 text-muted-foreground">
                  {translate("system:numberOfSimultaneousLlmRequests")}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="llmGapMs" className="text-xs font-bold text-muted-foreground uppercase">
                  {translate("system:requestIntervalMs")}
                </Label>
                <Input
                  id="llmGapMs"
                  type="number"
                  value={analysis.llmGapMs}
                  onChange={event => updateConfig("llmGapMs", Number(event.target.value))}
                  className="h-10 cyber-input"
                />
                <p className="text-xs leading-5 text-muted-foreground">
                  {translate("system:delayBetweenRequests")}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="output-language" className="text-xs font-bold text-muted-foreground uppercase">
                  {translate("system:outputLanguageLabel")}
                </Label>
                <Select value={analysis.outputLanguage} onValueChange={value => updateConfig("outputLanguage", value)}>
                  <SelectTrigger id="output-language" className="h-10 cyber-input">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">
                    <SelectItem value="zh-CN" className="font-mono">{translate("system:chinese")}</SelectItem>
                    <SelectItem value="en-US" className="font-mono">English (EN)</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs leading-5 text-muted-foreground">
                  {translate("system:languageForCodeReviewResults")}
                </p>
              </div>
            </div>

            <SettingsActionBar
              dirty={dirty}
              loading={loading || configLoadError}
              saving={saving}
              onReset={() => setAnalysis(saved)}
              onSave={() => void saveConfig()}
            />
          </div>
        )}
      </div>
    </fieldset>
  );
}