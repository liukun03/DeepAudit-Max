import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Activity, CalendarDays, Download, FileText, Play, Search, Trash2, UserRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DeleteTaskDialog } from "@/components/audit/DeleteTaskDialog";
import LazyReportExportDialog from "@/pages/AgentAudit/components/LazyReportExportDialog";
import { getAgentFindings, type AgentFinding, type AgentTask } from "@/shared/api/agentTasks";

const activeTaskStatuses = new Set([
  "running", "initializing", "planning", "indexing", "analyzing", "verifying", "reporting",
]);

const severityFields = [
  { key: "critical", labelKey: "common:critical", field: "critical_count", tone: "text-rose-600 dark:text-rose-400" },
  { key: "high", labelKey: "projects:severityHigh", field: "high_count", tone: "text-orange-600 dark:text-orange-400" },
  { key: "medium", labelKey: "projects:severityMedium", field: "medium_count", tone: "text-amber-600 dark:text-amber-400" },
  { key: "low", labelKey: "projects:severityLow", field: "low_count", tone: "text-sky-600 dark:text-sky-400" },
] as const;

type TaskStatusFilter = "all" | "active" | "completed" | "failed" | "cancelled";

function Metric({ label, children, bar, barTone }: {
  label: string;
  children: ReactNode;
  bar?: number | null;
  barTone?: string;
}) {
  return (
    <div className="min-w-0 px-4 py-3 sm:px-5">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <div className="mt-1 font-mono text-lg font-bold leading-6 text-foreground tabular-nums">{children}</div>
      {bar != null && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-border/60">
          <span
            className={`block h-full rounded-full ${barTone ?? "bg-primary"}`}
            style={{ width: `${Math.max(0, Math.min(100, bar))}%` }}
          />
        </div>
      )}
    </div>
  );
}

export function ProjectTasksTab(props: {
  tasks: AgentTask[];
  projectName: string;
  canCreateTask: boolean;
  canDeleteTask: (task: AgentTask) => boolean;
  onCreateTask: () => void;
  onDeleteTask: (task: AgentTask) => Promise<boolean>;
  formatDate: (dateString: string) => string;
  renderStatusBadge: (status: string) => React.ReactNode;
  renderStatusIcon: (status: string) => React.ReactNode;
}) {
  const { t: translate } = useTranslation();
  const {
    tasks,
    projectName,
    canDeleteTask,
    onCreateTask,
    onDeleteTask,
    formatDate,
    renderStatusBadge,
    renderStatusIcon,
  } = props;
  const [deleteTarget, setDeleteTarget] = useState<AgentTask | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const [exportTask, setExportTask] = useState<AgentTask | null>(null);
  const [exportFindings, setExportFindings] = useState<AgentFinding[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TaskStatusFilter>("all");

  useEffect(() => {
    if (!exportTask) return;
    let active = true;
    setExportFindings([]);
    getAgentFindings(exportTask.id, { include_rejected: true })
      .then(rows => {
        if (active) setExportFindings(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (active) setExportFindings([]);
      });
    return () => { active = false; };
  }, [exportTask]);

  const getTaskDisplayName = (task: AgentTask) =>
    task.name || projectName || translate("common:agentAuditTask");

  const getModeLabel = (task: AgentTask) => (
    task.analysis_mode === "file_scan"
      ? translate("agent:quickScanMode")
      : translate("common:agentAuditMode")
  );

  const getCreatorName = (task: AgentTask) => {
    const creator = task.creator;
    return creator?.full_name?.trim() || creator?.username?.trim() || creator?.email?.trim() || "";
  };

  const sortedTasks = useMemo(
    () => [...tasks].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    [tasks]
  );
  const numberedTasks = useMemo(
    () => sortedTasks.map((task, index) => ({ task, number: index + 1 })),
    [sortedTasks]
  );
  const statusCounts = useMemo(() => ({
    all: sortedTasks.length,
    active: sortedTasks.filter(task => activeTaskStatuses.has(task.status)).length,
    completed: sortedTasks.filter(task => task.status === "completed").length,
    failed: sortedTasks.filter(task => task.status === "failed").length,
    cancelled: sortedTasks.filter(task => task.status === "cancelled").length,
  }), [sortedTasks]);
  const statusFilters: { key: TaskStatusFilter; labelKey: string; count: number }[] = [
    { key: "all", labelKey: "agent:allTasks", count: statusCounts.all },
    { key: "active", labelKey: "common:running", count: statusCounts.active },
    { key: "completed", labelKey: "common:completed", count: statusCounts.completed },
    { key: "failed", labelKey: "common:failed", count: statusCounts.failed },
    ...(statusCounts.cancelled > 0 ? [{ key: "cancelled" as const, labelKey: "common:cancelled", count: statusCounts.cancelled }] : []),
  ];
  const normalizedQuery = query.trim().toLowerCase();
  const filteredTasks = numberedTasks.filter(({ task }) => {
    if (statusFilter === "active" && !activeTaskStatuses.has(task.status)) return false;
    if (statusFilter === "completed" && task.status !== "completed") return false;
    if (statusFilter === "failed" && task.status !== "failed") return false;
    if (statusFilter === "cancelled" && task.status !== "cancelled") return false;
    if (!normalizedQuery) return true;
    return [task.name || "", task.id, getCreatorName(task)].some(value => value.toLowerCase().includes(normalizedQuery));
  });
  const hasFilters = query.trim().length > 0 || statusFilter !== "all";
  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingTask) return;
    setDeletingTask(true);
    try {
      if (await onDeleteTask(deleteTarget)) {
        setDeleteTarget(null);
      }
    } finally {
      setDeletingTask(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="section-header mb-0 min-w-0 pb-0 border-0">
          <FileText className="w-5 h-5 shrink-0 text-primary" />
          <h3 className="section-title">{translate("projects:agentAuditTasks")}</h3>
          {tasks.length > 0 && (
            <span className="rounded-sm border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-muted-foreground">
              {tasks.length}
            </span>
          )}
        </div>
        {props.canCreateTask && (
          <Button onClick={onCreateTask} className="cyber-btn-primary w-full sm:w-auto">
            <Play className="w-4 h-4 mr-2" />
            {translate("common:newTask")}
          </Button>
        )}
      </div>

      {tasks.length > 0 && (
        <div className="cyber-card min-w-0 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={translate("projects:searchTasks")}
                placeholder={translate("projects:searchTasks")}
                className="h-8 w-full rounded-md border border-border/70 bg-[var(--cyber-bg-elevated)] pl-8 pr-3 font-mono text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {statusFilters.map(filter => {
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
                    {translate(filter.labelKey)}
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
        </div>
      )}

      {tasks.length > 0 ? (
        filteredTasks.length > 0 ? (
          <div className="space-y-4">
            {filteredTasks.map(({ task, number }) => {
            const issueCount = Number(task.findings_count) || 0;
            const totalFiles = Number(task.total_files) || 0;
            const analyzedFiles = Number(task.analyzed_files) || 0;
            const verifiedCount = Number(task.verified_count) || 0;
            const qualityScore = typeof task.quality_score === "number" ? task.quality_score : 0;
            const isActive = activeTaskStatuses.has(task.status);
            const scoreAvailable = task.status === "completed" && qualityScore > 0;
            const progress = Math.max(0, Math.min(100, Math.round(Number(task.progress_percentage) || 0)));
            const creatorName = getCreatorName(task);
            const analyzedPercent = totalFiles > 0 ? Math.round((analyzedFiles / totalFiles) * 100) : null;

            return (
              <div key={task.id} className="cyber-card min-w-0">
                <div className="flex flex-wrap items-start gap-3 p-4 sm:px-5 sm:py-4">
                  <div
                    className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${task.status === "completed"
                      ? "bg-emerald-500/20"
                      : isActive
                        ? "bg-sky-500/20"
                        : task.status === "failed"
                          ? "bg-rose-500/20"
                          : "bg-muted"
                      }`}
                  >
                    {renderStatusIcon(task.status)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="shrink-0 rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-4 text-muted-foreground">#{number}</span>
                      <h4 className="min-w-0 break-words font-bold leading-6 text-foreground">
                        {getTaskDisplayName(task)}
                      </h4>
                      <Badge className={task.analysis_mode === "file_scan" ? "cyber-badge-warning" : "cyber-badge-info"}>
                        {getModeLabel(task)}
                      </Badge>
                      {renderStatusBadge(task.status)}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
                        {translate("projects:createdOn")} {formatDate(task.created_at)}
                      </span>
                      {creatorName && (
                        <span className="inline-flex items-center gap-1">
                          <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                          {translate("agent:createdBy")} {creatorName}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                    <Button
                      variant="outline"
                      size="sm"
                      className="cyber-btn-outline h-8 gap-1.5 px-2.5 text-xs"
                      onClick={() => setExportTask(task)}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      {translate("common:exportReport")}
                    </Button>
                    <Link to={`/agent-audit/${task.id}`}>
                      <Button variant="outline" size="sm" className="cyber-btn-outline h-8 gap-1.5 px-2.5 text-xs">
                        <FileText className="size-3.5" aria-hidden="true" />
                        {translate("common:viewDetails")}
                      </Button>
                    </Link>
                    {canDeleteTask(task) && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="cyber-btn-outline h-8 gap-1.5 border-rose-500/50 px-2.5 text-xs text-rose-700 hover:bg-rose-500/10 dark:text-rose-400"
                        onClick={() => setDeleteTarget(task)}
                        disabled={deletingTask}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        {translate("audit:deleteTask")}
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 border-t border-border bg-[var(--cyber-bg-elevated)]/60 sm:grid-cols-4 sm:divide-x sm:divide-border">
                  <Metric label={translate("agent:filesAnalyzed")} bar={analyzedPercent} barTone="bg-sky-500">
                    {analyzedFiles}
                    <span className="ml-1 text-xs font-medium text-muted-foreground">/ {totalFiles}</span>
                  </Metric>
                  <Metric label={translate("agent:findings")}>
                    {issueCount}
                    <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] font-medium leading-none">
                      {issueCount > 0 ? severityFields.map(({ key, labelKey, field, tone }) => {
                        const count = Number(task[field]) || 0;
                        return count > 0 ? (
                          <span key={key} className={tone}>
                            {translate(labelKey)} {count}
                          </span>
                        ) : null;
                      }) : (
                        <span className="text-muted-foreground">{translate("dashboard:noFindings")}</span>
                      )}
                    </div>
                  </Metric>
                  <Metric label={translate("common:verified")}>
                    {verifiedCount}
                  </Metric>
                  {isActive ? (
                    <Metric label={translate("agent:taskProgress")} bar={progress} barTone="bg-sky-500">
                      {progress}%
                    </Metric>
                  ) : (
                    <Metric
                      label={translate("common:qualityScore")}
                      bar={scoreAvailable ? qualityScore : null}
                    >
                      {scoreAvailable ? (
                        <>
                          {qualityScore.toFixed(1)}
                          <span className="ml-1 text-xs font-medium text-muted-foreground">/ 100</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </Metric>
                  )}
                </div>
              </div>
            );
            })}
          </div>
        ) : (
          <div className="flex min-h-[200px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/70 bg-muted/20 px-4 py-8 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground">
              <Search className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold text-foreground">{translate("projects:noTasksMatchFilters")}</p>
            <Button variant="outline" size="sm" className="cyber-btn-outline h-8 px-3 text-xs" onClick={clearFilters}>
              {translate("agent:clearFilters")}
            </Button>
          </div>
        )
      ) : (
        <div className="cyber-card p-6 text-center sm:p-12">
          <Activity className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-bold text-foreground mb-2 uppercase">{translate("common:noAuditTasksYet")}</h3>
          {props.canCreateTask && (<>
            <p className="text-sm text-muted-foreground mb-6 font-mono">{translate("common:createATaskToStartAnalyzingCodeQuality")}</p>
            <Button onClick={onCreateTask} className="cyber-btn-primary">
              <Play className="w-4 h-4 mr-2" />
              {translate("common:createTask")}
            </Button>
          </>)}
        </div>
      )}

      <DeleteTaskDialog
        open={deleteTarget !== null}
        taskName={deleteTarget ? getTaskDisplayName(deleteTarget) : ""}
        deleting={deletingTask}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
      {exportTask && (
        <LazyReportExportDialog
          open={Boolean(exportTask)}
          onOpenChange={(open) => {
            if (!open) setExportTask(null);
          }}
          task={exportTask}
          findings={exportFindings}
        />
      )}
    </>
  );
}