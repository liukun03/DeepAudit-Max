/**
 * Database Health Check Component
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Activity, AlertCircle, AlertTriangle, CheckCircle2, Info, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/shared/api/database";

export function DatabaseHealthCheck() {
  const { t: translate } = useTranslation();
  const [healthLoading, setHealthLoading] = useState(false);
  const [health, setHealth] = useState<{
    status: "healthy" | "warning" | "error";
    database_connected: boolean;
    total_records: number;
    last_backup_date: string | null;
    issues: string[];
    warnings: string[];
  } | null>(null);

  useEffect(() => {
    void loadHealth();
  }, []);

  const loadHealth = async () => {
    try {
      setHealthLoading(true);
      const healthData = await api.checkDatabaseHealth();
      setHealth(healthData);
    } catch (error) {
      console.error("Could not load health status:", error);
    } finally {
      setHealthLoading(false);
    }
  };

  const getHealthStatusBadge = (status: string) => {
    switch (status) {
      case "healthy":
        return <Badge className="cyber-badge-success">{translate("system:healthy")}</Badge>;
      case "warning":
        return <Badge className="cyber-badge-warning">{translate("common:warning")}</Badge>;
      case "error":
        return <Badge className="cyber-badge-danger">{translate("common:error")}</Badge>;
      default:
        return <Badge className="cyber-badge-muted">{translate("common:unknown")}</Badge>;
    }
  };

  return (
    <div className="cyber-card p-0">
      <div className="cyber-card-header">
        <Activity className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
        <h3 className="text-lg font-bold uppercase tracking-wider text-foreground">
          {translate("system:databaseHealth")}
        </h3>
        <div className="ml-auto">
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={loadHealth}
            disabled={healthLoading}
            className="cyber-btn-ghost h-8"
          >
            <RefreshCw className={`h-3 w-3 mr-2 ${healthLoading ? "animate-spin" : ""}`} />
            {translate("common:refresh")}
          </Button>
        </div>
      </div>
      <div className="p-6">
        {healthLoading ? (
          <div className="flex items-center justify-center py-8">
            <div className="loading-spinner" />
          </div>
        ) : health ? (
          <div className="space-y-4">
            <div className="flex items-center gap-4 flex-wrap">
              {health.status === "healthy" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
              ) : health.status === "warning" ? (
                <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-400" />
              ) : (
                <AlertCircle className="h-5 w-5 text-rose-700 dark:text-rose-400" />
              )}
              <div className="flex items-center gap-2">
                <span className="font-bold uppercase text-sm text-muted-foreground">
                  {translate("system:status")}
                </span>
                {getHealthStatusBadge(health.status)}
              </div>
              <span className="text-sm text-muted-foreground">
                {translate("system:databaseConnection")}
                <span className={health.database_connected ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}>
                  {health.database_connected ? translate("system:connectionHealthy") : translate("system:unhealthy")}
                </span>
                <span className="mx-2">|</span>
                {translate("system:totalRecords")}
                <span className="text-foreground">{health.total_records.toLocaleString()}</span>
              </span>
            </div>

            {health.issues.length > 0 && (
              <div className="bg-rose-500/10 border border-rose-500/30 p-4 rounded-lg">
                <p className="font-bold text-rose-700 dark:text-rose-400 uppercase text-sm mb-2 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4" />
                  {translate("system:issuesFound")}
                </p>
                <ul className="list-disc list-inside space-y-1 text-sm text-rose-700 dark:text-rose-300/90">
                  {health.issues.map((issue, index) => (
                    <li key={index}>{issue}</li>
                  ))}
                </ul>
              </div>
            )}

            {health.warnings.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-lg">
                <p className="font-bold text-amber-700 dark:text-amber-400 uppercase text-sm mb-2 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  {translate("system:warnings")}
                </p>
                <ul className="list-disc list-inside space-y-1 text-sm text-amber-800 dark:text-amber-300/90">
                  {health.warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-sky-500/10 border border-sky-500/30 p-4 flex items-start gap-3 rounded-lg">
            <Info className="h-5 w-5 text-sky-700 dark:text-sky-400 mt-0.5" />
            <p className="text-sm text-sky-700 dark:text-sky-300/90">
              {translate("system:couldNotLoadHealthStatus")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
