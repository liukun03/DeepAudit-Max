import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { isAxiosError } from "axios";
import { AlertTriangle, CheckCircle, ChevronDown, FileText, Languages, Loader2, Search } from "lucide-react";
import { toast } from "sonner";

import { IssueStatusMenu, issueStatusLabel } from "@/components/audit/IssueStatusMenu";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  getFindingTranslationEnabled,
  translateAgentFinding,
  type AgentTask,
  type FindingTranslation,
} from "@/shared/api/agentTasks";
import type { IssuesSummary, LatestProblem } from "@/shared/types";

const agentStatusOptions = ["fixed", "wont_fix", "false_positive", "new"] as const;

type Severity = LatestProblem["severity"];
type IssueSort = "newest" | "severity" | "file";

const severityOrder: Severity[] = ["critical", "high", "medium", "low"];
const severityRank: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
const severityLabelKeys: Record<Severity, string> = {
  critical: "common:critical",
  high: "projects:severityHigh",
  medium: "projects:severityMedium",
  low: "projects:severityLow",
};

const severityStyles: Record<Severity, { icon: string; badge: string }> = {
  critical: { icon: "bg-rose-500/20 text-rose-600 dark:text-rose-400", badge: "severity-critical" },
  high: { icon: "bg-orange-500/20 text-orange-600 dark:text-orange-400", badge: "severity-high" },
  medium: { icon: "bg-amber-500/20 text-amber-600 dark:text-amber-400", badge: "severity-medium" },
  low: { icon: "bg-sky-500/20 text-sky-600 dark:text-sky-400", badge: "severity-low" },
};

interface TaskRefInfo {
  number: number;
  name: string;
}

function IssueCard({ issue, formatDate, onStatusChange, taskInfo, translationEnabled = false, translation = null, translated = false, translating = false, onToggleTranslation }: {
  issue: LatestProblem;
  formatDate: (dateString: string) => string;
  onStatusChange?: (problem: LatestProblem, newStatus: string) => void;
  taskInfo?: TaskRefInfo;
  translationEnabled?: boolean;
  translation?: FindingTranslation | null;
  translated?: boolean;
  translating?: boolean;
  onToggleTranslation?: () => void;
}) {
  const { t: translate } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const description = issue.description?.trim() ?? "";
  const displayTitle = translated && translation?.title ? translation.title : issue.title;
  const displayDescription = translated && translation?.description ? translation.description : description;
  const longDescription = displayDescription.length > 140 || displayDescription.split("\n").length > 3;
  const severity = (issue.severity in severityStyles ? issue.severity : "low") as Severity;
  const style = severityStyles[severity];
  const translationLabel = translation
    ? translate(translated ? "agent:showOriginalText" : "agent:showTranslatedText")
    : translate("agent:translateToChinese");

  return (
    <article className="cyber-card min-w-0 p-4 transition-all sm:px-5 sm:py-4">
      <div className="flex min-w-0 items-start gap-3">
        <div className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${style.icon}`}>
          <AlertTriangle className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <h4 className="min-w-0 break-words text-sm font-bold leading-6 text-foreground sm:text-base">
              {displayTitle}
            </h4>
            <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
              {translated && (
                <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
                  {translate("agent:machineTranslation")}
                </span>
              )}
              {translationEnabled && onToggleTranslation && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={translating}
                  aria-label={translationLabel}
                  title={translationLabel}
                  onClick={onToggleTranslation}
                  className="h-7 gap-1.5 border-violet-500/35 bg-violet-500/10 px-2 text-xs text-violet-700 hover:bg-violet-500/20 dark:text-violet-300"
                >
                  {translating
                    ? <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                    : <Languages className="size-3.5" aria-hidden="true" />}
                  {translating ? translate("agent:translating") : translationLabel}
                </Button>
              )}
              <Badge className={`${style.badge} rounded px-2 py-1 text-xs font-bold uppercase`}>
                {translate(severityLabelKeys[severity])}
              </Badge>
              {onStatusChange ? (
                <IssueStatusMenu
                  status={issue.status}
                  options={agentStatusOptions}
                  onChange={status => onStatusChange(issue, status)}
                />
              ) : <Badge className="cyber-badge-muted">{issueStatusLabel(issue.status)}</Badge>}
              <Link to={`/agent-audit/${issue.task_id}?finding=${encodeURIComponent(issue.id)}`}>
                <Button variant="outline" size="sm" className="cyber-btn-outline h-7 gap-1.5 px-2 text-xs">
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  {translate("common:viewDetails")}
                </Button>
              </Link>
            </div>
          </div>
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
            <span className="max-w-full break-all rounded border border-border bg-muted px-2 py-0.5">
              {issue.file_path || translate("projects:unknownFile")}
              {issue.line_number != null
                ? issue.line_end != null && issue.line_end !== issue.line_number
                  ? `:${issue.line_number}-${issue.line_end}`
                  : `:${issue.line_number}`
                : ""}
            </span>
            <span className="break-words">{issue.category || "-"}</span>
            {issue.task_created_at && (
              <span
                title={taskInfo ? `${translate("projects:taskNumber", { number: taskInfo.number })} · ${taskInfo.name}` : undefined}
                className="max-w-full break-words rounded border border-primary/25 bg-primary/10 px-2 py-0.5 text-primary"
              >
                {taskInfo && `${translate("projects:taskNumber", { number: taskInfo.number })} · `}
                {issue.analysis_mode === "file_scan"
                  ? translate("agent:quickScanMode")
                  : translate("common:agentAuditMode")} {issue.task_id?.slice(0, 8)} /{" "}
                {formatDate(issue.task_created_at)}
              </span>
            )}
          </div>
          {description && (
            <div className="mt-2 border-t border-border pt-2.5">
              <p className={`whitespace-pre-wrap break-words font-sans text-sm leading-6 text-muted-foreground ${expanded ? "" : "line-clamp-2"}`}>
                {displayDescription}
              </p>
              {longDescription && (
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(value => !value)}
                  className="mt-1 inline-flex items-center gap-1 rounded text-xs font-medium text-primary hover:underline"
                >
                  {translate(expanded ? "common:collapse" : "common:expand")}
                  <ChevronDown className={`size-3 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

export function ProjectIssuesTab(props: {
  hasAnyTasks: boolean;
  tasks: AgentTask[];
  issuesSummary: IssuesSummary;
  loading: boolean;
  latestProblems: LatestProblem[];
  formatDate: (dateString: string) => string;
  onStatusChange?: (problem: LatestProblem, newStatus: string) => void;
}) {
  const { t: translate } = useTranslation();
  const { hasAnyTasks, tasks, issuesSummary, loading, latestProblems, formatDate, onStatusChange } = props;
  const [query, setQuery] = useState("");
  const [severityFilter, setSeverityFilter] = useState<Severity | "">("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sortBy, setSortBy] = useState<IssueSort>("newest");
  const [translationEnabled, setTranslationEnabled] = useState(false);
  const [translations, setTranslations] = useState<Record<string, FindingTranslation>>({});
  const [showTranslation, setShowTranslation] = useState<Record<string, boolean>>({});
  const [translating, setTranslating] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    getFindingTranslationEnabled().then(enabled => {
      if (active) setTranslationEnabled(enabled);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setTranslations(previous => {
      const next = { ...previous };
      for (const issue of latestProblems) {
        if (issue.translation) next[issue.id] = issue.translation;
      }
      return next;
    });
    setShowTranslation(previous => {
      const next = { ...previous };
      for (const issue of latestProblems) {
        if (issue.translation && next[issue.id] === undefined) next[issue.id] = true;
      }
      return next;
    });
  }, [latestProblems]);

  async function toggleTranslation(issue: LatestProblem) {
    const existing = translations[issue.id] ?? issue.translation;
    if (existing) {
      setShowTranslation(previous => ({ ...previous, [issue.id]: !previous[issue.id] }));
      return;
    }
    if (translating[issue.id]) return;
    setTranslating(previous => ({ ...previous, [issue.id]: true }));
    try {
      const result = await translateAgentFinding(issue.task_id, issue.id);
      setTranslations(previous => ({ ...previous, [issue.id]: result.translation }));
      setShowTranslation(previous => ({ ...previous, [issue.id]: true }));
    } catch (error) {
      const detail = isAxiosError(error) && typeof error.response?.data?.detail === "string"
        ? error.response.data.detail
        : translate("agent:translationFailed");
      toast.error(detail);
    } finally {
      setTranslating(previous => ({ ...previous, [issue.id]: false }));
    }
  }

  const taskInfoById = useMemo(() => {
    const sortedTasks = [...tasks].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return new Map<string, TaskRefInfo>(sortedTasks.map((task, index) => [
      task.id,
      { number: index + 1, name: task.name || translate("common:agentAuditTask") },
    ]));
  }, [tasks, translate]);

  const severityCounts = useMemo(() => {
    const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const issue of latestProblems) {
      if (issue.severity in counts) counts[issue.severity] += 1;
    }
    return counts;
  }, [latestProblems]);

  const statusOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const issue of latestProblems) {
      const status = issue.status || "new";
      counts.set(status, (counts.get(status) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => (
      issueStatusLabel(a[0]).localeCompare(issueStatusLabel(b[0]))
    ));
  }, [latestProblems]);

  const sortedProblems = useMemo(() => {
    const newestFirst = (a: LatestProblem, b: LatestProblem) => (
      (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)
    );
    return [...latestProblems].sort((a, b) => {
      if (sortBy === "severity") {
        const diff = (severityRank[b.severity] ?? 0) - (severityRank[a.severity] ?? 0);
        if (diff !== 0) return diff;
      }
      if (sortBy === "file") {
        const fileDiff = (a.file_path || "").localeCompare(b.file_path || "");
        if (fileDiff !== 0) return fileDiff;
      }
      return newestFirst(a, b) || ((severityRank[b.severity] ?? 0) - (severityRank[a.severity] ?? 0));
    });
  }, [latestProblems, sortBy]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredProblems = sortedProblems.filter(issue => {
    if (severityFilter && issue.severity !== severityFilter) return false;
    if (statusFilter && (issue.status || "new") !== statusFilter) return false;
    if (!normalizedQuery) return true;
    return [issue.title, issue.file_path, issue.category, issue.description]
      .some(field => field?.toLowerCase().includes(normalizedQuery));
  });
  const hasFilters = severityFilter !== "" || statusFilter !== "" || normalizedQuery.length > 0;
  const clearFilters = () => {
    setQuery("");
    setSeverityFilter("");
    setStatusFilter("");
  };

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="section-header mb-0 min-w-0 pb-0 border-0">
          <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
          <h3 className="section-title">{translate("projects:issueManagement")}</h3>
          {latestProblems.length > 0 && (
            <span className="rounded-sm border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-muted-foreground">
              {latestProblems.length}
            </span>
          )}
        </div>
        {hasAnyTasks && (
          <p className="text-xs leading-5 text-muted-foreground sm:text-right sm:text-sm">
            {translate("projects:auditSummary", { agents: issuesSummary.completedAgentTasksCount })}
            {issuesSummary.isLimited ? translate("projects:showingTheLatestOfEach", { maxTasks: issuesSummary.maxTasks }) : ""}
            {translate("projects:findingTotal", { count: latestProblems.length })}
          </p>
        )}
      </div>

      {!loading && latestProblems.length > 0 && (
        <div className="cyber-card min-w-0 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={translate("projects:searchIssues")}
                placeholder={translate("projects:searchIssues")}
                className="h-8 w-full rounded-md border border-border/70 bg-[var(--cyber-bg-elevated)] pl-8 pr-3 font-mono text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={severityFilter === ""}
                onClick={() => setSeverityFilter("")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] transition-colors ${
                  severityFilter === ""
                    ? "border-primary/50 bg-primary/10 text-primary"
                    : "border-border/70 bg-[var(--cyber-bg-elevated)] text-muted-foreground hover:bg-[var(--cyber-hover-bg)] hover:text-foreground"
                }`}
              >
                {translate("projects:allIssues")}
                <span className="rounded bg-background/70 px-1 tabular-nums">{latestProblems.length}</span>
              </button>
              {severityOrder.map(severity => {
                const active = severityFilter === severity;
                return (
                  <button
                    key={severity}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSeverityFilter(severity)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] transition-colors ${
                      active
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border/70 bg-[var(--cyber-bg-elevated)] text-muted-foreground hover:bg-[var(--cyber-hover-bg)] hover:text-foreground"
                    }`}
                  >
                    {translate(severityLabelKeys[severity])}
                    <span className="rounded bg-background/70 px-1 tabular-nums">{severityCounts[severity]}</span>
                  </button>
                );
              })}
            </div>
            <select
              aria-label={translate("agent:allTriageStatuses")}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-8 max-w-full rounded-md border border-border/70 bg-[var(--cyber-bg-elevated)] px-2 font-mono text-xs text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
            >
              <option value="">{translate("agent:allTriageStatuses")}</option>
              {statusOptions.map(([status, count]) => (
                <option key={status} value={status}>{issueStatusLabel(status)} ({count})</option>
              ))}
            </select>
            <select
              aria-label={translate("projects:sortIssues")}
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as IssueSort)}
              className="h-8 max-w-full rounded-md border border-border/70 bg-[var(--cyber-bg-elevated)] px-2 font-mono text-xs text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
            >
              <option value="newest">{translate("projects:sortNewest")}</option>
              <option value="severity">{translate("projects:sortSeverity")}</option>
              <option value="file">{translate("projects:sortFile")}</option>
            </select>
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

      {loading ? (
        <div className="py-12 text-center">
          <div className="loading-spinner mx-auto mb-4"></div>
          <p className="text-muted-foreground font-mono">{translate("projects:loadingIssues")}</p>
        </div>
      ) : latestProblems.length > 0 ? (
        filteredProblems.length > 0 ? (
          <div className="space-y-4">
            {filteredProblems.map((issue) => {
              const translation = translations[issue.id] ?? issue.translation ?? null;
              const translated = Boolean(translation && showTranslation[issue.id]);
              return (
                <IssueCard
                  key={`${issue.task_id}:${issue.id}`}
                  issue={issue}
                  formatDate={formatDate}
                  onStatusChange={onStatusChange}
                  taskInfo={taskInfoById.get(issue.task_id)}
                  translationEnabled={translationEnabled}
                  translation={translation}
                  translated={translated}
                  translating={Boolean(translating[issue.id])}
                  onToggleTranslation={() => void toggleTranslation(issue)}
                />
              );
            })}
          </div>
        ) : (
          <div className="flex min-h-[200px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/70 bg-muted/20 px-4 py-8 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground">
              <Search className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold text-foreground">{translate("projects:noIssuesMatchFilters")}</p>
            <Button variant="outline" size="sm" className="cyber-btn-outline h-8 px-3 text-xs" onClick={clearFilters}>
              {translate("agent:clearFilters")}
            </Button>
          </div>
        )
      ) : (
        <div className="cyber-card p-6 text-center sm:p-12">
          <CheckCircle className="w-16 h-16 text-emerald-600 dark:text-emerald-500 mx-auto mb-4" />
          <h3 className="text-lg font-bold text-foreground mb-2 uppercase">{translate("common:noIssuesFound")}</h3>
          <p className="text-sm text-muted-foreground font-mono">{translate("projects:noIssuesFoundInTheLatestAuditOrNo")}</p>
        </div>
      )}
    </>
  );
}