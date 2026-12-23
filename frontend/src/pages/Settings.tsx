/**
 * Personal Settings Page
 * Cyberpunk Terminal Aesthetic
 */

import { useTranslation } from "react-i18next";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DatabaseManager } from "@/components/database/DatabaseManager";
import { GitIntegrationConfig } from "@/components/system/GitIntegrationConfig";
import { LLMConfigManager } from "@/components/system/LLMConfigManager";
import { AnalysisParametersConfig } from "@/components/system/AnalysisParametersConfig";
import { useAuth } from "@/shared/context/AuthContext";
import { Database, Globe, Settings, ShieldCheck, SlidersHorizontal, Zap } from "lucide-react";

const tabClass = "relative h-auto min-h-11 justify-center gap-2 rounded-md border border-transparent px-3 py-2 text-center font-mono text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground data-[state=active]:border-primary/40 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none xl:justify-start xl:text-left";

export default function SettingsPage() {
  const { t: translate } = useTranslation();
  const { isAdmin } = useAuth();
  return (
    <div className="relative min-h-screen p-4 font-mono cyber-bg-elevated sm:p-6">
      {/* Grid background */}
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />

      <div className="relative z-10 mx-auto w-full max-w-[1600px] space-y-4">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 max-md:pl-12">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
                <SlidersHorizontal className="h-4 w-4" />
              </span>
              <h1 className="break-words text-xl font-bold uppercase tracking-wider text-foreground sm:text-2xl">
                {translate("common:personalSettings")}
              </h1>
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {translate("common:personalSettingsDescription")}
            </p>
          </div>
          <div className="hidden shrink-0 items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground sm:flex">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            {translate("common:settingsAccountScope")}
          </div>
        </header>

        <Tabs defaultValue={isAdmin ? "git" : "llm"} className="min-w-0">
          <div className="grid min-w-0 gap-4 xl:grid-cols-[232px_minmax(0,1fr)] xl:items-start">
            <aside className="cyber-card min-w-0 overflow-hidden xl:sticky xl:top-4">
              <div className="hidden items-center gap-2 border-b border-border bg-muted/20 px-4 py-3 xl:flex">
                <SlidersHorizontal className="h-4 w-4 text-primary" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                  {translate("common:settingsCategories")}
                </h2>
              </div>
              <TabsList className={`grid h-auto w-full gap-1 rounded-none border-b border-border bg-muted/20 p-2 xl:grid-cols-1 xl:border-b-0 xl:bg-transparent ${isAdmin ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4"}`}>
                {!isAdmin && (
                  <>
                    <TabsTrigger value="llm" className={tabClass}>
                      <Zap className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 break-words">{translate("system:llmSettings")}</span>
                    </TabsTrigger>
                    <TabsTrigger value="analysis" className={tabClass}>
                      <Settings className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 break-words">{translate("system:analysisParameters")}</span>
                    </TabsTrigger>
                  </>
                )}
                <TabsTrigger value="git" className={tabClass}>
                  <Globe className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{translate("system:gitIntegration")}</span>
                </TabsTrigger>
                <TabsTrigger value="data" className={tabClass}>
                  <Database className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{translate("system:personalData")}</span>
                </TabsTrigger>
              </TabsList>
              <p className="hidden border-t border-border px-4 py-3 text-[11px] leading-4 text-muted-foreground xl:block">
                {translate("common:settingsScopeHint")}
              </p>
            </aside>

            <div className="min-w-0">
              {!isAdmin && (
                <>
                  <TabsContent value="llm" className="mt-0 min-w-0">
                    <LLMConfigManager />
                  </TabsContent>
                  <TabsContent value="analysis" className="mt-0 min-w-0">
                    <AnalysisParametersConfig />
                  </TabsContent>
                </>
              )}

              <TabsContent value="git" className="mt-0 min-w-0">
                <GitIntegrationConfig />
              </TabsContent>

              <TabsContent value="data" className="mt-0 min-w-0">
                <DatabaseManager />
              </TabsContent>
            </div>
          </div>
        </Tabs>
      </div>
    </div>
  );
}
