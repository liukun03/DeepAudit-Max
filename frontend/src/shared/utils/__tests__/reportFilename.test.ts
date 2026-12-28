import { describe, expect, it } from "vitest";
import {
  buildReportFilename,
  filenameFromContentDisposition,
  formatReportTimestamp,
  normalizeReportLocale,
  reportExtension,
  sanitizeFilenameSubject,
} from "../reportFilename";

describe("reportFilename", () => {
  it("builds filename with subject, UTC timestamp and language", () => {
    expect(
      buildReportFilename({
        subject: "Demo Security Repo",
        locale: "zh-CN",
        extension: ".md",
        date: new Date("2026-12-28T15:30:45.000Z"),
      }),
    ).toBe("Demo_Security_Repo_20261228-153045_zh-CN.md");
  });

  it("sanitizes unsafe subjects and normalizes language/extensions", () => {
    expect(sanitizeFilenameSubject('a/b:c*d?"e<f>g|h')).toBe("a_b_c_d_e_f_g_h");
    expect(sanitizeFilenameSubject("   ")).toBe("audit-report");
    expect(normalizeReportLocale("en")).toBe("en-US");
    expect(normalizeReportLocale(undefined)).toBe("zh-CN");
    expect(reportExtension("markdown")).toBe("md");
    expect(reportExtension(".JSON")).toBe("json");
    expect(formatReportTimestamp(new Date("2026-01-02T03:04:05.000Z"))).toBe("20260102-030405");
  });

  it("extracts the preferred filename from Content-Disposition", () => {
    expect(
      filenameFromContentDisposition(
        "attachment; filename=\"fallback.md\"; filename*=UTF-8''%E9%A1%B9%E7%9B%AE_20261228-153045_zh-CN.md",
      ),
    ).toBe("项目_20261228-153045_zh-CN.md");
    expect(filenameFromContentDisposition('attachment; filename="report.pdf"')).toBe("report.pdf");
    expect(filenameFromContentDisposition(undefined)).toBeNull();
  });
});