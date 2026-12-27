/**
 * Audit Config Page
 * Merged entry for audit rule sets and prompt templates.
 */

import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { MessageSquare, Shield } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import RulesPanel from "./audit-config/RulesPanel";
import PromptsPanel from "./audit-config/PromptsPanel";

const tabTriggerClass =
  "h-auto min-h-10 flex-row gap-2 rounded-md border border-transparent bg-transparent px-3 py-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground shadow-none transition-colors hover:bg-background/60 hover:text-foreground data-[state=active]:border-primary/35 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none";

const TABS = [
  { value: "rules", icon: Shield, path: "/audit-rules", labelKey: "rulesPrompts:ruleSetsTab" },
  { value: "prompts", icon: MessageSquare, path: "/prompts", labelKey: "rulesPrompts:promptTemplatesTab" },
] as const;

export default function AuditConfig() {
  const { t: translate } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const activeTab = location.pathname.startsWith("/prompts") ? "prompts" : "rules";

  const handleTabChange = (value: string) => {
    const target = TABS.find(tab => tab.value === value);
    if (!target) return;
    const returnTo = searchParams.get("returnTo");
    navigate(returnTo ? { pathname: target.path, search: `?returnTo=${encodeURIComponent(returnTo)}` } : target.path);
  };

  return (
    <div className="relative min-h-screen p-4 font-mono cyber-bg-elevated sm:p-6">
      {/* Grid background */}
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />

      <div className="relative z-10 mx-auto w-full max-w-[1600px] space-y-4">
        <header className="min-w-0 max-md:pl-12">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
              <Shield className="h-4 w-4" />
            </span>
            <h1 className="break-words text-xl font-bold uppercase tracking-wider text-foreground sm:text-2xl">
              {translate("rulesPrompts:auditConfigTitle")}
            </h1>
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {translate("rulesPrompts:auditConfigDescription")}
          </p>
        </header>

        <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full min-w-0">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-lg border border-border bg-muted/45 p-1 sm:w-[360px]">
            {TABS.map(({ value, icon: Icon, labelKey }) => (
              <TabsTrigger key={value} value={value} className={tabTriggerClass}>
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{translate(labelKey)}</span>
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="rules" className="mt-4 min-w-0 outline-none">
            <RulesPanel />
          </TabsContent>
          <TabsContent value="prompts" className="mt-4 min-w-0 outline-none">
            <PromptsPanel />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}