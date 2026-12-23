/**
 * Analysis Parameters Component (per-user analysis settings)
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Info, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/shared/api/database";
import type { OtherSettings } from "@/shared/api/llmConfig";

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
    <fieldset disabled={loading || saving} aria-busy={loading || saving} className="space-y-6 min-w-0">
      {(configLoadError || dirty) && (
        <div className={`cyber-card p-4 ${configLoadError ? "border-destructive/50" : "border-primary/30"}`}>
          <div className="flex items-center justify-between flex-wrap gap-4">
            {configLoadError ? (
              <div role="alert" className="flex items-center gap-3 text-sm">
                <AlertCircle className="h-5 w-5 shrink-0 text-destructive" />
                <span>{translate("system:configLoadFailed")}</span>
                <Button onClick={loadConfig} size="sm" variant="outline" type="button">{translate("common:retry")}</Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm">
                <Info className="h-5 w-5 text-sky-700 dark:text-sky-400" />
                <span className="font-mono text-xs text-muted-foreground">{translate("system:analysisParameters")}</span>
              </div>
            )}
            {!configLoadError && (
              <div className="flex gap-2">
                <Button onClick={saveConfig} disabled={saving} size="sm" type="button" className="cyber-btn-primary h-8">
                  <Save className="w-3 h-3 mr-2" /> {translate("common:save")}
                </Button>
                <Button onClick={() => setAnalysis(saved)} disabled={saving} variant="outline" size="sm" type="button" className="cyber-btn-ghost h-8">
                  <RotateCcw className="w-3 h-3 mr-2" /> {translate("common:reset")}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="cyber-card p-6 space-y-6">
        <div className="flex flex-col gap-3 border-b border-border pb-5 sm:flex-row sm:items-start">
          <Badge
            variant="outline"
            className="w-fit shrink-0 border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
          >
            {translate("system:fileByFileScanOnly")}
          </Badge>
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-foreground">
              {translate("system:fileByFileScanParameters")}
            </h4>
            <p className="text-xs leading-5 text-muted-foreground">
              {translate("system:fileByFileScanParametersDescription")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="maxAnalyzeFiles" className="text-xs font-bold text-muted-foreground uppercase">
              {translate("system:maximumFilesToAnalyze")}
            </Label>
            <Input id="maxAnalyzeFiles" type="number" value={analysis.maxAnalyzeFiles}
              onChange={event => updateConfig("maxAnalyzeFiles", Number(event.target.value))}
              className="h-10 cyber-input" />
            <p className="text-xs text-muted-foreground">{translate("system:maximumFilesPerTaskSetTo0ForUnlimited")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="llmConcurrency" className="text-xs font-bold text-muted-foreground uppercase">
              {translate("system:llmConcurrency")}
            </Label>
            <Input id="llmConcurrency" type="number" value={analysis.llmConcurrency}
              onChange={event => updateConfig("llmConcurrency", Number(event.target.value))}
              className="h-10 cyber-input" />
            <p className="text-xs text-muted-foreground">{translate("system:numberOfSimultaneousLlmRequests")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="llmGapMs" className="text-xs font-bold text-muted-foreground uppercase">
              {translate("system:requestIntervalMs")}
            </Label>
            <Input id="llmGapMs" type="number" value={analysis.llmGapMs}
              onChange={event => updateConfig("llmGapMs", Number(event.target.value))}
              className="h-10 cyber-input" />
            <p className="text-xs text-muted-foreground">{translate("system:delayBetweenRequests")}</p>
          </div>
        </div>

        <div className="border-t border-border pt-6">
          <div className="space-y-2">
            <Label htmlFor="output-language" className="text-xs font-bold text-muted-foreground uppercase">
              {translate("system:outputLanguageLabel")}
            </Label>
            <Select value={analysis.outputLanguage} onValueChange={value => updateConfig("outputLanguage", value)}>
              <SelectTrigger id="output-language" className="h-10 cyber-input"><SelectValue /></SelectTrigger>
              <SelectContent className="cyber-dialog border-border">
                <SelectItem value="zh-CN" className="font-mono">{translate("system:chinese")}</SelectItem>
                <SelectItem value="en-US" className="font-mono">English (EN)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{translate("system:languageForCodeReviewResults")}</p>
          </div>
        </div>
      </div>
    </fieldset>
  );
}
