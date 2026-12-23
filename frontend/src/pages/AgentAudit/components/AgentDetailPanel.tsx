import { useTranslation } from "react-i18next";
import { Bot, Clock3, Layers3 } from "lucide-react";
import { formatNumber, formatTokenCount } from "@/shared/utils/utils";
import type { AgentDetailPanelProps } from "../types";
import { agentNameLabel, agentRoleLabel, auditResultSummaryLabel, statusLabels } from "../workbench";
import { Tag } from "./WorkbenchUI";

export function AgentDetailPanel({ agentId, node, slice, onSlice }: AgentDetailPanelProps) {
  const { t: translate } = useTranslation();
  const name = agentNameLabel(node?.agent_name || "") || agentNameLabel(agentId);
  const metrics = node
    ? [
      { label: translate("agent:iterations"), value: node.iterations, token: false },
      { label: translate("common:toolCalls"), value: node.tool_calls, token: false },
      { label: "Token", value: node.tokens_used, token: true },
    ] as const
    : [];
  return <div className="select-text space-y-2.5 font-mono text-xs motion-safe:animate-in motion-safe:fade-in-0">
    <div className="space-y-1.5 rounded-lg border border-primary/35 bg-primary/10 p-3">
      <div className="flex items-center gap-2"><Bot className="size-4 shrink-0 text-primary" /><strong className="min-w-0 flex-1 break-words text-sm">{name}</strong>
        {node && <Tag>{statusLabels[node.status] ?? node.status}</Tag>}
      </div>
      {node && <div className="flex flex-wrap items-center gap-x-3 text-muted-foreground">
        <span>{agentRoleLabel(node.role || node.agent_type)}</span>
        {node.duration_ms != null && <span className="inline-flex items-center gap-1"><Clock3 className="size-3" />{node.duration_ms.toLocaleString()} ms</span>}
      </div>}
    </div>
    {node ? <>
      <dl className="grid grid-cols-3 gap-1.5 text-center">
        {metrics.map(metric =>
          <div key={metric.label} className="rounded-md border border-border bg-card p-2">
            <dt className="text-[11px] text-muted-foreground">{metric.label}</dt>
            <dd
              title={metric.token
                ? `${formatNumber(metric.value ?? 0)} ${translate("common:tokenUnit")}`
                : undefined}
              className="font-bold tabular-nums"
            >
              {metric.token
                ? formatTokenCount(metric.value)
                : (metric.value ?? 0).toLocaleString()}
            </dd>
          </div>)}
      </dl>
      {node.slice_id && onSlice && <button type="button" className="flex w-full items-center gap-2 rounded-lg border border-border bg-card p-2.5 text-left hover:border-primary/50" onClick={() => onSlice(node.slice_id!)}>
        <Layers3 className="size-4 shrink-0 text-primary" /><span className="min-w-0"><span className="block text-[11px] text-muted-foreground">{translate("agent:assignedSlices")}</span>
          <span className="break-all text-primary">{slice?.title || slice?.slice_key || node.slice_id}</span></span>
      </button>}
      {node.task_description && <section className="select-text rounded-lg border border-border bg-card p-2.5">
        <h3 className="mb-1 font-mono text-[11px] text-muted-foreground">{translate("agent:currentTask")}</h3>
        <p className="whitespace-pre-wrap break-words">{node.task_description}</p>
      </section>}
      {node.result_summary && <section className="select-text rounded-lg border border-border bg-card p-2.5">
        <h3 className="mb-1 font-mono text-[11px] text-muted-foreground">{translate("agent:executionSummary")}</h3>
        <p className="whitespace-pre-wrap break-words">{auditResultSummaryLabel(node.result_summary)}</p>
      </section>}
      <p className="text-[11px] text-muted-foreground">{translate("agent:findings")} {node.findings_count ?? 0}{!!node.children?.length && translate("agent:childAgents", { length: node.children.length })}</p>
    </> : <p className="text-muted-foreground">{translate("agent:noExecutionTreeRecordsForThisAgent")}</p>}
  </div>;
}

export default AgentDetailPanel;
