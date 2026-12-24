import { afterEach, describe, expect, it, vi } from "vitest";
import { AxiosError, AxiosHeaders } from "axios";
import { parseAiExplain } from "../parseAiExplain";

afterEach(() => vi.restoreAllMocks());

it("scrubs legacy storage and sanitizes console output, listeners and persistent logs", async () => {
  const originalError = vi.spyOn(console, "error").mockImplementation(() => {});
  const originalLog = vi.spyOn(console, "log").mockImplementation(() => {});
  localStorage.setItem("app_logs", JSON.stringify([{
    id: "legacy", timestamp: 1, level: "ERROR", category: "SYSTEM",
    message: "Authorization: Bearer private-legacy",
    data: { headers: { Authorization: "Bearer private-stored" } },
    url: "/login?returnTo=%2Faccount%3Ftoken%3Dprivate-nested",
  }, { message: "invalid date Bearer private-invalid" }]));
  const { logger, LogCategory } = await import("../logger");
  expect(localStorage.getItem("app_logs")).not.toContain("private-");
  expect(logger.getLogs()).toHaveLength(1);
  const listener = vi.fn();
  const remove = logger.addListener(listener);
  const error = new AxiosError("Network error", "ERR_NETWORK", {
    method: "post", url: "/config/me?api_key=private-query",
    headers: new AxiosHeaders({ Authorization: "Bearer private-header" }), data: "private-body",
  });
  const data = {
    config: { headers: { "X-Tenant": "private-custom-header" } },
    headers: [["X-API-Key", "private-header-tuple"]],
    credentials: [{ Cookie: "private-cookie", password: "private-password", apiKey: "private-key",
      api_key: "private-key2", access_token: "private-token", clientSecret: "private-secret" }],
    error, serialized: error.toJSON(), circular: {} as { self?: unknown },
  };
  data.circular.self = data.circular;
  logger.error(LogCategory.API_CALL, "Failed with Bearer private-message", data);
  console.error("Cookie: session=private-session; csrf=private-csrf", error);
  console.error("Authorization: %s", "private-console-argument");
  const entry = listener.mock.calls[0][0];
  expect(entry.data.config.headers).toBe("[REDACTED]");
  expect(entry.data.error).toEqual({ message: "Network error", code: "ERR_NETWORK", method: "post", url: "/config/me" });
  expect(entry.data.serialized).toMatchObject({ code: "ERR_NETWORK", url: "/config/me" });
  for (const output of [localStorage.getItem("app_logs"), logger.exportLogsAsJson(), logger.exportLogsAsCsv(),
    JSON.stringify(listener.mock.calls), JSON.stringify(originalError.mock.calls), JSON.stringify(originalLog.mock.calls)]) {
    expect(output).not.toContain("private-");
    expect(output).toContain("[REDACTED]");
  }
  remove();
  logger.clearLogs();
  expect(localStorage.getItem("app_logs")).toBeNull();
});

describe("AI explanations", () => {
  it("renders strings, malformed JSON and unexpected shapes as text", () => {
    for (const value of ["unstructured", "{invalid", { what: { nested: 1 } }, { xai: ["wrong"] }, [1, 2], null]) {
      expect(typeof parseAiExplain(value)).toBe("string");
    }
    expect(parseAiExplain({ what: { nested: 1 } })).toContain("nested");
    expect(parseAiExplain("unstructured")).toBe("unstructured");
    expect(parseAiExplain(JSON.stringify({ xai: { what: 0, why: false, how: " fix " } })))
      .toEqual({ what: "0", why: "false", how: "fix" });
  });

  it("only links absolute HTTP and HTTPS URLs", () => {
    for (const url of ["javascript:example", " JaVaScRiPt:example ", "data:text/plain,example", "//example.org", "/relative", "https:example.org", { url: "https://example.org" }]) {
      expect(parseAiExplain({ what: "issue", learn_more: url })).toMatchObject({ what: "issue", learn_more: undefined });
    }
    for (const url of ["http://example.org/help", "https://example.org/help"]) {
      expect(parseAiExplain({ xai: { why: "cause", learn_more: url } })).toMatchObject({ learn_more: url });
    }
  });
});
