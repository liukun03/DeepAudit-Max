import {
  BarChart3,
  Clock3,
  Coins,
  Gauge,
  Hash,
  Timer,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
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
  selectedWindow: RuntimeWindow;
  onWindowChange: (window: RuntimeWindow) => void;
}

export function RuntimePerformanceSummary({
  activeTaskCount,
  queuedTaskCount,
  windows,
  selectedWindow,
  onWindowChange,
}: RuntimePerformanceSummaryProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const { performance } = windows[selectedWindow];
  const exchangeRate = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(performance.usd_to_cny_rate);
  const isSevenDayWindow = selectedWindow === "7d";
  const outputTokensPerSecond = performance.output_tokens_per_minute / 60;
  const hasCostData = performance.costed_tasks > 0;
  const costDetail = hasCostData
    ? performance.costed_tasks < performance.total_tasks
      ? t("admin:runtime.performance.costCoverage", {
        costed: formatNumber(performance.costed_tasks, locale),
        total: formatNumber(performance.total_tasks, locale),
        rate: exchangeRate,
      })
      : t("admin:runtime.performance.conversionRate", { rate: exchangeRate })
    : t("admin:runtime.performance.noCostData");
  const avgDurationDetail = performance.avg_active_duration_ms !== null
    ? t("admin:runtime.performance.avgDurationSamples", {
      samples: formatNumber(performance.duration_sample_count, locale),
      total: formatNumber(performance.total_tasks, locale),
    })
    : undefined;
  const toolLatencyDetail = performance.avg_tool_duration_ms !== null
    ? t("admin:runtime.performance.toolLatencySamples", {
      samples: formatNumber(performance.tool_latency_samples, locale),
    })
    : undefined;
  const metrics: Metric[] = [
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
        rate: formatNumber(performance.success_rate, locale, 1),
      }),
      icon: BarChart3,
      color: "text-violet-700 dark:text-violet-400",
    },
    {
      label: t("admin:runtime.performance.tokensUsed"),
      value: formatTokenCount(performance.tokens_used, locale),
      valueTitle: `${formatNumber(performance.tokens_used, locale)} ${t("common:tokenUnit")}`,
      detail: t("admin:runtime.performance.tokensCompletion", {
        output: formatTokenCount(performance.tokens_completion, locale),
      }),
      detailTitle: t("admin:runtime.performance.tokensCompletion", {
        output: formatNumber(performance.tokens_completion, locale),
      }),
      icon: Hash,
      color: "text-sky-600 dark:text-sky-400",
    },
    {
      label: t("admin:runtime.performance.avgDuration"),
      value: formatDurationMs(performance.avg_active_duration_ms, locale),
      detail: avgDurationDetail,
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
      value: hasCostData
        ? formatCny(performance.estimated_cost_cny, locale)
        : t("admin:runtime.performance.noValue"),
      detail: costDetail,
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
      detail: toolLatencyDetail,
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
        <Badge className={activeTaskCount > 0 ? "cyber-badge-info" : "cyber-badge-muted"}>
          {t("admin:runtime.performance.liveTasks", {
            active: formatNumber(activeTaskCount, locale),
            queued: formatNumber(queuedTaskCount, locale),
          })}
        </Badge>
        <div className="ml-auto">
          <RuntimeWindowToggle
            value={selectedWindow}
            onChange={onWindowChange}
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
