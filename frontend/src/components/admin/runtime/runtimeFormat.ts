const dash = "—";

function isNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function formatNumber(
  value: number | null | undefined,
  locale: string,
  maximumFractionDigits = 0,
) {
  if (!isNumber(value)) return dash;
  return new Intl.NumberFormat(locale, { maximumFractionDigits }).format(value);
}

export function formatPercent(
  value: number | null | undefined,
  locale: string,
  maximumFractionDigits = 1,
) {
  if (!isNumber(value)) return dash;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits }).format(value)}%`;
}

export function formatDurationMs(
  value: number | null | undefined,
  locale: string,
) {
  if (!isNumber(value)) return dash;
  const seconds = Math.max(0, Math.floor(value / 1000));
  const zh = locale.startsWith("zh");
  const second = zh ? "秒" : "s";
  const minute = zh ? "分" : "m";
  const hour = zh ? "小时" : "h";
  const day = zh ? "天" : "d";
  const separator = zh ? "" : " ";

  if (seconds < 60) return `${seconds}${second}`;
  const totalMinutes = Math.floor(seconds / 60);
  if (totalMinutes < 60) {
    const rest = seconds % 60;
    return rest
      ? `${totalMinutes}${minute}${separator}${rest}${second}`
      : `${totalMinutes}${minute}`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    const rest = totalMinutes % 60;
    return rest
      ? `${totalHours}${hour}${separator}${rest}${minute}`
      : `${totalHours}${hour}`;
  }
  const totalDays = Math.floor(totalHours / 24);
  const rest = totalHours % 24;
  return rest
    ? `${totalDays}${day}${separator}${rest}${hour}`
    : `${totalDays}${day}`;
}

export function formatUptime(seconds: number | null | undefined, locale: string) {
  return isNumber(seconds) ? formatDurationMs(seconds * 1000, locale) : dash;
}

export function formatMilliseconds(value: number | null | undefined, locale: string) {
  if (!isNumber(value)) return dash;
  const digits = value < 10 ? 2 : value < 100 ? 1 : 0;
  return `${formatNumber(value, locale, digits)} ms`;
}

export function formatBytes(bytes: number | null | undefined, locale: string) {
  if (!isNumber(bytes)) return dash;
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = bytes > 0
    ? Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
    : 0;
  const value = bytes / 1024 ** exponent;
  return `${formatNumber(value, locale, value >= 100 ? 0 : 1)} ${units[exponent]}`;
}

export function formatDateTime(value: string | null | undefined, locale: string) {
  if (!value) return dash;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return dash;
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatHour(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatTrendDate(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

const knownStatuses = new Set([
  "pending",
  "initializing",
  "running",
  "planning",
  "indexing",
  "analyzing",
  "verifying",
  "reporting",
  "completed",
  "failed",
  "cancelled",
  "paused",
  "restarting",
  "created",
  "exited",
  "dead",
  "removing",
]);

const knownPhases = new Map([
  ["planning", "planning"],
  ["indexing", "indexing"],
  ["reconnaissance", "reconnaissance"],
  ["analysis", "analysis"],
  ["analyzing", "analysis"],
  ["baseline", "baseline"],
  ["architect", "architect"],
  ["hunting", "hunting"],
  ["critic", "critic"],
  ["verification", "verification"],
  ["verifying", "verification"],
  ["reporting", "reporting"],
]);

export function statusKey(status: string) {
  return knownStatuses.has(status) ? status : "unknown";
}

export function knownStatusKey(status: string) {
  return knownStatuses.has(status) ? status : null;
}

export function knownPhaseKey(phase: string) {
  return knownPhases.get(phase) ?? null;
}

export function shortContainerId(id: string) {
  return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

export function displayModeKey(mode: string) {
  return ["standard", "deep_joern", "deep_codeql"].includes(mode) ? mode : null;
}
