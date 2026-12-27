/**
 * Agent Audit Task List
 * Full history of Agent audit tasks, linked from the dashboard and splash screen.
 */

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { uiLocale } from "@/i18n";
import { useAsync } from "@/shared/hooks/useAsync";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import CreateTaskDialog from "@/components/audit/CreateTaskDialog";
import { getAgentTasks, type AgentTask } from "@/shared/api/agentTasks";
import {
  Activity, AlertTriangle, Bot, ChevronRight, Clock, FolderKanban,
  ListChecks, Plus, Search, Zap,
} from "lucide-react";

const activeTaskStatuses = new Set([
  "running", "initializing", "planning", "indexing", "analyzing", "verifying", "reporting",
]);

type StatusFilter = "all" | "active" | "completed" | "failed";

const listGridClass = "grid grid-cols-2 gap-x-3 gap-y-2 xl:grid-cols-[minmax(0,1fr)_8rem_4.5rem_7rem_7rem_5.5rem_1rem] xl:items-center";

async function loadTasks() {
  const tasks = await getAgentTasks({ limit: 100 }).catch(() => []);
  return (Array.isArray(tasks) ? [...tasks] : [])
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export default function AgentTasks() {
  const { t: translate } = useTranslation();
  const { data, loading, refetch } = useAsync(loadTasks);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const tasks = data ?? [];

  const counts = useMemo(() => ({
    all: tasks.length,
    active: tasks.filter(task => activeTaskStatuses.has(task.status)).length,
    completed: tasks.filter(task => task.status === "completed").length,
    failed: tasks.filter(task => task.status === "failed").length,
  }), [tasks]);

  const filters: { key: StatusFilter; label: string; count: number }[] = [
    { key: "all", label: translate("agent:allTasks"), count: counts.all },
    { key: "active", label: translate("common:running"), count: counts.active },
    { key: "completed", label: translate("common:completed"), count: counts.completed },
    { key: "failed", label: translate("common:failed"), count: counts.failed },
  ];

  const normalizedQuery = query.trim().toLowerCase();
  const filteredTasks = tasks.filter(task => {
    if (statusFilter === "active" && !activeTaskStatuses.has(task.status)) return false;
    if (statusFilter === "completed" && task.status !== "completed") return false;
    if (statusFilter === "failed" && task.status !== "failed") return false;
    if (!normalizedQuery) return true;
    const creator = task.creator;
    return (task.name || "").toLowerCase().includes(normalizedQuery)
      || (task.project_name || "").toLowerCase().includes(normalizedQuery)
      || (creator?.full_name || "").toLowerCase().includes(normalizedQuery)
      || (creator?.username || "").toLowerCase().includes(normalizedQuery);
  });

  const hasFilters = statusFilter !== "all" || normalizedQuery.length > 0;
  const clearFilters = () => { setStatusFilter("all"); setQuery(""); };
  const getModeLabel = (task: AgentTask) => (
    task.analysis_mode === "file_scan"
      ? translate("agent:quickScanMode")
      : translate("common:agentAuditMode")
  );
  const getStatusBadge = (status: string) => {
    switch (status) {
      case "completed":
        return <Badge className="cyber-badge-success">{translate("common:complete")}</Badge>;
      case "running":
      case "initializing":
      case "planning":
      case "indexing":
      case "analyzing":
      case "verifying":
      case "reporting":
        return <Badge className="cyber-badge-info">{translate("common:running")}</Badge>;
      case "failed":
        return <Badge className="cyber-badge-danger">{translate("common:failed")}</Badge>;
      case "cancelled":
        return <Badge className="cyber-badge-muted">{translate("common:cancelled")}</Badge>;
      case "paused":
        return <Badge className="cyber-badge-muted">{translate("common:paused")}</Badge>;
      default:
        return <Badge className="cyber-badge-muted">{translate("common:pending")}</Badge>;
    }
  };
  const formatDateParts = (value?: string | null) => {
    if (!value || Number.isNaN(Date.parse(value))) return { date: "—", time: "" };
    return {
      date: new Date(value).toLocaleDateString(uiLocale(), { year: "numeric", month: "2-digit", day: "2-digit" }),
      time: new Date(value).toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit", hour12: false }),
    };
  };

  return (
    <div className="relative min-h-screen bg-background font-mono">
      <div className="pointer-events-none absolute inset-0 cyber-grid-subtle" />
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-80"
        style={{ background: "radial-gradient(60% 100% at 50% 0%, hsl(var(--primary) / 0.08), transparent 72%)" }}
      />

      <div className="relative z-10 mx-auto max-w-[1680px] space-y-5 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              <ListChecks className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-xl font-bold uppercase tracking-[0.12em] text-foreground sm:text-2xl">
                {translate("agent:taskList")}
              </h1>
              <p className="mt-0.5 text-xs tracking-wide text-muted-foreground">
                {translate("agent:taskListSubtitle")}
              </p>
            </div>
          </div>
          <Button className="cyber-btn-primary h-9 gap-2 px-3 text-xs" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" />
            {translate("common:newTask")}
          </Button>
        </header>

        <section className="cyber-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={translate("agent:searchTasksPlaceholder")}
                placeholder={translate("agent:searchTasksPlaceholder")}
                className="h-8 w-full rounded-md border border-border/70 bg-[var(--cyber-bg-elevated)] pl-8 pr-3 font-mono text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {filters.map(filter => {
                const active = statusFilter === filter.key;
                return (
                  <button
                    key={filter.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(filter.key)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] transition-colors ${
                      active
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border/70 bg-[var(--cyber-bg-elevated)] text-muted-foreground hover:bg-[var(--cyber-hover-bg)] hover:text-foreground"
                    }`}
                  >
                    {filter.label}
                    <span className="rounded bg-background/70 px-1 tabular-nums">{filter.count}</span>
                  </button>
                );
              })}
            </div>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="ml-auto text-[11px] text-muted-foreground underline-offset-2 transition-colors hover:text-primary hover:underline"
              >
                {translate("agent:clearFilters")}
              </button>
            )}
          </div>
        </section>

        {loading ? (
          <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/70 bg-muted/20 text-center">
            <span className="loading-spinner" />
            <p className="text-sm text-muted-foreground">{translate("common:uiLoading")}</p>
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/70 bg-muted/20 px-4 py-10 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground">
              <ListChecks className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-semibold text-foreground">{translate("common:noAuditTasksYet")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{translate("common:createATaskToStartAnalyzingCodeQuality")}</p>
            </div>
            <Button className="cyber-btn-primary h-8 gap-1.5 px-3 text-xs" onClick={() => setCreating(true)}>
              <Plus className="h-3.5 w-3.5" />
              {translate("common:newTask")}
            </Button>
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/70 bg-muted/20 px-4 py-8 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground">
              <Search className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-semibold text-foreground">{translate("agent:noMatchingTasks")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{translate("dashboard:tryChangingYourSearch")}</p>
            </div>
            <Button variant="outline" size="sm" className="cyber-btn-outline h-8 px-3 text-xs" onClick={clearFilters}>
              {translate("agent:clearFilters")}
            </Button>
          </div>
        ) : (
          <section className="cyber-card p-4 sm:p-5">
            <div className={`${listGridClass} hidden border-b border-border/60 px-4 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground xl:grid`}>
              <span>{translate("agent:taskName")}</span>
              <span>{translate("agent:createdBy")}</span>
              <span>{translate("agent:taskStatus")}</span>
              <span>{translate("agent:taskResult")}</span>
              <span>{translate("agent:findingsColumn")}</span>
              <span>{translate("agent:createdAt")}</span>
              <span aria-hidden="true" />
            </div>
            <div className="space-y-2 pt-2">
              {filteredTasks.map(task => {
                const taskName = task.name || task.project_name || translate("common:agentAuditTask");
                const projectName = task.project_name || translate("common:unknownProject");
                const isCompleted = task.status === "completed";
                const isRunning = activeTaskStatuses.has(task.status);
                const rawScore = Number(task.quality_score) || 0;
                const score = rawScore.toFixed(1);
                const scorePercent = Math.max(0, Math.min(100, rawScore));
                const progress = Math.max(0, Math.min(100, Math.round(Number(task.progress_percentage) || 0)));
                const criticalCount = Number(task.critical_count) || 0;
                const highCount = Number(task.high_count) || 0;
                const findingsCount = Number(task.findings_count) || 0;
                const creator = task.creator;
                const creatorName = creator?.full_name?.trim() || creator?.username?.trim()
                  || creator?.email?.trim() || translate("agent:unknownUser");
                const creatorSub = creator?.full_name?.trim() && creator?.username?.trim()
                  ? `@${creator.username.trim()}`
                  : (creator?.email && creator.email !== creatorName ? creator.email : null);
                const creatorTitle = [creator?.full_name, creator?.username, creator?.email]
                  .map(part => part?.trim()).filter(Boolean).join(" · ") || creatorName;
                const created = formatDateParts(task.created_at);

                return (
                  <Link
                    key={task.id}
                    to={`/agent-audit/${task.id}`}
                    className={`${listGridClass} group rounded-lg border border-border/60 bg-[var(--cyber-bg-elevated)] px-4 py-3 transition-all hover:border-primary/40 hover:bg-[var(--cyber-hover-bg)]`}
                  >
                    <div className="col-span-2 flex min-w-0 items-center gap-3 xl:col-span-1">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                        isCompleted ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                          : isRunning ? "bg-sky-500/15 text-sky-700 dark:text-sky-400"
                            : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                      }`}>
                        {task.analysis_mode === "file_scan" ? <Zap className="h-4 w-4" />
                          : task.analysis_mode === "agent_audit" ? <Bot className="h-4 w-4" />
                            : isCompleted ? <Activity className="h-4 w-4" />
                              : isRunning ? <Clock className="h-4 w-4" />
                                : <AlertTriangle className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <h2 className="truncate text-sm font-semibold text-foreground transition-colors group-hover:text-primary" title={taskName}>
                            {taskName}
                          </h2>
                          <span className="shrink-0 rounded border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-600 dark:text-violet-400">
                            {getModeLabel(task)}
                          </span>
                        </div>
                        <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-muted-foreground" title={projectName}>
                          <FolderKanban className="h-3 w-3 shrink-0" />
                          <span className="truncate">{projectName}</span>
                        </p>
                      </div>
                    </div>

                    <div className="min-w-0" title={creatorTitle}>
                      <p className="truncate text-xs font-medium text-foreground">{creatorName}</p>
                      {creatorSub && <p className="truncate text-[10px] text-muted-foreground">{creatorSub}</p>}
                    </div>

                    <div className="justify-self-end xl:justify-self-start">{getStatusBadge(task.status)}</div>

                    <div className="min-w-0">
                      {isRunning ? (
                        <>
                          <div className="flex items-baseline justify-between gap-1 text-[10px] text-muted-foreground">
                            <span>{translate("agent:taskProgress")}</span>
                            <span className="font-semibold text-foreground tabular-nums">{progress}%</span>
                          </div>
                          <div className="mt-1 h-1 overflow-hidden rounded-full bg-border/60">
                            <span className="block h-full rounded-full bg-sky-500 transition-all" style={{ width: `${progress}%` }} />
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex items-baseline justify-between gap-1 text-[10px] text-muted-foreground">
                            <span>{translate("dashboard:qualityScore")}</span>
                            <span className="font-semibold text-foreground tabular-nums">{score}</span>
                          </div>
                          <div className="mt-1 h-1 overflow-hidden rounded-full bg-border/60">
                            <span className="block h-full rounded-full bg-primary transition-all" style={{ width: `${scorePercent}%` }} />
                          </div>
                        </>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-wrap items-center gap-1">
                      {findingsCount > 0 ? (
                        <>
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
                            <span className="text-[10px] text-muted-foreground">
                              {translate("common:issues")} {findingsCount}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-[10px] text-muted-foreground/80">{translate("dashboard:noFindings")}</span>
                      )}
                    </div>

                    <time dateTime={task.created_at} className="text-[11px] leading-tight text-muted-foreground">
                      <span className="block">{created.date}</span>
                      {created.time && <span className="block text-[10px] text-muted-foreground/80">{created.time}</span>}
                    </time>

                    <ChevronRight className="hidden h-4 w-4 justify-self-end text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary xl:block" />
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {creating && (
        <CreateTaskDialog
          open={creating}
          onOpenChange={setCreating}
          onTaskCreated={() => { setCreating(false); void refetch(); }}
        />
      )}
    </div>
  );
}