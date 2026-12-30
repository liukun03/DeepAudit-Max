import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { apiClient } from "@/shared/api/serverClient";
import ReportExportDialog, { bindReportAnchorNavigation } from "../components/ReportExportDialog";
import { task } from "./fixtures";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("requests reports in the selected language independently from the UI language", async () => {
  const reportCalls: Array<Record<string, unknown>> = [];
  vi.spyOn(apiClient, "get").mockImplementation(async (url, config) => {
    const params = (config?.params ?? {}) as Record<string, unknown>;
    if (String(url).includes("report-translation-status")) {
      return { data: { task_id: "task", total_findings: 0, translated_findings: 0, missing_findings: 0 } };
    }
    reportCalls.push(params);
    return { data: "# Report body" };
  });
  render(<ReportExportDialog open onOpenChange={vi.fn()} findings={[]} task={task({ name: "report-task" })} />);
  await screen.findByText(/Report body/);
  const user = userEvent.setup();
  expect(reportCalls[0].locale).toBe("en-US");

  await user.click(screen.getByRole("button", { name: "中文" }));
  await waitFor(() => expect(reportCalls.some(call => call.locale === "zh-CN")).toBe(true));
  await user.click(screen.getByRole("button", { name: "英文" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "英文" })).toHaveAttribute("aria-pressed", "true")
  );
  expect(screen.getByRole("button", { name: "中文" })).toHaveAttribute("aria-pressed", "false");
});

it("queues a background Chinese report when findings are untranslated", async () => {
  vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
    if (String(url).includes("report-translation-status")) {
      return { data: { task_id: "task", total_findings: 2, translated_findings: 1, missing_findings: 1 } };
    }
    return { data: "# Report body" };
  });
  const create = vi.spyOn(apiClient, "post").mockResolvedValue({
    data: {
      id: "job-1", task_id: "task", task_name: "report-task", project_id: "project",
      format: "markdown", locale: "zh-CN", status: "queued", progress_current: 0,
      progress_total: 1, error_message: null, filename: null, media_type: null,
      created_at: "2026-01-01T00:00:00Z", completed_at: null,
    },
  });
  render(
    <MemoryRouter>
      <ReportExportDialog open onOpenChange={vi.fn()} findings={[]} task={task({ name: "report-task" })} />
    </MemoryRouter>
  );
  const user = userEvent.setup();

  await user.click(screen.getByRole("button", { name: "中文" }));
  expect(await screen.findByText("中文报告需要后台生成")).toBeVisible();
  expect(screen.getByText(/1 条漏洞尚未翻译/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "创建后台报告任务" }));
  await waitFor(() => expect(create).toHaveBeenCalledWith(
    "/agent-tasks/task/report-jobs",
    expect.objectContaining({ format: "markdown", locale: "zh-CN" })
  ));
  expect(await screen.findByText("报告任务已创建")).toBeVisible();
  expect(screen.getByRole("link", { name: "前往报告管理" })).toHaveAttribute("href", "/projects/project?tab=reports");
});

it("downloads backend-rendered HTML reports with the selected export options", async () => {
  const safeHtml = '<!DOCTYPE html><html><body><p>safe &lt;script&gt;example&lt;/script&gt;</p>' +
    '<a href="https://example.org/guide">reference</a><p>unsafe</p></body></html>';
  const calls: Array<{ url: string; params: Record<string, unknown> }> = [];
  const get = vi.spyOn(apiClient, "get").mockImplementation(async (url, config) => {
    const params = (config?.params ?? {}) as Record<string, unknown>;
    calls.push({ url, params });
    if (params.format === "html") return { data: safeHtml };
    return { data: "# DEEPAUDIT 安全审计报告\n\nbody" };
  });
  const download = vi.fn((_blob: Blob) => "blob:report");
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = download;
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(<ReportExportDialog open onOpenChange={vi.fn()} findings={[]} task={task({ name: "report-task" })} />);
  await screen.findByText(/body/);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /^HTML/ }));
  const button = screen.getByRole("button", { name: "下载 HTML" });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  expect(download).toHaveBeenCalledTimes(1);
  const blob = download.mock.calls[0][0];
  expect(blob.type).toBe("text/html");
  const html = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  expect(html).toBe(safeHtml);
  const htmlCall = calls.find(call => call.params.format === "html");
  expect(htmlCall?.params).toMatchObject({
    locale: "en-US",
    include_code_snippets: true,
    include_remediation: true,
    include_metadata: true,
    compact: false,
  });
  expect(get).toHaveBeenCalled();
});

it("requests server filtering for every format and uses it for copy, downloads and PDF printing", async () => {
  const calls: Array<Record<string, unknown>> = [];
  let failNext = false;
  const get = vi.spyOn(apiClient, "get").mockImplementation(async (_url, config) => {
    const params = (config?.params ?? {}) as Record<string, unknown>;
    calls.push(params);
    if (failNext) {
      failNext = false;
      throw new Error("offline");
    }
    const includeCode = params.include_code_snippets !== false;
    const includeRemediation = params.include_remediation !== false;
    const includeMetadata = params.include_metadata !== false;
    const extra = [
      includeCode ? "private-snippet" : "",
      includeRemediation ? "private-advice" : "",
      includeMetadata ? "private-path" : "",
    ].filter(Boolean).join(" ");
    if (params.format === "json") {
      return {
        data: {
          summary: { total_findings: 1 },
          findings: [{
            title: "Visible finding",
            description: "Visible explanation",
            evidence_chain: [{ step: 1, role: "source", explanation: "Visible evidence" }],
            ...(extra ? { extra } : {}),
          }],
        },
      };
    }
    if (params.format === "html") {
      return {
        data: `<!DOCTYPE html><html><body><h1>Visible finding</h1><p>Visible evidence</p>` +
          (extra ? `<p>${extra}</p>` : "") + `</body></html>`,
      };
    }
    return {
      data: [
        "# Visible finding",
        "",
        "Visible explanation",
        "",
        "Visible evidence",
        ...(extra ? ["", extra] : []),
      ].join("\n"),
    };
  });
  const download = vi.fn((_blob: Blob) => "blob:report");
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = download;
    static revokeObjectURL = vi.fn();
  });
  let filename = "";
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { filename = this.download; });
  const user = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  render(<ReportExportDialog open onOpenChange={vi.fn()} findings={[]} task={task({ name: "private-task", project_name: "Demo Project" })} />);
  await screen.findByText(/private-snippet/);
  await user.click(screen.getByRole("button", { name: "导出选项" }));
  const switches = screen.getAllByRole("switch");
  await user.click(switches[0]);
  await waitFor(() => expect(screen.queryByText(/private-snippet/)).toBeNull());
  expect(calls[calls.length - 1]).toMatchObject({ include_code_snippets: false });

  failNext = true;
  await user.click(switches[1]);
  await waitFor(() => expect(screen.getByRole("button", { name: "复制" })).toBeDisabled());
  await user.click(switches[2]);
  await user.click(switches[3]);

  for (const format of ["Markdown", "JSON", "HTML"]) {
    await user.click(screen.getByRole("button", { name: new RegExp("^" + format) }));
    await waitFor(() => expect(screen.getByRole("button", { name: /复制|已复制/ })).toBeEnabled());
    await user.keyboard("{Control>}c{/Control}{Control>}s{/Control}");
    const content = copy.mock.lastCall![0];
    expect(content).not.toMatch(/private-/);
    expect(content).toContain("Visible finding");
    expect(content).toContain("Visible evidence");
    if (format === "JSON") expect(content).not.toContain("\n");
    expect(calls[calls.length - 1]).toMatchObject({
      include_code_snippets: false,
      include_remediation: false,
      include_metadata: false,
      compact: true,
    });
    const reader = new FileReader();
    const downloaded = new Promise(resolve => { reader.onload = () => resolve(reader.result); });
    reader.readAsText(download.mock.lastCall![0]);
    expect(await downloaded).toBe(content);
    expect(filename).toMatch(
      new RegExp(`^Demo_Project_\\d{8}-\\d{6}_en-US\\.${format === "Markdown" ? "md" : format.toLowerCase()}$`),
    );
    if (format === "HTML") {
      const previewFrame = document.querySelector("iframe");
      expect(previewFrame?.getAttribute("sandbox")).toContain("allow-same-origin");
      expect(previewFrame?.getAttribute("sandbox")).not.toContain("allow-scripts");
      await user.click(screen.getByRole("button", { name: /PDF/ }));
      const frames = document.querySelectorAll("iframe");
      const frame = frames[frames.length - 1] as HTMLIFrameElement | undefined;
      expect(frame?.srcdoc).toBe(content);
      expect(frame?.srcdoc).not.toContain('<div class="header-meta">');
      const print = vi.spyOn(frame!.contentWindow!, "print").mockImplementation(() => {});
      fireEvent.load(frame!);
      expect(print).toHaveBeenCalledOnce();
    }
  }
  const reads = get.mock.calls.length;
  await user.click(screen.getByRole("button", { name: /^JSON/ }));
  expect(get).toHaveBeenCalledTimes(reads);
});

it("routes HTML preview fragment links to the matching report heading without navigating away", () => {
  const report = new DOMParser().parseFromString(
    '<a href="#2-high-%E8%BE%B9%E7%95%8C%E6%A0%A1%E9%AA%8C%E7%BC%BA%E5%A4%B1">边界校验缺失</a>' +
      '<h3 id="2-high-边界校验缺失">边界校验缺失</h3>',
    "text/html",
  );
  const destination = report.getElementById("2-high-边界校验缺失")!;
  const scrollIntoView = vi.fn();
  destination.scrollIntoView = scrollIntoView;
  const cleanup = bindReportAnchorNavigation(report);
  const link = report.querySelector("a")!;
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });

  link.dispatchEvent(click);

  expect(click.defaultPrevented).toBe(true);
  expect(scrollIntoView).toHaveBeenCalledWith({
    behavior: "smooth",
    block: "start",
  });
  cleanup();
  const secondClick = new MouseEvent("click", { bubbles: true, cancelable: true });
  link.dispatchEvent(secondClick);
  expect(secondClick.defaultPrevented).toBe(false);
});
