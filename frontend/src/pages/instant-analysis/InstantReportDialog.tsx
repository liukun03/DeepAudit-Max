import { uiLocale } from "@/i18n";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle,
  Code,
  Download,
  FileText,
  Info,
  Lightbulb,
  Shield,
  Target,
  TrendingUp,
  Zap,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { parseAiExplain } from "@/shared/utils/parseAiExplain";
import type { CodeAnalysisResult, InstantAnalysis } from "@/shared/types";

interface InstantReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: InstantAnalysis | null;
  result: CodeAnalysisResult | null;
  onExport: () => void;
}

function formatReportDate(dateValue: string) {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return dateValue;
  return date.toLocaleString(uiLocale(), {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function getSeverityClasses(severity: string) {
  switch (severity) {
    case "critical":
      return "severity-critical";
    case "high":
      return "severity-high";
    case "medium":
      return "severity-medium";
    case "low":
      return "severity-low";
    default:
      return "severity-info";
  }
}

export default function InstantReportDialog({
  open,
  onOpenChange,
  record,
  result,
  onExport,
}: InstantReportDialogProps) {
  const { t: translate } = useTranslation();

  if (!record || !result) return null;

  const issues = result.issues ?? [];
  const qualityScore = result.quality_score ?? 0;
  const severityCounts = {
    critical: issues.filter(issue => issue.severity === "critical").length,
    high: issues.filter(issue => issue.severity === "high").length,
    medium: issues.filter(issue => issue.severity === "medium").length,
    low: issues.filter(issue => issue.severity === "low").length,
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case "security":
        return <Shield className="h-4 w-4" />;
      case "bug":
        return <AlertTriangle className="h-4 w-4" />;
      case "performance":
        return <Zap className="h-4 w-4" />;
      case "style":
        return <Code className="h-4 w-4" />;
      case "maintainability":
        return <FileText className="h-4 w-4" />;
      default:
        return <Info className="h-4 w-4" />;
    }
  };

  const renderIssue = (issue: CodeAnalysisResult["issues"][number], index: number) => (
    <article key={`${issue.line}-${issue.column ?? 0}-${index}`} className="cyber-card overflow-hidden p-0">
      <div className="flex items-start gap-2.5 border-b border-border px-3 py-2.5">
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
            issue.severity === "critical"
              ? "bg-rose-500/20 text-rose-700 dark:text-rose-400"
              : issue.severity === "high"
                ? "bg-orange-500/20 text-orange-700 dark:text-orange-400"
                : issue.severity === "medium"
                  ? "bg-amber-500/20 text-amber-700 dark:text-amber-400"
                  : "bg-sky-500/20 text-sky-700 dark:text-sky-400"
          }`}
        >
          {getTypeIcon(issue.type)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h4 className="break-words text-sm font-bold leading-snug text-foreground">
                {issue.title}
              </h4>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                <span className="text-primary">&gt;</span>
                <span>
                  {translate("common:uiLine")} {issue.line}
                </span>
                {issue.column && (
                  <span>
                    {translate("common:uiCol")} {issue.column}
                  </span>
                )}
              </div>
            </div>
            <Badge
              className={`${getSeverityClasses(issue.severity)} shrink-0 rounded px-2 py-0.5 text-[10px] font-bold tracking-normal`}
            >
              {issue.severity === "critical"
                ? translate("common:critical")
                : issue.severity === "high"
                  ? translate("common:high")
                  : issue.severity === "medium"
                    ? translate("common:medium")
                    : translate("common:low")}
            </Badge>
          </div>
        </div>
      </div>

      <div className="space-y-2.5 p-3">
        {issue.description && (
          <div className="rounded-md border border-border bg-muted/45 px-3 py-2">
            <div className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase text-muted-foreground">
              <Info className="h-3 w-3" />
              {translate("audit:issueDetails")}
            </div>
            <p className="text-xs leading-relaxed text-foreground">{issue.description}</p>
          </div>
        )}

        {issue.code_snippet && (
          <div className="overflow-hidden rounded-md border border-border bg-muted/30">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
              <div className="flex items-center gap-1.5">
                <Code className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                <span className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">
                  {translate("common:codeSnippet")}
                </span>
              </div>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {translate("common:uiLine")} {issue.line}
              </span>
            </div>
            <pre className="overflow-x-auto bg-slate-100 p-2.5 text-xs leading-relaxed text-emerald-700 dark:bg-black/40 dark:text-emerald-400">
              <code>{issue.code_snippet}</code>
            </pre>
          </div>
        )}

        {issue.suggestion && (
          <div className="rounded-md border border-sky-500/25 bg-sky-500/10 px-3 py-2.5">
            <div className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase text-sky-700 dark:text-sky-300">
              <Lightbulb className="h-3.5 w-3.5" />
              {translate("common:remediation")}
            </div>
            <p className="text-xs leading-relaxed text-sky-800 dark:text-sky-200/80">{issue.suggestion}</p>
          </div>
        )}

        {issue.ai_explanation && (() => {
          const parsedExplanation = parseAiExplain(issue.ai_explanation);

          if (typeof parsedExplanation !== "string") {
            return (
              <div className="rounded-md border border-violet-500/25 bg-violet-500/10 px-3 py-2.5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase text-violet-700 dark:text-violet-300">
                  <Zap className="h-3.5 w-3.5" />
                  {translate("audit:aiExplanation")}
                </div>
                <div className="space-y-1.5 text-xs leading-relaxed">
                  {parsedExplanation.what && (
                    <div className="border-l-2 border-rose-500 pl-2">
                      <span className="font-bold uppercase text-rose-600 dark:text-rose-400">
                        {translate("audit:issue")}
                      </span>
                      <span className="ml-1 text-foreground">{parsedExplanation.what}</span>
                    </div>
                  )}
                  {parsedExplanation.why && (
                    <div className="border-l-2 border-amber-500 pl-2">
                      <span className="font-bold uppercase text-amber-600 dark:text-amber-400">
                        {translate("audit:cause")}
                      </span>
                      <span className="ml-1 text-foreground">{parsedExplanation.why}</span>
                    </div>
                  )}
                  {parsedExplanation.how && (
                    <div className="border-l-2 border-emerald-500 pl-2">
                      <span className="font-bold uppercase text-emerald-600 dark:text-emerald-400">
                        {translate("audit:solution")}
                      </span>
                      <span className="ml-1 text-foreground">{parsedExplanation.how}</span>
                    </div>
                  )}
                  {parsedExplanation.learn_more && (
                    <div className="border-l-2 border-sky-500 pl-2">
                      <span className="font-bold uppercase text-sky-600 dark:text-sky-400">
                        {translate("audit:link")}
                      </span>
                      <a
                        href={parsedExplanation.learn_more}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-1 break-all font-bold text-sky-600 hover:text-sky-500 hover:underline dark:text-sky-400 dark:hover:text-sky-300"
                      >
                        {parsedExplanation.learn_more}
                      </a>
                    </div>
                  )}
                </div>
              </div>
            );
          }

          return (
            <div className="rounded-md border border-violet-500/25 bg-violet-500/10 px-3 py-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase text-violet-700 dark:text-violet-300">
                <Zap className="h-3.5 w-3.5" />
                {translate("audit:aiExplanation")}
              </div>
              <p className="text-xs leading-relaxed text-foreground">{parsedExplanation}</p>
            </div>
          );
        })()}
      </div>
    </article>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="cyber-dialog flex h-[88vh] !w-[min(92vw,1100px)] !max-w-none flex-col gap-0 border-border p-0">
        <DialogHeader className="shrink-0 border-b border-border bg-muted/30 px-5 py-4 pr-14">
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <DialogTitle className="flex items-center gap-2 text-base font-bold uppercase text-foreground">
                <FileText className="h-4 w-4 shrink-0 text-primary" />
                {translate("audit:analysisReport")}
              </DialogTitle>
              <DialogDescription className="mt-1 truncate text-xs text-muted-foreground">
                #{record.sequence ?? "-"} · {record.language} · {formatReportDate(record.created_at)}
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge
                className={`h-7 px-2.5 text-[11px] tracking-normal ${
                  qualityScore >= 80
                    ? "cyber-badge-success"
                    : qualityScore >= 60
                      ? "cyber-badge-warning"
                      : "cyber-badge-danger"
                }`}
              >
                {translate("common:qualityScore")} {qualityScore.toFixed(1)}
              </Badge>
              <Button onClick={onExport} className="cyber-btn-primary h-8 px-3 text-xs">
                <Download className="mr-1.5 h-3.5 w-3.5" />
                {translate("common:exportReport")}
              </Button>
            </div>
          </div>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 p-5">
            <div className="grid grid-cols-4 gap-2">
              <div className="min-w-0 rounded-md border border-border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase text-muted-foreground">
                    {translate("common:qualityScore")}
                  </p>
                  <Target className="h-4 w-4 shrink-0 text-primary" />
                </div>
                <p className="mt-2 text-2xl font-bold leading-none text-primary tabular-nums">
                  {qualityScore.toFixed(1)}
                </p>
                <Progress value={qualityScore} className="mt-2.5 h-1.5 bg-muted [&>div]:bg-primary" />
              </div>

              <div className="min-w-0 rounded-md border border-border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase text-muted-foreground">
                    {translate("audit:criticalIssueCount")}
                  </p>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                </div>
                <p className="mt-2 text-2xl font-bold leading-none text-rose-600 tabular-nums dark:text-rose-400">
                  {severityCounts.critical + severityCounts.high}
                </p>
                <p className="mt-2.5 text-[10px] leading-tight text-rose-600 dark:text-rose-400">
                  {translate("audit:immediateAttentionRequired")}
                </p>
              </div>

              <div className="min-w-0 rounded-md border border-border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase text-muted-foreground">
                    {translate("audit:otherIssues")}
                  </p>
                  <Info className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                </div>
                <p className="mt-2 text-2xl font-bold leading-none text-amber-600 tabular-nums dark:text-amber-400">
                  {severityCounts.medium + severityCounts.low}
                </p>
                <p className="mt-2.5 text-[10px] leading-tight text-amber-600 dark:text-amber-400">
                  {translate("audit:improvementsSuggested")}
                </p>
              </div>

              <div className="min-w-0 rounded-md border border-border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase text-muted-foreground">
                    {translate("audit:totalIssues")}
                  </p>
                  <FileText className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                </div>
                <p className="mt-2 text-2xl font-bold leading-none text-emerald-600 tabular-nums dark:text-emerald-400">
                  {issues.length}
                </p>
                <p className="mt-2.5 text-[10px] leading-tight text-emerald-600 dark:text-emerald-400">
                  {translate("audit:allIdentified")}
                </p>
              </div>
            </div>

            <div className="rounded-md border border-border bg-muted/35 p-3">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 text-xs font-bold uppercase text-foreground">
                  <TrendingUp className="h-4 w-4 text-primary" />
                  {translate("audit:detailedMetrics")}
                </h3>
                <span className="text-[10px] text-muted-foreground">
                  {translate("audit:analysisDuration")} {(record.analysis_time ?? 0).toFixed(2)}s
                </span>
              </div>
              <div className="grid grid-cols-4 gap-x-4 gap-y-2">
                {[
                  { label: translate("audit:complexity"), value: result.metrics?.complexity ?? 0 },
                  { label: translate("common:maintainability"), value: result.metrics?.maintainability ?? 0 },
                  { label: translate("audit:security"), value: result.metrics?.security ?? 0 },
                  { label: translate("common:performance"), value: result.metrics?.performance ?? 0 },
                ].map(metric => (
                  <div key={metric.label} className="min-w-0">
                    <div className="mb-1.5 flex items-end justify-between gap-2">
                      <p className="truncate text-[10px] font-semibold uppercase text-muted-foreground">
                        {metric.label}
                      </p>
                      <span className="shrink-0 text-base font-bold leading-none text-foreground tabular-nums">
                        {metric.value}
                      </span>
                    </div>
                    <Progress value={metric.value} className="h-1.5 bg-muted [&>div]:bg-primary" />
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <h3 className="text-sm font-bold uppercase text-foreground">
                  {translate("audit:issuesHeading")}
                  {issues.length})
                </h3>
              </div>

              {issues.length > 0 ? (
                <Tabs defaultValue="all" className="w-full">
                  <TabsList className="grid h-auto w-full grid-cols-5 gap-1 rounded-md border border-border bg-muted p-1">
                    <TabsTrigger
                      value="all"
                      className="h-8 min-w-0 px-2 py-1 text-[11px] font-bold uppercase text-muted-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                    >
                      {translate("audit:allIssuesTab")}
                      {issues.length})
                    </TabsTrigger>
                    {(["critical", "high", "medium", "low"] as const).map(severity => (
                      <TabsTrigger
                        key={severity}
                        value={severity}
                        className={`h-8 min-w-0 px-2 py-1 text-[11px] font-bold uppercase text-muted-foreground ${
                          severity === "critical"
                            ? "data-[state=active]:bg-rose-500 data-[state=active]:text-white"
                            : severity === "high"
                              ? "data-[state=active]:bg-orange-500 data-[state=active]:text-white"
                              : severity === "medium"
                                ? "data-[state=active]:bg-amber-500 data-[state=active]:text-slate-950"
                                : "data-[state=active]:bg-sky-500 data-[state=active]:text-white"
                        }`}
                      >
                        {translate(`common:${severity}`)} ({severityCounts[severity]})
                      </TabsTrigger>
                    ))}
                  </TabsList>

                  <TabsContent value="all" className="mt-3 space-y-3">
                    {issues.map((issue, index) => renderIssue(issue, index))}
                  </TabsContent>

                  {(["critical", "high", "medium", "low"] as const).map(severity => (
                    <TabsContent key={severity} value={severity} className="mt-3 space-y-3">
                      {issues.filter(issue => issue.severity === severity).length > 0 ? (
                        issues
                          .filter(issue => issue.severity === severity)
                          .map((issue, index) => renderIssue(issue, index))
                      ) : (
                        <div className="rounded-md border border-dashed border-border px-4 py-10 text-center">
                          <CheckCircle className="mx-auto mb-3 h-10 w-10 text-emerald-600 dark:text-emerald-400" />
                          <h3 className="mb-1 text-base font-bold text-foreground">
                            {translate(
                              severity === "critical"
                                ? "audit:noCriticalFindings"
                                : severity === "high"
                                  ? "audit:noHighPriorityFindings"
                                  : severity === "medium"
                                    ? "audit:noMediumPriorityFindings"
                                    : "audit:noLowPriorityIssuesFound",
                            )}
                          </h3>
                          <p className="text-xs text-muted-foreground">
                            {translate("audit:theCodePassedChecksAtThisLevel")}
                          </p>
                        </div>
                      )}
                    </TabsContent>
                  ))}
                </Tabs>
              ) : (
                <div className="rounded-md border border-dashed border-border px-4 py-10 text-center">
                  <CheckCircle className="mx-auto mb-3 h-10 w-10 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="mb-1 text-base font-bold uppercase text-emerald-700 dark:text-emerald-300">
                    {translate("audit:excellentCodeQuality")}
                  </h3>
                  <p className="text-xs text-emerald-600 dark:text-emerald-400/80">
                    {translate("audit:noIssuesFound")}
                  </p>
                  <div className="mx-auto mt-3 max-w-md rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5">
                    <p className="text-xs leading-relaxed text-emerald-700 dark:text-emerald-300/80">
                      {translate("audit:theCodePassedAllQualityChecksIncludingSecurityPerformance")}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
