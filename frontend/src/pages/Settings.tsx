/**
 * Personal Settings Page
 * Cyberpunk Terminal Aesthetic
 */

import { useTranslation } from "react-i18next";
import { DatabaseManager } from "@/components/database/DatabaseManager";
import { Terminal } from "lucide-react";

export default function SettingsPage() {
  const { t: translate } = useTranslation();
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

      {/* Personal data management */}
      <div className="relative z-10 space-y-6">
        <DatabaseManager />
      </div>
    </div>
  );
}