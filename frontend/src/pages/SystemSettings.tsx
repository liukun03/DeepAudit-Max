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
    <div className="space-y-6 p-6 cyber-bg-elevated min-h-screen font-mono relative">
      {/* Grid background */}
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />

      <div className="relative z-10 space-y-6">
        {/* Header */}
        <div className="cyber-card p-0">
          <div className="cyber-card-header max-md:pl-14">
            <Settings2 className="w-5 h-5 text-primary" />
            <h1 className="text-lg font-bold uppercase tracking-wider text-foreground">{translate("common:systemSettings")}</h1>
          </div>
        </div>

        {/* Model and repository configuration */}
        <SystemConfig />
      </div>
    </div>
  );
}