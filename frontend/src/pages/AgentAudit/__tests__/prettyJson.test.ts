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
