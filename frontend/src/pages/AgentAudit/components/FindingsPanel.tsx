import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { Check, ChevronDown, FileCode2, GitPullRequest, Languages, Loader2, ShieldCheck, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getFindingTranslationEnabled,
  translateAgentFinding,
  updateAgentFinding,
  type AgentFinding,
  type EvidenceStep,
  type FindingTranslation,
} from "@/shared/api/agentTasks";
import { cn } from "@/shared/utils/utils";
import { formatTitle } from "../utils";
import { Empty, EvidenceCode, FilterSelect, RecordFields, Severity, Tag } from "./WorkbenchUI";
import { MarkdownContent } from "./MarkdownContent";
import { findingGroup, groupLabels, locationLabel, orderedEvidence, severityLabels, statusLabels, tierLabel, verdictLabel, vulnerabilityTypeLabel, type FindingGroup } from "../workbench";

const roleLabelKeys: Record<string, string> = {
  source: "agent:evidenceRoleSource",
  propagator: "agent:evidenceRolePropagator",
  sanitizer_bypass: "agent:evidenceRoleSanitizerBypass",
  sink: "agent:evidenceRoleSink",
};

const triageActions = [
  { status: "confirmed", label: "agent:confirmVulnerability" },
  { status: "needs_review", label: "agent:suspiciousNeedsReview" },
  { status: "false_positive", label: "agent:markAsFalsePositive" },
  { status: "fixed", label: "agent:markAsFixed" },
] as const;

const emptyFilters = { search: "", severity: "", vulnerabilityType: "", status: "" };

export function EvidenceChainViewer({ steps, translation }: {
  steps: EvidenceStep[]; translation?: FindingTranslation | null;
}) {
  const { t: translate } = useTranslation();
  return <section aria-label={translate("agent:crossFileEvidenceChain")} className="select-text space-y-3">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><GitPullRequest size={16} />{translate("agent:crossFileEvidenceChain")}</h3>
    <ol className="ml-2 space-y-3 border-l border-border">
      {orderedEvidence(steps).map((step, index) => {
        const originalIndex = steps.indexOf(step);
        const translatedExplanation = translation?.evidence_chain?.[originalIndex]?.explanation;
        const explanation = translatedExplanation || step.explanation;
        return <li key={`${step.step}-${index}`} className="relative pl-5">
        <span aria-hidden="true" className="absolute -left-[5px] top-2 size-2 rounded-full bg-primary ring-4 ring-card" />
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Tag>{roleLabelKeys[step.role] ? translate(roleLabelKeys[step.role]) : step.role}</Tag>
          <span className="break-all font-mono text-xs">{locationLabel(step.file_path, step.line_start, step.line_end)}</span>
          {step.symbol && <code className="break-all text-xs text-muted-foreground">{step.symbol}</code>}
        </div>
        {explanation && <p className="mt-1.5 whitespace-pre-wrap text-sm">{explanation}</p>}
        {step.code_snippet && <details className="mt-1">
          <summary className="w-fit cursor-pointer rounded py-1 text-xs font-medium text-primary">{translate("agent:viewCode")}</summary>
          <EvidenceCode code={step.code_snippet} start={step.line_start} />
        </details>}
      </li>;
      })}
    </ol>
  </section>;
}

export function CriticReviewCard({ finding, translation }: {
  finding: AgentFinding; translation?: FindingTranslation | null;
}) {
  const { t: translate } = useTranslation();
  const verdict = finding.critic_verdict;
  const attackPreconditions = translation?.attack_preconditions || finding.attack_preconditions;
  const criticReasoning = translation?.critic_reasoning || finding.critic_reasoning;
  return <section className="select-text space-y-3 rounded-lg border border-border bg-background/60 p-4">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="mr-auto flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={16} />{translate("agent:criticReview")}</h3>
      <Tag className={verdict === "rejected_fp" ? "bg-amber-500/10" : verdict ? "bg-emerald-500/10" : ""}>{verdictLabel(verdict)}</Tag>
    </div>
    <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
      {finding.critic_confidence != null && <div><dt className="text-muted-foreground">{translate("agent:criticConfidence")}</dt><dd>{Math.round(finding.critic_confidence * 100)}%</dd></div>}
      {finding.hard_gate_passed != null && <div><dt className="text-muted-foreground">{translate("agent:hardgate")}</dt><dd>{finding.hard_gate_passed ? translate("common:passed") : translate("agent:failed")}</dd></div>}
      {finding.original_severity && <div><dt className="text-muted-foreground">{translate("agent:originalSeverity")}</dt><dd>{severityLabels[finding.original_severity] ?? finding.original_severity}</dd></div>}
    </dl>
    {attackPreconditions && <div><h4 className="text-xs font-semibold text-muted-foreground">{translate("agent:attackPrerequisites")}</h4><p className="mt-1 whitespace-pre-wrap text-sm">{attackPreconditions}</p></div>}
    {criticReasoning && <div><h4 className="text-xs font-semibold text-muted-foreground">{translate("agent:verdictRationale")}</h4><MarkdownContent content={criticReasoning} className="mt-1 text-sm" /></div>}
    {!!finding.counter_evidence?.length && <div><h4 className="text-xs font-semibold text-muted-foreground">{translate("agent:counterevidenceCheck")}</h4>
      <ul className="mt-1 space-y-1">{finding.counter_evidence.map((check, i) => {
        const translatedCheck = translation?.counter_evidence?.[i];
        const record: Record<string, unknown> = { ...check };
        if (translatedCheck?.note) record.note = translatedCheck.note;
        if (translatedCheck?.observation) record.observation = translatedCheck.observation;
        return <li key={i} className="rounded border border-border px-3"><RecordFields record={record} /></li>;
      })}</ul>
    </div>}
  </section>;
}

function TriageControls({ finding, legacy, canTriage, refresh, fileScan = false }: { finding: AgentFinding; legacy: boolean; canTriage: boolean; refresh: () => void; fileScan?: boolean }) {
  const { t: translate } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function triage(status: string) {
    if (saving || legacy || !canTriage) return;
    setSaving(true);
    setError("");
    try {
      await updateAgentFinding(finding.task_id, finding.id, { status });
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : translate("agent:couldNotUpdateStatus"));
    } finally {
      setSaving(false);
    }
  }
  return <div className="space-y-2 rounded-lg border border-border bg-background/60 px-3 py-2">
    <div className="flex flex-wrap items-center gap-2">
      {!fileScan && (
        <span className="inline-flex items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">{translate("agent:verificationConclusion")}</span>
          <Tag>{tierLabel(finding.verification_tier, legacy)}</Tag>
        </span>
      )}
      <span className="mr-auto text-xs text-muted-foreground">{translate("agent:manualTriage")} <strong className="font-medium text-foreground">{statusLabels[finding.status] ?? finding.status}</strong></span>
      {!legacy && canTriage && triageActions.map(({ status, label }) =>
        <Button key={status} size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={saving || finding.status === status} onClick={() => void triage(status)}>
          {finding.status === status && <Check size={12} />}{translate(label)}
        </Button>)}
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{translate("common:updateFailed")} {error}</p>}
  </div>;
}

function VerificationCard({ finding, legacy, translation }: {
  finding: AgentFinding; legacy: boolean; translation?: FindingTranslation | null;
}) {
  const { t: translate } = useTranslation();
  const remediation = translation?.fix_description || translation?.suggestion || finding.fix_description || finding.suggestion;
  return <section className="space-y-3 rounded-lg border border-border bg-background/60 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><FileCode2 size={16} />{translate("agent:verificationAndRemediation")}</h3>
      <Tag>{tierLabel(finding.verification_tier, legacy)}</Tag>
    </div>
    {finding.poc_code && <details><summary className="cursor-pointer rounded text-sm">{translate("agent:verificationScriptPoc")}</summary>
      <EvidenceCode code={finding.poc_code} />
    </details>}
    {!!finding.poc_steps?.length && <div><h4 className="text-xs font-semibold text-muted-foreground">{translate("agent:verificationSteps")}</h4>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">{finding.poc_steps.map((step, idx) => <li key={idx} className="whitespace-pre-wrap">{translation?.poc_steps?.[idx] || step}</li>)}</ol>
    </div>}
    {finding.poc_output && <details><summary className="cursor-pointer rounded text-sm">{translate("agent:sandboxOutput")}</summary>
      <pre className="mt-2 max-h-60 select-text overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">{finding.poc_output}</pre>
    </details>}
    {remediation && <div><h4 className="text-xs font-semibold text-muted-foreground">{translate("common:remediation")}</h4>
      <p className="mt-1 whitespace-pre-wrap text-sm">{remediation}</p></div>}
    {finding.fix_code && <details><summary className="cursor-pointer rounded text-sm">{translate("agent:fixDiff")}</summary><EvidenceCode code={finding.fix_code} diff /></details>}
  </section>;
}

function ScanRemediationCard({ finding, translation }: {
  finding: AgentFinding; translation?: FindingTranslation | null;
}) {
  const { t: translate } = useTranslation();
  const description = translation?.description || finding.description;
  const remediation = translation?.fix_description || translation?.suggestion || finding.fix_description || finding.suggestion;
  return <section className="space-y-3 rounded-lg border border-border bg-background/60 p-4">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><Wrench size={16} />{translate("agent:fileScanRemediationAndTriage")}</h3>
    {description && <p className="whitespace-pre-wrap text-sm leading-relaxed">{description}</p>}
    {remediation && <div><h4 className="text-xs font-semibold text-muted-foreground">{translate("common:remediation")}</h4>
      <p className="mt-1 whitespace-pre-wrap text-sm">{remediation}</p></div>}
    {finding.fix_code && <details><summary className="cursor-pointer rounded text-sm">{translate("agent:fixDiff")}</summary><EvidenceCode code={finding.fix_code} diff /></details>}
  </section>;
}

export function FindingsPanel({ findings, legacy, canTriage, focusId, refresh, fileScan = false }: {
  findings: AgentFinding[]; legacy: boolean; canTriage: boolean; focusId: string | null; refresh: () => void; fileScan?: boolean;
}) {
  const { t: translate } = useTranslation();
  const focused = focusId ? findings.find(item => item.id === focusId || item.candidate_id === focusId) : undefined;
  const linked = useRef<HTMLElement>(null);
  useEffect(() => { linked.current?.scrollIntoView?.({ block: "nearest" }); }, [focused?.id]);
  const [chosenGroup, setGroup] = useState<FindingGroup | "scan" | null>(null);
  const [filters, setFilters] = useState(emptyFilters);
  const [openId, setOpenId] = useState<string | null>();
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
      for (const item of findings) {
        if (item.translation) next[item.id] = item.translation;
      }
      return next;
    });
    setShowTranslation(previous => {
      const next = { ...previous };
      for (const item of findings) {
        if (item.translation && next[item.id] === undefined) next[item.id] = true;
      }
      return next;
    });
  }, [findings]);

  async function toggleTranslation(finding: AgentFinding) {
    const existing = translations[finding.id] ?? finding.translation;
    if (existing) {
      setShowTranslation(previous => ({ ...previous, [finding.id]: !previous[finding.id] }));
      return;
    }
    if (translating[finding.id]) return;
    setTranslating(previous => ({ ...previous, [finding.id]: true }));
    try {
      const result = await translateAgentFinding(finding.task_id, finding.id);
      setTranslations(previous => ({ ...previous, [finding.id]: result.translation }));
      setShowTranslation(previous => ({ ...previous, [finding.id]: true }));
    } catch (error) {
      const detail = isAxiosError(error) && typeof error.response?.data?.detail === "string"
        ? error.response.data.detail
        : translate("agent:translationFailed");
      toast.error(detail);
    } finally {
      setTranslating(previous => ({ ...previous, [finding.id]: false }));
    }
  }

  const { search, severity, vulnerabilityType, status } = filters;
  const keyword = search.trim().toLowerCase();
  const hasFilters = Boolean(keyword || severity || vulnerabilityType || status || chosenGroup);
  const vulnerabilityTypes = useMemo(() => (
    [...new Set(findings.map(finding => finding.vulnerability_type).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  ), [findings]);
  function changeFilter(key: keyof typeof filters, value: string) {
    setFilters(previous => ({ ...previous, [key]: value }));
    setOpenId(undefined);
  }
  function clearFilters() {
    setFilters(emptyFilters);
    setGroup(null);
    setOpenId(undefined);
  }
  const groups = useMemo(() => {
    const result: Record<FindingGroup | "scan", AgentFinding[]> = { confirmed: [], static: [], review: [], rejected: [], scan: [] };
    for (const finding of findings) {
      if (severity && severity !== finding.severity) continue;
      if (vulnerabilityType && vulnerabilityType !== finding.vulnerability_type) continue;
      if (status && status !== (finding.status === "open" ? "new" : finding.status)) continue;
      if (keyword && ![finding.title, finding.file_path, finding.cwe_id, finding.vulnerability_type, finding.description]
        .some(field => field?.toLowerCase().includes(keyword))) continue;
      result[fileScan ? "scan" : findingGroup(finding, legacy)].push(finding);
    }
    return result;
  }, [fileScan, findings, legacy, severity, vulnerabilityType, status, keyword]);
  const available: (FindingGroup | "scan")[] = fileScan ? ["scan"] : legacy ? ["confirmed", "review"] : ["confirmed", "static", "review", "rejected"];
  const group = fileScan ? "scan" : chosenGroup ?? (focused && available.find(key => groups[key].includes(focused))) ?? available.find(key => groups[key].length) ?? "confirmed";
  const items = groups[group];
  const initial = focused ? items.find(item => item.id === focused.id) : undefined;
  const expanded = openId === undefined ? initial?.id : openId;

  return <div className="space-y-4">
    {focusId && !focused && <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
      {translate("agent:linkedFindingHasNotLoaded")}<button type="button" onClick={refresh} className="rounded px-1 text-primary hover:underline">{translate("agent:refreshFindings")}</button>
    </div>}
    <div className="-mx-4 sticky top-0 z-10 flex flex-col gap-2 border-b border-border/70 bg-background/95 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80 lg:-mx-5 lg:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <div aria-label={translate("agent:findingGroups")} role="group" className="flex flex-wrap gap-1">
          {available.map(key => <button key={key} type="button" aria-pressed={group === key}
            className={cn("h-8 rounded-full border border-border px-2 text-[11px] transition-colors hover:bg-muted", group === key && "border-primary/50 bg-primary/10 font-semibold")}
            onClick={() => { setGroup(key); setOpenId(undefined); }}>
            {key === "scan" ? translate("agent:scanFindings") : legacy && key === "confirmed" ? translate("common:verified") : groupLabels[key]} <span className="ml-0.5 font-mono tabular-nums">{groups[key].length}</span>
          </button>)}
        </div>
        <FilterSelect aria-label={translate("agent:severity")} value={severity} onChange={e => changeFilter("severity", e.target.value)} className="w-28 shrink-0">
          <option value="">{translate("agent:allSeverities")}</option>
          {Object.entries(severityLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </FilterSelect>
        <FilterSelect aria-label={translate("agent:vulnerabilityType")} value={vulnerabilityType} onChange={e => changeFilter("vulnerabilityType", e.target.value)} className="w-36 shrink-0">
          <option value="">{translate("audit:allTypes")}</option>
          {vulnerabilityTypes.map(type => <option key={type} value={type}>{vulnerabilityTypeLabel(type)}</option>)}
        </FilterSelect>
        <FilterSelect aria-label={translate("audit:triageStatus")} value={status} onChange={e => changeFilter("status", e.target.value)} className="w-[8.5rem] shrink-0">
          <option value="">{translate("agent:allTriageStatuses")}</option>
          <option value="new">{translate("agent:newOrOpen")}</option>
          <option value="static_confirmed">{statusLabels.static_confirmed}</option>
          {triageActions.map(action => <option key={action.status} value={action.status}>{statusLabels[action.status]}</option>)}
        </FilterSelect>
      </div>
      <div className="relative">
        <Input type="search" aria-label={translate("agent:searchFindings")} placeholder={translate("agent:searchFindings")}
          value={search} onChange={e => changeFilter("search", e.target.value)} className="h-9 w-full pl-3 pr-9 py-1 text-sm" />
        {hasFilters && <button type="button" onClick={clearFilters} aria-label={translate("agent:clearFilters")} title={translate("agent:clearFilters")}
          className="absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-4" />
        </button>}
      </div>
    </div>
    {items.length === 0 && <Empty>{findings.length ? translate("agent:noFindingsMatchTheseFilters") : translate("agent:noFindingsYet")}</Empty>}
    <div className="space-y-2">
      {items.map((item, index) => {
        const open = expanded === item.id;
        const translation = translations[item.id] ?? item.translation ?? null;
        const translated = Boolean(translation && showTranslation[item.id]);
        const activeTranslation = translated ? translation : null;
        const displayTitle = activeTranslation?.title || item.title;
        const displayDescription = activeTranslation?.description || item.description;
        const isTranslating = Boolean(translating[item.id]);
        const translationLabel = translation
          ? translate(translated ? "agent:showOriginalText" : "agent:showTranslatedText")
          : translate("agent:translateToChinese");
        return <article key={item.id} ref={item.id === focused?.id ? linked : undefined} className={cn("min-w-0 overflow-hidden rounded-lg border border-border bg-card", open && "border-primary/35")}>
          <div role="button" tabIndex={0} aria-expanded={open} aria-controls={`finding-${item.id}`}
            className="flex w-full cursor-pointer select-text items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            onClick={() => {
              if (window.getSelection()?.toString()) return;
              setOpenId(open ? null : item.id);
            }}
            onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                setOpenId(open ? null : item.id);
              }
            }}>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-5 min-w-7 shrink-0 items-center justify-center rounded border border-border bg-muted/50 px-1.5 font-mono text-[11px] font-semibold leading-none text-muted-foreground">#{index + 1}</span>
                <Severity value={item.severity} /><strong className="break-words text-sm">{formatTitle(displayTitle) || translate("agent:vulnerabilityFindings")}</strong>
                {translated && <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">{translate("agent:machineTranslation")}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {item.cwe_id && <span>{item.cwe_id}</span>}
                <span className="break-all font-mono">{locationLabel(item.file_path, item.line_start, item.line_end)}</span>
                {!fileScan && <span>{tierLabel(item.verification_tier, legacy)}</span>}
              </div>
            </div>
            {translationEnabled && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isTranslating}
                aria-label={translationLabel}
                title={translationLabel}
                onClick={event => {
                  event.stopPropagation();
                  void toggleTranslation(item);
                }}
                onKeyDown={event => event.stopPropagation()}
                className="h-7 shrink-0 gap-1 border-violet-500/35 bg-violet-500/10 px-2 text-[11px] text-violet-700 hover:bg-violet-500/20 dark:text-violet-300"
              >
                {isTranslating ? <Loader2 className="size-3 motion-safe:animate-spin" aria-hidden="true" /> : <Languages className="size-3" aria-hidden="true" />}
                {isTranslating ? translate("agent:translating") : translationLabel}
              </Button>
            )}
            <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground motion-safe:transition-transform", open && "rotate-180")} />
          </div>
          {open && <div id={`finding-${item.id}`} className="select-text space-y-4 border-t border-border p-4 motion-safe:animate-in motion-safe:fade-in-0">
            <TriageControls finding={item} legacy={legacy} canTriage={canTriage} refresh={refresh} fileScan={fileScan} />
            {!fileScan && displayDescription && <p className="whitespace-pre-wrap text-sm leading-relaxed">{displayDescription}</p>}
            {item.evidence_chain?.length ? <EvidenceChainViewer steps={item.evidence_chain} translation={activeTranslation} />
              : item.code_snippet && <EvidenceCode code={item.code_snippet} start={item.line_start ?? 1} />}
            {!legacy && !fileScan && <CriticReviewCard finding={item} translation={activeTranslation} />}
            {fileScan ? <ScanRemediationCard finding={item} translation={activeTranslation} />
              : <VerificationCard finding={item} legacy={legacy} translation={activeTranslation} />}
          </div>}
        </article>;
      })}
    </div>
  </div>;
}
