/**
 * Database Manager Component
 * Cyberpunk Terminal Aesthetic
 */

import { useTranslation } from "react-i18next";
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import {
  Download,
  Upload,
  Trash2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Database,
  Info
} from 'lucide-react';
import { api } from '@/shared/api/database';
import { toast } from 'sonner';

export function DatabaseManager() {
  const { t: translate } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [statsLoading, setStatsLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [stats, setStats] = useState<{
    total_projects: number;
    active_projects: number;
    total_tasks: number;
    completed_tasks: number;
    pending_tasks: number;
    running_tasks: number;
    failed_tasks: number;
    total_issues: number;
    open_issues: number;
    resolved_issues: number;
    critical_issues: number;
    high_issues: number;
    medium_issues: number;
    low_issues: number;
    total_analyses: number;
    total_members: number;
    has_config: boolean;
  } | null>(null);

  useEffect(() => {
    loadStats();
  }, []);

  const loadStats = async () => {
    try {
      setStatsLoading(true);
      const statsData = await api.getDatabaseStats();
      setStats(statsData);
    } catch (error) {
      console.error('Could not load statistics:', error);
    } finally {
      setStatsLoading(false);
    }
  };

  const handleExport = async () => {
    try {
      setLoading(true);
      setMessage(null);
      const exportData = await api.exportDatabase();
      const fullData = {
        version: "1.0.0",
        export_date: exportData.export_date,
        data: exportData.data
      };
      const blob = new Blob([JSON.stringify(fullData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `deepaudit-backup-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(translate("system:dataExported"));
      setMessage({ type: 'success', text: translate("system:dataExported") });
      loadStats();
    } catch (error: any) {
      const errorMsg = error?.response?.data?.detail || error?.message || translate("system:couldNotExportDataTryAgain");
      toast.error(errorMsg);
      setMessage({ type: 'error', text: errorMsg });
    } finally {
      setLoading(false);
    }
  };

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.name.endsWith('.json')) {
      toast.error(translate("system:selectAJsonFile"));
      event.target.value = '';
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      toast.error(translate("system:fileSizeMustBe50MbOrLess"));
      event.target.value = '';
      return;
    }
    try {
      setLoading(true);
      setMessage(null);
      const result = await api.importDatabase(file);
      const imported = result.imported;
      const summary = [
        imported.projects > 0 && translate("system:projects", { projects: imported.projects }),
        imported.tasks > 0 && translate("system:tasks", { tasks: imported.tasks }),
        imported.issues > 0 && translate("system:issues", { issues: imported.issues }),
        imported.analyses > 0 && translate("system:analyses", { analyses: imported.analyses }),
        imported.config > 0 && translate("system:userSettings"),
        imported.llm_configs > 0 && translate("system:modelConfigRecords", { configs: imported.llm_configs }),
      ].filter(Boolean).join('、');
      toast.success(translate("system:importComplete", { summary }));
      setMessage({ type: 'success', text: translate("system:importComplete", { summary }) });
      event.target.value = '';
      loadStats();
      setTimeout(() => window.location.reload(), 2000);
    } catch (error: any) {
      const errorMsg = error?.response?.data?.detail || error?.message || translate("system:couldNotImportDataCheckTheFileFormat");
      toast.error(errorMsg);
      setMessage({ type: 'error', text: errorMsg });
      event.target.value = '';
    } finally {
      setLoading(false);
    }
  };

  const handleClear = async () => {
    if (!window.confirm(translate("system:clearDatabaseConfirmation"))) {
      return;
    }
    if (!window.confirm(translate("system:confirmPermanentDeletionOfAllData"))) {
      return;
    }
    try {
      setLoading(true);
      setMessage(null);
      const result = await api.clearDatabase();
      const deleted = result.deleted;
      const summary = [
        deleted.projects > 0 && translate("system:projects", { projects: deleted.projects }),
        deleted.tasks > 0 && translate("system:tasks", { tasks: deleted.tasks }),
        deleted.issues > 0 && translate("system:issues", { issues: deleted.issues }),
        deleted.analyses > 0 && translate("system:analyses", { analyses: deleted.analyses }),
        deleted.config > 0 && translate("system:userSettings"),
        deleted.llm_configs > 0 && translate("system:modelConfigRecords", { configs: deleted.llm_configs }),
      ].filter(Boolean).join('、');
      toast.success(translate("system:dataClearedDeleted", { summary }));
      setMessage({ type: 'success', text: translate("system:dataClearedDeleted", { summary }) });
      loadStats();
      setTimeout(() => window.location.reload(), 2000);
    } catch (error: any) {
      const errorMsg = error?.response?.data?.detail || error?.message || translate("system:couldNotClearDataTryAgain");
      toast.error(errorMsg);
      setMessage({ type: 'error', text: errorMsg });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <section className="cyber-card min-w-0">
        <div className="cyber-card-header flex-wrap">
          <Database className="size-4 shrink-0 text-violet-700 dark:text-violet-400" />
          <h2 className="min-w-0 text-base font-bold text-foreground">{translate("system:databaseStatistics")}</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={loadStats}
            disabled={statsLoading}
            className="cyber-btn-ghost ml-auto h-8"
          >
            <RefreshCw className={`mr-1.5 size-3.5 ${statsLoading ? 'animate-spin' : ''}`} />
            {translate("common:refresh")}
          </Button>
        </div>

        {statsLoading ? (
          <div className="flex min-h-32 items-center justify-center p-4">
            <div className="loading-spinner" />
          </div>
        ) : stats ? (
          <div className="grid grid-cols-2 gap-px bg-border md:grid-cols-4">
            <div className="min-w-0 bg-card p-3 sm:p-4">
              <p className="text-[11px] font-semibold text-muted-foreground">{translate("common:project")}</p>
              <p className="mt-1.5 text-xl font-bold text-primary sm:text-2xl">{stats.total_projects}</p>
              <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
                {translate("common:active")} {stats.active_projects}
              </p>
            </div>
            <div className="min-w-0 bg-card p-3 sm:p-4">
              <p className="text-[11px] font-semibold text-muted-foreground">{translate("system:taskRecords")}</p>
              <p className="mt-1.5 text-xl font-bold text-emerald-700 dark:text-emerald-400 sm:text-2xl">{stats.total_tasks}</p>
              <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
                <span>{translate("common:completed")} {stats.completed_tasks}</span>
                <span>{translate("common:running")} {stats.running_tasks}</span>
              </p>
            </div>
            <div className="min-w-0 bg-card p-3 sm:p-4">
              <p className="text-[11px] font-semibold text-muted-foreground">{translate("common:issues")}</p>
              <p className="mt-1.5 text-xl font-bold text-amber-700 dark:text-amber-400 sm:text-2xl">{stats.total_issues}</p>
              <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
                <span>{translate("system:open")} {stats.open_issues}</span>
                <span>{translate("common:resolved")}: {stats.resolved_issues}</span>
              </p>
            </div>
            <div className="min-w-0 bg-card p-3 sm:p-4">
              <p className="text-[11px] font-semibold text-muted-foreground">{translate("system:analysisRecords")}</p>
              <p className="mt-1.5 text-xl font-bold text-violet-700 dark:text-violet-400 sm:text-2xl">{stats.total_analyses}</p>
              <p className="mt-1 text-xs text-muted-foreground">{translate("common:instantAnalysis")}</p>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-2 p-4 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0 text-primary" />
            <p>{translate("system:couldNotLoadStatistics")}</p>
          </div>
        )}
      </section>

      <section className="cyber-card min-w-0">
        <div className="cyber-card-header">
          <Database className="size-4 shrink-0 text-primary" />
          <h2 className="min-w-0 text-base font-bold text-foreground">{translate("system:dataManagement")}</h2>
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          {message && (
            <div className={`flex items-start gap-2 rounded-md px-3 py-2.5 ${
              message.type === 'success'
                ? 'border border-emerald-500/30 bg-emerald-500/10'
                : 'border border-rose-500/30 bg-rose-500/10'
            }`}>
              {message.type === 'success' ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-700 dark:text-rose-400" />
              )}
              <p className={`text-xs leading-5 ${
                message.type === 'success'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}>
                {message.text}
              </p>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-3 md:gap-0">
            <div className="flex min-w-0 flex-col gap-3 md:pr-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Download className="size-4 text-sky-700 dark:text-sky-400" />
                {translate("system:exportData")}
              </h3>
              <p className="text-xs leading-5 text-muted-foreground">{translate("system:databaseBackupScope")}</p>
              <Button
                onClick={handleExport}
                disabled={loading}
                className="cyber-btn-outline mt-auto h-9 w-full"
              >
                <Download className="mr-2 size-4" />
                {translate("system:exportData")}
              </Button>
            </div>

            <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 md:border-l md:border-t-0 md:px-4 md:pt-0">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Upload className="size-4 text-emerald-700 dark:text-emerald-400" />
                {translate("system:importData")}
              </h3>
              <p className="text-xs leading-5 text-muted-foreground">{translate("system:restoreDataFromAJsonFileUpTo50")}</p>
              <Button
                onClick={() => document.getElementById('import-file')?.click()}
                disabled={loading}
                className="cyber-btn-outline mt-auto h-9 w-full"
              >
                <Upload className="mr-2 size-4" />
                {translate("system:importData")}
              </Button>
              <input
                id="import-file"
                type="file"
                accept=".json"
                onChange={handleImport}
                className="hidden"
              />
            </div>

            <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 md:border-l md:border-t-0 md:pl-4 md:pt-0">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-400">
                <Trash2 className="size-4" />
                {translate("system:clearData")}
              </h3>
              <p className="text-xs leading-5 text-muted-foreground">{translate("system:permanentlyDeleteAllData")}</p>
              <Button
                onClick={handleClear}
                disabled={loading}
                className="mt-auto h-9 w-full border border-rose-500/30 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
              >
                <Trash2 className="mr-2 size-4" />
                {translate("system:clearData")}
              </Button>
            </div>
          </div>

          <div className="flex items-start gap-2 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0 text-primary" />
            <p>
              <strong className="font-semibold text-foreground">{translate("system:tip")}</strong>
              {translate("system:dataIsStoredInPostgresqlAndSyncsAcrossUsers")}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
