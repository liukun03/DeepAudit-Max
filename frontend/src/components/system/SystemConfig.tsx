/**
 * System Config Component (administrator view)
 * Model configurations, analysis parameters and registration policy.
 */

import { useTranslation } from "react-i18next";
import { Container, Layers, Settings, ShieldCheck, UserPlus, Zap } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnalysisParametersConfig } from "./AnalysisParametersConfig";
import { ModelEndpointAllowlist } from "./ModelEndpointAllowlist";
import { RegistrationSettings } from "./RegistrationSettings";
import { LLMConfigManager } from "./LLMConfigManager";
import { QueueConcurrencySettings } from "./QueueConcurrencySettings";
import { SandboxResourceLimitsSettings } from "./SandboxResourceLimitsSettings";

export function SystemConfig() {
  const { t: translate } = useTranslation();
  return (
    <Tabs defaultValue="llm" className="w-full min-w-0">
      <TabsList className="mb-4 grid h-auto w-full grid-cols-2 gap-1 rounded-lg border border-border bg-muted/45 p-1 sm:grid-cols-3 xl:grid-cols-6">
        <TabsTrigger
          value="llm"
          className="h-auto min-h-10 flex-row gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground shadow-none transition-colors hover:bg-background/60 hover:text-foreground data-[state=active]:border-primary/35 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
        >
          <Zap className="size-4 shrink-0" />
          <span className="truncate">{translate("system:llmSettings")}</span>
        </TabsTrigger>
        <TabsTrigger
          value="analysis"
          className="h-auto min-h-10 flex-row gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground shadow-none transition-colors hover:bg-background/60 hover:text-foreground data-[state=active]:border-primary/35 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
        >
          <Settings className="size-4 shrink-0" />
          <span className="truncate">{translate("system:analysisParameters")}</span>
        </TabsTrigger>
        <TabsTrigger
          value="allowlist"
          className="h-auto min-h-10 flex-row gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground shadow-none transition-colors hover:bg-background/60 hover:text-foreground data-[state=active]:border-primary/35 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
        >
          <ShieldCheck className="size-4 shrink-0" />
          <span className="truncate">{translate("system:modelEndpointAllowlist")}</span>
        </TabsTrigger>
        <TabsTrigger
          value="registration"
          className="h-auto min-h-10 flex-row gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground shadow-none transition-colors hover:bg-background/60 hover:text-foreground data-[state=active]:border-primary/35 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
        >
          <UserPlus className="size-4 shrink-0" />
          <span className="truncate">{translate("system:registrationSettings")}</span>
        </TabsTrigger>
        <TabsTrigger
          value="queue"
          className="h-auto min-h-10 flex-row gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground shadow-none transition-colors hover:bg-background/60 hover:text-foreground data-[state=active]:border-primary/35 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
        >
          <Layers className="size-4 shrink-0" />
          <span className="truncate">{translate("system:queueAndConcurrency")}</span>
        </TabsTrigger>
        <TabsTrigger
          value="sandbox"
          className="h-auto min-h-10 flex-row gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground shadow-none transition-colors hover:bg-background/60 hover:text-foreground data-[state=active]:border-primary/35 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
        >
          <Container className="size-4 shrink-0" />
          <span className="truncate">{translate("system:sandboxResources")}</span>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="llm" className="min-w-0 outline-none">
        <LLMConfigManager />
      </TabsContent>

      <TabsContent value="analysis" className="min-w-0 outline-none">
        <AnalysisParametersConfig />
      </TabsContent>

      <TabsContent value="allowlist" className="min-w-0 outline-none">
        <ModelEndpointAllowlist />
      </TabsContent>

      <TabsContent value="registration" className="min-w-0 outline-none">
        <RegistrationSettings />
      </TabsContent>

      <TabsContent value="queue" className="min-w-0 outline-none">
        <QueueConcurrencySettings />
      </TabsContent>

      <TabsContent value="sandbox" className="min-w-0 outline-none">
        <SandboxResourceLimitsSettings />
      </TabsContent>
    </Tabs>
  );
}
