import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import {
  compactMarkdown,
  DEFAULT_EXPORT_OPTIONS,
  filteredReportMarkdown,
  serializeReportJson,
  type ExportOptions,
} from "../reportExport";

const options = (overrides: Partial<ExportOptions> = {}): ExportOptions => ({
  ...DEFAULT_EXPORT_OPTIONS,
  ...overrides,
});

function report(overrides: Record<string, unknown> = {}) {
  return {
    report_metadata: {
      task_id: "private-task",
      project_name: "订单 | 服务",
      engine_version: "v2",
      engine_mode: "standard",
      task_status: "completed",
      generated_at: "2026-01-02T03:04:00Z",
      task_note: "Token 预算\n不足 | 请重试",
    },
    summary: {
      security_score: 78,
      total_findings: 2,
      verified_findings: 1,
      findings_rejected_fp: 1,
      slices_completed: 3,
      slices_total: 4,
      signals_triaged: 8,
      signals_total: 10,
    },
    findings: [
      {
        id: "private-finding",
        title: "SQL | 注入\n风险",
        severity: "high",
        vulnerability_type: "sql`injection",
        cwe_id: "CWE-89",
        file_path: "src/api`user|v2.py",
        line_start: 12,
        is_verified: true,
        verification_tier: "tier_a_poc",
        critic_verdict: "accepted",
        critic_confidence: 0.86,
        description: "用户输入进入查询。",
        evidence_chain: [
          {
            step: 1,
            role: "source",
            file_path: "src\\flow|run.ts",
            line_start: 8,
            symbol: "request`value",
            explanation: "路径 \\ 含 | 管道\n第二行",
            code_snippet: "const q = '```';\nrun(q)",
          },
        ],
        code_snippet: "const raw = '```';\nexecute(raw)",
        suggestion: "使用参数化查询。",
        fix_description: "替换字符串拼接。",
        fix_code: "```diff\n- query(raw)\n+ query('?', [raw])\n```",
      },
      {
        id: "rejected",
        title: "Rejected candidate",
        severity: "critical",
        critic_verdict: "rejected_fp",
        is_verified: true,
      },
    ],
    ...overrides,
  };
}

afterEach(async () => {
  await i18n.changeLanguage("zh");
});

describe("filteredReportMarkdown", () => {
  it("renders a readable five-section report with task note and localized metadata", () => {
    const markdown = filteredReportMarkdown(JSON.stringify(report()));

    expect(markdown).toMatch(/^# QZAUDIT 安全审计报告 — 订单 \| 服务\n/);
    for (const heading of [
      "## 报告信息",
      "## 执行摘要",
      "## 严重程度分布",
      "## 发现总览",
      "## 漏洞明细",
    ]) {
      expect(markdown).toContain(heading);
    }
    expect(markdown).toContain("| 任务提示 | Token 预算 不足 \\| 请重试 |");
    expect(markdown).toContain("| 任务状态 | 已完成 (`completed`) |");
    expect(markdown).toContain("| 有效漏洞 | 1 |");
    expect(markdown).toContain("| Critic 拦截项 | 1 |");
    expect(markdown).toContain("| 高危 | 1 |");
    expect(markdown).toContain("| 1 | 高危 | SQL \\| 注入 风险 | ``src/api`user\\|v2.py:12`` |");
    expect(markdown).toContain("- **Critic 裁决**: 采纳 (`accepted`)");
    expect(markdown).not.toContain("Rejected candidate");
  });

  it("escapes table separators and uses longer fences for nested code fences", () => {
    const markdown = filteredReportMarkdown(JSON.stringify(report()));

    expect(markdown).toContain("### 1. [HIGH] SQL | 注入 风险");
    expect(markdown).toContain(
      "1. **[source]** `src\\flow|run.ts:8` · ``request`value`` — 路径 \\ 含 | 管道 第二行",
    );
    expect(markdown).toContain("\n````\nconst q = '```';\nrun(q)\n````\n");
    expect(markdown).toContain(
      "\n````diff\n```diff\n- query(raw)\n+ query('?', [raw])\n```\n````\n",
    );
  });

  it("removes metadata, code and remediation independently when exporting", () => {
    const withoutMetadata = serializeReportJson(
      report(),
      options({ includeMetadata: false }),
    );
    const metadataHidden = filteredReportMarkdown(withoutMetadata);
    expect(metadataHidden).not.toMatch(
      /private-|订单 \| 服务|src\/api|src\\flow|request`value/,
    );
    expect(metadataHidden).not.toContain("## 报告信息");
    expect(metadataHidden).toContain("SQL \\| 注入 风险");
    expect(metadataHidden).toContain("CWE-89");

    const withoutCode = serializeReportJson(
      report(),
      options({ includeCodeSnippets: false }),
    );
    const codeHidden = filteredReportMarkdown(withoutCode);
    expect(codeHidden).not.toContain("execute(raw)");
    expect(codeHidden).not.toContain("const q =");
    expect(codeHidden).not.toContain("````");
    expect(codeHidden).toContain("替换字符串拼接。");

    const withoutRemediation = serializeReportJson(
      report(),
      options({ includeRemediation: false }),
    );
    const remediationHidden = filteredReportMarkdown(withoutRemediation);
    expect(remediationHidden).not.toContain("使用参数化查询。");
    expect(remediationHidden).not.toContain("替换字符串拼接。");
    expect(remediationHidden).not.toContain("- query(raw)");
    expect(remediationHidden).toContain("const q = '```';");
    expect(remediationHidden).toContain("run(q)");
  });

  it("compacts layout separators while preserving code block whitespace", () => {
    const markdown = [
      "# QZAUDIT 安全审计报告",
      "",
      "## 漏洞明细",
      "",
      "---",
      "",
      "```ts",
      "const value = 1;",
      "",
      "  return value;",
      "```",
      "",
    ].join("\n");

    expect(compactMarkdown(markdown)).toBe(
      "# QZAUDIT 安全审计报告\n## 漏洞明细\n```ts\nconst value = 1;\n\n  return value;\n```\n",
    );
  });

  it("switches all report structure to English", async () => {
    await i18n.changeLanguage("en");
    const markdown = filteredReportMarkdown(JSON.stringify(report()));

    expect(markdown).toMatch(/^# QZAUDIT Security audit report — 订单 \| 服务\n/);
    expect(markdown).toContain("## Report Information");
    expect(markdown).toContain("## Execution summary");
    expect(markdown).toContain("## Severity Distribution");
    expect(markdown).toContain("## Findings Overview");
    expect(markdown).toContain("## Finding Details");
    expect(markdown).not.toContain("漏洞明细");
  });
});
