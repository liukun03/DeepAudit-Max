import { useState } from "react";
import {
  BarChart3,
  CircleCheck,
  Clock3,
  Coins,
  Gauge,
  ListTree,
  Timer,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { uiLocale } from "@/i18n";
import type {
  RuntimeWindow,
  RuntimeWindowPerformance,
} from "@/shared/api/adminRuntime";
import { formatCny, formatTokenCount } from "@/shared/utils/utils";
import {
  formatDurationMs,
  formatMilliseconds,
  formatNumber,
} from "./runtimeFormat";
import { RuntimeWindowToggle } from "./RuntimeWindowToggle";

interface RuntimePerformanceSummaryProps {
  activeTaskCount: number;
  queuedTaskCount: number;
  windows: Record<RuntimeWindow, RuntimeWindowPerformance>;
}

export function RuntimePerformanceSummary({
  activeTaskCount,
  queuedTaskCount,
  windows,
}: RuntimePerformanceSummaryProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const [selectedWindow, setSelectedWindow] = useState<RuntimeWindow>("24h");
  const { performance } = windows[selectedWindow];
  const exchangeRate = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(performance.usd_to_cny_rate);
  const isSevenDayWindow = selectedWindow === "7d";
  const outputTokensPerSecond = performance.output_tokens_per_minute / 60;
  const metrics: Metric[] = [
    {
      label: t("admin:runtime.performance.currentTasks"),
      value: formatNumber(activeTaskCount, locale),
      detail: `${t("admin:runtime.performance.queued")} ${formatNumber(queuedTaskCount, locale)}`,
      icon: ListTree,
      color: "text-sky-600 dark:text-sky-400",
    },
    {
      label: t(
        isSevenDayWindow
          ? "admin:runtime.performance.totalTasks7d"
          : "admin:runtime.performance.totalTasks24h",
      ),
      value: formatNumber(performance.total_tasks, locale),
      detail: t("admin:runtime.performance.taskBreakdown", {
        completed: formatNumber(performance.completed_tasks, locale),
        failed: formatNumber(performance.failed_tasks, locale),
        cancelled: formatNumber(performance.cancelled_tasks, locale),
      }),
      icon: BarChart3,
      color: "text-violet-700 dark:text-violet-400",
    },
    {
      label: t("admin:runtime.performance.completed"),
      value: formatNumber(performance.completed_tasks, locale),
      detail: t("admin:runtime.performance.successRate", {
        rate: formatNumber(performance.success_rate, locale, 1),
      }),
      icon: CircleCheck,
      color: "text-emerald-700 dark:text-emerald-400",
    },
    {
      label: t("admin:runtime.performance.avgDuration"),
      value: formatDurationMs(performance.avg_active_duration_ms, locale),
      icon: Timer,
      color: "text-amber-700 dark:text-amber-400",
    },
    {
      label: t("admin:runtime.performance.outputTokensPerSecond"),
      value: t("admin:runtime.performance.outputTokensPerSecondValue", {
        count: formatTokenCount(outputTokensPerSecond, locale),
      }),
      valueTitle: t("admin:runtime.performance.outputTokensPerSecondValue", {
        count: formatNumber(outputTokensPerSecond, locale, 1),
      }),
      detail: t("admin:runtime.performance.outputTokensPerSecondDetail", {
        output: formatTokenCount(performance.tokens_completion, locale),
        throughput: formatTokenCount(performance.tokens_per_minute, locale),
      }),
      detailTitle: t("admin:runtime.performance.outputTokensPerSecondDetail", {
        output: formatNumber(performance.tokens_completion, locale),
        throughput: formatNumber(performance.tokens_per_minute, locale, 1),
      }),
      icon: Gauge,
      color: "text-primary",
    },
    {
      label: t("admin:runtime.performance.estimatedCost"),
      value: formatCny(performance.estimated_cost_cny, locale),
      detail: t("admin:runtime.performance.conversionRate", { rate: exchangeRate }),
      icon: Coins,
      color: "text-rose-700 dark:text-rose-400",
    },
    {
      label: t("admin:runtime.performance.toolCalls"),
      value: formatNumber(performance.tool_calls_total, locale),
      icon: Wrench,
      color: "text-cyan-700 dark:text-cyan-400",
    },
    {
      label: t("admin:runtime.performance.toolLatency"),
      value: formatMilliseconds(performance.avg_tool_duration_ms, locale),
      icon: Clock3,
      color: "text-fuchsia-700 dark:text-fuchsia-400",
    },
  ];

  return (
    <section aria-labelledby="runtime-performance-title" className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Gauge className="size-5 text-primary" aria-hidden="true" />
        <h2 id="runtime-performance-title" className="section-title text-base">
          {t(
            isSevenDayWindow
              ? "admin:runtime.performance.title7d"
              : "admin:runtime.performance.title24h",
          )}
        </h2>
        <div className="ml-auto">
          <RuntimeWindowToggle
            value={selectedWindow}
            onChange={setSelectedWindow}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(metric => (
          <MetricCard key={metric.label} {...metric} />
        ))}
      </div>
    </section>
  );
}

interface Metric {
  label: string;
  value: string;
  valueTitle?: string;
  detail?: string;
  detailTitle?: string;
  icon: LucideIcon;
  color: string;
}

function MetricCard({
  label,
  value,
  valueTitle,
  detail,
  detailTitle,
  icon: Icon,
  color,
}: Metric) {
  return (
    <article className="cyber-card flex min-h-28 flex-col p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="stat-label text-[11px]">{label}</p>
          <p
            title={valueTitle}
            className="mt-2 break-words text-2xl font-bold leading-tight tabular-nums"
          >
            {value}
          </p>
        </div>
        <Icon className={`size-5 shrink-0 ${color}`} aria-hidden="true" />
      </div>
      {detail && (
        <p
          title={detailTitle}
          className="mt-2 break-words text-xs text-muted-foreground"
        >
          {detail}
        </p>
      )}
    </article>
  );
}
