import { useId } from "react";
import { CircleAlert, ListTodo, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { QueueOverview } from "@/shared/api/adminRuntime";
import { formatDateTime, formatDurationMs, formatNumber } from "./runtimeFormat";

interface RuntimeQueueSummaryProps {
  queue: QueueOverview;
  locale: string;
}

function kindLabel(t: (key: string) => string, kind: string) {
  const translated = t(`admin:runtime.queue.kinds.${kind}`);
  return translated === `admin:runtime.queue.kinds.${kind}` ? kind : translated;
}

export function RuntimeQueueSummary({ queue, locale }: RuntimeQueueSummaryProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const queued = queue.counts.queued ?? 0;
  const running = queue.counts.running ?? 0;
  const failed = queue.counts.failed ?? 0;
  const oldestWait = queue.oldest_queued_age_seconds === null
    ? "—"
    : formatDurationMs(Math.round(queue.oldest_queued_age_seconds * 1000), locale);

  return (
    <section className="cyber-card p-0" aria-labelledby={titleId}>
      <div className="cyber-card-header flex-wrap">
        <ListTodo className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h2 id={titleId} className="section-title text-base">
          {t("admin:runtime.queue.title")}
        </h2>
        <Badge className={running > 0 ? "cyber-badge-info" : "cyber-badge-muted"}>
          {t("admin:runtime.queue.running")} {formatNumber(running, locale)}
        </Badge>
        <Badge className={queued > 0 ? "cyber-badge-muted" : "cyber-badge-success"}>
          {t("admin:runtime.queue.queued")} {formatNumber(queued, locale)}
        </Badge>
      </div>
      <div className="space-y-5 p-4">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <QueueDatum label={t("admin:runtime.queue.queued")} value={formatNumber(queued, locale)} />
          <QueueDatum label={t("admin:runtime.queue.running")} value={formatNumber(running, locale)} />
          <QueueDatum label={t("admin:runtime.queue.failed")} value={formatNumber(failed, locale)} />
          <QueueDatum label={t("admin:runtime.queue.oldestWait")} value={oldestWait} />
        </dl>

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
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                    <th className="py-2 pr-4">{t("admin:runtime.queue.jobKind")}</th>
                    <th className="py-2 pr-4">{t("admin:runtime.queue.taskId")}</th>
                    <th className="py-2 pr-4">{t("admin:runtime.queue.worker")}</th>
                    <th className="py-2 pr-4">{t("admin:runtime.queue.leaseExpires")}</th>
                    <th className="py-2">{t("admin:runtime.queue.attempts")}</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.running_jobs.map(job => (
                    <tr key={job.id} className="border-b border-border/50 last:border-0">
                      <td className="py-2 pr-4">{kindLabel(t, job.kind)}</td>
                      <td className="py-2 pr-4 font-mono text-xs">{job.task_id}</td>
                      <td className="py-2 pr-4 font-mono text-xs">{job.lease_owner || "—"}</td>
                      <td className="py-2 pr-4 text-xs">
                        {formatDateTime(job.lease_expires_at, locale)}
                      </td>
                      <td className="py-2 tabular-nums">{job.attempts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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

function QueueDatum({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="stat-label text-xs">{label}</dt>
      <dd className="mt-1 text-base font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
