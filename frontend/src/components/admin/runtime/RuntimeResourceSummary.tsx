import {
  CircleAlert,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  Server,
  Waves,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { uiLocale } from "@/i18n";
import type { RuntimeResources } from "@/shared/api/adminRuntime";
import {
  formatBytes,
  formatNumber,
  formatPercent,
  formatUptime,
} from "./runtimeFormat";

interface RuntimeResourceSummaryProps {
  resources: RuntimeResources;
}

export function RuntimeResourceSummary({ resources }: RuntimeResourceSummaryProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const loadAverage = resources.load_average
    ? resources.load_average
      .map(value => formatNumber(value, locale, 2))
      .join(" / ")
    : "—";
  const loadDetail = resources.load_average && resources.cpu_count
    ? `${t("admin:runtime.resources.loadIntervals")} · ${t("admin:runtime.resources.loadPerCore", {
      value: formatNumber(resources.load_average[0] / resources.cpu_count, locale, 2),
    })}`
    : t("admin:runtime.resources.loadIntervals");
  const process = resources.backend_process;
  const hasProcessMetrics = [
    process.cpu_percent,
    process.memory_usage_bytes,
    process.threads,
    process.uptime_seconds,
  ].some(value => value !== null);

  return (
    <section className="cyber-card p-0" aria-labelledby="runtime-resources-title">
      <div className="cyber-card-header flex-wrap">
        <Monitor className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h2 id="runtime-resources-title" className="section-title text-base">
          {t("admin:runtime.resources.title")}
        </h2>
        <Badge className="cyber-badge-muted ml-auto text-[11px]">
          {resources.platform || t("admin:runtime.resources.unknownPlatform")}
        </Badge>
        {resources.is_container && (
          <Badge className="cyber-badge-info text-[11px]">
            {t("admin:runtime.resources.container")}
          </Badge>
        )}
      </div>
      <div className="space-y-5 p-4">
        {resources.error && (
          <div
            role="note"
            className="flex items-start gap-2 rounded-sm border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <p className="break-words text-foreground/80">
              {t("admin:runtime.resources.partialError", { error: resources.error })}
            </p>
          </div>
        )}

        {resources.available ? (
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <ResourceMetric
              icon={Cpu}
              label={t("admin:runtime.resources.cpu")}
              value={formatPercent(resources.cpu_percent, locale)}
              detail={resources.cpu_count === null
                ? "—"
                : t("admin:runtime.resources.logicalCores", {
                  count: formatNumber(resources.cpu_count, locale),
                })}
              percent={resources.cpu_percent}
              color="text-sky-600 dark:text-sky-400"
            />
            <ResourceMetric
              icon={MemoryStick}
              label={t("admin:runtime.resources.memory")}
              value={formatPercent(resources.memory_percent, locale)}
              detail={t("admin:runtime.resources.usageTotal", {
                used: formatBytes(resources.memory_used_bytes, locale),
                total: formatBytes(resources.memory_total_bytes, locale),
              })}
              percent={resources.memory_percent}
              color="text-violet-700 dark:text-violet-400"
            />
            <ResourceMetric
              icon={HardDrive}
              label={t("admin:runtime.resources.disk")}
              value={formatPercent(resources.disk_percent, locale)}
              detail={`${t("admin:runtime.resources.usageTotal", {
                used: formatBytes(resources.disk_used_bytes, locale),
                total: formatBytes(resources.disk_total_bytes, locale),
              })} · ${resources.disk_path}`}
              percent={resources.disk_percent}
              color="text-emerald-700 dark:text-emerald-400"
            />
            <ResourceMetric
              icon={Waves}
              label={t("admin:runtime.resources.loadAverage")}
              value={loadAverage}
              detail={loadDetail}
              color="text-amber-700 dark:text-amber-400"
            />
          </dl>
        ) : (
          <div role="status" className="rounded-sm border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
            {t("admin:runtime.resources.unavailable")}
          </div>
        )}

        {(resources.available || hasProcessMetrics) && (
          <div className="border-t border-border pt-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Server className="size-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-semibold">
                {t("admin:runtime.resources.backendProcess")}
              </h3>
              <Badge className="cyber-badge-muted ml-auto font-mono text-[11px]">
                PID {process.pid}
              </Badge>
            </div>
            <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <ProcessDatum
                label={t("admin:runtime.resources.processCpu")}
                value={formatPercent(process.cpu_percent, locale)}
              />
              <ProcessDatum
                label={t("admin:runtime.resources.processMemory")}
                value={formatBytes(process.memory_usage_bytes, locale)}
              />
              <ProcessDatum
                label={t("admin:runtime.resources.processThreads")}
                value={formatNumber(process.threads, locale)}
              />
              <ProcessDatum
                label={t("admin:runtime.resources.processUptime")}
                value={formatUptime(process.uptime_seconds, locale)}
              />
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">
              {t("admin:runtime.resources.processCpuNote")}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function ResourceMetric({
  icon: Icon,
  label,
  value,
  detail,
  color,
  percent,
}: {
  icon: typeof Cpu;
  label: string;
  value: string;
  detail: string;
  color: string;
  percent?: number | null;
}) {
  const tone = percent === null || percent === undefined
    ? "default"
    : percent >= 85
      ? "danger"
      : percent >= 70
        ? "warning"
        : "default";
  const valueTone = tone === "danger"
    ? "text-rose-700 dark:text-rose-400"
    : tone === "warning"
      ? "text-amber-700 dark:text-amber-400"
      : "";
  const barTone = tone === "danger"
    ? "bg-rose-500"
    : tone === "warning"
      ? "bg-amber-500"
      : "bg-primary";

  return (
    <div className="min-w-0 rounded-sm border border-border/70 bg-muted/20 p-4">
      <dt className="stat-label flex items-center gap-2 text-[11px]">
        <Icon className={`size-4 shrink-0 ${color}`} aria-hidden="true" />
        {label}
      </dt>
      <dd className="mt-2 min-w-0">
        <p className={`break-words text-2xl font-bold leading-tight tabular-nums ${valueTone}`}>
          {value}
        </p>
        {percent !== null && percent !== undefined && (
          <div
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(Math.min(100, Math.max(0, percent)))}
            className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className={`h-full rounded-full transition-all ${barTone}`}
              style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
            />
          </div>
        )}
        <p className="mt-2 break-words text-xs text-muted-foreground">{detail}</p>
      </dd>
    </div>
  );
}

function ProcessDatum({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="stat-label text-[11px]">{label}</dt>
      <dd className="mt-1 break-words font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
