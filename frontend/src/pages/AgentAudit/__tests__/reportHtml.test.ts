import { describe, expect, it } from "vitest";
import {
  countHtmlReportMatches,
  highlightHtmlReport,
  safeReportUrl,
} from "../reportHtml";

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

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
