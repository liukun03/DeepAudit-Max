import { ChartNoAxesCombined } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { uiLocale } from "@/i18n";
import type {
  RuntimePerformanceBucket,
  RuntimeWindow,
  RuntimeWindowPerformance,
} from "@/shared/api/adminRuntime";
import { formatTokenCount } from "@/shared/utils/utils";
import {
  formatDateTime,
  formatHour,
  formatNumber,
  formatTrendDate,
} from "./runtimeFormat";
import { RuntimeWindowToggle } from "./RuntimeWindowToggle";

interface RuntimeTrendChartProps {
  windows: Record<RuntimeWindow, RuntimeWindowPerformance>;
  selectedWindow: RuntimeWindow;
  onWindowChange: (window: RuntimeWindow) => void;
}

interface TrendPoint extends RuntimePerformanceBucket {
  label: string;
}

interface TooltipPayload {
  payload?: TrendPoint;
}

interface TrendTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<TooltipPayload>;
}

const series = [
  { key: "tokens_used", labelKey: "admin:runtime.trend.tokens", color: "hsl(var(--primary))" },
  { key: "tool_calls", labelKey: "admin:runtime.trend.toolCalls", color: "hsl(var(--secondary))" },
  { key: "completed_tasks", labelKey: "admin:runtime.trend.completed", color: "hsl(var(--success))" },
  { key: "failed_tasks", labelKey: "admin:runtime.trend.failed", color: "hsl(var(--destructive))" },
  { key: "cancelled_tasks", labelKey: "admin:runtime.trend.cancelled", color: "hsl(var(--warning))" },
] as const;

export function RuntimeTrendChart({
  windows,
  selectedWindow,
  onWindowChange,
}: RuntimeTrendChartProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const { performance_trend: buckets } = windows[selectedWindow];
  const isSevenDayWindow = selectedWindow === "7d";
  const title = t(
    isSevenDayWindow
      ? "admin:runtime.trend.title7d"
      : "admin:runtime.trend.title24h",
  );
  const points: TrendPoint[] = buckets.map(bucket => ({
    ...bucket,
    label: isSevenDayWindow
      ? formatTrendDate(bucket.bucket_start, locale)
      : formatHour(bucket.bucket_start, locale),
  }));
  const hasActivity = points.some(point =>
    point.tokens_used > 0 ||
    point.tool_calls > 0 ||
    point.completed_tasks > 0 ||
    point.failed_tasks > 0 ||
    point.cancelled_tasks > 0
  );

  return (
    <section className="cyber-card p-0" aria-labelledby="runtime-trend-title">
      <div className="cyber-card-header flex-wrap">
        <ChartNoAxesCombined className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h2 id="runtime-trend-title" className="section-title text-base">
          {title}
        </h2>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          {hasActivity && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {series.map(item => (
                <li key={item.key} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  {t(item.labelKey)}
                </li>
              ))}
            </ul>
          )}
          <RuntimeWindowToggle
            value={selectedWindow}
            onChange={onWindowChange}
          />
        </div>
      </div>
      {hasActivity ? (
        <div role="img" aria-label={title} className="p-4 pt-5">
          <p className="mb-2 text-[11px] text-muted-foreground">
            {t("admin:runtime.trend.axisHint")}
          </p>
          <ResponsiveContainer width="100%" height={280}>
            <ComposedChart data={points} margin={{ top: 8, right: 2, left: -6, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--cyber-border)" />
              <XAxis
                dataKey="label"
                minTickGap={28}
                stroke="var(--cyber-text-muted)"
                fontSize={11}
                tick={{ fontFamily: "monospace" }}
              />
              <YAxis
                yAxisId="tokens"
                width={50}
                stroke="var(--cyber-text-muted)"
                fontSize={11}
                tick={{ fontFamily: "monospace" }}
                tickFormatter={value => formatTokenCount(Number(value), locale)}
              />
              <YAxis
                yAxisId="activity"
                orientation="right"
                width={34}
                allowDecimals={false}
                stroke="var(--cyber-text-muted)"
                fontSize={11}
                tick={{ fontFamily: "monospace" }}
              />
              <YAxis yAxisId="tasks" hide width={0} allowDecimals={false} domain={[0, "auto"]} />
              <Tooltip content={<TrendTooltip />} cursor={{ stroke: "var(--cyber-border)" }} />
              <Line
                yAxisId="tokens"
                type="monotone"
                dataKey="tokens_used"
                stroke="hsl(var(--primary))"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
              <Line
                yAxisId="activity"
                type="monotone"
                dataKey="tool_calls"
                stroke="hsl(var(--secondary))"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
              <Bar
                yAxisId="tasks"
                stackId="tasks"
                dataKey="completed_tasks"
                fill="hsl(var(--success))"
                fillOpacity={0.75}
                isAnimationActive={false}
              />
              <Bar
                yAxisId="tasks"
                stackId="tasks"
                dataKey="failed_tasks"
                fill="hsl(var(--destructive))"
                fillOpacity={0.75}
                isAnimationActive={false}
              />
              <Bar
                yAxisId="tasks"
                stackId="tasks"
                dataKey="cancelled_tasks"
                fill="hsl(var(--warning))"
                fillOpacity={0.75}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="flex min-h-72 flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
          <ChartNoAxesCombined className="size-8" aria-hidden="true" />
          <p className="text-sm">
            {t(
              isSevenDayWindow
                ? "admin:runtime.trend.empty7d"
                : "admin:runtime.trend.empty24h",
            )}
          </p>
        </div>
      )}
    </section>
  );
}

function TrendTooltip({ active, payload }: TrendTooltipProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;

  return (
    <div
      role="tooltip"
      className="min-w-44 rounded-sm border border-border bg-popover px-3 py-2 font-mono text-xs shadow-md"
    >
      <time dateTime={point.bucket_start} className="block font-semibold">
        {formatDateTime(point.bucket_start, locale)}
      </time>
      <dl className="mt-2 space-y-1">
        {series.map(item => (
          <div key={item.key} className="flex items-center gap-2">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              {t(item.labelKey)}
            </dt>
            <dd
              title={item.key === "tokens_used"
                ? `${formatNumber(point.tokens_used, locale)} ${t("common:tokenUnit")}`
                : undefined}
              className="ml-auto tabular-nums"
            >
              {item.key === "tokens_used"
                ? formatTokenCount(point.tokens_used, locale)
                : formatNumber(point[item.key], locale)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
