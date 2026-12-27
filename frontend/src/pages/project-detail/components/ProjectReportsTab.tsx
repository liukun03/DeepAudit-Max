/**
 * Project report jobs: background Chinese translation + report rendering progress.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Download,
  FileText,
  Loader2,
  RefreshCw,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ACTIVE_REPORT_JOB_STATUSES,
  downloadReportJob,
  listReportJobs,
  type AgentReportJob,
  type ReportJobStatus,
} from "@/shared/api/reportJobs";

const formatLabels: Record<string, string> = {
  markdown: "Markdown",
  json: "JSON",
  html: "HTML",
  pdf: "PDF",
};

const statusStyles: Record<ReportJobStatus, string> = {
  queued: "cyber-badge-muted",
  translating: "cyber-badge-info",
  generating: "cyber-badge-warning",
  completed: "cyber-badge-success",
  failed: "cyber-badge-danger",
};

function statusLabelKey(status: ReportJobStatus): string {
  return `projects:reportJobStatus_${status}`;
}

export function ProjectReportsTab({ projectId, formatDate }: {
  projectId: string;
  formatDate: (value: string) => string;
}) {
  const { t: translate } = useTranslation();
  const [jobs, setJobs] = useState<AgentReportJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    else setRefreshing(true);
    try {
      setJobs(await listReportJobs(projectId));
      setLoadError(false);
    } catch {
      if (!quiet) setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const hasActiveJobs = useMemo(
    () => jobs.some(job => ACTIVE_REPORT_JOB_STATUSES.includes(job.status)),
    [jobs]
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => void load(true), 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, load]);

  async function handleDownload(job: AgentReportJob) {
    if (downloading) return;
    setDownloading(job.id);
    try {
      await downloadReportJob(job);
      toast.success(translate("projects:reportDownloadStarted"));
    } catch {
      toast.error(translate("projects:reportDownloadFailed"));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="section-header mb-0 min-w-0 pb-0 border-0">
          <FileText className="w-5 h-5 shrink-0 text-primary" />
          <h3 className="section-title">{translate("projects:reportManagement")}</h3>
          {jobs.length > 0 && (
            <span className="rounded-sm border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-muted-foreground">
              {jobs.length}
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="cyber-btn-outline h-8 w-full gap-1.5 px-2.5 text-xs sm:w-auto"
          onClick={() => void load(true)}
          disabled={loading || refreshing}
        >
          <RefreshCw className={`size-3.5 ${refreshing ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
          {translate("common:refresh")}
        </Button>
      </div>
      <p className="-mt-2 text-xs leading-5 text-muted-foreground">
        {translate("projects:reportManagementDescription")}
      </p>

      {loading ? (
        <div className="flex min-h-[180px] items-center justify-center gap-2 rounded-lg border border-dashed border-border/70 bg-muted/20 text-sm text-muted-foreground">
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
          {translate("common:uiLoading")}
        </div>
      ) : loadError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span>{translate("projects:reportJobsLoadFailed")}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
            {translate("common:retry")}
          </Button>
        </div>
      ) : jobs.length === 0 ? (
        <div className="cyber-card p-6 text-center sm:p-10">
          <FileText className="mx-auto mb-3 size-10 text-muted-foreground/70" aria-hidden="true" />
          <h4 className="text-sm font-semibold text-foreground">{translate("projects:noReportJobs")}</h4>
          <p className="mt-1 text-xs text-muted-foreground">{translate("projects:noReportJobsHint")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {jobs.map(job => {
            const active = ACTIVE_REPORT_JOB_STATUSES.includes(job.status);
            const completed = job.status === "completed";
            const progress = job.progress_total > 0
              ? Math.min(100, Math.round((job.progress_current / job.progress_total) * 100))
              : 0;
            return (
              <article key={job.id} className="cyber-card min-w-0 p-4 sm:px-5 sm:py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="break-words text-sm font-bold text-foreground">{job.task_name}</h4>
                      <Badge className={statusStyles[job.status]}>
                        {active && <Loader2 className="mr-1 size-3 motion-safe:animate-spin" aria-hidden="true" />}
                        {completed && <CheckCircle2 className="mr-1 size-3" aria-hidden="true" />}
                        {translate(statusLabelKey(job.status))}
                      </Badge>
                      <Badge className="cyber-badge-muted">
                        {job.locale.toLowerCase().startsWith("zh")
                          ? translate("projects:reportLanguageChinese")
                          : translate("projects:reportLanguageEnglish")}
                      </Badge>
                      <Badge className="cyber-badge-muted">{formatLabels[job.format] ?? job.format}</Badge>
                    </div>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Clock3 className="size-3" aria-hidden="true" />
                        {formatDate(job.created_at)}
                      </span>
                      {job.status === "translating" && job.progress_total > 0 && (
                        <span>
                          {translate("projects:reportTranslationProgress", {
                            current: job.progress_current,
                            total: job.progress_total,
                          })}
                        </span>
                      )}
                      {job.completed_at && completed && (
                        <span>{translate("projects:reportCompletedAt", { date: formatDate(job.completed_at) })}</span>
                      )}
                    </p>
                  </div>
                  {completed && (
                    <Button
                      type="button"
                      size="sm"
                      className="cyber-btn-primary h-8 shrink-0 gap-1.5 px-2.5 text-xs"
                      onClick={() => void handleDownload(job)}
                      disabled={downloading === job.id}
                    >
                      {downloading === job.id
                        ? <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                        : <Download className="size-3.5" aria-hidden="true" />}
                      {translate("projects:downloadReport")}
                    </Button>
                  )}
                </div>
                {job.status === "translating" && job.progress_total > 0 && (
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-primary transition-[width]"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                )}
                {job.status === "failed" && job.error_message && (
                  <p className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive">
                    {job.error_message}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}