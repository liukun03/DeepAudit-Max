import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle, FileText } from "lucide-react";

import { IssueStatusMenu, issueStatusLabel } from "@/components/audit/IssueStatusMenu";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { IssuesSummary, LatestProblem } from "@/shared/types";

const agentStatusOptions = ["fixed", "wont_fix", "false_positive", "new"] as const;

export function ProjectIssuesTab(props: {
  hasAnyTasks: boolean;
  issuesSummary: IssuesSummary;
  loading: boolean;
  latestProblems: LatestProblem[];
  formatDate: (dateString: string) => string;
  onStatusChange?: (problem: LatestProblem, newStatus: string) => void;
}) {
  const { t: translate } = useTranslation();
  const { hasAnyTasks, issuesSummary, loading, latestProblems, formatDate, onStatusChange } = props;

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="section-header mb-0 min-w-0 pb-0 border-0">
          <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
          <h3 className="section-title">{translate("projects:latestFindings")}</h3>
        </div>
        {hasAnyTasks && (
          <p className="text-xs leading-5 text-muted-foreground sm:text-right sm:text-sm">
            {translate("projects:auditSummary", { agents: issuesSummary.completedAgentTasksCount })}
            {issuesSummary.isLimited ? translate("projects:showingTheLatestOfEach", { maxTasks: issuesSummary.maxTasks }) : ""}
            {translate("projects:findingTotal", { count: latestProblems.length })}
          </p>
        )}
      </div>

      {loading ? (
        <div className="py-12 text-center">
          <div className="loading-spinner mx-auto mb-4"></div>
          <p className="text-muted-foreground font-mono">{translate("projects:loadingIssues")}</p>
        </div>
      ) : latestProblems.length > 0 ? (
        <div className="space-y-4">
          {latestProblems.map((issue) => (
            <div key={`${issue.task_id}:${issue.id}`} className="cyber-card min-w-0 p-4 transition-all hover:border-border">
              <div className="flex min-w-0 items-start gap-3">
                <div
                  className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${issue.severity === "critical"
                    ? "bg-rose-500/20 text-rose-600 dark:text-rose-400"
                    : issue.severity === "high"
                      ? "bg-orange-500/20 text-orange-600 dark:text-orange-400"
                      : issue.severity === "medium"
                        ? "bg-amber-500/20 text-amber-600 dark:text-amber-400"
                        : "bg-sky-500/20 text-sky-600 dark:text-sky-400"
                    }`}
                >
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <h4 className="min-w-0 break-words text-base font-bold leading-6 text-foreground sm:pr-3">
                      {issue.title}
                    </h4>
                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                      <Link to={`/agent-audit/${issue.task_id}`}>
                        <Button variant="outline" size="sm" className="cyber-btn-outline">
                          <FileText className="w-4 h-4 mr-2" />
                          {translate("projects:viewTask")}
                        </Button>
                      </Link>
                      {onStatusChange ? (
                        <IssueStatusMenu
                          status={issue.status}
                          options={agentStatusOptions}
                          onChange={status => onStatusChange(issue, status)}
                        />
                      ) : <Badge className="cyber-badge-muted">{issueStatusLabel(issue.status)}</Badge>}
                      <Badge
                        className={`
                          ${issue.severity === "critical"
                            ? "severity-critical"
                            : issue.severity === "high"
                              ? "severity-high"
                              : issue.severity === "medium"
                                ? "severity-medium"
                                : "severity-low"}
                          rounded px-2 py-1 text-xs font-bold uppercase
                        `}
                      >
                        {issue.severity === "critical" ? translate("common:critical") : issue.severity === "high" ? translate("common:high") : issue.severity === "medium" ? translate("common:medium") : translate("common:low")}
                      </Badge>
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
                      <span className="max-w-full break-words rounded border border-border bg-muted px-2 py-0.5">
                        {issue.analysis_mode === "file_scan"
                          ? translate("agent:quickScanMode")
                          : translate("common:agentAuditMode")} {issue.task_id?.slice(0, 8)} /{" "}
                        {formatDate(issue.task_created_at)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <p className="mt-3 break-words border-t border-border pt-3 font-mono text-sm text-muted-foreground">
                {issue.description || "-"}
              </p>
            </div>
          ))}
        </div>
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
