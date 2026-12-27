import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  ChevronRight,
  Clock3,
  CircleAlert,
  Download,
  RefreshCw,
  Search,
  ScrollText,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { uiLocale } from "@/i18n";
import {
  exportLogs,
  getLogs,
  getLogStats,
  type LogCategory,
  type LogEntry,
  type LogFilters,
  type LogLevel,
  type LogPage,
  type LogStats,
} from "@/shared/api/logs";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { downloadBlob, formatNumber } from "@/shared/utils/utils";

const pageSize = 20;
const categoryValues = ["operation", "auth", "task", "model", "sandbox", "system", "security"] as const;
const levelValues = ["info", "warning", "error", "critical"] as const;
const rangeValues = ["all", "1h", "24h", "7d"] as const;
const moduleValues = [
  "agent_tasks",
  "auth",
  "users",
  "projects",
  "members",
  "scan",
  "config",
  "database",
  "prompts",
  "rules",
  "ssh_keys",
  "runtime",
  "model",
  "sandbox",
  "system",
  "logs",
] as const;

type CategoryValue = LogCategory | "all";
type LevelValue = LogLevel | "all";
type RangeValue = (typeof rangeValues)[number];

const dateTimeLocaleOptions: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
};

function formatLogTime(value: string | null, locale: string) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, dateTimeLocaleOptions).format(date);
}

function rangeStart(range: RangeValue) {
  if (range === "all") return undefined;
  const hours = { "1h": 1, "24h": 24, "7d": 168 }[range];
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

function prettyDetail(value: string | null) {
  if (!value) return null;
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

export function LogCenter() {
  const { t } = useTranslation();
  const locale = uiLocale();
  const [category, setCategory] = useState<CategoryValue>("all");
  const [level, setLevel] = useState<LevelValue>("all");
  const [module, setModule] = useState("all");
  const [range, setRange] = useState<RangeValue>("all");
  const [query, setQuery] = useState("");
  const search = useDebounce(query.trim(), 350);
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<LogPage | null>(null);
  const [stats, setStats] = useState<LogStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const buildFilters = (withPaging = true): LogFilters => {
    const filters: LogFilters = {};
    if (category !== "all") filters.category = category;
    if (level !== "all") filters.level = level;
    if (module !== "all") filters.module = module;
    if (search) filters.search = search;
    const start = rangeStart(range);
    if (start) filters.start = start;
    if (withPaging) {
      filters.skip = (page - 1) * pageSize;
      filters.limit = pageSize;
    }
    return filters;
  };

  useEffect(() => {
    let active = true;
    void version; // manual refresh trigger
    setLoading(true);
    setFailed(false);
    const filters: LogFilters = {};
    if (category !== "all") filters.category = category;
    if (level !== "all") filters.level = level;
    if (module !== "all") filters.module = module;
    if (search) filters.search = search;
    const start = rangeStart(range);
    if (start) filters.start = start;
    filters.skip = (page - 1) * pageSize;
    filters.limit = pageSize;
    void getLogs(filters)
      .then(data => {
        if (!active) return;
        const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setResult(data);
      })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [category, level, module, page, range, search, version]);

  useEffect(() => {
    let active = true;
    void version; // manual refresh trigger
    void getLogStats()
      .then(data => { if (active) setStats(data); })
      .catch(() => { if (active) setStats(null); });
    return () => { active = false; };
  }, [version]);

  const updateFilter = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setPage(1);
  };

  const resetFilters = () => {
    setCategory("all");
    setLevel("all");
    setModule("all");
    setRange("all");
    setQuery("");
    setPage(1);
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const blob = await exportLogs(buildFilters(false));
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      downloadBlob(blob, `log-center-${stamp}.csv`);
      toast.success(t("logs:export"));
    } catch {
      toast.error(t("logs:exportFailed"));
    } finally {
      setExporting(false);
    }
  };

  const statsCards = [
    { label: t("logs:stats.total"), value: stats?.total, icon: ScrollText, tone: "text-primary" },
    { label: t("logs:stats.last24h"), value: stats?.last_24h, icon: Clock3, tone: "text-sky-600 dark:text-sky-400" },
    { label: t("logs:stats.errors"), value: stats?.errors, icon: CircleAlert, tone: "text-rose-600 dark:text-rose-400" },
    { label: t("logs:stats.activeUsers24h"), value: stats?.active_users_24h, icon: Users, tone: "text-emerald-600 dark:text-emerald-400" },
  ];
  const total = result?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const hasFilters = category !== "all" || level !== "all" || module !== "all" || range !== "all" || Boolean(search);

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3 max-md:pl-12">
          <ScrollText className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <h1 className="text-xl font-bold uppercase tracking-wider sm:text-2xl">
              {t("logs:title")}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("logs:description")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            className="cyber-btn-outline"
            disabled={loading}
            onClick={() => setVersion(value => value + 1)}
          >
            <RefreshCw className={loading ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />
            {loading ? t("logs:refreshing") : t("logs:refresh")}
          </Button>
          <Button
            className="cyber-btn-primary"
            disabled={exporting}
            onClick={() => void handleExport()}
          >
            <Download aria-hidden="true" />
            {exporting ? t("logs:exporting") : t("logs:export")}
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {statsCards.map(({ label, value, icon: Icon, tone }) => (
          <div key={label} className="cyber-card flex items-center gap-3 p-4">
            <Icon className={`size-5 shrink-0 ${tone}`} aria-hidden="true" />
            <span className="min-w-0 text-sm text-muted-foreground">{label}</span>
            <span className="ml-auto text-2xl font-bold tabular-nums">
              {typeof value === "number" ? formatNumber(value, locale) : "—"}
            </span>
          </div>
        ))}
      </div>

      <section className="cyber-card space-y-3 p-4" aria-label={t("logs:filters.category")}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t("logs:filters.category")}
          </span>
          {(["all", ...categoryValues] as const).map(value => {
            const active = category === value;
            const label = value === "all"
              ? t("logs:filters.allCategories")
              : t(`logs:filters.categories.${value}`);
            return (
              <Button
                key={value}
                size="sm"
                variant={active ? "default" : "outline"}
                aria-pressed={active}
                onClick={() => updateFilter(setCategory)(value)}
                className={active ? "cyber-btn-primary h-8" : "cyber-btn-ghost h-8 text-muted-foreground"}
              >
                {label}
              </Button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={event => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder={t("logs:filters.searchPlaceholder")}
              aria-label={t("logs:filters.searchPlaceholder")}
              className="cyber-input h-10 pl-9"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:flex md:w-auto">
            <Select value={level} onValueChange={value => updateFilter(setLevel)(value as LevelValue)}>
              <SelectTrigger className="cyber-input h-10 md:w-[150px]" aria-label={t("logs:filters.level")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="cyber-dialog">
                <SelectItem value="all">{t("logs:filters.allLevels")}</SelectItem>
                {levelValues.map(value => (
                  <SelectItem key={value} value={value}>
                    {t(`logs:filters.levels.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={module} onValueChange={value => updateFilter(setModule)(value)}>
              <SelectTrigger className="cyber-input h-10 md:w-[170px]" aria-label={t("logs:filters.module")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="cyber-dialog">
                <SelectItem value="all">{t("logs:filters.allModules")}</SelectItem>
                {moduleValues.map(value => (
                  <SelectItem key={value} value={value}>
                    {t(`logs:modules.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={range} onValueChange={value => updateFilter(setRange)(value as RangeValue)}>
              <SelectTrigger className="cyber-input h-10 md:w-[150px]" aria-label={t("logs:filters.range")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="cyber-dialog">
                {rangeValues.map(value => (
                  <SelectItem key={value} value={value}>
                    {t(`logs:filters.ranges.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="ghost" className="cyber-btn-ghost h-10" onClick={resetFilters}>
              {t("logs:filters.reset")}
            </Button>
          </div>
        </div>
      </section>

      <section className="cyber-card overflow-hidden p-0" aria-label={t("logs:title")}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1120px] text-left text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                {["time", "category", "level", "user", "module", "action", "target", "ip", "result", "duration"].map(column => (
                  <th key={column} scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">
                    {t(`logs:table.${column}`)}
                  </th>
                ))}
                <th scope="col" className="w-10 px-2 py-3">
                  <span className="sr-only">{t("logs:table.expand")}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              {loading && !result ? (
                <tr>
                  <td colSpan={11} className="p-10 text-center text-sm text-muted-foreground">
                    <output>{t("logs:table.loading")}</output>
                  </td>
                </tr>
              ) : failed ? (
                <tr>
                  <td colSpan={11} className="p-10 text-center text-sm text-muted-foreground">
                    {t("logs:loadFailed")}
                    <Button variant="outline" size="sm" className="cyber-btn-outline ml-3" onClick={() => setVersion(value => value + 1)}>
                      {t("logs:retry")}
                    </Button>
                  </td>
                </tr>
              ) : !result?.items.length ? (
                <tr>
                  <td colSpan={11} className="p-10 text-center text-sm text-muted-foreground">
                    {hasFilters ? t("logs:table.noResults") : t("logs:table.empty")}
                  </td>
                </tr>
              ) : (
                result.items.map(entry => (
                  <LogRow
                    key={entry.id}
                    entry={entry}
                    locale={locale}
                    expanded={expandedId === entry.id}
                    onToggle={() => setExpandedId(current => current === entry.id ? null : entry.id)}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{t("logs:pagination.total", { total: formatNumber(total, locale) })}</p>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground">{t("logs:pagination.page", { page, total: pages })}</span>
          <Button
            variant="outline"
            size="sm"
            className="cyber-btn-outline"
            disabled={page <= 1 || loading}
            onClick={() => setPage(value => Math.max(1, value - 1))}
          >
            {t("logs:pagination.previous")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="cyber-btn-outline"
            disabled={page >= pages || loading}
            onClick={() => setPage(value => Math.min(pages, value + 1))}
          >
            {t("logs:pagination.next")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function LogRow({
  entry,
  locale,
  expanded,
  onToggle,
}: {
  entry: LogEntry;
  locale: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const actionLabel = t(`logs:actions.${entry.action}`, { defaultValue: entry.action });
  const categoryLabel = t(`logs:filters.categories.${entry.category}`, { defaultValue: entry.category });
  const levelLabel = t(`logs:filters.levels.${entry.level}`, { defaultValue: entry.level });
  const moduleLabel = entry.module
    ? t(`logs:modules.${entry.module}`, { defaultValue: entry.module })
    : "—";
  const cancelled = entry.action.endsWith(".cancelled");
  const resultLabel = cancelled
    ? t("logs:result.cancelled")
    : entry.success
      ? t("logs:result.success")
      : t("logs:result.failed");
  const categoryTone = entry.category === "security"
    ? "cyber-badge-warning"
    : entry.category === "system"
      ? "cyber-badge-danger"
      : entry.category === "operation"
        ? "cyber-badge-info"
        : entry.category === "task"
          ? "cyber-badge-primary"
          : "cyber-badge-muted";  const levelTone = entry.level === "error" || entry.level === "critical"
    ? "cyber-badge-danger"
    : entry.level === "warning"
      ? "cyber-badge-warning"
      : "cyber-badge-muted";
  const detail = prettyDetail(entry.detail);
  const resourceLink = entry.resource_id && entry.resource_type === "task"
    ? `/agent-audit/${encodeURIComponent(entry.resource_id)}`
    : entry.resource_id && entry.resource_type === "project"
      ? `/projects/${encodeURIComponent(entry.resource_id)}`
      : null;

  return (
    <Fragment>
      <tr className="align-top hover:bg-muted/30">
        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
          {formatLogTime(entry.created_at, locale)}
        </td>
        <td className="px-4 py-3">
          <Badge className={categoryTone}>{categoryLabel}</Badge>
        </td>
        <td className="px-4 py-3">
          <Badge className={levelTone}>{levelLabel}</Badge>
        </td>
        <td className="max-w-[180px] px-4 py-3">
          <span className="block truncate font-medium">
            {entry.username || (entry.user_id ? entry.user_id : t("logs:table.systemUser"))}
          </span>
          {entry.user_id && entry.username && (
            <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground">
              {entry.user_id}
            </span>
          )}
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">{moduleLabel}</td>
        <td className="max-w-[320px] px-4 py-3">
          <span className="block font-medium">{actionLabel}</span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
            {entry.method && <span className="font-mono">{entry.method}</span>}
            {entry.path && <span className="truncate font-mono">{entry.path}</span>}
          </span>
          <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground/70">{entry.action}</span>
        </td>
        <td className="max-w-[170px] px-4 py-3">
          {entry.resource_id ? (
            resourceLink ? (
              <Link to={resourceLink} className="block truncate font-mono text-xs underline-offset-2 hover:underline">
                {entry.resource_id}
              </Link>
            ) : (
              <span className="block truncate font-mono text-xs">{entry.resource_id}</span>
            )
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
          {entry.resource_type && (
            <span className="mt-0.5 block text-[11px] text-muted-foreground">{entry.resource_type}</span>
          )}
        </td>
        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-muted-foreground">
          {entry.ip_address || "—"}
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-xs">
          <span className={entry.success ? "text-emerald-600 dark:text-emerald-400" : cancelled ? "text-muted-foreground" : "text-rose-600 dark:text-rose-400"}>
            {resultLabel}
          </span>
          {typeof entry.status_code === "number" && (
            <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">{entry.status_code}</span>
          )}
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-muted-foreground">
          {typeof entry.duration_ms === "number" ? `${formatNumber(entry.duration_ms, locale)} ms` : "—"}
        </td>
        <td className="px-2 py-3">
          <Button
            variant="ghost"
            size="icon"
            className="cyber-btn-ghost h-8 w-8"
            aria-label={`${expanded ? t("logs:table.collapse") : t("logs:table.expand")}: ${actionLabel}`}
            aria-expanded={expanded}
            onClick={onToggle}
          >
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </Button>
        </td>
      </tr>
      {expanded && (
        <tr className="bg-muted/20">
          <td colSpan={11} className="px-4 py-4">
            <div className="grid gap-4 lg:grid-cols-2">
              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                <Detail label={t("logs:table.method")} value={entry.method} />
                <Detail label={t("logs:table.path")} value={entry.path} mono />
                <Detail label={t("logs:table.statusCode")} value={entry.status_code?.toString()} />
                <Detail label={t("logs:table.ip")} value={entry.ip_address} mono />
                <Detail label={t("logs:table.userAgent")} value={entry.user_agent} mono />
                <Detail label={t("logs:table.duration")} value={entry.duration_ms != null ? `${entry.duration_ms} ms` : null} />
              </dl>
              <div className="min-w-0">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("logs:table.detail")}
                </p>
                <pre className="max-h-64 overflow-auto rounded border border-border bg-background/60 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                  {detail || t("logs:table.noDetail")}
                </pre>
              </div>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function Detail({ label, value, mono = false }: { label: string; value: string | null; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`mt-0.5 break-words ${mono ? "font-mono" : ""}`}>{value || "—"}</dd>
    </div>
  );
}