/**
 * Agent Audit Utilities
 * Helper functions for the Agent Audit page
 */

import { uiLocale } from "@/i18n";
import { formatTokenCount } from "@/shared/utils/utils";
import type { AgentTreeNode, LogItem } from "./types";

/** Normalize display labels only. Evidence, arguments and tool output retain their original text. */
export function formatTitle(title: string): string {
  return title
    .replace(/[#*0-9]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200D\uFE0E\uFE0F\u{E0020}-\u{E007F}]/gu, "")
    .trim().replace(/^[:\-–—•·]\s*/, "").replace(/\s*·\s*/g, " / ").trim();
}

function expandNestedJson(value: unknown, depth = 0): unknown {
  if (depth > 6) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && trimmed.length <= 1_000_000) {
      try {
        return expandNestedJson(JSON.parse(trimmed), depth + 1);
      } catch {
        return value;
      }
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(item => expandNestedJson(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, expandNestedJson(item, depth + 1)]),
    );
  }
  return value;
}

const TRUNCATED_SUFFIX = /\s*\.\.\.\s*\((?:truncated|\d+\s+chars?\s+truncated)\)\s*$/i;

/** Close a JSON document that was cut mid-value so it can still be pretty-printed. */
function repairTruncatedJson(source: string): string | null {
  type Frame = { kind: "{" | "["; state: "keyOrEnd" | "colon" | "value" | "commaOrEnd" | "valueOrEnd"; keyStart?: number };
  const stack: Frame[] = [];
  let inString = false;
  let escape = false;
  let stringIsKey = false;
  let stringStart = -1;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escape) { escape = false; continue; }
      if (ch === "\\") { escape = true; continue; }
      if (ch === '"') {
        inString = false;
        const current = stack[stack.length - 1];
        if (current) current.state = current.kind === "{" && stringIsKey ? "colon" : "commaOrEnd";
      }
      continue;
    }
    if (ch === '"') {
      const current = stack[stack.length - 1];
      inString = true;
      escape = false;
      stringStart = i;
      stringIsKey = current?.kind === "{" && current.state === "keyOrEnd";
      if (stringIsKey && current) current.keyStart = i;
      continue;
    }
    if (/\s/.test(ch)) continue;
    const current = stack[stack.length - 1];
    if (ch === "{") { stack.push({ kind: "{", state: "keyOrEnd" }); continue; }
    if (ch === "[") { stack.push({ kind: "[", state: "valueOrEnd" }); continue; }
    if (ch === "}" || ch === "]") {
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) parent.state = "commaOrEnd";
      continue;
    }
    if (ch === ":") { if (current?.kind === "{") current.state = "value"; continue; }
    if (ch === ",") { if (current) current.state = current.kind === "{" ? "keyOrEnd" : "valueOrEnd"; continue; }
    let end = i;
    while (end < source.length && !/[\s,}\]]/.test(source[end])) end++;
    i = end - 1;
    if (current) current.state = "commaOrEnd";
  }

  const current = stack[stack.length - 1];
  let out: string;
  if (inString) {
    if (stringIsKey) {
      let cut = stringStart;
      while (cut > 0 && /\s/.test(source[cut - 1])) cut--;
      if (source[cut - 1] === ",") cut--;
      out = source.slice(0, Math.max(0, cut)).trimEnd();
      if (current) current.state = current.kind === "{" ? "keyOrEnd" : "valueOrEnd";
    } else {
      const end = escape ? source.length - 1 : source.length;
      out = source.slice(0, end) + '"';
      if (current) current.state = "commaOrEnd";
    }
  } else {
    out = source.trimEnd();
    if (current?.kind === "{" && (current.state === "colon" || current.state === "value") && current.keyStart !== undefined) {
      let cut = current.keyStart;
      while (cut > 0 && /\s/.test(out[cut - 1])) cut--;
      if (out[cut - 1] === ",") cut--;
      out = out.slice(0, Math.max(0, cut)).trimEnd();
      current.state = "keyOrEnd";
    } else if (out.endsWith(",")) {
      out = out.slice(0, -1).trimEnd();
      if (current) current.state = current.kind === "{" ? "keyOrEnd" : "valueOrEnd";
    }
  }
  for (let i = stack.length - 1; i >= 0; i--) out += stack[i].kind === "{" ? "}" : "]";
  try {
    JSON.parse(out);
    return out;
  } catch {
    return null;
  }
}

/** Pretty-print parsed JSON while rendering decoded string content so escaped code and output stay readable. */
function formatReadableJsonValue(value: unknown, depth = 0): string {
  const indent = "  ".repeat(depth);
  const childIndent = "  ".repeat(depth + 1);
  if (value === null) return "null";
  if (typeof value === "string") return `"${value.replace(/\r\n?/g, "\n")}"`;
  if (typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return `[\n${value.map(item => childIndent + formatReadableJsonValue(item, depth + 1)).join(",\n")}\n${indent}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) return "{}";
    return `{\n${entries.map(([key, item]) => (
      `${childIndent}${JSON.stringify(key)}: ${formatReadableJsonValue(item, depth + 1)}`
    )).join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Pretty-print JSON tool output and expand JSON-encoded string fields such as artifact previews. */
export function formatReadableJson(text: string): string {
  const trimmed = (text ?? "").trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return text;
  const truncated = trimmed.match(TRUNCATED_SUFFIX);
  const body = truncated ? trimmed.slice(0, truncated.index).trimEnd() : trimmed;
  const suffix = truncated ? `\n\n… ${truncated[0].trim().replace(/^\.\.\.\s*/, "")}` : "";
  try {
    return formatReadableJsonValue(expandNestedJson(JSON.parse(body))) + suffix;
  } catch {
    if (!truncated) return text;
    const repaired = repairTruncatedJson(body);
    if (!repaired) return text;
    try {
      return formatReadableJsonValue(expandNestedJson(JSON.parse(repaired))) + suffix;
    } catch {
      return text;
    }
  }
}

/**
 * Build tree structure from flat node list
 */
export function buildAgentTree(flatNodes: AgentTreeNode[]): AgentTreeNode[] {
  if (!flatNodes || flatNodes.length === 0) return [];

  const nodes = new Map<string, AgentTreeNode>();
  function collect(node: AgentTreeNode, parentId: string | null) {
    if (nodes.has(node.agent_id)) return;
    nodes.set(node.agent_id, { ...node, parent_agent_id: node.parent_agent_id ?? parentId, children: [] });
    for (const child of node.children ?? []) collect(child, node.agent_id);
  }
  for (const node of flatNodes) collect(node, null);

  const rootNodes: AgentTreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parent_agent_id && nodes.get(node.parent_agent_id);
    if (parent) parent.children.push(node);
    else rootNodes.push(node);
  }
  return rootNodes;
}

/**
 * Find agent by ID in tree
 */
export function findAgentInTree(nodes: AgentTreeNode[], id: string): AgentTreeNode | null {
  for (const node of nodes) {
    if (node.agent_id === id) return node;
    const found = findAgentInTree(node.children, id);
    if (found) return found;
  }
  return null;
}

/**
 * Find agent name by ID in tree
 */
export function findAgentName(nodes: AgentTreeNode[], id: string): string | null {
  const agent = findAgentInTree(nodes, id);
  return agent?.agent_name || null;
}

/**
 * Generate unique log ID
 */
let logIdCounter = 0;
export function generateLogId(): string {
  return `log-${++logIdCounter}`;
}

/**
 * Reset log ID counter (for testing)
 */
export function resetLogIdCounter(): void {
  logIdCounter = 0;
}

/**
 * Get current time string for logs
 */
export function getTimeString(): string {
  return new Date().toLocaleTimeString(uiLocale(), {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

/**
 * Create a log item
 */
export function createLogItem(item: Omit<LogItem, 'id' | 'time'> & { time?: string }): LogItem {
  return {
    ...item,
    id: generateLogId(),
    time: item.time ?? getTimeString(),
  };
}

/**
 * Clean thinking content (extract only the Thought part, remove Action/Action Input)
 */
export function cleanThinkingContent(content: string): string {
  if (!content) return "";

  let cleaned = content;

  // 1. 尝试提取 Thought: 后面的内容
  const thoughtMatch = cleaned.match(/Thought:\s*([\s\S]*?)(?=\n\s*Action\s*:|$)/i);
  if (thoughtMatch && thoughtMatch[1]) {
    cleaned = thoughtMatch[1].trim();
  } else {
    // 2. 如果没有 Thought: 前缀，尝试移除 Action 部分
    // 匹配 Action: 及其后面的所有内容（包括开头的 Action）
    cleaned = cleaned.replace(/^Action\s*:[\s\S]*$/i, "");
    cleaned = cleaned.replace(/\n\s*Action\s*:[\s\S]*$/i, "");
  }

  // 3. 移除可能残留的 Action Input 部分
  cleaned = cleaned.replace(/Action\s*Input\s*:[\s\S]*$/i, "");

  // 4. 清理空白和特殊字符
  cleaned = cleaned.trim();

  // 5. 如果清理后只剩下 "Action" 或类似的碎片，返回空
  if (/^Action\s*$/i.test(cleaned) || cleaned.length < 5) {
    return "";
  }

  return cleaned;
}

/**
 * Truncate output string
 */
export function truncateOutput(output: string, maxLength: number = 1000): string {
  if (output.length <= maxLength) return output;
  return output.slice(0, maxLength) + '\n... (truncated)';
}

/**
 * Calculate severity counts from findings
 */
export function calculateSeverityCounts(findings: { severity: string }[]): Record<string, number> {
  return {
    critical: findings.filter(f => f.severity === 'critical').length,
    high: findings.filter(f => f.severity === 'high').length,
    medium: findings.filter(f => f.severity === 'medium').length,
    low: findings.filter(f => f.severity === 'low').length,
  };
}

/**
 * Check if task is in running state
 */
export function isTaskRunning(status: string | undefined): boolean {
  return !!status && ["pending", "initializing", "running", "planning", "indexing", "analyzing", "verifying", "reporting"].includes(status);
}

/**
 * Check if task is complete
 */
export function isTaskComplete(status: string | undefined): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

/**
 * Format token count
 */
export function formatTokens(tokens: number): string {
  return formatTokenCount(tokens);
}

/**
 * Filter logs by agent
 */
export function filterLogsByAgent(
  logs: LogItem[],
  selectedAgentId: string | null,
  treeNodes: AgentTreeNode[],
  showAllLogs: boolean
): LogItem[] {
  if (showAllLogs || !selectedAgentId) {
    return logs;
  }

  const selectedAgentName = findAgentName(treeNodes, selectedAgentId);
  if (!selectedAgentName) return logs;

  return logs.filter(log =>
    log.agentName?.toLowerCase() === selectedAgentName.toLowerCase() ||
    log.agentName?.toLowerCase().includes(selectedAgentName.toLowerCase().split('_')[0])
  );
}

/**
 * Debounce function
 */
export function debounce<T extends (...args: unknown[]) => unknown>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: ReturnType<typeof setTimeout> | null = null;

  return (...args: Parameters<T>) => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => func(...args), wait);
  };
}
