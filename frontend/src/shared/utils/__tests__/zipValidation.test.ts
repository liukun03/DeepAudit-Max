import { describe, expect, it } from "vitest";
import { validateZipFile } from "../zipValidation";

describe("validateZipFile", () => {
  it("accepts a file with a ZIP MIME type", () => {
    const file = new File(["content"], "archive.zip", { type: "application/zip" });
    expect(validateZipFile(file)).toEqual({ valid: true });
  });

  it("accepts a file with a .zip extension and no MIME type", () => {
    const file = new File(["content"], "archive.zip", { type: "" });
    expect(validateZipFile(file)).toEqual({ valid: true });
  });

  it("accepts application/x-zip-compressed", () => {
    const file = new File(["content"], "archive", { type: "application/x-zip-compressed" });
    expect(validateZipFile(file)).toEqual({ valid: true });
  });

  it("rejects a non-ZIP file", () => {
    const file = new File(["content"], "document.pdf", { type: "application/pdf" });
    const result = validateZipFile(file);
    expect(result.valid).toBe(false);
    expect(result.error).toBeDefined();
  });

  it("rejects a file larger than 500 MB", () => {
    const file = new File(["x"], "big.zip", { type: "application/zip" });
    Object.defineProperty(file, "size", { value: 500 * 1024 * 1024 + 1 });
    const result = validateZipFile(file);
    expect(result.valid).toBe(false);
    expect(result.error).toBeDefined();
  });

  it("accepts a file at exactly 500 MB", () => {
    const file = new File(["x"], "exact.zip", { type: "application/zip" });
    Object.defineProperty(file, "size", { value: 500 * 1024 * 1024 });
    expect(validateZipFile(file)).toEqual({ valid: true });
  });
});
