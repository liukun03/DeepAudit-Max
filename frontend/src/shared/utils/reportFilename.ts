/** Report download filenames: subject + UTC timestamp + report language. */

const INVALID_CHARS = /[\\/:*?"<>|]+/g;
const WHITESPACE = /\s+/g;
const MAX_SUBJECT_LENGTH = 80;

export function normalizeReportLocale(locale: string | null | undefined): string {
  return typeof locale === "string" && locale.trim().toLowerCase().startsWith("en")
    ? "en-US"
    : "zh-CN";
}

export function reportExtension(format: string): string {
  const normalized = (format || "").trim().toLowerCase().replace(/^\.+/, "");
  if (normalized === "markdown" || normalized === "md") return "md";
  return normalized || "txt";
}

export function sanitizeFilenameSubject(value: string | null | undefined, fallback = "audit-report"): string {
  if (typeof value !== "string") return fallback;
  const cleaned = Array.from(value.trim())
    .map(char => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? "_" : char))
    .join("")
    .replace(INVALID_CHARS, "_")
    .replace(WHITESPACE, "_")
    .replace(/^[._ ]+|[._ ]+$/g, "");
  if (!cleaned) return fallback;
  return cleaned.slice(0, MAX_SUBJECT_LENGTH).replace(/[._ ]+$/g, "") || fallback;
}

export function formatReportTimestamp(date: Date = new Date()): string {
  const iso = date.toISOString(); // 2026-12-28T15:30:45.123Z
  return `${iso.slice(0, 10).replace(/-/g, "")}-${iso.slice(11, 19).replace(/:/g, "")}`;
}

export function buildReportFilename({
  subject,
  locale,
  extension,
  date = new Date(),
  fallbackSubject = "audit-report",
}: {
  subject?: string | null;
  locale?: string | null;
  extension: string;
  date?: Date;
  fallbackSubject?: string;
}): string {
  const timestamp = formatReportTimestamp(date);
  const language = normalizeReportLocale(locale);
  const ext = reportExtension(extension);
  const safeSubject = sanitizeFilenameSubject(subject, fallbackSubject);
  return `${safeSubject}_${timestamp}_${language}.${ext}`;
}

export function filenameFromContentDisposition(header: string | null | undefined): string | null {
  if (!header) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].trim());
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() || null;
}