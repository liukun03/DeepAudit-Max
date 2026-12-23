import { describe, expect, it } from "vitest";
import { DEFAULT_EXPORT_OPTIONS, type ExportOptions } from "../reportExport";
import {
  countHtmlReportMatches,
  generateHtmlReport,
  highlightHtmlReport,
  safeReportUrl,
} from "../reportHtml";
import { task } from "./fixtures";

const TRANSLATIONS: Record<string, string> = {
  "agent:securityAuditReport": "安全审计报告",
  "agent:highSeverity": "高危",
  "agent:medium": "中危",
  "agent:low": "低危",
  "common:critical": "严重",
  "common:verified": "已验证",
  "common:securityScore": "安全评分",
  "common:completed": "已完成",
};

const translate = (key: string) => TRANSLATIONS[key] ?? key;

function options(overrides: Partial<ExportOptions> = {}): ExportOptions {
  return { ...DEFAULT_EXPORT_OPTIONS, ...overrides };
}

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("generateHtmlReport", () => {
  it("renders a light standalone report with a nested vulnerability TOC, severity badges and print styles", () => {
    const markdown = [
      "# QZAUDIT 安全审计报告 — 私有项目",
      "",
      "## 执行摘要",
      "",
      "本次审计覆盖核心认证链路。",
      "",
      "## 发现总览",
      "",
      "| 字段 | 值 |",
      "| --- | --- |",
      "| 漏洞总数 | 2 |",
      "",
      "## 漏洞明细",
      "",
      "### 1. [HIGH] 边界校验缺失",
      "",
      "| 位置 | src/validate.ts:12 |",
      "",
      "### 2. [CRITICAL] 命令注入",
      "",
      "用户输入进入执行命令。",
    ].join("\n");
    const html = generateHtmlReport(
      markdown,
      task({
        id: "task-42",
        name: "认证链路审计",
        project_name: "私有项目",
        creator: { id: "u1", full_name: "张三", username: "zhangsan" },
        status: "completed",
        security_score: 82,
        findings_count: 4,
        critical_count: 1,
        high_count: 1,
        medium_count: 1,
        low_count: 1,
        verified_count: 2,
      }),
      options(),
      translate,
      "zh-CN",
    );
    const report = parseHtml(html);

    expect(report.documentElement.lang).toBe("zh-CN");
    expect(report.querySelector('meta[name="color-scheme"]')?.getAttribute("content")).toBe("light");
    expect(html).toContain("color-scheme: light");
    expect(html).toContain("@page { size: A4");
    expect(report.querySelector(".brand-lockup")?.textContent).toContain("QZAUDIT");
    expect(report.querySelector(".report-project")?.textContent).toBe("私有项目");
    expect(report.querySelector(".report-title")?.textContent).toBe("QZAUDIT 安全审计报告");
    expect(report.title).toBe("QZAUDIT 安全审计报告 — 私有项目");
    expect(report.querySelector(".score-center")?.textContent).toBe("82");
    expect(report.querySelector(".score-level")?.textContent).toBe("良好");

    expect([...report.querySelectorAll(".meta-label")].map(node => node.textContent)).toEqual([
      "任务",
      "任务 ID",
      "审计引擎",
      "任务状态",
      "创建者",
      "生成时间",
    ]);
    expect(report.querySelector(".meta-grid")?.textContent).toContain("张三 (@zhangsan)");
    expect(report.querySelector(".meta-grid")?.textContent).toContain("已完成");

    const topLevelLinks = [...report.querySelectorAll<HTMLAnchorElement>(".toc-list > .toc-item > .toc-link")];
    expect(topLevelLinks.map(link => link.querySelector(".toc-text")?.textContent)).toEqual([
      "执行摘要",
      "发现总览",
      "漏洞明细",
    ]);
    expect(topLevelLinks.map(link => link.getAttribute("href"))).toEqual([
      "#执行摘要",
      "#发现总览",
      "#漏洞明细",
    ]);

    const findingHeadings = [...report.querySelectorAll<HTMLHeadingElement>("main h3.finding-title")];
    const findingLinks = [...report.querySelectorAll<HTMLAnchorElement>(".toc-sublist .toc-link")];
    expect(findingLinks.map(link => link.querySelector(".toc-text")?.textContent)).toEqual([
      "1. [HIGH] 边界校验缺失",
      "2. [CRITICAL] 命令注入",
    ]);
    expect(findingLinks.map(link => link.getAttribute("href"))).toEqual(
      findingHeadings.map(heading => `#${heading.id}`),
    );
    for (const link of [...topLevelLinks, ...findingLinks]) {
      const target = link.getAttribute("href")?.slice(1);
      expect(target && report.getElementById(target)).not.toBeNull();
    }
    expect(report.querySelector("main h1")).toBeNull();
    expect(report.querySelector("main h2#执行摘要")).not.toBeNull();
    expect(report.querySelector("main h2#漏洞明细")).not.toBeNull();

    const badge = report.querySelector("main h3.severity-high .severity-badge");
    expect(badge?.textContent).toBe("[HIGH]");
    expect(report.querySelector("main .table-scroll > table")).not.toBeNull();
    expect(html).not.toContain('<div class="table-scroll"><div');
  });

  it("does not leak project or task metadata into the title, header or footer when metadata is disabled", () => {
    const html = generateHtmlReport(
      "# QZAUDIT 安全审计报告 — 私有项目\n\n## 执行摘要\n\n可见正文。",
      task({
        id: "private-task-id",
        project_name: "私有项目",
        name: "私有任务",
        creator: { id: "u1", full_name: "私有创建者", username: "private-user" },
      }),
      options({ includeMetadata: false }),
      translate,
      "zh-CN",
    );
    const report = parseHtml(html);

    expect(report.querySelector(".header-meta")).toBeNull();
    expect(report.querySelector(".report-project")).toBeNull();
    expect(report.querySelector(".report-title")?.textContent).toBe("QZAUDIT 安全审计报告");
    expect(report.title).toBe("QZAUDIT 安全审计报告");
    expect(report.querySelectorAll(".toc-list > .toc-item")).toHaveLength(1);
    expect(report.querySelector(".toc-list > .toc-item > .toc-link .toc-text")?.textContent).toBe("执行摘要");
    expect(report.querySelector(".report-footer")?.textContent?.trim()).toBe("本报告由 QZAUDIT 自动生成");
    for (const secret of ["私有项目", "private-task-id", "私有创建者", "private-user"]) {
      expect(html).not.toContain(secret);
    }
  });

  it("builds the nested vulnerability TOC in English reports", () => {
    const englishTranslations: Record<string, string> = {
      "agent:securityAuditReport": "Security Audit Report",
      "agent:highSeverity": "High",
      "agent:medium": "Medium",
      "agent:low": "Low",
      "common:critical": "Critical",
      "common:verified": "Verified",
      "common:securityScore": "Security Score",
    };
    const markdown = [
      "# QZAUDIT Security Audit Report",
      "",
      "## Execution summary",
      "",
      "Summary text.",
      "",
      "## Finding Details",
      "",
      "### 1. [HIGH] Missing authorization",
      "",
      "Details.",
    ].join("\n");
    const report = parseHtml(
      generateHtmlReport(
        markdown,
        task({ status: "completed", security_score: 91 }),
        options(),
        (key) => englishTranslations[key] ?? key,
        "en-US",
      ),
    );

    expect(report.documentElement.lang).toBe("en");
    expect(report.querySelector(".toc-title")?.textContent).toBe("Contents");
    expect(report.querySelector(".toc-sublist .toc-link .toc-text")?.textContent).toBe(
      "1. [HIGH] Missing authorization",
    );
    expect(report.querySelector(".toc-sublist .toc-link")?.getAttribute("href")).toBe(
      `#${report.querySelector("main h3.finding-title")?.id}`,
    );
  });

  it("escapes untrusted metadata and Markdown HTML while removing unsafe links", () => {
    const markdown = [
      "# QZAUDIT 安全审计报告 — <script>alert('project')</script>",
      "",
      "## 执行摘要",
      "",
      '<img src=x onerror="rawHtml()">',
      "",
      "[安全链接](https://example.org/guide)",
      "",
      "[邮件](mailto:security@example.org)",
      "",
      "[脚本](javascript:alert(1))",
      "",
      "[数据](data:text/html;base64,PHNjcmlwdD4=)",
      "",
      "[协议相对](//evil.example/path)",
      "",
      "![危险图片](javascript:alert(1))",
    ].join("\n");
    const html = generateHtmlReport(
      markdown,
      task({
        name: '<img src=x onerror="task()">',
        project_name: "<script>alert('project')</script>",
        creator: { id: "u1", full_name: '<svg onload="creator()">', username: '" onmouseover="x' },
      }),
      options(),
      translate,
      "zh-CN",
    );
    const report = parseHtml(html);

    expect(report.querySelector("script, img[onerror], [onerror], [onload], [onmouseover]")).toBeNull();
    expect(report.querySelector(".report-project")?.textContent).toBe("<script>alert('project')</script>");
    expect(report.querySelector(".header-meta")?.textContent).toContain('<svg onload="creator()">');
    expect(report.querySelector("main")?.textContent).toContain('<img src=x onerror="rawHtml()">');
    expect(report.querySelector("main img")).toBeNull();
    expect(html).not.toContain("<script>alert('project')</script>");

    const safeLink = report.querySelector<HTMLAnchorElement>('main a[href="https://example.org/guide"]');
    expect(safeLink?.textContent).toBe("安全链接");
    expect(safeLink?.target).toBe("_blank");
    expect(safeLink?.rel).toBe("noopener noreferrer");
    expect(report.querySelector('main a[href="mailto:security@example.org"]')).not.toBeNull();
    expect(report.querySelectorAll("main a")).toHaveLength(2);
    for (const anchor of report.querySelectorAll<HTMLAnchorElement>("a")) {
      const href = anchor.getAttribute("href") ?? "";
      expect(href).not.toMatch(/^(?:javascript|data):/i);
      expect(href).not.toMatch(/^\/\/|^\/\\/);
    }
  });
});

describe("safeReportUrl", () => {
  it("allows safe web, mail and relative URLs and rejects executable or network-path values", () => {
    expect(safeReportUrl("https://example.org/report?q=1")).toBe("https://example.org/report?q=1");
    expect(safeReportUrl("http://example.org")).toBe("http://example.org");
    expect(safeReportUrl("mailto:security@example.org")).toBe("mailto:security@example.org");
    expect(safeReportUrl("/report/details")).toBe("/report/details");

    for (const unsafe of [
      "javascript:alert(1)",
      " JaVaScRiPt:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "//evil.example/path",
      "/\\evil.example/path",
      "\\\\evil.example\\path",
      "",
      null,
    ]) {
      expect(safeReportUrl(unsafe)).toBeNull();
    }
  });
});

describe("HTML report search", () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <title>Visible title</title>
</head>
<body>
  <style>.searchable::after { content: "搜索词"; }</style>
  <script>const searchable = "搜索词";</script>
  <p>搜索词出现在正文，以及第二处搜索词。</p>
  <mark class="existing">搜索词</mark>
  <textarea>搜索词</textarea>
  <noscript>搜索词</noscript>
</body>
</html>`;

  it("counts only visible report text and ignores markup, styles, scripts and existing marks", () => {
    expect(countHtmlReportMatches(html, "搜索词")).toBe(2);
    expect(countHtmlReportMatches(html, "   ")).toBe(0);
    expect(countHtmlReportMatches("", "搜索词")).toBe(0);
  });

  it("highlights visible text without changing markup or matching regex characters", () => {
    const highlighted = highlightHtmlReport(html, "搜索词");
    const report = parseHtml(highlighted);

    expect(report.querySelectorAll("mark.report-search-hit")).toHaveLength(2);
    expect(report.querySelector("style")?.textContent).toContain("搜索词");
    expect(report.querySelector("script")?.textContent).toContain("搜索词");
    expect(report.querySelector("textarea")?.textContent).toBe("搜索词");
    expect(report.querySelector("mark.existing")?.textContent).toBe("搜索词");
    expect(report.body.textContent).toContain("搜索词出现在正文");

    const special = '<p>Use a+b (test) [value].</p>';
    const highlightedSpecial = highlightHtmlReport(special, "a+b (test) [value].");
    expect(parseHtml(highlightedSpecial).querySelectorAll("mark.report-search-hit")).toHaveLength(1);
    expect(highlightHtmlReport(special, "")).toBe(special);
  });
});
