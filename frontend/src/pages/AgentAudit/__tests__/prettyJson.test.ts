import { expect, it } from "vitest";
import { formatReadableJson } from "../utils";

it("pretty-prints JSON and expands JSON preview strings", () => {
  const raw = JSON.stringify({
    artifact_id: "a1", total_lines: 2,
    preview: JSON.stringify([{ file_path: "src/a.java", name: "run" }]),
  });
  const formatted = formatReadableJson(raw);
  expect(formatted).toContain('\n  "artifact_id": "a1"');
  expect(formatted).toContain('\n  "preview": [\n    {\n      "file_path": "src/a.java"');
  expect(formatted).not.toContain('\\"file_path\\"');
  expect(formatReadableJson("plain code output")).toBe("plain code output");
});

it("pretty-prints truncated tool inputs and outputs", () => {
  const submitInput = '{"artifact_type": "critic_review", "payload": {"finding_id": "S1", '
    + '"verdict": "accepted", "reasoning": "Verified end-to-end by direct source inspection; the cut lands inside this string ... (truncated)';
  const formattedSubmit = formatReadableJson(submitInput);
  expect(formattedSubmit).toContain('\n  "artifact_type": "critic_review",');
  expect(formattedSubmit).toContain('\n    "reasoning": "Verified end-to-end');
  expect(formattedSubmit.endsWith("… (truncated)")).toBe(true);

  const sandboxInput = '{"script_language": "python", "script_content": "import sys\\nprint(1) ... (truncated)';
  const formattedSandbox = formatReadableJson(sandboxInput);
  expect(formattedSandbox).toContain('\n  "script_language": "python",');
  expect(formattedSandbox).toContain('\n  "script_content": "import sys');

  const sandboxOutput = '{"exit_code":0,"stderr":"","duration_ms":9623,"timed_ou\n... (27 chars truncated)';
  const formattedOutput = formatReadableJson(sandboxOutput);
  expect(formattedOutput).toContain('\n  "exit_code": 0,');
  expect(formattedOutput).toContain('\n  "duration_ms": 9623');
  expect(formattedOutput).not.toContain("timed_ou");
  expect(formattedOutput.endsWith("… (27 chars truncated)")).toBe(true);
  expect(formatReadableJson("{not json")).toBe("{not json");
});

it("decodes escaped newlines, quotes and backslashes inside JSON strings", () => {
  const raw = JSON.stringify({
    artifact_type: "verification_record",
    payload: {
      poc_script: 'import sys\n\nSRC = "/workspace"\nWORK = "/work"',
      regex: "\\bsecret\\b",
    },
  });
  const formatted = formatReadableJson(raw);
  expect(formatted).toContain('"poc_script": "import sys\n\nSRC = "/workspace"\nWORK = "/work"');
  expect(formatted).toContain('"regex": "\\bsecret\\b"');
  expect(formatted).not.toContain("\\n");
  expect(formatted).not.toContain('\\"');
});
