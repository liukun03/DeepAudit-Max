/**
 * System Settings Page
 * Cyberpunk Terminal Aesthetic
 */

import { useTranslation } from "react-i18next";
import { Settings2 } from "lucide-react";
import { SystemConfig } from "@/components/system/SystemConfig";

export default function SystemSettings() {
  const { t: translate } = useTranslation();
  return (
    <div className="cyber-bg-elevated relative min-h-screen p-4 font-mono sm:p-6">
      {/* Grid background */}
      <div className="cyber-grid-subtle pointer-events-none absolute inset-0" />

      <div className="relative z-10 mx-auto max-w-[1600px] space-y-4">
        <header className="flex items-center gap-3 px-1">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-primary/35 bg-primary/10 text-primary">
            <Settings2 className="size-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-normal text-foreground">
              {translate("common:systemSettings")}
            </h1>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              {translate("system:settingsPageDescription")}
            </p>
          </div>
        </header>

        <SystemConfig />
      </div>
    </div>
  );
}
