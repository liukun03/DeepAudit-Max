/**
 * Database Health Check Component
 */

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Activity, AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { api } from "@/shared/api/database";

interface DatabaseHealthCheckProps {
  refreshToken?: number;
}

export function DatabaseHealthCheck({ refreshToken = 0 }: DatabaseHealthCheckProps) {
  const { t: translate } = useTranslation();
  const [healthLoading, setHealthLoading] = useState(true);
  const [health, setHealth] = useState<{
    status: "healthy" | "warning" | "error";
    database_connected: boolean;
    total_records: number;
    issues: string[];
    warnings: string[];
  } | null>(null);

  const loadHealth = useCallback(async () => {
    try {
      setHealthLoading(true);
      const healthData = await api.checkDatabaseHealth();
      setHealth(healthData);
    } catch (error) {
      console.error("Could not load health status:", error);
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth, refreshToken]);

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
    <section className="cyber-card p-0" aria-labelledby="database-health-title">
      <div className="cyber-card-header">
        <Activity className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
        <h3
          id="database-health-title"
          className="text-lg font-bold uppercase tracking-wider text-foreground"
        >
          {translate("system:databaseHealth")}
        </h3>
      </div>
      <div className="p-4">
        {healthLoading ? (
          <div className="flex items-center justify-center py-6">
            <div className="loading-spinner" />
          </div>
        ) : health ? (
          <div className="space-y-3">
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
              {(health.status !== "healthy" || !health.database_connected) && (
                <span className="text-sm text-muted-foreground">
                  {translate("system:databaseConnection")}
                  <span className={health.database_connected ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}>
                    {health.database_connected ? translate("system:connectionHealthy") : translate("system:unhealthy")}
                  </span>
                </span>
              )}
              <span className="text-sm text-muted-foreground">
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
    </section>
  );
}
