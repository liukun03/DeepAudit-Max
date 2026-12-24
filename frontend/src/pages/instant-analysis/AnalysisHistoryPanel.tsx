import { uiLocale } from "@/i18n";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  History,
  Loader2,
  RefreshCw,
  Square,
  Trash2,
  User,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { InstantAnalysis, InstantAnalysisStatus } from "@/shared/types";

type AnalysisAction = "cancel" | "delete";

interface AnalysisHistoryPanelProps {
  records: InstantAnalysis[];
  total: number;
  page: number;
  pageSize: number;
  analyzingCount: number;
  queuedCount: number;
  loading: boolean;
  error: string | null;
  scope: "mine" | "all";
  isAdmin: boolean;
  currentUserId: string | null;
  pendingActions: Record<string, AnalysisAction | undefined>;
  onScopeChange: (scope: "mine" | "all") => void;
  onPageChange: (page: number) => void;
  onRefresh: () => void;
  onClear: () => void;
  onCancel: (record: InstantAnalysis) => void;
  onDelete: (record: InstantAnalysis) => void;
  onViewReport: (record: InstantAnalysis) => void;
}

const ACTIVE_STATUSES = new Set<InstantAnalysisStatus>(["queued", "analyzing"]);

function formatDate(dateValue: string) {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return dateValue;
  return date.toLocaleString(uiLocale(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getStatusMeta(status: InstantAnalysisStatus) {
  switch (status) {
    case "queued":
      return {
        className: "cyber-badge-warning",
        icon: <Clock className="h-3 w-3" />,
        label: "audit:queuedForAnalysis",
      };
    case "analyzing":
      return {
        className: "cyber-badge-info",
        icon: <Loader2 className="h-3 w-3 animate-spin" />,
        label: "common:analyzing",
      };
    case "completed":
      return {
        className: "cyber-badge-success",
        icon: <CheckCircle className="h-3 w-3" />,
        label: "common:completed",
      };
    case "failed":
      return {
        className: "cyber-badge-danger",
        icon: <AlertTriangle className="h-3 w-3" />,
        label: "common:failed",
      };
    default:
      return {
        className: "cyber-badge-muted",
        icon: <X className="h-3 w-3" />,
        label: "common:cancelled",
      };
  }
}

export default function AnalysisHistoryPanel({
  records,
  total,
  page,
  pageSize,
  analyzingCount,
  queuedCount,
  loading,
  error,
  scope,
  isAdmin,
  currentUserId,
  pendingActions,
  onScopeChange,
  onPageChange,
  onRefresh,
  onClear,
  onCancel,
  onDelete,
  onViewReport,
}: AnalysisHistoryPanelProps) {
  const { t: translate } = useTranslation();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const hasOwnedRecords = scope === "mine" && total > 0;

  return (
    <section
      className="cyber-card flex min-h-0 min-w-0 flex-col p-0"
      aria-labelledby="instant-analysis-history-title"
    >
      <div className="cyber-card-header shrink-0 gap-2">
        <History className="h-4 w-4 shrink-0 text-primary" />
        <h2 id="instant-analysis-history-title" className="shrink-0 text-base font-bold uppercase text-foreground">
          {translate("audit:history")}
        </h2>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {isAdmin && (
            <div className="flex items-center gap-0.5 rounded-md border border-border bg-muted/65 p-0.5">
              <button
                type="button"
                onClick={() => onScopeChange("all")}
                aria-pressed={scope === "all"}
                className={`rounded px-2 py-1 text-[10px] font-bold transition-colors ${
                  scope === "all"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {translate("audit:allAnalyses")}
              </button>
              <button
                type="button"
                onClick={() => onScopeChange("mine")}
                aria-pressed={scope === "mine"}
                className={`rounded px-2 py-1 text-[10px] font-bold transition-colors ${
                  scope === "mine"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {translate("audit:myAnalyses")}
              </button>
            </div>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={loading}
            aria-label={translate("common:refresh")}
            title={translate("common:refresh")}
            className="cyber-btn-ghost h-7 w-7 p-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {scope === "mine" && hasOwnedRecords && (
            <Button
              variant="outline"
              size="sm"
              onClick={onClear}
              disabled={loading || analyzingCount > 0}
              aria-label={translate("audit:clearMyAnalyses")}
              title={
                analyzingCount > 0
                  ? translate("audit:clearHistoryBlockedByAnalyzing")
                  : translate("audit:clearMyAnalyses")
              }
              className="cyber-btn-ghost h-7 w-7 p-0 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-muted/25 px-3 py-2">
        <Badge className="cyber-badge-info gap-1 px-2 py-0.5 text-[10px] tracking-normal">
          <Loader2 className={`h-3 w-3 ${analyzingCount > 0 ? "animate-spin" : ""}`} />
          {translate("audit:runningAnalysesCount", { count: analyzingCount, limit: 2 })}
        </Badge>
        <Badge className="cyber-badge-warning gap-1 px-2 py-0.5 text-[10px] tracking-normal">
          <Clock className="h-3 w-3" />
          {translate("audit:queuedAnalysesCount", { count: queuedCount })}
        </Badge>
        {total > 0 && (
          <span className="ml-auto text-[10px] text-muted-foreground">
            {translate("common:total")} {total} {translate("audit:tasks")}
          </span>
        )}
      </div>

      <div className="min-h-0 flex-1">
        {loading && records.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-4 text-center">
            <Loader2 className="mb-3 h-6 w-6 animate-spin text-primary" />
            <p className="text-xs text-muted-foreground">{translate("common:loading")}</p>
          </div>
        ) : error && records.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-4 text-center">
            <AlertTriangle className="mb-3 h-7 w-7 text-rose-600 dark:text-rose-400" />
            <p className="text-sm font-bold text-foreground">{translate("audit:historyLoadFailed")}</p>
            <Button variant="outline" size="sm" onClick={onRefresh} className="cyber-btn-outline mt-3 h-8">
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              {translate("common:retry")}
            </Button>
          </div>
        ) : records.length === 0 ? (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-md border border-border bg-muted/45">
              <History className="h-5 w-5 text-muted-foreground" />
            </div>
            <p className="text-sm font-bold text-foreground">{translate("audit:noAnalysisRecords")}</p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
              {translate("audit:noAnalysisRecordsDescription")}
            </p>
          </div>
        ) : (
          <ScrollArea className="h-full">
            <div className="space-y-2 p-3 pr-4">
              {records.map((record, index) => {
                const active = ACTIVE_STATUSES.has(record.status);
                const completed = record.status === "completed";
                const analyzing = record.status === "analyzing";
                const owned = Boolean(currentUserId) && record.user_id === currentUserId;
                const pendingAction = pendingActions[record.id];
                const statusMeta = getStatusMeta(record.status);
                const qualityScore = record.quality_score ?? 0;
                const initiator =
                  record.full_name || record.username || record.email || record.user_id || translate("audit:unknownUser");

                return (
                  <article
                    key={record.id}
                    className={`rounded-md border bg-muted/25 p-3 transition-colors ${
                      active
                        ? "border-primary/35 bg-primary/5"
                        : "border-border hover:border-primary/25 hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        aria-label={translate("audit:sequenceNumber")}
                        className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded border border-primary/35 bg-primary/10 px-1 text-[10px] font-bold text-primary"
                      >
                        #{record.sequence ?? (page - 1) * pageSize + index + 1}
                      </span>
                      <Badge className="cyber-badge-muted shrink-0 px-1.5 py-0 text-[10px] tracking-normal">
                        {record.language}
                      </Badge>
                      <Badge className={`${statusMeta.className} shrink-0 gap-1 px-1.5 py-0 text-[10px] tracking-normal`}>
                        {statusMeta.icon}
                        {translate(statusMeta.label)}
                      </Badge>
                      <time className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                        {formatDate(record.created_at)}
                      </time>
                    </div>

                    {completed ? (
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <CheckCircle className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                          {translate("audit:score")}
                          <strong
                            className={`font-bold tabular-nums ${
                              qualityScore >= 80
                                ? "text-emerald-700 dark:text-emerald-400"
                                : qualityScore >= 60
                                  ? "text-amber-700 dark:text-amber-400"
                                  : "text-rose-700 dark:text-rose-400"
                            }`}
                          >
                            {qualityScore.toFixed(1)}
                          </strong>
                        </span>
                        <span className="flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3" />
                          {record.issues_count ?? 0} {translate("audit:issues")}
                        </span>
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {(record.analysis_time ?? 0).toFixed(2)}s
                        </span>
                      </div>
                    ) : record.status === "failed" ? (
                      <p className="mt-2 line-clamp-2 break-words rounded border border-rose-500/25 bg-rose-500/10 px-2 py-1.5 text-[11px] leading-relaxed text-rose-700 dark:text-rose-300">
                        {record.error_message || translate("audit:analysisFailedTryAgainLater")}
                      </p>
                    ) : (
                      <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        {record.status === "queued" ? (
                          <Clock className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                        ) : record.status === "analyzing" ? (
                          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-600 dark:text-sky-400" />
                        ) : (
                          <X className="h-3 w-3 shrink-0" />
                        )}
                        {record.status === "queued"
                          ? translate("audit:analysisWaitingForSlot")
                          : record.status === "analyzing"
                            ? translate("audit:aiIsAnalyzingYourCode")
                            : translate("audit:analysisStopped")}
                      </p>
                    )}

                    <div className="mt-2 flex min-w-0 items-center gap-2 border-t border-border/70 pt-2">
                      <div className="flex min-w-0 flex-1 items-center gap-1 text-[10px] text-muted-foreground">
                        <User className="h-3 w-3 shrink-0" />
                        <span className="truncate" title={initiator}>
                          {initiator}
                          {record.username && record.full_name ? ` (${record.username})` : ""}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {active && owned && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onCancel(record)}
                            disabled={Boolean(pendingAction)}
                            className="h-7 border-rose-500/40 bg-rose-500/10 px-2 text-[10px] font-bold text-rose-700 hover:bg-rose-500/20 hover:text-rose-800 dark:text-rose-300 dark:hover:text-rose-200"
                          >
                            {pendingAction === "cancel" ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : (
                              <Square className="mr-1 h-3 w-3" />
                            )}
                            {pendingAction === "cancel"
                              ? translate("audit:cancelingAnalysis")
                              : translate("audit:stopAnalysis")}
                          </Button>
                        )}

                        {completed && (
                          <Button
                            size="sm"
                            onClick={() => onViewReport(record)}
                            disabled={Boolean(pendingAction)}
                            className="cyber-btn-primary h-7 px-2.5 text-[10px]"
                          >
                            <FileText className="mr-1 h-3 w-3" />
                            {translate("audit:viewAnalysisReport")}
                          </Button>
                        )}

                        {owned && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onDelete(record)}
                            disabled={Boolean(pendingAction) || analyzing}
                            aria-label={translate("audit:deleteAnalysis")}
                            title={
                              analyzing
                                ? translate("audit:deleteAnalyzingAnalysisBlocked")
                                : translate("audit:deleteAnalysis")
                            }
                            className="h-7 w-7 p-0 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-400"
                          >
                            {pendingAction === "delete" ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </ScrollArea>
        )}
      </div>

      {totalPages > 1 && (
        <nav
          aria-label={translate("common:uiPagination")}
          className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-muted/25 px-3 py-2"
        >
          <Button
            variant="outline"
            size="sm"
            onClick={() => onPageChange(page - 1)}
            disabled={loading || page <= 1}
            aria-label={translate("common:uiGoToPreviousPage")}
            title={translate("common:uiPrevious")}
            className="cyber-btn-outline h-7 w-7 p-0"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="text-[11px] font-bold tabular-nums text-muted-foreground" aria-live="polite">
            {translate("audit:historyPageIndicator", { page, totalPages })}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onPageChange(page + 1)}
            disabled={loading || page >= totalPages}
            aria-label={translate("common:uiGoToNextPage")}
            title={translate("common:uiNext")}
            className="cyber-btn-outline h-7 w-7 p-0"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </nav>
      )}
    </section>
  );
}
