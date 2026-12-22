/**
 * System Config Component (administrator view)
 * Model configurations, analysis parameters and database health diagnostics.
 */

import { useTranslation } from "react-i18next";
import { Database, Settings, UserPlus, Zap } from "lucide-react";
import { DatabaseHealthCheck } from "@/components/database/DatabaseHealthCheck";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnalysisParametersConfig } from "./AnalysisParametersConfig";
import { RegistrationSettings } from "./RegistrationSettings";
import { LLMConfigManager } from "./LLMConfigManager";

export function SystemConfig() {
  const { t: translate } = useTranslation();
  return (
    <Tabs defaultValue="llm" className="w-full">
      <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 bg-muted border border-border p-1 h-auto gap-1 rounded-lg mb-6">
        <TabsTrigger value="llm" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground font-mono font-bold uppercase py-2.5 text-muted-foreground transition-all rounded text-xs flex items-center gap-2">
          <Zap className="w-3 h-3" /> {translate("system:llmSettings")}
        </TabsTrigger>
        <TabsTrigger value="analysis" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground font-mono font-bold uppercase py-2.5 text-muted-foreground transition-all rounded text-xs flex items-center gap-2">
          <Settings className="w-3 h-3" /> {translate("system:analysisParameters")}
        </TabsTrigger>
        <TabsTrigger value="registration" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground font-mono font-bold uppercase py-2.5 text-muted-foreground transition-all rounded text-xs flex items-center gap-2">
          <UserPlus className="w-3 h-3" /> {translate("system:registrationSettings")}
        </TabsTrigger>
        <TabsTrigger value="database" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground font-mono font-bold uppercase py-2.5 text-muted-foreground transition-all rounded text-xs flex items-center gap-2">
          <Database className="w-3 h-3" /> {translate("system:databaseHealth")}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="llm" className="space-y-6">
        <LLMConfigManager />
      </TabsContent>

      <TabsContent value="analysis" className="space-y-6">
        <AnalysisParametersConfig />
      </TabsContent>

      <TabsContent value="registration" className="space-y-6">
        <RegistrationSettings />
      </TabsContent>

      <TabsContent value="database" className="space-y-6">
        <DatabaseHealthCheck />
      </TabsContent>
    </Tabs>
  );
}
