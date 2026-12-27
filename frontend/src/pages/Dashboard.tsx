/**
 * Dashboard Page
 * Cyberpunk Terminal Aesthetic
 */

import { useId, type ReactNode } from "react";
import { uiLocale } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useAsync } from "@/shared/hooks/useAsync";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  ComposedChart, Line, Area, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from "recharts";
import {
  Activity, AlertTriangle, ArrowUpRight, Bot, Calendar, ChevronRight,
  Clock, Code, Cpu, FolderKanban, GitBranch, LayoutDashboard,
  MessageSquare, Shield, ShieldCheck, Target, TrendingUp, Zap
} from "lucide-react";
import { api } from "@/shared/config/database";
import { Link } from "react-router-dom";
import { getRuleSets } from "@/shared/api/rules";
import { getPromptTemplates } from "@/shared/api/prompts";
import { getAgentTasks, type AgentTask } from "@/shared/api/agentTasks";

const issueTypes: Record<string, { name: string; color: string }> = {
  security: { name: "dashboard:securityIssues", color: "#f43f5e" },
  bug: { name: "dashboard:potentialBugs", color: "#f97316" },
  performance: { name: "dashboard:performanceIssues", color: "#eab308" },
  style: { name: "common:codeStyle", color: "#3b82f6" },
  maintainability: { name: "common:maintainability", color: "#8b5cf6" },
};

const issuePalette = ["#06b6d4", "#d946ef", "#10b981", "#ec4899", "#6366f1", "#14b8a6", "#f59e0b", "#84cc16"];
const topIssueTypeLimit = 5;
const trendDayLimit = 8;

const severityLevels = [
  { key: "critical", name: "dashboard:severityCritical", color: "#dc2626" },
  { key: "high", name: "dashboard:severityHigh", color: "#f97316" },
  { key: "medium", name: "dashboard:severityMedium", color: "#eab308" },
  { key: "low", name: "dashboard:severityLow", color: "#3b82f6" },
] as const;

const tooltipClassName = "bg-popover text-popover-foreground border border-border rounded-md px-3 py-2 shadow-md font-mono text-xs";
const activeTaskStatuses = new Set([
  "running", "initializing", "planning", "indexing", "analyzing", "verifying", "reporting",
]);

interface IssueSlice {
  name: string;
  value: number;
  color: string;
  percentage: number;
}

interface ChartTooltipProps<T> {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: T }>;
}

function IssueDistributionEntry({ name, value, color, percentage, compact = false }: IssueSlice & { compact?: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <span
        className={compact
          ? "min-w-0 flex-1 truncate"
          : "min-w-0 flex-1 break-words"}
        title={compact ? name : undefined}
      >
        {name}
      </span>
      <span className="shrink-0 tabular-nums">{value.toLocaleString(uiLocale())} ({percentage}%)</span>
    </>
  );
}

function DistributionTooltip({ active, payload }: ChartTooltipProps<IssueSlice>) {
  const slice = payload?.[0]?.payload;
  if (!active || !slice) return null;
  return (
    <div role="tooltip" className={`${tooltipClassName} flex items-center gap-2`}>
      <IssueDistributionEntry {...slice} />
    </div>
  );
}

function QualityTrendTooltip({ active, payload }: ChartTooltipProps<{ date: string; score: number; count: number }>) {
  const { t: translate } = useTranslation();
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div role="tooltip" className={tooltipClassName}>
      <time dateTime={point.date}>
        {new Date(point.date).toLocaleDateString(uiLocale(), { year: "numeric", month: "long", day: "numeric" })}
      </time>
      <p>
        {translate("dashboard:qualityScore")} <span className="font-semibold">{point.score.toFixed(1)}</span>
      </p>
      <p className="text-muted-foreground">{translate("dashboard:trendTaskCount", { count: point.count })}</p>
    </div>
  );
}

const panelTones = {
  primary: {
    icon: "border-primary/25 bg-primary/10 text-primary",
  },
  cyan: {
    icon: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400",
  },
  violet: {
    icon: "border-violet-500/25 bg-violet-500/10 text-violet-600 dark:text-violet-400",
  },
  success: {
    icon: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  },
  warning: {
    icon: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
};

function PanelHeader({ icon, title, tone, action }: {
  icon: ReactNode;
  title: string;
  tone: keyof typeof panelTones;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-center gap-3 border-b border-border pb-3">
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${panelTones[tone].icon}`}>
        {icon}
      </span>
      <h3 className="min-w-0 flex-1 truncate text-sm font-bold uppercase tracking-[0.1em] text-foreground">{title}</h3>
      {action}
    </div>
  );
}

function PanelEmpty({ icon, description, minHeight = "min-h-[220px]" }: {
  icon: ReactNode;
  description: ReactNode;
  minHeight?: string;
}) {
  return (
    <div className={`flex h-full ${minHeight} flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/70 bg-muted/20 px-4 py-6 text-center`}>
      <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground">
        {icon}
      </span>
      <p className="max-w-[22rem] text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

const statTones = {
  primary: {
    bar: "from-primary/80",
    icon: "border-primary/25 bg-primary/10 text-primary",
    detail: "text-emerald-700 dark:text-emerald-400",
  },
  success: {
    bar: "from-emerald-500/80",
    icon: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    detail: "text-emerald-700 dark:text-emerald-400",
  },
  warning: {
    bar: "from-amber-500/80",
    icon: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    detail: "text-amber-700 dark:text-amber-400",
  },
  accent: {
    bar: "from-violet-500/80",
    icon: "border-violet-500/25 bg-violet-500/10 text-violet-600 dark:text-violet-400",
    detail: "text-emerald-700 dark:text-emerald-400",
  },
};

function StatCard({ label, value, detail, icon, tone, mutedDetail = false }: {
  label: string;
  value: ReactNode;
  detail: ReactNode;
  icon: ReactNode;
  tone: keyof typeof statTones;
  mutedDetail?: boolean;
}) {
  return (
    <div className="cyber-card group relative p-4">
      <div className={`pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r to-transparent ${statTones[tone].bar}`} />
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-transform duration-200 group-hover:scale-105 ${statTones[tone].icon}`}>
          {icon}
        </div>
      </div>
      <p className="mt-0.5 text-2xl font-bold leading-none tracking-tight text-foreground tabular-nums">{value}</p>
      <div className={`mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs ${mutedDetail ? "text-muted-foreground" : statTones[tone].detail}`}>
        {detail}
      </div>
    </div>
  );
}

interface QualityTrendPoint {
  date: string;
  axisLabel: string;
  score: number;
  count: number;
}

function aggregateQualityTrend(tasks: AgentTask[]): QualityTrendPoint[] {
  const byDay = new Map<string, { completedAt: string; scores: number[] }>();
  for (const task of tasks) {
    if (!task.completed_at || !(task.quality_score > 0)) continue;
    const completedDate = new Date(task.completed_at);
    if (Number.isNaN(completedDate.getTime())) continue;
    const dayKey = completedDate.toLocaleDateString(uiLocale(), { year: "numeric", month: "2-digit", day: "2-digit" });
    const entry = byDay.get(dayKey) ?? { completedAt: task.completed_at, scores: [] };
    entry.scores.push(task.quality_score);
    byDay.set(dayKey, entry);
  }
  return [...byDay.entries()]
    .sort(([, a], [, b]) => Date.parse(a.completedAt) - Date.parse(b.completedAt))
    .slice(-trendDayLimit)
    .map(([, entry]) => ({
      date: entry.completedAt,
      axisLabel: new Date(entry.completedAt).toLocaleDateString(uiLocale(), { month: "short", day: "numeric" }),
      score: entry.scores.reduce((sum, value) => sum + value, 0) / entry.scores.length,
      count: entry.scores.length,
    }));
}

async function loadTaskActivity() {
  const tasks = await getAgentTasks({ limit: 100 }).catch(() => []);
  const allTasks = Array.isArray(tasks) ? tasks : [];
  const recentTasks = [...allTasks]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const severityTotals = { critical: 0, high: 0, medium: 0, low: 0 };
  let verifiedFindings = 0;
  let totalFindings = 0;
  for (const task of allTasks) {
    severityTotals.critical += Number(task.critical_count) || 0;
    severityTotals.high += Number(task.high_count) || 0;
    severityTotals.medium += Number(task.medium_count) || 0;
    severityTotals.low += Number(task.low_count) || 0;
    verifiedFindings += Number(task.verified_count) || 0;
    totalFindings += Number(task.findings_count) || 0;
  }
  return {
    recentTasks,
    severityTotals,
    verifiedFindings,
    totalFindings,
    qualityTrendData: aggregateQualityTrend(allTasks),
  };
}

export default function Dashboard() {
  const { t: translate } = useTranslation();
  const qualityTrendFillId = `dashboard-quality-fill-${useId().replace(/:/g, "")}`;
  const { data: stats, loading: loadingStats } = useAsync(api.getProjectStats);
  const { data: projects, loading: loadingProjects } = useAsync(api.getProjects);
  const { data: activity, loading: loadingActivity } = useAsync(loadTaskActivity);
  const { data: ruleStats, loading: loadingRules } = useAsync(async () => {
    const { items } = await getRuleSets();
    return {
      total: items.reduce((sum, item) => sum + item.rules_count, 0),
      enabled: items.reduce((sum, item) => sum + item.enabled_rules_count, 0),
    };
  });
  const { data: templateStats, loading: loadingTemplates } = useAsync(async () => {
    const { items } = await getPromptTemplates();
    return { total: items.length, active: items.filter(item => item.is_active).length };
  });

  const recentProjects = (Array.isArray(projects) ? [...projects] : [])
    .sort((a, b) =>
      (Number(b.issue_count) || 0) - (Number(a.issue_count) || 0)
      || Date.parse(b.created_at) - Date.parse(a.created_at)
    )
    .slice(0, 6);
  const recentTasks = activity?.recentTasks ?? [];
  const qualityTrendData = activity?.qualityTrendData ?? [];
  const severityTotals = activity?.severityTotals ?? { critical: 0, high: 0, medium: 0, low: 0 };
  const totalSeverityFindings = severityLevels.reduce((sum, level) => sum + severityTotals[level.key], 0);
  const severityData: IssueSlice[] = severityLevels.flatMap(level => {
    const value = severityTotals[level.key];
    if (value <= 0) return [];
    return [{
      name: translate(level.name),
      value,
      color: level.color,
      percentage: Math.round(value * 100 / totalSeverityFindings),
    }];
  });
  const verifiedFindings = activity?.verifiedFindings ?? 0;
  const totalFindings = activity?.totalFindings ?? 0;
  const verifiedPercent = totalFindings > 0 ? Math.round(verifiedFindings * 100 / totalFindings) : 0;

  const latestQualityScore = qualityTrendData.length > 0 ? qualityTrendData[qualityTrendData.length - 1].score : null;
  const issueCounts = Object.entries(stats?.issues_by_type ?? {})
    .filter(([, value]) => value > 0)
    .sort(([, a], [, b]) => b - a);
  const topRiskTypes = issueCounts.slice(0, topIssueTypeLimit).map(([type, value], index) => {
    const known = issueTypes[type];
    return {
      type,
      name: translate(known?.name ?? type, { defaultValue: type }),
      value,
      color: known?.color ?? issuePalette[index % issuePalette.length],
      width: issueCounts[0]?.[1] ? Math.max(6, Math.round(value * 100 / issueCounts[0][1])) : 0,
    };
  });

  const pendingStat = loadingStats ? "—" : 0;
  const openIssues = stats ? stats.total_issues - stats.resolved_issues : pendingStat;
  const todayLabel = new Date().toLocaleDateString(uiLocale(), { weekday: "short", month: "long", day: "numeric" });
  const ruleRatio = ruleStats?.total ? Math.round(ruleStats.enabled * 100 / ruleStats.total) : 0;
  const templateRatio = templateStats?.total ? Math.round(templateStats.active * 100 / templateStats.total) : 0;
  const runningTaskCount = loadingActivity ? null : recentTasks.filter(u => activeTaskStatuses.has(u.status)).length;
  const getModeLabel = (task: AgentTask) => (
    task.analysis_mode === "file_scan"
      ? translate("agent:quickScanMode")
      : translate("common:agentAuditMode")
  );

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'completed':
        return <Badge className="cyber-badge-success">{translate("common:complete")}</Badge>;
      case 'running':
      case 'initializing':
      case 'planning':
      case 'indexing':
      case 'analyzing':
      case 'verifying':
      case 'reporting':
        return <Badge className="cyber-badge-info">{translate("common:running")}</Badge>;
      case 'failed':
        return <Badge className="cyber-badge-danger">{translate("common:failed")}</Badge>;
      case 'cancelled':
        return <Badge className="cyber-badge-muted">{translate("common:cancelled")}</Badge>;
      case 'paused':
        return <Badge className="cyber-badge-muted">{translate("common:paused")}</Badge>;
      default:
        return <Badge className="cyber-badge-muted">{translate("common:pending")}</Badge>;
    }
  };

  return (
    <div className="relative min-h-screen bg-background font-mono">
      {/* Grid background */}
      <div className="pointer-events-none absolute inset-0 cyber-grid-subtle" />
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-80"
        style={{ background: "radial-gradient(60% 100% at 50% 0%, hsl(var(--primary) / 0.08), transparent 72%)" }}
      />

      <div className="relative z-10 mx-auto max-w-[1680px] space-y-5 p-4 sm:p-6">
        {/* Page Header */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              <LayoutDashboard className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-xl font-bold uppercase tracking-[0.12em] text-foreground sm:text-2xl">
                {translate("common:dashboard")}
              </h1>
              <p className="mt-0.5 text-xs tracking-wide text-muted-foreground">
                {translate("dashboard:subtitle")}
              </p>
            </div>
          </div>
          <div className="hidden items-center gap-2 rounded-md border border-border/70 bg-[var(--cyber-bg-elevated)] px-3 py-1.5 text-[11px] uppercase tracking-wider text-muted-foreground sm:flex">
            <Calendar className="h-3.5 w-3.5" />
            {todayLabel}
          </div>
        </header>

        {/* Stats Cards */}
        <div aria-busy={loadingStats} className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={translate("dashboard:totalProjects")}
            value={stats?.total_projects ?? pendingStat}
            tone="primary"
            icon={<Code className="h-5 w-5" />}
            detail={(
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {translate("common:active")} {stats?.active_projects ?? pendingStat}
              </>
            )}
          />
          <StatCard
            label={translate("common:auditTasks")}
            value={stats?.total_tasks ?? pendingStat}
            tone="success"
            icon={<Activity className="h-5 w-5" />}
            detail={(
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                {translate("common:running")} {runningTaskCount ?? pendingStat}
                <span className="text-muted-foreground/60">·</span>
                {translate("common:completed")} {stats?.completed_tasks ?? pendingStat}
              </>
            )}
          />
          <StatCard
            label={translate("dashboard:openRisks")}
            value={openIssues}
            tone="warning"
            icon={<AlertTriangle className="h-5 w-5" />}
            detail={(
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                {translate("dashboard:resolved")} {stats?.resolved_issues ?? pendingStat} / {stats?.total_issues ?? pendingStat}
              </>
            )}
          />
          <StatCard
            label={translate("common:averageQualityScore")}
            value={stats?.avg_quality_score?.toFixed(1) ?? (loadingStats ? "—" : "0.0")}
            tone="accent"
            mutedDetail={!stats?.avg_quality_score}
            icon={<Target className="h-5 w-5" />}
            detail={stats?.avg_quality_score ? (
              <>
                <TrendingUp className="h-3.5 w-3.5" />
                {translate("dashboard:continuousImprovement")}
              </>
            ) : (
              translate(loadingStats ? "common:uiLoading" : "dashboard:noDataYet")
            )}
          />
        </div>

        {/* Trend + Risk Severity */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Quality Trend */}
          <section className="cyber-card flex flex-col p-5 xl:col-span-8">
            <PanelHeader
              icon={<TrendingUp className="h-4 w-4" />}
              title={translate("dashboard:codeQualityTrend")}
              tone="primary"
              action={latestQualityScore !== null ? (
                <Badge variant="outline" className="border-primary/30 bg-primary/10 font-mono text-[10px] text-primary">
                  {translate("dashboard:latest")} {latestQualityScore.toFixed(1)}
                </Badge>
              ) : undefined}
            />
            <div className="flex-1">
              {qualityTrendData.length > 0 ? (
                <ResponsiveContainer width="100%" height={250}>
                  <ComposedChart
                    margin={{ top: 12, right: 16, left: -12, bottom: 4 }}
                    data={qualityTrendData}
                  >
                    <defs>
                      <linearGradient id={qualityTrendFillId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.24} />
                        <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--cyber-border)" vertical={false} />
                    <XAxis
                      dataKey="axisLabel"
                      interval="preserveStartEnd"
                      padding={{ left: 10, right: 14 }}
                      stroke="var(--cyber-text-muted)"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      tick={{ fontFamily: 'monospace' }}
                    />
                    <YAxis
                      stroke="var(--cyber-text-muted)"
                      fontSize={11}
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                      tickLine={false}
                      axisLine={false}
                      width={40}
                      tick={{ fontFamily: 'monospace' }}
                    />
                    <Tooltip
                      content={<QualityTrendTooltip />}
                      cursor={{ stroke: "var(--cyber-border)", strokeDasharray: "3 3" }}
                    />
                    <Area type="monotone" dataKey="score" stroke="none" fill={`url(#${qualityTrendFillId})`} activeDot={false} isAnimationActive={false} />
                    <Line
                      type="monotone"
                      dataKey="score"
                      stroke="hsl(var(--primary))"
                      strokeWidth={2.5}
                      dot={{ fill: 'hsl(var(--primary))', stroke: 'var(--cyber-bg)', strokeWidth: 2, r: 3.5 }}
                      activeDot={{ r: 5, fill: 'hsl(var(--primary))', stroke: 'var(--cyber-bg)', strokeWidth: 2 }}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <PanelEmpty
                  icon={<TrendingUp className="h-5 w-5" />}
                  minHeight="min-h-[250px]"
                  description={translate(loadingActivity ? "common:uiLoading" : "dashboard:noQualityTrendDataYet")}
                />
              )}
            </div>
          </section>

          {/* Risk Severity Distribution */}
          <section className="cyber-card flex flex-col p-5 xl:col-span-4">
            <PanelHeader
              icon={<Shield className="h-4 w-4" />}
              title={translate("dashboard:severityDistribution")}
              tone="violet"
            />
            <div className="flex-1">
              {severityData.length > 0 ? (
                <div className="flex h-full flex-col">
                  <div className="relative mx-auto w-full max-w-[220px]">
                    <ResponsiveContainer width="100%" height={170}>
                      <PieChart>
                        <Pie
                          data={severityData}
                          dataKey="value"
                          innerRadius={44}
                          outerRadius={72}
                          paddingAngle={severityData.length > 1 ? 2 : 0}
                          stroke={severityData.length > 1 ? "var(--cyber-bg)" : "none"}
                          strokeWidth={severityData.length > 1 ? 2 : 0}
                          label={false}
                          labelLine={false}
                          isAnimationActive={false}
                        >
                          {severityData.map(entry => <Cell key={entry.name} fill={entry.color} />)}
                        </Pie>
                        <Tooltip content={<DistributionTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-xl font-bold leading-none text-foreground tabular-nums">
                        {totalSeverityFindings.toLocaleString(uiLocale())}
                      </span>
                      <span className="mt-1 max-w-[4.5rem] text-center text-[10px] uppercase leading-tight tracking-wider text-muted-foreground">
                        {translate("common:issuesFound")}
                      </span>
                    </div>
                  </div>
                  <ul
                    aria-label={translate("dashboard:severityDistribution")}
                    className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs"
                  >
                    {severityData.map(entry => (
                      <li key={entry.name} className="flex items-center gap-1.5 rounded px-1.5 py-1">
                        <IssueDistributionEntry {...entry} compact />
                      </li>
                    ))}
                  </ul>
                  {totalFindings > 0 && (
                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-3 text-[11px]">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                        {translate("dashboard:verifiedFindings")}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="h-1 w-14 overflow-hidden rounded-full bg-border/60">
                          <span
                            className="block h-full rounded-full bg-emerald-500"
                            style={{ width: `${verifiedPercent}%` }}
                          />
                        </span>
                        <span className="font-semibold text-foreground tabular-nums">
                          {verifiedFindings}/{totalFindings}
                        </span>
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <PanelEmpty
                  icon={<Shield className="h-5 w-5" />}
                  minHeight="min-h-[250px]"
                  description={translate(loadingActivity ? "common:uiLoading" : "dashboard:noIssueDistributionDataYet")}
                />
              )}
            </div>
          </section>
        </div>

        {/* Projects + Sidebar */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Project Risk Overview */}
          <section className="cyber-card p-5 xl:col-span-8">
            <PanelHeader
              icon={<FolderKanban className="h-4 w-4" />}
              title={translate("dashboard:projectRiskOverview")}
              tone="primary"
              action={(
                <Link to="/projects">
                  <Button variant="ghost" size="sm" className="-mr-2 h-8 px-2 text-xs text-muted-foreground hover:text-foreground">
                    {translate("dashboard:viewAll")} <ArrowUpRight className="ml-1 h-3 w-3" />
                  </Button>
                </Link>
              )}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {recentProjects.length > 0 ? (
                recentProjects.map((project) => {
                  const projectIssues = Number(project.issue_count) || 0;
                  const projectTasks = Number(project.task_count) || 0;
                  const projectQuality = Number(project.avg_quality_score) || 0;
                  return (
                    <Link
                      key={project.id}
                      to={`/projects/${project.id}`}
                      className="group relative flex flex-col rounded-lg border border-border/70 bg-[var(--cyber-bg-elevated)] p-4 transition-all hover:border-primary/50 hover:bg-[var(--cyber-hover-bg)] hover:shadow-sm"
                    >
                      <div className="flex items-start gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border/60 bg-background text-primary">
                          <Code className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <h4
                              className="min-w-0 flex-1 break-words text-sm font-semibold leading-snug text-foreground transition-colors group-hover:text-primary line-clamp-2"
                              title={project.name}
                            >
                              {project.name}
                            </h4>
                            <Badge className={`shrink-0 px-2 py-0.5 text-[10px] ${project.is_active ? 'cyber-badge-success' : 'cyber-badge-muted'}`}>
                              {project.is_active ? translate("common:activeStatus") : translate("common:pausedStatus")}
                            </Badge>
                          </div>
                          <p className="mt-1.5 text-xs text-muted-foreground line-clamp-1">
                            {project.description || translate("dashboard:noDescription")}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/50 pt-2.5 text-[11px] text-muted-foreground">
                        <span
                          className={`flex items-center gap-1 font-medium ${projectIssues > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}
                          title={translate("common:issuesFound")}
                        >
                          {translate("common:issues")} {projectIssues}
                        </span>
                        <span className="flex items-center gap-1" title={translate("common:auditTasks")}>
                          {translate("dashboard:metricTasks")} {projectTasks}
                        </span>
                        <span className="flex items-center gap-1" title={translate("common:qualityScore")}>
                          {translate("dashboard:metricQuality")} {projectQuality > 0 ? projectQuality.toFixed(1) : "—"}
                        </span>
                        <span className="ml-auto flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {new Date(project.created_at).toLocaleDateString(uiLocale())}
                        </span>
                      </div>
                    </Link>
                  );
                })
              ) : (
                <div className="col-span-full flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/70 bg-muted/20 px-4 py-8 text-center">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground">
                    <Code className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {translate(loadingProjects ? "common:uiLoading" : "common:noProjectsYet")}
                    </p>
                    {!loadingProjects && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {translate("dashboard:createYourFirstProjectToStartAuditing")}
                      </p>
                    )}
                  </div>
                  {!loadingProjects && (
                    <Link to="/projects">
                      <Button size="sm" className="cyber-btn-primary h-8 px-3 text-xs">
                        {translate("dashboard:createProject")}
                      </Button>
                    </Link>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Right Sidebar Top: Quick Actions + System Readiness */}
          <div className="space-y-4 xl:col-span-4">
            <section className="cyber-card p-5">
              <PanelHeader
                icon={<Zap className="h-4 w-4" />}
                title={translate("dashboard:quickActions")}
                tone="primary"
              />
              <div className="space-y-2">
                <Link
                  to="/agent-audit"
                  className="group flex items-center gap-3 rounded-lg border border-primary/50 bg-gradient-to-r from-[#ff6a2c] to-[#e55a1c] p-3 text-white shadow-[0_0_18px_rgba(255,107,44,0.18)] transition-all hover:brightness-110"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white/15">
                    <Bot className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-bold uppercase tracking-wider">
                    {translate("common:agentAuditHeading")}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
                </Link>
                <Link
                  to="/instant-analysis"
                  className="group flex items-center gap-3 rounded-lg border border-border/70 bg-[var(--cyber-bg-elevated)] p-3 transition-all hover:border-sky-500/50 hover:bg-[var(--cyber-hover-bg)]"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400">
                    <Zap className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-wider text-foreground group-hover:text-sky-700 dark:group-hover:text-sky-400">
                    {translate("dashboard:instantCodeAnalysis")}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-sky-600" />
                </Link>
                <Link
                  to="/projects"
                  className="group flex items-center gap-3 rounded-lg border border-border/70 bg-[var(--cyber-bg-elevated)] p-3 transition-all hover:border-emerald-500/50 hover:bg-[var(--cyber-hover-bg)]"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                    <GitBranch className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-wider text-foreground group-hover:text-emerald-700 dark:group-hover:text-emerald-400">
                    {translate("dashboard:createProject")}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-600" />
                </Link>
              </div>
            </section>

            {/* System Readiness */}
            <section className="cyber-card p-5">
              <PanelHeader
                icon={<Cpu className="h-4 w-4" />}
                title={translate("dashboard:systemStatus")}
                tone="success"
              />
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Shield className="h-3.5 w-3.5" />
                    {translate("common:auditRules")}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="h-1 w-14 overflow-hidden rounded-full bg-border/60">
                      <span
                        className="block h-full rounded-full bg-violet-500"
                        style={{ width: `${ruleRatio}%` }}
                      />
                    </span>
                    <span className="text-sm font-bold text-violet-600 tabular-nums dark:text-violet-400">
                      {loadingRules ? "—" : `${ruleStats?.enabled ?? 0}/${ruleStats?.total ?? 0}`}
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <MessageSquare className="h-3.5 w-3.5" />
                    {translate("common:promptTemplate")}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="h-1 w-14 overflow-hidden rounded-full bg-border/60">
                      <span
                        className="block h-full rounded-full bg-emerald-500"
                        style={{ width: `${templateRatio}%` }}
                      />
                    </span>
                    <span className="text-sm font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                      {loadingTemplates ? "—" : `${templateStats?.active ?? 0}/${templateStats?.total ?? 0}`}
                    </span>
                  </span>
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* Recent Tasks + Top Risk Types */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Recent Tasks */}
          <section className="cyber-card p-5 xl:col-span-8">
            <PanelHeader
              icon={<Clock className="h-4 w-4" />}
              title={translate("dashboard:recentTasks")}
              tone="success"
              action={(
                <Link to="/agent-audit/tasks">
                  <Button variant="ghost" size="sm" className="-mr-2 h-8 px-2 text-xs text-muted-foreground hover:text-foreground">
                    {translate("dashboard:viewAll")} <ArrowUpRight className="ml-1 h-3 w-3" />
                  </Button>
                </Link>
              )}
            />
            <div className="space-y-2">
              {recentTasks.length > 0 ? (
                recentTasks.slice(0, 4).map((task) => {
                  const taskLink = `/agent-audit/${task.id}`;
                  const taskName = task.name || task.project_name || translate("common:unknownProject");
                  const rawScore = Number(task.quality_score) || 0;
                  const score = rawScore.toFixed(1);
                  const scorePercent = Math.max(0, Math.min(100, rawScore));
                  const isRunning = activeTaskStatuses.has(task.status);
                  const isCompleted = task.status === 'completed';
                  const criticalCount = Number(task.critical_count) || 0;
                  const highCount = Number(task.high_count) || 0;
                  const findingsCount = Number(task.findings_count) || 0;

                  return (
                    <Link
                      key={task.id}
                      to={taskLink}
                      className="group flex items-center gap-3 rounded-lg border border-border/60 bg-[var(--cyber-bg-elevated)] px-3 py-2.5 transition-all hover:border-primary/40 hover:bg-[var(--cyber-hover-bg)]"
                    >
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                        isCompleted ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' :
                        isRunning ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400' :
                        'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      }`}>
                        {task.analysis_mode === "file_scan" ? <Zap className="h-4 w-4" /> :
                         task.analysis_mode === "agent_audit" ? <Bot className="h-4 w-4" /> :
                         isCompleted ? <Activity className="h-4 w-4" /> :
                         isRunning ? <Clock className="h-4 w-4" /> :
                         <AlertTriangle className="h-4 w-4" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <p className="truncate text-sm font-medium text-foreground transition-colors group-hover:text-primary" title={taskName}>
                            {taskName}
                          </p>
                          <span className="shrink-0 rounded border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-600 dark:text-violet-400">
                            {getModeLabel(task)}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          <span className="shrink-0">
                            {translate("dashboard:qualityScore")}{" "}
                            <span className="font-semibold text-foreground tabular-nums">{score}</span>
                          </span>
                          <span className="h-1 min-w-[2rem] max-w-[6rem] flex-1 overflow-hidden rounded-full bg-border/60">
                            <span
                              className="block h-full rounded-full bg-primary transition-all"
                              style={{ width: `${scorePercent}%` }}
                            />
                          </span>
                          {findingsCount > 0 ? (
                            <span className="ml-auto flex shrink-0 items-center gap-1">
                              {criticalCount > 0 && (
                                <span className="rounded border border-red-500/25 bg-red-500/10 px-1 py-0.5 text-[10px] font-medium text-red-700 dark:text-red-400">
                                  {translate("dashboard:severityCritical")} {criticalCount}
                                </span>
                              )}
                              {highCount > 0 && (
                                <span className="rounded border border-orange-500/25 bg-orange-500/10 px-1 py-0.5 text-[10px] font-medium text-orange-700 dark:text-orange-400">
                                  {translate("dashboard:severityHigh")} {highCount}
                                </span>
                              )}
                              {criticalCount === 0 && highCount === 0 && (
                                <span className="text-[10px]">{translate("common:issues")} {findingsCount}</span>
                              )}
                            </span>
                          ) : (
                            <span className="ml-auto shrink-0 text-[10px] text-muted-foreground/80">
                              {translate("dashboard:noFindings")}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0">{getStatusBadge(task.status)}</div>
                    </Link>
                  );
                })
              ) : (
                <PanelEmpty
                  icon={<Activity className="h-5 w-5" />}
                  minHeight="min-h-[200px]"
                  description={translate(loadingActivity ? "common:uiLoading" : "dashboard:noTasksYet")}
                />
              )}
            </div>
          </section>

          {/* Top Risk Types */}
          <section className="cyber-card flex flex-col p-5 xl:col-span-4">
            <PanelHeader
              icon={<AlertTriangle className="h-4 w-4" />}
              title={translate("dashboard:topRiskTypes")}
              tone="warning"
              action={topRiskTypes.length > 0 ? (
                <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 font-mono text-[10px] text-amber-700 dark:text-amber-400">
                  TOP {topIssueTypeLimit}
                </Badge>
              ) : undefined}
            />
            {topRiskTypes.length > 0 ? (
              <div className="flex flex-1 flex-col">
                <ul aria-label={translate("dashboard:topRiskTypes")} className="space-y-3.5">
                  {topRiskTypes.map(entry => (
                    <li key={entry.type} className="min-w-0">
                      <div className="flex items-start justify-between gap-2 text-xs">
                        <span className="min-w-0 flex-1 break-words font-medium leading-snug text-foreground line-clamp-2" title={entry.name}>
                          {entry.name}
                        </span>
                        <span className="shrink-0 font-semibold text-foreground tabular-nums">{entry.value}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border/50">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${entry.width}%`, backgroundColor: entry.color }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
                {issueCounts.length > topIssueTypeLimit && (
                  <p className="mt-auto border-t border-border/60 pt-3 text-[11px] text-muted-foreground">
                    {translate("dashboard:issueTypeCount", { count: issueCounts.length })}
                  </p>
                )}
              </div>
            ) : (
              <PanelEmpty
                icon={<AlertTriangle className="h-5 w-5" />}
                minHeight="min-h-[200px]"
                description={translate(loadingStats ? "common:uiLoading" : "dashboard:noIssueDistributionDataYet")}
              />
            )}
          </section>
        </div>
      </div>
    </div>
  );
}