import { uiLocale } from "@/i18n";
import { useTranslation } from "react-i18next";
import { memo, useId, useMemo, useState } from "react";
import { ArrowDownRight, ArrowRight, Bot, CheckCircle2, ChevronDown, Loader2, ShieldCheck, XCircle, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/shared/utils/utils";
import { LOG_TYPE_CONFIG, SEVERITY_COLORS } from "../constants";
import { traceLabels } from "../trace";
import {
  agentNameLabel,
  auditResultSummaryLabel,
  phaseLabel,
  severityLabels,
  statusLabels,
  tierLabel,
  verdictLabel,
} from "../workbench";
import { MarkdownContent } from "./MarkdownContent";
import type { LogEntryProps } from "../types";
import { formatReadableJson, formatTitle } from "../utils";

const tagLabelKeys: Record<string, string> = {
  THINK: "agent:tagThink", OUTPUT: "agent:tagOutput", TOOL: "agent:tagTool", PHASE: "agent:tagPhase",
  AGENT: "agent:tagAgent", VULN: "agent:tagVuln", CRITIC: "agent:tagCritic", VERIFY: "agent:tagVerify",
  SLICE: "agent:tagSlice", BOARD: "agent:tagBoard", INFO: "agent:tagInfo", WARN: "agent:tagWarn",
  ERROR: "agent:tagError", SCAN: "agent:tagScan",
};

const toolLabelKeys: Record<string, string> = {
  repo_map: "agent:toolRepoMap", code_search: "agent:toolCodeSearch", ast_search: "agent:toolAstSearch",
  read_code: "agent:toolReadCode", symbol_nav: "agent:toolSymbolNav", query_signals: "agent:toolQuerySignals",
  blackboard_ops: "agent:toolBlackboardOps", read_artifact: "agent:toolReadArtifact",
  run_custom_rule: "agent:toolRunCustomRule", taint_query: "agent:toolTaintQuery",
  sandbox_exec: "agent:toolSandboxExec", sandbox_http: "agent:toolSandboxHttp",
  submit_artifact: "agent:toolSubmitArtifact", submit_candidate_finding: "agent:toolSubmitCandidateFinding",
  submit_finding: "agent:toolSubmitFinding", complete_slice: "agent:toolCompleteSlice",
  record_note: "agent:toolRecordNote",
};

const eventTags: Record<string, keyof typeof LOG_TYPE_CONFIG> = {
  phase_start: "PHASE", phase_complete: "PHASE", agent_start: "AGENT", agent_complete: "AGENT",
  dispatch: "AGENT", dispatch_complete: "AGENT", node_start: "AGENT", node_end: "AGENT", node_complete: "AGENT",
  finding: "VULN", finding_new: "VULN", finding_rejected_fp: "CRITIC", finding_update: "CRITIC",
  finding_false_positive: "CRITIC", finding_verified: "VERIFY", slice_update: "SLICE", slice_complete: "SLICE",
  architecture_plan: "BOARD", note_recorded: "BOARD", warning: "WARN", error: "ERROR", agent_error: "ERROR", task_error: "ERROR",
};
const phaseEvents = new Set(["phase_start", "phase_complete"]);
const agentEvents = new Set([
  "agent_start", "agent_complete", "dispatch", "dispatch_complete", "node_start", "node_end", "node_complete",
]);

const toolStates = {
  running: { labelKey: "common:running", icon: Loader2, color: "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  completed: { labelKey: "common:completed", icon: CheckCircle2, color: "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  failed: { labelKey: "common:failed", icon: XCircle, color: "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300" },
};

const timeOptions = { hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" } as const;
const timeFormats = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", timeOptions),
  "en-US": new Intl.DateTimeFormat("en-US", timeOptions),
};

const PREVIEW_CHARS = 2_000;

function LogContent({ text, className }: { text: string; className?: string }) {
  const { t } = useTranslation();
  const [full, setFull] = useState(false);
  const id = useId();
  const formatted = useMemo(() => formatReadableJson(text), [text]);
  const long = formatted.length > PREVIEW_CHARS;
  return <div className={className}>
    <pre id={id} className="audit-terminal select-text text-xs">{(long && !full ? formatted.slice(0, PREVIEW_CHARS) : formatted) || "—"}</pre>
    {long && <div className="mt-1 flex items-center gap-1">
      <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" aria-expanded={full} aria-controls={id}
        onClick={() => setFull(value => !value)}>{t(full ? "agent:collapse" : "agent:showFullContent")}</Button>
    </div>}
  </div>;
}

export const LogEntry = memo(function LogEntry({ row, call, agentId, agentName, finding, fileScan = false, onAgent, onFinding }: LogEntryProps) {
  const { t: translate } = useTranslation();
  const [open, setOpen] = useState(row.kind === "reasoning" && !!row.streaming);
  const detailId = useId();
  const event = row.kind === "event" ? row : undefined;
  const thought = row.kind === "reasoning" ? row : undefined;
  const eventType = row.eventType === "artifact_submitted" && event?.artifactType ? event.artifactType : row.eventType;
  const tag = fileScan
    ? call ? "TOOL" : thought ? (thought.channel === "thinking" ? "OUTPUT" : "THINK") : eventType.startsWith("finding") ? "VULN" : "SCAN"
    : call ? "TOOL" : thought ? (thought.channel === "thinking" ? "OUTPUT" : "THINK") : eventTags[eventType] ?? "INFO";
  const { icon: Icon, card } = LOG_TYPE_CONFIG[tag];
  const label = traceLabels[eventType] ?? traceLabels[row.eventType] ?? formatTitle(eventType);
  const localizedToken = (value?: string) => {
    if (!value) return "";
    if (value === "inconclusive") return translate("agent:statusInconclusive");
    if (value in statusLabels) return statusLabels[value];
    if (value === "accepted" || value === "downgraded" || value === "rejected_fp") {
      return verdictLabel(value as Parameters<typeof verdictLabel>[0]);
    }
    return "";
  };
  const toolTitle = call ? (toolLabelKeys[call.name] ? translate(toolLabelKeys[call.name]) : formatTitle(call.name)) : "";
  const rawEventText = event?.text === "submit_artifact" ? "" : event?.text ?? "";
  function localizeEventText(value: string): string {
    if (!value) return "";
    if (fileScan) {
      const started = value.match(/^File scan started for (\d+) file\(s\)$/);
      if (started) return translate("agent:fileScanStarted", { count: Number(started[1]) });
      const scanned = value.match(/^Scanned (.+): (\d+) issue\(s\)$/);
      if (scanned) return translate("agent:fileScanFileScanned", { file: scanned[1], count: Number(scanned[2]) });
      const failedFile = value.match(/^File scan failed for (.+): (.+)$/);
      if (failedFile) return translate("agent:fileScanFileFailed", { file: failedFile[1], error: failedFile[2] });
      const completed = value.match(/^File scan completed: (\d+) finding\(s\)$/);
      if (completed) return translate("agent:fileScanCompleted", { count: Number(completed[1]) });
      const fixed: Record<string, string> = {
        "File scan failed": "agent:fileScanFailed",
        "File scan cancelled": "agent:fileScanCancelled",
        "File scan partial": "agent:fileScanPartial",
      };
      if (fixed[value]) return translate(fixed[value]);
    }
    const exact = localizedToken(value);
    if (exact) return exact;
    if (phaseEvents.has(row.eventType)) {
      const phase = phaseLabel(value.toLowerCase());
      if (phase !== value) return phase;
    }
    if (agentEvents.has(row.eventType)) return agentNameLabel(value);
    if (value === "Repeated identical tool calls") return translate("agent:repeatedToolCallsWarning");
    const auditSummary = auditResultSummaryLabel(value);
    if (auditSummary !== value) return auditSummary;
    const sandboxFallback = value.match(/^Sandbox unavailable\. Continuing with the source index\.(?:\s*(.*))?$/);
    if (sandboxFallback) {
      const notice = translate("agent:sandboxUnavailableWarning");
      return sandboxFallback[1] ? `${notice} ${sandboxFallback[1]}` : notice;
    }
    const proof = value.match(/^([A-Za-z_]+)\s*\(([^)]+)\)\s*(?:[·/]\s*(.+))?$/);
    if (proof) {
      const status = localizedToken(proof[1].toLowerCase()) || proof[1];
      const tier = proof[2].startsWith("tier_")
        ? tierLabel(proof[2] as Parameters<typeof tierLabel>[0])
        : proof[2];
      return `${status}（${tier}）${proof[3] ? ` · ${proof[3]}` : ""}`;
    }
    const verdict = value.match(/^([A-Za-z_]+)\s*[·/]\s*(.+)$/);
    if (verdict) {
      const label = localizedToken(verdict[1].toLowerCase());
      if (label) return `${label} · ${verdict[2]}`;
    }
    return formatTitle(value);
  }
  const eventText = localizeEventText(rawEventText);
  const title = call ? toolTitle || translate("common:toolCalls") : thought ? (tag === "THINK" ? translate("agent:reasoningTrace") : translate("agent:agentOutput"))
    : eventText || (tag === "VULN" && formatTitle(finding?.title ?? "")) || label;
  const timestamp = call?.started ?? row.timestamp;
  const time = timestamp ? Date.parse(timestamp) : NaN;
  const toolState = call && toolStates[call.status];
  const statusParts = [
    event?.verdict ? verdictLabel(event.verdict as Parameters<typeof verdictLabel>[0]) : "",
    event?.verificationStatus ? (localizedToken(event.verificationStatus) || formatTitle(event.verificationStatus)) : "",
    event?.verificationTier ? tierLabel(event.verificationTier as Parameters<typeof tierLabel>[0]) : "",
  ].filter(Boolean);
  const status = statusParts.join(" / ");
  const StatusIcon = event?.verdict === "rejected_fp" ? XCircle : event?.verdict === "downgraded" ? ArrowDownRight : ShieldCheck;
  const expandable = !!(call || thought || event?.detail || event?.findingId);
  const severity = (event?.severity ?? (tag === "VULN" ? finding?.original_severity || finding?.severity : undefined))?.toLowerCase();
  const findingId = event?.findingId;
  return <li className={cn("select-text rounded-lg border border-l-[3px] transition-colors", card)}>
    <div className="overflow-x-auto custom-scrollbar">
      <div className="audit-log-header relative flex items-center gap-2 px-3 py-2.5 font-mono text-[11px]">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="audit-log-tag shrink-0 rounded border px-1.5 py-0.5 font-bold tracking-wider">{translate(tagLabelKeys[tag] ?? tag)}</span>
        <time dateTime={timestamp} className="shrink-0 tabular-nums text-muted-foreground">{Number.isFinite(time) ? timeFormats[uiLocale()].format(time) : "—"}</time>
        <Zap aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/50" />
        <span className="audit-log-title min-w-0 flex-1 truncate text-xs font-medium text-foreground" title={title}>
          {title}{call?.input && <span className="ml-2 font-normal text-muted-foreground">{formatTitle(call.input.slice(0, 120).replace(/\s+/g, " ")).slice(0, 120)}</span>}
        </span>
        {toolState && <span title={translate(toolState.labelKey)} className={cn("inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 uppercase", toolState.color)}>
          <toolState.icon className={cn("size-3", call?.status === "running" && "motion-safe:animate-spin")} /><span className="audit-tool-state">{translate(toolState.labelKey)}</span>
        </span>}
        {status && <span title={status} className="audit-log-status audit-log-tag max-w-32 shrink-0 truncate rounded border px-1.5 py-0.5 uppercase">
          <StatusIcon className="audit-status-icon hidden size-3" /><span className="audit-status-text">{status}</span>
        </span>}
        {agentId && !fileScan && <button type="button" onClick={() => onAgent(agentId)} title={agentName} aria-label={translate("agent:filterByNamedAgent", { agentName })}
          className="audit-agent-badge relative z-10 max-w-[8rem] shrink-0 truncate rounded border border-primary/35 bg-primary/10 px-1.5 py-0.5 font-semibold text-primary hover:bg-primary/20">
          <Bot className="audit-agent-icon hidden size-3" /><span className="audit-agent-name">{agentName}</span>
        </button>}
        {call?.duration != null && <span className="shrink-0 rounded border border-border bg-card px-1.5 py-0.5 tabular-nums text-muted-foreground">{call.duration} ms</span>}
        {severity && <span className={cn("shrink-0 rounded px-1.5 py-0.5 font-semibold uppercase", SEVERITY_COLORS[severity] ?? SEVERITY_COLORS.info)}>{severityLabels[severity] ?? formatTitle(severity)}</span>}
        {findingId && <button type="button" aria-label={translate("agent:viewEvidenceChain")} title={translate("agent:viewEvidenceChain")} onClick={() => onFinding(findingId)}
          className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-primary hover:border-primary">
          <span className="audit-evidence-label">{translate("agent:viewEvidenceChain")}</span><ArrowRight className="size-3" />
        </button>}
        {expandable && <button type="button" aria-label={`${open ? translate("agent:collapse") : translate("common:expand")} ${title}`} aria-expanded={open} aria-controls={detailId}
          onClick={() => setOpen(!open)} className="grid size-6 shrink-0 place-items-center rounded border border-border bg-card text-muted-foreground hover:text-primary">
          <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        </button>}
      </div>
    </div>
    {thought && open && <div id={detailId} className="relative mx-3 mb-3">
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 rounded-full bg-violet-500/60" />
      <div className="pl-3.5 text-sm leading-relaxed text-foreground">
        <MarkdownContent content={thought.text} />
        {thought.streaming && <span aria-label={translate("agent:streaming")} className="audit-cursor ml-1 inline-block h-4 w-1.5 rounded-sm bg-violet-500 align-middle" />}
      </div>
    </div>}
    {open && expandable && !thought && <div id={detailId} className="mx-3 mb-3 overflow-hidden rounded-md border border-border bg-card text-foreground motion-safe:animate-in motion-safe:fade-in-0">
      <div className="break-words border-b border-border bg-muted/50 px-3 py-1 font-mono text-[11px] tracking-wider text-muted-foreground">{call ? translate("agent:inputOutput") : title}</div>
      {call ? <dl className="space-y-2 p-3 font-mono text-xs">
        <dt className="text-muted-foreground">{translate("agent:inputLabel")}</dt><dd><LogContent text={call.input} /></dd>
        <dt className="text-muted-foreground">{translate("agent:outputLabel")}</dt><dd><LogContent text={call.output} /></dd>
      </dl> : event?.reasoning ? <div className="space-y-2 p-3">
        <MarkdownContent content={event.reasoning} className="text-sm" />
        <details><summary className="w-fit cursor-pointer rounded font-mono text-[11px] text-muted-foreground">{translate("agent:eventData")}</summary>
          <LogContent text={event.detail} className="mt-1" /></details>
      </div> : <LogContent text={event?.detail || title} className="p-3" />}
    </div>}
  </li>;
});

export default LogEntry;
