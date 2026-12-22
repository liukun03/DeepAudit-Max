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
import { Database, Globe, Settings, Terminal, Zap } from "lucide-react";

const tabClass = "data-[state=active]:bg-primary data-[state=active]:text-primary-foreground font-mono font-bold uppercase h-auto min-h-11 py-2 text-muted-foreground motion-reduce:transition-none whitespace-normal rounded text-sm flex items-center gap-2";

export default function SettingsPage() {
  const { t: translate } = useTranslation();
  const { isAdmin } = useAuth();
  return (
    <div className="space-y-6 p-6 cyber-bg-elevated min-h-screen font-mono relative">
      {/* Grid background */}
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />

      {/* Header */}
      <div className="relative z-10">
        <div className="cyber-card p-0">
          <div className="cyber-card-header max-md:pl-14">
            <Terminal className="w-5 h-5 text-primary" />
            <h1 className="text-lg font-bold uppercase tracking-wider text-foreground">{translate("common:personalSettings")}</h1>
          </div>
        </div>
      </div>

      {/* Main Content Tabs */}
      <Tabs defaultValue={isAdmin ? "git" : "llm"} className="w-full relative z-10">
        <TabsList className={`grid w-full ${isAdmin ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4"} bg-muted border border-border p-1 h-auto gap-1 rounded-lg mb-6`}>
          {!isAdmin && (
            <>
              <TabsTrigger value="llm" className={tabClass}>
                <Zap className="w-4 h-4" />
                {translate("system:llmSettings")}
              </TabsTrigger>
              <TabsTrigger value="analysis" className={tabClass}>
                <Settings className="w-4 h-4" />
                {translate("system:analysisParameters")}
              </TabsTrigger>
            </>
          )}
          <TabsTrigger value="git" className={tabClass}>
            <Globe className="w-4 h-4" />
            {translate("system:gitIntegration")}
          </TabsTrigger>
          <TabsTrigger value="data" className={tabClass}>
            <Database className="w-4 h-4" />
            {translate("system:personalData")}
          </TabsTrigger>
        </TabsList>

        {!isAdmin && (
          <>
            <TabsContent value="llm" className="space-y-6">
              <LLMConfigManager />
            </TabsContent>
            <TabsContent value="analysis" className="space-y-6">
              <AnalysisParametersConfig />
            </TabsContent>
          </>
        )}

        {/* Git Integration */}
        <TabsContent value="git" className="space-y-6">
          <GitIntegrationConfig />
        </TabsContent>

        {/* Personal data management */}
        <TabsContent value="data" className="space-y-6">
          <DatabaseManager />
        </TabsContent>
      </Tabs>
    </div>
  );
}
