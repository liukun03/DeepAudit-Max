import { useId } from "react";
import { CircleAlert, ListTodo, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { QueueOverview, QueueRunningJob } from "@/shared/api/adminRuntime";
import { formatDateTime, formatDurationMs, formatNumber } from "./runtimeFormat";

interface RuntimeQueueSummaryProps {
  queue: QueueOverview;
  locale: string;
}

const agentAuditKinds = new Set(["agent_audit", "file_scan"]);
const soonLeaseMs = 30_000;

function kindLabel(t: (key: string) => string, kind: string) {
  const translated = t(`admin:runtime.queue.kinds.${kind}`);
  return translated === `admin:runtime.queue.kinds.${kind}` ? kind : translated;
}

function leaseState(value: string | null, now: number) {
  if (!value) return "none";
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "none";
  if (timestamp <= now) return "expired";
  if (timestamp - now <= soonLeaseMs) return "expiring";
  return "ok";
}

function TaskReference({ job }: { job: QueueRunningJob }) {
  if (agentAuditKinds.has(job.kind)) {
    return (
      <a
        href={`/agent-audit/${encodeURIComponent(job.task_id)}`}
        className="font-mono text-xs underline-offset-2 hover:underline"
      >
        {job.task_id}
      </a>
    );
  }
  return <span className="font-mono text-xs">{job.task_id}</span>;
}

export function RuntimeQueueSummary({ queue, locale }: RuntimeQueueSummaryProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const queued = queue.counts.queued ?? 0;
  const running = queue.counts.running ?? 0;
  const succeeded = queue.counts.succeeded ?? 0;
  const failed = queue.counts.failed ?? 0;
  const cancelled = queue.counts.cancelled ?? 0;
  const oldestWait = queue.oldest_queued_age_seconds === null
    ? "—"
    : formatDurationMs(Math.round(queue.oldest_queued_age_seconds * 1000), locale);
  const oldestWaitTitle = queue.oldest_queued_at
    ? formatDateTime(queue.oldest_queued_at, locale)
    : undefined;
  const currentKindEntries = Object.entries(queue.by_kind).filter(
    ([, kindCounts]) => (kindCounts.queued ?? 0) + (kindCounts.running ?? 0) > 0,
  );
  const now = Date.now();
  const shownRunning = queue.running_jobs.length;
  const runningTotal = Math.max(queue.running_jobs_total ?? shownRunning, shownRunning);

  return (
    <section className="cyber-card p-0" aria-labelledby={titleId}>
      <div className="cyber-card-header flex-wrap">
        <ListTodo className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h2 id={titleId} className="section-title text-base">
          {t("admin:runtime.queue.title")}
        </h2>
      </div>
      <div className="space-y-5 p-4">
        <div className="space-y-2">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-3">
            <QueueDatum
              label={t("admin:runtime.queue.queued")}
              value={formatNumber(queued, locale)}
            />
            <QueueDatum
              label={t("admin:runtime.queue.running")}
              value={formatNumber(running, locale)}
            />
            <QueueDatum
              label={t("admin:runtime.queue.oldestWait")}
              value={oldestWait}
              title={oldestWaitTitle}
            />
          </dl>
          <p className="text-xs text-muted-foreground">
            {t("admin:runtime.queue.countsNote")}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("admin:runtime.queue.scopeNote")}
          </p>
        </div>

        <div className="border-t border-border/60 pt-3">
          <p className="stat-label mb-2 text-xs">{t("admin:runtime.queue.historyStats")}</p>
          <dl className="grid grid-cols-3 gap-4">
            <QueueDatum
              label={t("admin:runtime.queue.succeeded")}
              value={formatNumber(succeeded, locale)}
              compact
            />
            <QueueDatum
              label={t("admin:runtime.queue.failed")}
              value={formatNumber(failed, locale)}
              compact
            />
            <QueueDatum
              label={t("admin:runtime.queue.cancelled")}
              value={formatNumber(cancelled, locale)}
              compact
            />
          </dl>
        </div>

        {currentKindEntries.length > 0 && (
          <div>
            <p className="stat-label mb-2 text-xs">{t("admin:runtime.queue.byKind")}</p>
            <div className="flex flex-wrap gap-2">
              {currentKindEntries.map(([kind, kindCounts]) => (
                <div
                  key={kind}
                  title={t("admin:runtime.queue.byKindCount", {
                    queued: formatNumber(kindCounts.queued ?? 0, locale),
                    running: formatNumber(kindCounts.running ?? 0, locale),
                    succeeded: formatNumber(kindCounts.succeeded ?? 0, locale),
                    failed: formatNumber(kindCounts.failed ?? 0, locale),
                    cancelled: formatNumber(kindCounts.cancelled ?? 0, locale),
                  })}
                  className="rounded-sm border border-border/70 bg-muted/20 px-3 py-2 text-xs"
                >
                  <span className="font-semibold">{kindLabel(t, kind)}</span>
                  <span className="ml-2 text-muted-foreground">
                    {t("admin:runtime.queue.byKindCurrent", {
                      queued: formatNumber(kindCounts.queued ?? 0, locale),
                      running: formatNumber(kindCounts.running ?? 0, locale),
                    })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <p className="stat-label mb-2 flex items-center gap-1.5 text-xs">
            <Users className="size-3.5" aria-hidden="true" />
            {t("admin:runtime.queue.leases")}
          </p>
          {queue.lease_owners.length ? (
            <div className="flex flex-wrap gap-2">
              {queue.lease_owners.map(lease => (
                <Badge key={lease.worker_id} className="cyber-badge-muted text-xs">
                  {lease.worker_id} · {lease.running_jobs}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("admin:runtime.queue.noLeases")}</p>
          )}
        </div>

        <div>
          <p className="stat-label mb-2 text-xs">{t("admin:runtime.queue.runningTable")}</p>
          {queue.running_jobs.length ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                      <th className="py-2 pr-4">{t("admin:runtime.queue.jobKind")}</th>
                      <th className="py-2 pr-4">{t("admin:runtime.queue.taskId")}</th>
                      <th className="py-2 pr-4">{t("admin:runtime.queue.worker")}</th>
                      <th className="py-2 pr-4">{t("admin:runtime.queue.leaseExpires")}</th>
                      <th className="py-2 pr-4">{t("admin:runtime.queue.attempts")}</th>
                      <th className="py-2">{t("admin:runtime.queue.priority")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queue.running_jobs.map(job => {
                      const lease = leaseState(job.lease_expires_at, now);
                      return (
                        <tr key={job.id} className="border-b border-border/50 last:border-0">
                          <td className="py-2 pr-4">{kindLabel(t, job.kind)}</td>
                          <td className="py-2 pr-4">
                            <TaskReference job={job} />
                          </td>
                          <td className="py-2 pr-4 font-mono text-xs">{job.lease_owner || "—"}</td>
                          <td className="py-2 pr-4 text-xs">
                            <div>{formatDateTime(job.lease_expires_at, locale)}</div>
                            {lease === "expired" && (
                              <Badge className="cyber-badge-danger mt-1 text-[10px]">
                                {t("admin:runtime.queue.leaseExpired")}
                              </Badge>
                            )}
                            {lease === "expiring" && (
                              <Badge className="cyber-badge-warning mt-1 text-[10px]">
                                {t("admin:runtime.queue.leaseExpiringSoon")}
                              </Badge>
                            )}
                          </td>
                          <td className="py-2 pr-4 tabular-nums">{job.attempts}</td>
                          <td className="py-2 tabular-nums">{job.priority}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {runningTotal > shownRunning && (
                <p role="status" className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                  {t("admin:runtime.queue.truncatedRunning", {
                    shown: formatNumber(shownRunning, locale),
                    total: formatNumber(runningTotal, locale),
                  })}
                </p>
              )}
            </>
          ) : (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CircleAlert className="size-4" aria-hidden="true" />
              {t("admin:runtime.queue.empty")}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function QueueDatum({
  label,
  value,
  title,
  compact = false,
}: {
  label: string;
  value: string;
  title?: string;
  compact?: boolean;
}) {
  return (
    <div>
      <dt className="stat-label text-xs">{label}</dt>
      <dd
        className={`mt-1 tabular-nums ${compact ? "text-sm font-medium" : "text-base font-semibold"}`}
        title={title}
      >
        {value}
      </dd>
    </div>
  );
}