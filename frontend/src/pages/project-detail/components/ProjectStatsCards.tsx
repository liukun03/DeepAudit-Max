import { useTranslation } from "react-i18next";
import { Activity, AlertTriangle, CheckCircle, Gauge } from "lucide-react";

export type ProjectCombinedStats = {
  totalTasks: number;
  completedTasks: number;
  totalIssues: number;
  avgQualityScore: number;
};

export function ProjectStatsCards(props: { stats: ProjectCombinedStats }) {
  const { t: translate } = useTranslation();
  const { stats } = props;
  const items = [
    {
      label: translate("common:auditTasks"),
      value: stats.totalTasks,
      icon: Activity,
      tone: "border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-400",
      accent: "bg-sky-500",
    },
    {
      label: translate("common:completed"),
      value: stats.completedTasks,
      icon: CheckCircle,
      tone: "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      accent: "bg-emerald-500",
    },
    {
      label: translate("common:issuesFound"),
      value: stats.totalIssues,
      icon: AlertTriangle,
      tone: "border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400",
      accent: "bg-amber-500",
    },
    {
      label: translate("common:averageQualityScoreShort"),
      fullLabel: translate("common:averageQualityScore"),
      value: stats.avgQualityScore.toFixed(1),
      icon: Gauge,
      tone: "border-primary/20 bg-primary/10 text-primary",
      accent: "bg-primary",
    },
  ];

  return (
    <section className="cyber-card relative z-10 overflow-hidden rounded-sm" aria-label={translate("common:projectOverview")}>
      <div className="grid grid-cols-2 lg:grid-cols-4">
        {items.map((item, index) => {
          const Icon = item.icon;
          const borders = [
            "border-r border-b lg:border-r-0 lg:border-b-0",
            "border-b lg:border-b-0 lg:border-l",
            "border-r lg:border-r-0 lg:border-l",
            "lg:border-l",
          ][index];

          return (
            <div
              key={item.label}
              className={`relative border-border px-3 py-3 sm:px-5 sm:py-3.5 ${borders}`}
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`hidden size-8 shrink-0 items-center justify-center rounded-sm border sm:flex ${item.tone}`}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <p
                    className="min-w-0 truncate text-xs font-medium leading-4 text-muted-foreground sm:text-sm sm:leading-5"
                    title={item.fullLabel ?? item.label}
                  >
                    {item.label}
                  </p>
                </div>
                <div className="flex shrink-0 items-baseline gap-1">
                  <p className="font-mono text-xl font-bold leading-none text-foreground sm:text-2xl">
                    {item.value}
                  </p>
                  {index === items.length - 1 && (
                    <span className="font-mono text-[11px] text-muted-foreground sm:text-xs">/ 100</span>
                  )}
                </div>
              </div>
              <span
                className={`absolute bottom-0 left-0 h-0.5 w-10 ${item.accent}`}
                aria-hidden="true"
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}


