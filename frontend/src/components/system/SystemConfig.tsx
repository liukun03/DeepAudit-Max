/**
 * System Config Component (administrator view)
 * Model configurations, analysis parameters and registration policy.
 */

import { useTranslation } from "react-i18next";
import { Layers, Settings, ShieldCheck, Zap } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnalysisParametersConfig } from "./AnalysisParametersConfig";
import { ModelEndpointAllowlist } from "./ModelEndpointAllowlist";
import { RegistrationSettings } from "./RegistrationSettings";
import { LLMConfigManager } from "./LLMConfigManager";
import { QueueConcurrencySettings } from "./QueueConcurrencySettings";
import { SandboxResourceLimitsSettings } from "./SandboxResourceLimitsSettings";
import { FindingTranslationSettings } from "./FindingTranslationSettings";
import { AgentEngineSettings } from "./AgentEngineSettings";
import { LogCenterSettings } from "./LogCenterSettings";

const tabTriggerClass =
  "h-auto min-h-10 flex-row gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground shadow-none transition-colors hover:bg-background/60 hover:text-foreground data-[state=active]:border-primary/35 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none";

const tabs = [
  { value: "models", icon: Zap, labelKey: "system:modelsAndTranslation" },
  { value: "analysis", icon: Settings, labelKey: "system:analysisAndEngines" },
  { value: "runtime", icon: Layers, labelKey: "system:runtimeAndResources" },
  { value: "access", icon: ShieldCheck, labelKey: "system:accessControl" },
] as const;

export function SystemConfig() {
  const { t: translate } = useTranslation();
  return (
    <Tabs defaultValue="models" className="w-full min-w-0">
      <TabsList className="mb-4 grid h-auto w-full grid-cols-2 gap-1 rounded-lg border border-border bg-muted/45 p-1 sm:grid-cols-4">
        {tabs.map(({ value, icon: Icon, labelKey }) => (
          <TabsTrigger key={value} value={value} className={tabTriggerClass}>
            <Icon className="size-4 shrink-0" />
            <span className="truncate">{translate(labelKey)}</span>
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="models" className="min-w-0 space-y-4 outline-none">
        <LLMConfigManager />
        <FindingTranslationSettings />
      </TabsContent>

      <TabsContent value="analysis" className="min-w-0 space-y-4 outline-none">
        <AnalysisParametersConfig />
        <AgentEngineSettings />
      </TabsContent>

      <TabsContent value="runtime" className="min-w-0 space-y-4 outline-none">
        <QueueConcurrencySettings />
        <SandboxResourceLimitsSettings />
        <LogCenterSettings />
      </TabsContent>

      <TabsContent value="access" className="min-w-0 space-y-4 outline-none">
        <ModelEndpointAllowlist />
        <RegistrationSettings />
      </TabsContent>
    </Tabs>
  );
}