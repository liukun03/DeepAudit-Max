import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { AuditSastSignal } from "@/shared/api/agentTasks";
import { Button } from "@/components/ui/button";
import { Empty, EvidenceCode, FilterSelect, Severity, Tag } from "./WorkbenchUI";
import { locationLabel, statusLabels } from "../workbench";
import { formatTitle } from "../utils";

const tools = ["semgrep", "opengrep", "bandit", "gitleaks", "osv-scanner", "joern", "codeql", "custom_rule"];
const triageStatuses = ["confirmed", "false_positive", "duplicate", "pending"];

function SignalRow({ item, focused, onFinding }: { item: AuditSastSignal; focused: boolean; onFinding: (id: string) => void }) {
  const { t: translate } = useTranslation();
  const findingId = item.linked_finding_id;
  const linked = useRef<HTMLDetailsElement>(null);
  const location = locationLabel(item.file_path, item.line_start, item.line_end);
  const message = formatTitle(item.message);
  useEffect(() => {
    if (focused && linked.current) {
      linked.current.open = true;
      linked.current.scrollIntoView?.({ block: "nearest" });
    }
  }, [focused]);
  return <details ref={linked} className={`group/signal min-w-0 ${focused ? "bg-primary/[0.04]" : ""}`}>
      <summary className="flex min-w-0 cursor-pointer list-none select-text items-center gap-2 px-3 py-2 marker:hidden hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
        <Severity value={item.severity} />
        <strong className="max-w-[40%] shrink-0 truncate font-mono text-xs sm:max-w-[14rem]" title={item.rule_id}>{item.rule_id}</strong>
        <Tag className="shrink-0">{statusLabels[item.triage_status] ?? item.triage_status}</Tag>
        <span className="min-w-0 flex-1 truncate text-xs" title={message}>{message}</span>
        <code className="hidden max-w-[15rem] shrink-0 truncate font-mono text-[11px] text-muted-foreground md:inline" title={location}>{location}</code>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/signal:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-2 border-t border-border px-3 py-2.5">
        <code className="block break-all font-mono text-xs text-muted-foreground md:hidden">{location}</code>
        {(item.cwe_id || item.cluster_key) && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {item.cwe_id && <Tag>{item.cwe_id}</Tag>}
            {item.cluster_key && <span className="break-all font-mono text-[11px] text-muted-foreground">{translate("agent:signalCluster")} {item.cluster_key}</span>}
          </div>
        )}
        {findingId && <Button size="sm" variant="outline" onClick={() => onFinding(findingId)}>{translate("agent:viewLinkedFinding")}</Button>}
        {item.snippet && <EvidenceCode code={item.snippet} start={item.line_start ?? 1} />}
      </div>
    </details>;
}

export function SignalsPanel({ signals, focusId, onFinding }: { signals: AuditSastSignal[]; focusId: string | null; onFinding: (id: string) => void }) {
  const { t: translate } = useTranslation();
  const [tool, setTool] = useState(() => signals.find(s => s.id === focusId)?.tool_name ?? "");
  const [status, setStatus] = useState("");
  const [limit, setLimit] = useState(() => Math.max(50, signals.filter(s => s.tool_name === tool).findIndex(s => s.id === focusId) + 1));
  const filtered = useMemo(() => signals.filter(item => (!tool || tool === item.tool_name) && (!status || status === item.triage_status)), [signals, tool, status]);
  const grouped = useMemo(() => {
    const groups = new Map<string, AuditSastSignal[]>();
    for (const item of filtered.slice(0, limit)) {
      const group = groups.get(item.tool_name);
      if (group) group.push(item);
      else groups.set(item.tool_name, [item]);
    }
    return groups;
  }, [filtered, limit]);
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <FilterSelect aria-label={translate("agent:signalSource")} value={tool} onChange={e => { setTool(e.target.value); setLimit(50); }}>
        <option value="">{translate("agent:allTools")}</option>
        {[...new Set([...tools, ...signals.map(item => item.tool_name)])].map(name => <option key={name}>{name}</option>)}
      </FilterSelect>
      <FilterSelect aria-label={translate("agent:signalTriageStatus")} value={status} onChange={e => { setStatus(e.target.value); setLimit(50); }}>
        <option value="">{translate("agent:allTriageStatuses")}</option>
        {[...new Set([...triageStatuses, ...signals.map(item => item.triage_status)])].map(key => <option key={key} value={key}>{statusLabels[key] ?? key}</option>)}
      </FilterSelect>
      <span className="ml-auto text-xs text-muted-foreground">{filtered.length} {translate("agent:signalCountUnit")}</span>
    </div>
    {!filtered.length && <Empty>{signals.length ? translate("agent:noSignalsMatchTheseFilters") : translate("agent:noSastSignalsYet")}</Empty>}
    <div className="space-y-3">
      {Array.from(grouped, ([name, items]) => {
        const total = filtered.filter(item => item.tool_name === name).length;
        return <section key={name} className="overflow-hidden rounded-lg border border-border bg-card">
          <header className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-1.5">
            <h3 className="font-mono text-xs font-semibold">{name}</h3>
            <span className="rounded bg-background/70 px-1.5 font-mono text-[10px] tabular-nums text-muted-foreground">{total}</span>
          </header>
          <div className="divide-y divide-border">
            {items.map(item => <SignalRow key={item.id} item={item} focused={item.id === focusId} onFinding={onFinding} />)}
          </div>
        </section>;
      })}
    </div>
    {filtered.length > limit && <Button variant="outline" size="sm" onClick={() => setLimit(limit + 50)}>{translate("agent:showMoreSignals")}</Button>}
  </section>;
}