import i18n from "@/i18n";
import { marked } from "marked";
import type { AgentFinding } from "@/shared/api/agentTasks";
import { locationLabel } from "./workbench";

export interface ExportOptions {
  includeCodeSnippets: boolean;
  includeRemediation: boolean;
  includeMetadata: boolean;
  compactMode: boolean;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  includeCodeSnippets: true,
  includeRemediation: true,
  includeMetadata: true,
  compactMode: false,
};

const codeFields = new Set(["code", "snippet", "codesnippet", "fixcode", "patch", "diff", "poccode", "pocoutput"]);
const remediationFields = new Set([
  "suggestion", "suggestions", "remediation", "recommendation", "recommendations", "fixdescription", "fixcode", "patch", "diff",
]);
const metadataFields = new Set([
  "id", "task", "taskid", "project", "projectid", "projectname", "system", "systeminfo", "candidateid", "sliceid", "signalid",
  "file", "filepath", "filename", "location", "linestart", "lineend", "linenumber", "columnnumber", "symbol", "createdat", "updatedat",
]);

function stripCodeFences(text: string): string {
  if (!text.includes("```") && !text.includes("~~~")) return text;
  let fence = "";
  return text.split(/\r?\n/).filter(line => {
    const marker = /^\s*(?:>\s*)*(?:(?:[-+*]|\d+[.)])\s+)?(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = "";
      return false;
    }
    if (!marker) return true;
    fence = marker[1];
    return false;
  }).join("\n");
}

// Use the report endpoint's structured fields so text inside a snippet or a
// multiline suggestion cannot masquerade as a new Markdown section.
export function serializeReportJson(data: unknown, options: ExportOptions): string {
  let report = typeof data === "string" ? JSON.parse(data) : data;
  if (!report || typeof report !== "object" || Array.isArray(report)) throw new Error("Invalid report");
  if (!options.includeMetadata) {
    const {
      security_score,
      total_findings,
      verified_findings,
      findings_rejected_fp,
      slices_total,
      slices_completed,
      signals_total,
      signals_triaged,
      severity_distribution,
    } = report.summary ?? {};
    report = {
      summary: {
        security_score,
        total_findings,
        verified_findings,
        findings_rejected_fp,
        slices_total,
        slices_completed,
        signals_total,
        signals_triaged,
        severity_distribution,
      },
      findings: report.findings,
    };
  }
  return JSON.stringify(report, (key, value) => {
    const field = key.replace(/_/g, "").toLowerCase();
    if (!options.includeMetadata && (metadataFields.has(field) || field.endsWith("metadata"))) return undefined;
    if (!options.includeRemediation && remediationFields.has(field)) return undefined;
    if (!options.includeCodeSnippets) {
      if (codeFields.has(field)) return undefined;
      if (typeof value === "string") return stripCodeFences(value);
    }
    return value;
  }, options.compactMode ? undefined : 2);
}

interface FilteredReport {
  report_metadata?: {
    project_name?: string | null;
    task_id?: string | null;
    engine_version?: string | null;
    engine_mode?: string | null;
    audit_profile?: string | null;
    generated_at?: string | null;
    task_status?: string | null;
    task_note?: string | null;
    duration_seconds?: number | null;
  };
  summary?: {
    security_score?: number | null;
    total_files_analyzed?: number | null;
    total_findings?: number | null;
    verified_findings?: number | null;
    findings_rejected_fp?: number | null;
    slices_completed?: number | null;
    slices_total?: number | null;
    signals_triaged?: number | null;
    signals_total?: number | null;
    severity_distribution?: Partial<Record<string, number>> | null;
  };
  findings: Partial<AgentFinding>[];
}

function markdownCell(value: unknown): string {
  const text = (value == null ? "" : String(value)).replace(/\s*\r?\n\s*/g, " ").trim();
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

function markdownLine(value: unknown): string {
  return (value == null ? "" : String(value)).replace(/\s+/g, " ").trim();
}

function blockText(value: unknown): string {
  return (value == null ? "" : String(value)).replace(/\r\n/g, "\n").trim();
}

function inlineCode(value: unknown, inTableCell = false): string {
  let text = markdownLine(value);
  if (inTableCell) text = text.replace(/\|/g, "\\|");
  let longestRun = 0;
  for (const match of text.matchAll(/`+/g)) longestRun = Math.max(longestRun, match[0].length);
  const fence = "`".repeat(Math.max(1, longestRun + 1));
  const padding = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${padding}${text}${padding}${fence}`;
}

function fencedCode(value: unknown, language = ""): string {
  const code = value == null ? "" : String(value).replace(/\r\n/g, "\n");
  let longest = 2;
  for (const match of code.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  const fence = "`".repeat(longest + 1);
  return [fence + language, code, fence].join("\n");
}

function ratio(value: number, total: number): string {
  if (total <= 0) return `${value}/${total}`;
  return `${value}/${total} (${Math.round((value * 100) / total)}%)`;
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

function scoreValue(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return i18n.t("agent:unscored");
  }
  return String(value);
}

function formatReportDate(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return markdownLine(value);
  return `${parsed.toISOString().slice(0, 10)} ${parsed.toISOString().slice(11, 16)} UTC`;
}

function localizedWithCode(
  value: string | null | undefined,
  keys: Record<string, string>,
  inTableCell = false,
): string {
  if (!value) return "";
  const normalized = value.toLowerCase();
  const label = keys[normalized] ? i18n.t(keys[normalized]) : "";
  const code = inlineCode(normalized, inTableCell);
  return label ? `${label} (${code})` : code;
}

const severityKeys: Record<string, string> = {
  critical: "common:critical",
  high: "agent:high",
  medium: "agent:medium",
  low: "agent:low",
  info: "agent:severityInfo",
};

const statusKeys: Record<string, string> = {
  pending: "common:pending",
  running: "common:running",
  completed: "common:completed",
  failed: "common:failed",
  cancelled: "common:cancelled",
  paused: "common:paused",
};

const verificationKeys: Record<string, string> = {
  tier_a_poc: "agent:tierAPocReproduced",
  tier_b_script: "agent:tierBScriptVerified",
  tier_c_static: "agent:tierCStaticEvidenceChainConfirmed",
  legacy_verified: "agent:legacyV1",
  unverified: "agent:awaitingVerification",
};

const verdictKeys: Record<string, string> = {
  accepted: "agent:accepted",
  downgraded: "agent:acceptedAtLowerSeverity",
  rejected_fp: "agent:falsePositiveRejected",
};

export function filteredReportMarkdown(json: string): string {
  const { report_metadata: meta, summary, findings }: FilteredReport = JSON.parse(json);
  if (!Array.isArray(findings)) throw new Error("Missing report findings");

  const active = findings.filter((finding) => finding.critic_verdict !== "rejected_fp");
  const total = active.length;
  const verified = active.filter((finding) => finding.is_verified).length;
  const rejected = numberValue(summary?.findings_rejected_fp);
  const projectName = meta?.project_name ? markdownLine(meta.project_name) : "";
  const lines = [
    `# QZAUDIT ${i18n.t("agent:securityAuditReport")}${projectName ? ` — ${projectName}` : ""}`,
  ];

  const metadataRows: Array<[string, string]> = [];
  if (meta?.task_id) metadataRows.push([i18n.t("agent:taskId"), inlineCode(meta.task_id, true)]);
  const engine = [meta?.engine_version, meta?.engine_mode].filter(Boolean).join(" / ");
  if (engine) metadataRows.push([i18n.t("agent:analysisEngine"), inlineCode(engine, true)]);
  if (meta?.audit_profile) {
    metadataRows.push([i18n.t("agent:auditProfile"), inlineCode(meta.audit_profile, true)]);
  }
  if (meta?.task_status) {
    metadataRows.push([i18n.t("agent:taskStatus"), localizedWithCode(meta.task_status, statusKeys, true)]);
  }
  if (summary?.total_files_analyzed != null) {
    metadataRows.push([i18n.t("agent:filesAnalyzed"), numberValue(summary.total_files_analyzed).toString()]);
  }
  const generatedAt = formatReportDate(meta?.generated_at);
  if (generatedAt) metadataRows.push([i18n.t("agent:reportGeneratedAt"), generatedAt]);
  if (meta?.task_note) {
    metadataRows.push([i18n.t("agent:taskNote"), markdownCell(meta.task_note)]);
  }

  if (metadataRows.length) {
    lines.push(
      "",
      `## ${i18n.t("agent:reportInformation")}`,
      "",
      `| ${i18n.t("agent:reportField")} | ${i18n.t("agent:reportValue")} |`,
      "| --- | --- |",
      ...metadataRows.map(([label, value]) => `| ${markdownCell(label)} | ${value} |`),
    );
  }

  const slicesCompleted = numberValue(summary?.slices_completed);
  const slicesTotal = numberValue(summary?.slices_total);
  const signalsTriaged = numberValue(summary?.signals_triaged);
  const signalsTotal = numberValue(summary?.signals_total);
  const conclusion = total > 0
    ? i18n.t("agent:reportConclusionFindings", { total, verified, rejected })
    : slicesCompleted === 0 && slicesTotal > 0
      ? i18n.t("agent:reportConclusionNoSlices")
      : i18n.t("agent:reportConclusionNoFindings");

  lines.push(
    "",
    `## ${i18n.t("agent:executionSummary")}`,
    "",
    `> **${i18n.t("agent:auditConclusion")}**: ${conclusion}`,
    "",
    `| ${i18n.t("agent:metric")} | ${i18n.t("agent:reportResult")} |`,
    "| --- | --- |",
    `| ${markdownCell(i18n.t("common:securityScore"))} | ${markdownCell(scoreValue(summary?.security_score))} |`,
    `| ${markdownCell(i18n.t("agent:activeFindings"))} | ${total} |`,
    `| ${markdownCell(i18n.t("agent:verifiedFindings"))} | ${markdownCell(ratio(verified, total))} |`,
    `| ${markdownCell(i18n.t("agent:criticFiltered"))} | ${rejected} |`,
    `| ${markdownCell(i18n.t("agent:sliceCoverage"))} | ${markdownCell(ratio(slicesCompleted, slicesTotal))} |`,
    `| ${markdownCell(i18n.t("agent:sastSignalTriage"))} | ${markdownCell(ratio(signalsTriaged, signalsTotal))} |`,
  );

  const severityCounts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  let otherFindings = 0;
  for (const finding of active) {
    const severity = (finding.severity ?? "low").toLowerCase();
    if (severity in severityCounts) severityCounts[severity] += 1;
    else otherFindings += 1;
  }

  lines.push(
    "",
    `## ${i18n.t("agent:severityDistribution")}`,
    "",
    `| ${i18n.t("agent:severity")} | ${i18n.t("agent:count")} |`,
    "| --- | ---: |",
    `| ${i18n.t(severityKeys.critical)} | ${severityCounts.critical} |`,
    `| ${i18n.t(severityKeys.high)} | ${severityCounts.high} |`,
    `| ${i18n.t(severityKeys.medium)} | ${severityCounts.medium} |`,
    `| ${i18n.t(severityKeys.low)} | ${severityCounts.low} |`,
  );
  if (otherFindings) {
    lines.push(`| ${markdownCell(i18n.t("agent:other"))} | ${otherFindings} |`);
  }

  if (active.length) {
    lines.push(
      "",
      `## ${i18n.t("agent:findingsOverview")}`,
      "",
      `| # | ${i18n.t("agent:severity")} | ${i18n.t("agent:findings")} | ${i18n.t("agent:primaryLocation")} | ${i18n.t("agent:verificationTier")} | ${i18n.t("agent:criticVerdict")} |`,
      "| ---: | --- | --- | --- | --- | --- |",
    );
    for (const [index, finding] of active.entries()) {
      const severity = (finding.severity ?? "low").toLowerCase();
      const severityLabel = severityKeys[severity] ? i18n.t(severityKeys[severity]) : severity.toUpperCase();
      const location = locationLabel(finding.file_path ?? null, finding.line_start, finding.line_end);
      const tier = localizedWithCode(finding.verification_tier, verificationKeys, true) || "N/A";
      const verdict = localizedWithCode(finding.critic_verdict, verdictKeys, true) || "N/A";
      lines.push(
        `| ${index + 1} | ${markdownCell(severityLabel)} | ${markdownCell(finding.title ?? "")} | ${location ? inlineCode(location, true) : "N/A"} | ${tier} | ${verdict} |`,
      );
    }
  }

  lines.push("", `## ${i18n.t("agent:findingDetails")}`, "");
  if (!active.length) {
    lines.push(i18n.t("agent:noActiveFindings"));
    return lines.join("\n") + "\n";
  }

  for (const [index, finding] of active.entries()) {
    if (index > 0) lines.push("---", "");
    const severity = (finding.severity ?? "low").toLowerCase();
    const severityLabel = severityKeys[severity] ? i18n.t(severityKeys[severity]) : severity.toUpperCase();
    const location = locationLabel(finding.file_path ?? null, finding.line_start, finding.line_end);
    const tier = localizedWithCode(finding.verification_tier, verificationKeys);
    const verdict = localizedWithCode(finding.critic_verdict, verdictKeys);
    const vulnerabilityType = finding.vulnerability_type || "N/A";
    lines.push(
      `### ${index + 1}. [${severity.toUpperCase()}] ${markdownLine(finding.title)}`,
      "",
      `- **${i18n.t("agent:severity")}**: ${severityLabel}`,
      `- **${i18n.t("agent:typeCwe")}**: ${inlineCode(vulnerabilityType)}${finding.cwe_id ? ` (${inlineCode(finding.cwe_id)})` : ""}`,
    );
    if (location) lines.push(`- **${i18n.t("agent:primaryLocation")}**: ${inlineCode(location)}`);
    lines.push(
      `- **${i18n.t("agent:verificationTier")}**: ${tier || inlineCode("unverified")}`,
      `- **${i18n.t("agent:criticVerdict")}**: ${verdict || "N/A"}`,
    );
    if (finding.critic_confidence != null && Number.isFinite(finding.critic_confidence)) {
      const confidence = Math.max(0, Math.min(1, finding.critic_confidence));
      lines.push(`- **${i18n.t("agent:criticConfidence")}**: ${Math.round(confidence * 100)}%`);
    }
    lines.push("");

    if (finding.description) {
      lines.push(
        `#### ${i18n.t("agent:vulnerabilityDescription")}`,
        "",
        blockText(finding.description),
        "",
      );
    }
    if (finding.critic_reasoning) {
      lines.push(
        `#### ${i18n.t("agent:adversarialReview")}`,
        "",
        blockText(finding.critic_reasoning),
        "",
      );
    }

    const evidenceChain = finding.evidence_chain ?? [];
    if (evidenceChain.length) {
      lines.push(`#### ${i18n.t("agent:crossFileEvidenceChain")}`, "");
      for (const step of evidenceChain) {
        const detail = [
          `${step.step}. **[${markdownLine(step.role || "propagator")}]**`,
          locationLabel(step.file_path, step.line_start, step.line_end)
            ? inlineCode(locationLabel(step.file_path, step.line_start, step.line_end))
            : "",
          step.symbol ? `· ${inlineCode(step.symbol)}` : "",
          step.explanation ? `— ${markdownLine(step.explanation)}` : "",
        ].filter(Boolean).join(" ");
        lines.push(detail);
        if (step.code_snippet) lines.push("", fencedCode(step.code_snippet), "");
      }
      if (lines[lines.length - 1] !== "") lines.push("");
    } else if (finding.code_snippet) {
      lines.push(fencedCode(finding.code_snippet), "");
    }

    const remediation = finding.fix_description || finding.suggestion;
    if (remediation) {
      lines.push(`#### ${i18n.t("common:remediation")}`, "", blockText(remediation), "");
    }
    if (finding.fix_code) {
      lines.push(`#### ${i18n.t("agent:reportPatch")}`, "", fencedCode(finding.fix_code, "diff"), "");
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}

// Remove layout separators while preserving paragraph boundaries and code whitespace.
export function compactMarkdown(markdown: string): string {
  const blocks = marked.lexer(markdown).filter(token => token.type !== "space" && token.type !== "hr");
  return blocks.map((token, index) => {
    const gap = index && token.type === "paragraph" && blocks[index - 1].type === "paragraph" ? "\n" : "";
    return gap + token.raw.trimEnd();
  }).join("\n") + "\n";
}
