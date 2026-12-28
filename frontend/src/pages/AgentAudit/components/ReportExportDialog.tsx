/**
 * Report Export Dialog Component - Enhanced Version
 * Full-featured report export with preview and multi-format support
 * Deep UI/UX optimization with modern design patterns
 * Cassette futurism aesthetic with glassmorphism accents
 */

import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useState, useEffect, useLayoutEffect, useCallback, memo, useMemo, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatTitle } from "../utils";
import { DEFAULT_EXPORT_OPTIONS, type ExportOptions } from "../reportExport";
import {
  countHtmlReportMatches,
  highlightHtmlReport,
} from "../reportHtml";
import ReportMarkdownPreview from "./ReportMarkdownPreview";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import {
  FileText,
  Languages,
  FileJson,
  FileCode,
  Download,
  Loader2,
  Copy,
  Check,
  AlertTriangle,
  RefreshCw,
  Eye,
  Bug,
  CheckCircle2,
  Sparkles,
  Settings2,
  ChevronDown,
  ChevronUp,
  Search,
  Keyboard,
  FileDown,
  Zap,
  Clock,
} from "lucide-react";
import { apiClient } from "@/shared/api/serverClient";
import { buildReportFilename } from "@/shared/utils/reportFilename";
import {
  createReportJob,
  getReportTranslationStatus,
  type AgentReportJob,
  type ReportTranslationStatus,
} from "@/shared/api/reportJobs";
import type { AgentTask, AgentFinding } from "@/shared/api/agentTasks";

// ============ Types ============

type ReportFormat = "markdown" | "json" | "html";

interface ReportExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: AgentTask | null;
  findings: AgentFinding[];
}

interface ReportPreview {
  content: string;
  key: string;
  loading: boolean;
  error: string | null;
}

// ============ Constants ============

const FORMAT_CONFIG: Record<ReportFormat, {
  label: string;
  descriptionKey: string;
  icon: React.ReactNode;
  extension: string;
  mime: string;
  color: string;
  bgColor: string;
}> = {
  markdown: {
    label: "Markdown",
    descriptionKey: "agent:editableDocument",
    icon: <FileText className="w-5 h-5" />,
    extension: ".md",
    mime: "text/markdown",
    color: "text-sky-600 dark:text-sky-400",
    bgColor: "bg-sky-100 dark:bg-sky-500/10 border-sky-300 dark:border-sky-500/30",
  },
  json: {
    label: "JSON",
    descriptionKey: "agent:structuredData",
    icon: <FileJson className="w-5 h-5" />,
    extension: ".json",
    mime: "application/json",
    color: "text-amber-600 dark:text-amber-400",
    bgColor: "bg-amber-100 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/30",
  },
  html: {
    label: "HTML",
    descriptionKey: "agent:webPage",
    icon: <FileCode className="w-5 h-5" />,
    extension: ".html",
    mime: "text/html",
    color: "text-emerald-600 dark:text-emerald-400",
    bgColor: "bg-emerald-100 dark:bg-emerald-500/10 border-emerald-300 dark:border-emerald-500/30",
  },
};

// ============ Helper Functions ============

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

// 获取安全评分颜色
function getScoreColor(score: number): { text: string; bg: string; glow: string } {
  if (score >= 80) return { text: "text-emerald-600 dark:text-emerald-400", bg: "stroke-emerald-500", glow: "" };
  if (score >= 60) return { text: "text-amber-600 dark:text-amber-400", bg: "stroke-amber-500", glow: "" };
  if (score >= 40) return { text: "text-orange-600 dark:text-orange-400", bg: "stroke-orange-500", glow: "" };
  return { text: "text-rose-600 dark:text-rose-400", bg: "stroke-rose-500", glow: "" };
}

// ============ Sub Components ============

// 环形进度条组件
const CircularProgress = memo(function CircularProgress({
  value,
  size = 80,
  strokeWidth = 6,
  className = "",
}: {
  value: number;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const { t: translate } = useTranslation();
  const radius = (size - strokeWidth) / 2;
  const circumference = radius * 2 * Math.PI;
  const offset = circumference - (value / 100) * circumference;
  const colors = getScoreColor(value);

  return (
    <div className={`relative inline-flex items-center justify-center ${className}`}>
      <svg width={size} height={size} className="-rotate-90">
        {/* Background circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-300 dark:text-slate-700"
        />
        {/* Progress circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className={`${colors.bg} ${colors.glow} transition-all duration-1000 ease-out`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`text-xl font-bold font-mono ${colors.text}`}>
          {value.toFixed(0)}
        </span>
        <span className="text-[8px] text-muted-foreground uppercase tracking-wider">{translate("agent:points")}</span>
      </div>
    </div>
  );
});

// 增强统计卡片组件
const EnhancedStatsPanel = memo(function EnhancedStatsPanel({
  task,
}: {
  task: AgentTask;
  findings: AgentFinding[];
}) {
  const { t: translate } = useTranslation();
  const totalFindings = task.findings_count || 0;
  const criticalAndHigh = (task.critical_count || 0) + (task.high_count || 0);
  const verified = task.verified_count || 0;
  const score = task.security_score;

  const stats = [
    {
      icon: <Bug className="w-4 h-4" />,
      label: translate("agent:totalVulnerabilities"),
      value: totalFindings,
      color: "text-foreground",
      iconColor: "text-rose-600 dark:text-rose-400",
      trend: totalFindings > 0 ? "up" : null,
    },
    {
      icon: <AlertTriangle className="w-4 h-4" />,
      label: translate("agent:highSeverityIssues"),
      value: criticalAndHigh,
      color: criticalAndHigh > 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground",
      iconColor: "text-orange-600 dark:text-orange-400",
      trend: criticalAndHigh > 0 ? "critical" : null,
    },
    {
      icon: <CheckCircle2 className="w-4 h-4" />,
      label: translate("common:verified"),
      value: verified,
      color: "text-emerald-600 dark:text-emerald-400",
      iconColor: "text-emerald-600 dark:text-emerald-400",
      trend: null,
    },
  ];

  return (
    <div className="flex items-stretch gap-4">
      {/* 环形安全评分 */}
      <div className="flex items-center justify-center p-3 rounded-xl bg-gradient-to-br from-muted to-background border border-border backdrop-blur-sm">
        {score == null ? translate("agent:unscored") : <CircularProgress value={score} size={72} strokeWidth={5} />}
      </div>

      {/* 统计数字网格 */}
      <div className="flex-1 grid grid-cols-3 gap-2">
        {stats.map((stat, index) => (
          <div
            key={index}
            className="relative p-3 rounded-xl bg-gradient-to-br from-muted/40 to-background/40 border border-border backdrop-blur-sm group hover:border-border transition-all duration-300"
          >
            <div className="flex items-center gap-2 mb-1.5">
              <div className={`${stat.iconColor} opacity-80`}>
                {stat.icon}
              </div>
              <span className="text-xs text-muted-foreground uppercase tracking-wider font-medium">
                {stat.label}
              </span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className={`text-2xl font-bold font-mono ${stat.color}`}>
                {stat.value}
              </span>
              {stat.trend === "critical" && stat.value > 0 && (
                <Zap className="w-3 h-3 text-rose-600 dark:text-rose-400" />
              )}
            </div>

            {/* 悬浮光效 */}
            <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-primary/0 via-primary/5 to-primary/0 opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
          </div>
        ))}
      </div>
    </div>
  );
});

// 格式选择卡片组件
const FormatSelector = memo(function FormatSelector({
  activeFormat,
  onFormatChange,
}: {
  activeFormat: ReportFormat;
  onFormatChange: (format: ReportFormat) => void;
}) {
  const { t: translate } = useTranslation();
  return (
    <div className="space-y-2">
      {(Object.keys(FORMAT_CONFIG) as ReportFormat[]).map((format) => {
        const config = FORMAT_CONFIG[format];
        const isActive = format === activeFormat;

        return (
          <button
            key={format}
            onClick={() => onFormatChange(format)}
            className={`
              relative w-full px-3 py-2.5 rounded-xl border transition-all duration-200 text-left flex items-center gap-3 group
              ${isActive
                ? `${config.bgColor} border-opacity-100 shadow-sm`
                : "bg-muted border-border hover:bg-muted/80"
              }
            `}
          >
            <div className={`shrink-0 ${isActive ? config.color : "text-muted-foreground group-hover:text-foreground"}`}>
              {config.icon}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-foreground leading-tight">
                {config.label}
              </div>
              <div className="text-xs text-muted-foreground truncate mt-0.5">
                {translate(config.descriptionKey)}
              </div>
            </div>
            {isActive && (
              <div className="w-5 h-5 shrink-0 rounded-full bg-primary flex items-center justify-center">
                <Check className="w-3 h-3 text-primary-foreground" />
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
});

// 导出选项面板
const ExportOptionsPanel = memo(function ExportOptionsPanel({
  options,
  onOptionsChange,
  expanded,
  onToggle,
}: {
  options: ExportOptions;
  onOptionsChange: (options: ExportOptions) => void;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t: translate } = useTranslation();
  const optionItems = [
    { key: "includeCodeSnippets", label: translate("agent:includeCodeSnippets"), description: translate("agent:exportRelevantCodeExamples") },
    { key: "includeRemediation", label: translate("agent:includeRemediation"), description: translate("agent:exportRecommendedFixes") },
    { key: "includeMetadata", label: translate("agent:includeMetadata"), description: translate("agent:exportTaskAndFileInformation") },
    { key: "compactMode", label: translate("agent:compactLayout"), description: translate("agent:reduceWhitespaceAndSpacing") },
  ];

  return (
    <div className="rounded-xl border border-border bg-muted/50 overflow-hidden">
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between p-3 hover:bg-muted/20 transition-colors"
      >
        <div className="flex items-center gap-2">
          <Settings2 className="w-4 h-4 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground">{translate("agent:exportOptions")}</span>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-muted-foreground" />
        ) : (
          <ChevronDown className="w-4 h-4 text-muted-foreground" />
        )}
      </button>

      <div
        className={`
          grid transition-all duration-300 ease-out
          ${expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}
        `}
      >
        <div className="overflow-hidden">
          <div className="p-3 pt-0 space-y-2">
            {optionItems.map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between p-2 rounded-lg hover:bg-muted/20 cursor-pointer transition-colors"
              >
                <div className="flex-1">
                  <div className="text-xs font-medium text-foreground">{item.label}</div>
                  <div className="text-xs text-muted-foreground">{item.description}</div>
                </div>
                <Switch
                  checked={options[item.key as keyof ExportOptions]}
                  onCheckedChange={(checked) =>
                    onOptionsChange({ ...options, [item.key]: checked })
                  }
                  className="data-[state=checked]:bg-primary"
                />
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
});

// 骨架屏加载组件
const PreviewSkeleton = memo(function PreviewSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-6 bg-muted/30 rounded w-3/4" />
      <div className="space-y-2">
        <div className="h-4 bg-muted/20 rounded w-full" />
        <div className="h-4 bg-muted/20 rounded w-5/6" />
        <div className="h-4 bg-muted/20 rounded w-4/6" />
      </div>
      <div className="h-20 bg-muted/20 rounded" />
      <div className="space-y-2">
        <div className="h-4 bg-muted/20 rounded w-full" />
        <div className="h-4 bg-muted/20 rounded w-3/4" />
      </div>
      <div className="h-16 bg-muted/20 rounded" />
    </div>
  );
});

// JSON preview with XSS-safe single-pass React syntax highlighting
const JsonPreview = memo(function JsonPreview({
  content,
  searchQuery = "",
}: {
  content: string;
  searchQuery?: string;
}) {
  const renderHighlightedJson = (jsonText: string) => {
    if (searchQuery) {
      const regex = new RegExp(`(${searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
      return jsonText.split(regex).map((part, idx) =>
        idx % 2 === 1
          ? <mark key={idx} className="bg-primary/40 text-foreground px-0.5 rounded">{part}</mark>
          : <span key={idx}>{part}</span>
      );
    }
    const tokenRegex = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    const nodes: React.ReactNode[] = [];
    let lastIndex = 0;
    let key = 0;
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(jsonText)) !== null) {
      if (match.index > lastIndex) {
        nodes.push(jsonText.slice(lastIndex, match.index));
      }
      const [full, strToken, colonSuffix, boolNull] = match;
      if (strToken !== undefined) {
        if (colonSuffix) {
          nodes.push(<span key={key++} className="text-violet-600 dark:text-violet-400">{strToken}</span>);
          nodes.push(colonSuffix);
        } else {
          nodes.push(<span key={key++} className="text-emerald-600 dark:text-emerald-400">{strToken}</span>);
        }
      } else if (boolNull !== undefined) {
        nodes.push(
          <span key={key++} className={boolNull === "null" ? "text-muted-foreground" : "text-sky-600 dark:text-sky-400"}>
            {boolNull}
          </span>
        );
      } else {
        nodes.push(<span key={key++} className="text-amber-600 dark:text-amber-400">{full}</span>);
      }
      lastIndex = match.index + full.length;
    }
    if (lastIndex < jsonText.length) {
      nodes.push(jsonText.slice(lastIndex));
    }
    return nodes;
  };

  const lines = content.split('\n');

  return (
    <div className="relative">
      {/* 行号区域 */}
      <div className="absolute left-0 top-0 bottom-0 w-10 bg-background border-r border-border select-none">
        <div className="py-3 text-xs font-mono text-muted-foreground text-right pr-2 leading-5">
          {lines.map((_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
      </div>
      <pre className="text-xs font-mono text-foreground whitespace-pre-wrap pl-14 py-3 leading-5">
        {renderHighlightedJson(content)}
      </pre>
    </div>
  );
});

export function bindReportAnchorNavigation(reportDocument: Document): () => void {
  const handleInternalLink = (event: MouseEvent) => {
    if (event.defaultPrevented) return;
    const target = event.target as { closest?: (selector: string) => Element | null } | null;
    const anchor = target?.closest?.('a[href^="#"]') as HTMLAnchorElement | null;
    const rawId = anchor?.getAttribute("href")?.slice(1);
    if (!rawId) return;

    let decodedId = rawId;
    try {
      decodedId = decodeURIComponent(rawId);
    } catch {
      // Keep the literal fragment when it contains malformed escape sequences.
    }
    const destination =
      reportDocument.getElementById(decodedId) ?? reportDocument.getElementById(rawId);
    if (!destination) return;

    event.preventDefault();
    const reduceMotion =
      reportDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    destination.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  };

  reportDocument.addEventListener("click", handleInternalLink);
  return () => reportDocument.removeEventListener("click", handleInternalLink);
}

// HTML 成品报告预览，保留完整样式与交互链接
const HtmlPreview = memo(function HtmlPreview({
  content,
  searchQuery = "",
}: {
  content: string;
  searchQuery?: string;
}) {
  const { t: translate } = useTranslation();
  const highlighted = useMemo(
    () => highlightHtmlReport(content, searchQuery),
    [content, searchQuery],
  );
  const frameRef = useRef<HTMLIFrameElement>(null);
  const anchorCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => anchorCleanupRef.current?.(), []);

  const handleFrameLoad = useCallback(() => {
    anchorCleanupRef.current?.();
    anchorCleanupRef.current = null;

    const frame = frameRef.current;
    const reportDocument = frame?.contentDocument;
    if (!reportDocument) return;
    anchorCleanupRef.current = bindReportAnchorNavigation(reportDocument);
  }, []);

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-white shadow-sm">
      <iframe
        ref={frameRef}
        title={translate("agent:reportPreview")}
        // Same-origin access lets the host handle in-frame TOC links; scripts remain disabled.
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={highlighted}
        onLoad={handleFrameLoad}
        className="h-[calc(90vh-366px)] min-h-[400px] w-full border-0 bg-white"
      />
    </div>
  );
});

// ============ Main Component ============

export const ReportExportDialog = memo(function ReportExportDialog({
  open,
  onOpenChange,
  task,
  findings,
}: ReportExportDialogProps) {
  const { t: translate } = useTranslation();
  // 基础状态
  const [activeFormat, setActiveFormat] = useState<ReportFormat>("markdown");
  const [reportLocale, setReportLocale] = useState<string>("en-US");
  const [translationStatus, setTranslationStatus] = useState<ReportTranslationStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [creatingJob, setCreatingJob] = useState(false);
  const [reportJob, setReportJob] = useState<AgentReportJob | null>(null);
  const [loadedPreview, setPreview] = useState<ReportPreview>({
    content: "",
    key: "",
    loading: false,
    error: null,
  });
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);

  // 增强功能状态
  const [searchQuery, setSearchQuery] = useState("");
  const [exportOptions, setExportOptions] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [optionsExpanded, setOptionsExpanded] = useState(false);

  // 预览缓存
  const previewCache = useRef<Map<string, string>>(new Map());
  const previewRequest = useRef(0);
  const chineseReport = reportLocale === "zh-CN";
  const missingTranslationCount = translationStatus?.missing_findings ?? 0;
  const awaitingTranslationStatus = chineseReport && (statusLoading || translationStatus === null);
  const needsBackgroundReport = chineseReport && !statusLoading && missingTranslationCount > 0;
  const cacheKey = JSON.stringify([task?.id, activeFormat, reportLocale, exportOptions]);
  const preview = loadedPreview.key === cacheKey ? loadedPreview : { content: "", loading: true, error: null };
  const printFrame = useRef<HTMLIFrameElement | null>(null);

  // 计算搜索匹配数
  const searchMatchCount = useMemo(() => {
    if (!searchQuery || !preview.content) return 0;
    if (activeFormat === "html") {
      return countHtmlReportMatches(preview.content, searchQuery);
    }
    const regex = new RegExp(searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    return (preview.content.match(regex) || []).length;
  }, [activeFormat, searchQuery, preview.content]);

  const fetchPreview = useCallback(async (forceRefresh = false) => {
    if (!task) return;
    const request = ++previewRequest.current;
    if (forceRefresh) {
      previewCache.current.clear();
    }
    const cached = previewCache.current.get(cacheKey);
    if (cached !== undefined) {
      setPreview({ key: cacheKey, content: cached, loading: false, error: null });
      return;
    }

    setPreview({ key: cacheKey, content: "", loading: true, error: null });
    try {
      // The backend renders every format from the same canonical report document and
      // applies the selected export options consistently (code/remediation/metadata/compact).
      const params = {
        format: activeFormat,
        locale: reportLocale,
        include_code_snippets: exportOptions.includeCodeSnippets,
        include_remediation: exportOptions.includeRemediation,
        include_metadata: exportOptions.includeMetadata,
        compact: exportOptions.compactMode,
      };
      const response = await apiClient.get(`/agent-tasks/${task.id}/report`, {
        params,
        responseType: activeFormat === "json" ? "json" : "text",
      });
      if (request !== previewRequest.current) return;
      const data = response.data;
      let content: string;
      if (activeFormat === "json") {
        content = typeof data === "string"
          ? data
          : JSON.stringify(data, null, exportOptions.compactMode ? undefined : 2);
      } else {
        content = typeof data === "string" ? data : String(data ?? "");
      }
      if (!content) throw new Error("Invalid report content");
      previewCache.current.set(cacheKey, content);
      setPreview({ key: cacheKey, content, loading: false, error: null });
    } catch {
      if (request === previewRequest.current) {
        setPreview({ key: cacheKey, content: "", loading: false, error: translate("agent:couldNotLoadPreviewTryAgain") });
      }
    }
  }, [task, activeFormat, reportLocale, exportOptions, cacheKey, translate]);

  // Load preview when format changes or dialog opens
  useEffect(() => {
    setReportJob(null);
  }, [reportLocale, activeFormat]);

  useEffect(() => {
    if (!open || !task || reportLocale !== "zh-CN") {
      setTranslationStatus(null);
      setStatusLoading(false);
      return;
    }
    let active = true;
    setStatusLoading(true);
    setTranslationStatus(null);
    getReportTranslationStatus(task.id)
      .then(status => {
        if (active) setTranslationStatus(status);
      })
      .catch(() => {
        if (active) {
          const translated = findings.filter(finding => Boolean(finding.translation)).length;
          setTranslationStatus({
            task_id: task.id,
            total_findings: findings.length,
            translated_findings: translated,
            missing_findings: findings.length - translated,
          });
        }
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => { active = false; };
  }, [open, task, reportLocale]);

  // Preview only when the report can be rendered immediately; Chinese reports with
  // missing translations are queued as background jobs instead.
  useEffect(() => {
    if (open && task && !awaitingTranslationStatus && !needsBackgroundReport) {
      void fetchPreview();
    }
    return () => { previewRequest.current++; };
  }, [open, task, fetchPreview, awaitingTranslationStatus, needsBackgroundReport]);

  // 清除缓存当对话框关闭时
  useEffect(() => {
    if (!open) {
      previewCache.current.clear();
      setPreview({ key: "", content: "", loading: false, error: null });
      setSearchQuery("");
      setDownloadSuccess(false);
    }
  }, [open]);

  useLayoutEffect(() => () => { printFrame.current?.remove(); }, [open, cacheKey]);

  // 键盘快捷键
  useLayoutEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl/Cmd + C 复制
      if ((e.metaKey || e.ctrlKey) && e.key === 'c' && !window.getSelection()?.toString()) {
        e.preventDefault();
        handleCopy();
      }
      // Ctrl/Cmd + S 下载
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        handleDownload();
      }
      // Ctrl/Cmd + F 搜索
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        e.preventDefault();
        // 聚焦搜索框（如果存在）
      }
      // 数字键 1-3 切换格式
      if (e.key === '1') setActiveFormat('markdown');
      if (e.key === '2') setActiveFormat('json');
      if (e.key === '3') setActiveFormat('html');
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, cacheKey, preview.content]);

  async function handleCreateBackgroundReport() {
    if (!task || creatingJob || !needsBackgroundReport) return;
    setCreatingJob(true);
    try {
      const job = await createReportJob(task.id, {
        format: activeFormat,
        locale: reportLocale,
        include_code_snippets: exportOptions.includeCodeSnippets,
        include_remediation: exportOptions.includeRemediation,
        include_metadata: exportOptions.includeMetadata,
        compact: exportOptions.compactMode,
      });
      setReportJob(job);
      toast.success(translate("agent:reportJobCreated"));
    } catch {
      toast.error(translate("agent:reportJobCreateFailed"));
    } finally {
      setCreatingJob(false);
    }
  }

  // Handle copy to clipboard
  const handleCopy = async () => {
    if (!preview.content) return;
    try {
      await navigator.clipboard.writeText(preview.content);
      setCopied(true);
      toast.success(translate("common:copiedToClipboard"));
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
      toast.error(translate("agent:copyFailed"));
    }
  };

  // Handle download
  const handleDownload = async () => {
    if (!task || !preview.content) return;

    setDownloading(true);
    try {
      const config = FORMAT_CONFIG[activeFormat];
      const subject = task.project_name || task.name || task.id.slice(0, 8);
      const filename = buildReportFilename({
        subject,
        locale: reportLocale,
        extension: config.extension,
      });
      const blob = new Blob([preview.content], { type: config.mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      // 显示成功状态
      setDownloadSuccess(true);
      toast.success(translate("agent:reportExportedAs", { label: config.label }));

      // 延迟关闭
      setTimeout(() => {
        onOpenChange(false);
      }, 1000);
    } catch (err) {
      console.error("Download failed:", err);
      toast.error(translate("common:couldNotExportReportTryAgain"));
    } finally {
      setDownloading(false);
    }
  };

  function printHtmlReport() {
    if (activeFormat !== "html" || !preview.content) return;
    printFrame.current?.remove();
    const frame = document.createElement("iframe");
    printFrame.current = frame;
    frame.title = translate("agent:printOrSavePdf");
    frame.setAttribute("sandbox", "allow-same-origin allow-modals");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0";
    frame.onload = () => {
      const target = frame.contentWindow;
      if (!target) return;
      target.addEventListener("afterprint", () => frame.remove(), { once: true });
      target.print();
    };
    frame.srcdoc = preview.content;
    document.body.appendChild(frame);
  }

  if (!task) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl h-[90vh] bg-background border-border p-0 gap-0 overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="relative px-6 py-5 border-b border-border bg-card">
          <DialogHeader className="relative">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="relative p-3 rounded-xl bg-primary/10 border border-primary/30">
                  <FileDown className="w-6 h-6 text-primary" />
                </div>
                <div>
                  <DialogTitle className="text-xl font-bold text-foreground flex items-center gap-2">
                    {translate("common:exportAuditReport")}
                    <Sparkles className="w-4 h-4 text-primary/60" />
                  </DialogTitle>
                  {exportOptions.includeMetadata && <p className="text-xs text-muted-foreground mt-1 font-mono flex items-center gap-2">
                    <Clock className="w-3 h-3" />
                    {formatTitle(task.name || "") || `Task ${task.id.slice(0, 8)}`}
                  </p>}
                </div>
              </div>

              {/* 快捷键提示 */}
              <div className="hidden md:flex items-center gap-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-1 px-2 py-1 rounded bg-muted border border-border">
                  <Keyboard className="w-3 h-3" />
                  <span>{translate("agent:sDownload")}</span>
                </div>
                <div className="flex items-center gap-1 px-2 py-1 rounded bg-muted border border-border">
                  <span>{translate("agent:label13Switch")}</span>
                </div>
              </div>
            </div>
          </DialogHeader>
        </div>

        {/* 主体内容区域 */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Stats Summary - 增强统计卡片 */}
          <div className="px-6 py-4 border-b border-border bg-card/80">
            <EnhancedStatsPanel task={task} findings={findings} />
          </div>

          {/* 两栏布局：左侧配置，右侧预览 */}
          <div className="flex min-h-0 min-w-0 flex-1">
            {/* 左侧：格式选择和配置 */}
            <div className="w-72 flex-shrink-0 border-r border-border bg-card/50 p-4 space-y-4 overflow-y-auto">
              {/* 格式选择 */}
              <div>
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5" />
                  {translate("agent:selectFormat")}
                </h3>
                <FormatSelector
                  activeFormat={activeFormat}
                  onFormatChange={setActiveFormat}
                />
              </div>

              {/* 报告语言 */}
              <div>
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-2">
                  <Languages className="w-3.5 h-3.5" />
                  {translate("agent:reportLanguage")}
                </h3>
                <div className="grid grid-cols-2 gap-2" role="group" aria-label={translate("agent:reportLanguage")}>
                  {([
                    { value: "zh-CN", labelKey: "agent:reportLanguageChinese" },
                    { value: "en-US", labelKey: "agent:reportLanguageEnglish" },
                  ] as const).map(option => {
                    const active = reportLocale === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setReportLocale(option.value)}
                        className={`h-9 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                          active
                            ? "border-primary/50 bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:border-primary/30 hover:text-foreground"
                        }`}
                      >
                        {translate(option.labelKey)}
                      </button>
                    );
                  })}
                </div>
                {reportLocale === "zh-CN" && findings.some(finding => !finding.translation) && (
                  <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                    {translate("agent:reportLanguageTranslationHint")}
                  </p>
                )}
              </div>

              {/* 导出选项 */}
              <ExportOptionsPanel
                options={exportOptions}
                onOptionsChange={setExportOptions}
                expanded={optionsExpanded}
                onToggle={() => setOptionsExpanded(!optionsExpanded)}
              />

              {/* 格式信息 */}
              <div className="p-3 rounded-xl bg-muted border border-border">
                <div className="flex items-center gap-2 mb-2">
                  <div className={FORMAT_CONFIG[activeFormat].color}>
                    {FORMAT_CONFIG[activeFormat].icon}
                  </div>
                  <span className="text-sm font-medium text-foreground">
                    {FORMAT_CONFIG[activeFormat].label}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {activeFormat === "markdown" && translate("agent:openMarkdownInAnyTextEditorForEditingAnd")}
                  {activeFormat === "json" && translate("agent:useTheCompleteStructuredJsonDataForProcessingAnd")}
                  {activeFormat === "html" && translate("agent:openTheStyledHtmlReportDirectlyInABrowser")}
                </p>
              </div>
            </div>

            {/* 右侧：预览区域 */}
            <div className="flex-1 min-w-0 flex flex-col min-h-0 cyber-dialog">
              {/* 预览工具栏 */}
              <div className="flex-shrink-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 border-b border-border bg-muted/50">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <Eye className="w-4 h-4 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground font-medium">{translate("agent:preview")}</span>
                  </div>
                  <Badge className="text-xs bg-muted/50 text-muted-foreground border-0 font-mono">
                    {formatBytes(preview.content.length)}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {/* 搜索框 */}
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-muted border border-border">
                    <Search className="w-3.5 h-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={translate("agent:search")}
                      className="w-20 sm:w-24 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
                    />
                    {searchQuery && (
                      <span className="text-xs text-muted-foreground font-mono">
                        {searchMatchCount}
                      </span>
                    )}
                  </div>

                  {/* 操作按钮 */}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleCopy}
                    disabled={preview.loading || !preview.content}
                    className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 mr-1.5" />
                    )}
                    {copied ? translate("agent:copied") : translate("common:copy")}
                  </Button>

                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => fetchPreview(true)}
                    disabled={preview.loading}
                    className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${preview.loading ? 'animate-spin' : ''}`} />
                    {translate("common:refresh")}
                  </Button>
                </div>
              </div>

              {/* 预览内容 */}
              <div className="flex-1 min-h-0 overflow-hidden">
                <ScrollArea className="h-full">
                  <div className="p-5">
                  {awaitingTranslationStatus ? (
                    <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 px-6 text-center">
                      <Loader2 className="size-6 motion-safe:animate-spin text-primary" aria-hidden="true" />
                      <p className="text-sm font-semibold text-foreground">{translate("agent:reportCheckingTranslation")}</p>
                    </div>
                  ) : needsBackgroundReport ? (
                    <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 px-6 text-center">
                      <span className="flex size-12 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-primary">
                        <FileText className="size-5" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="text-sm font-semibold text-foreground">
                          {translate(reportJob ? "agent:reportJobCreated" : "agent:reportNeedsBackground")}
                        </p>
                        <p className="mt-1 max-w-md text-xs leading-5 text-muted-foreground">
                          {translate(
                            reportJob ? "agent:reportJobCreatedHint" : "agent:reportNeedsBackgroundDescription",
                            { count: missingTranslationCount }
                          )}
                        </p>
                      </div>
                    </div>
                  ) : preview.loading ? (
                    <PreviewSkeleton />
                  ) : preview.error ? (
                    <div className="flex items-center justify-center py-16">
                      <div className="flex flex-col items-center gap-4 text-center">
                        <div className="p-4 rounded-full bg-amber-500/10 border border-amber-500/30">
                          <AlertTriangle className="w-8 h-8 text-amber-400" />
                        </div>
                        <div>
                          <p className="text-sm text-foreground font-medium mb-1">{translate("agent:couldNotLoad")}</p>
                          <p className="text-xs text-muted-foreground">{preview.error}</p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => fetchPreview(true)}
                          className="mt-2"
                        >
                          <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                          {translate("common:retry")}
                        </Button>
                      </div>
                    </div>
                  ) : activeFormat === "html" ? (
                    <HtmlPreview content={preview.content} searchQuery={searchQuery} />
                  ) : (
                    <div className="rounded-xl border border-border overflow-hidden bg-card">
                      <div className="p-5 min-h-[300px]">
                        {activeFormat === "markdown" && (
                          <ReportMarkdownPreview content={preview.content} searchQuery={searchQuery} />
                        )}
                        {activeFormat === "json" && (
                          <JsonPreview content={preview.content} searchQuery={searchQuery} />
                        )}
                      </div>
                    </div>
                  )}
                </div>
                </ScrollArea>
              </div>
            </div>
          </div>
        </div>

        {/* Footer - 增强设计 */}
        <div className="px-6 py-4 border-t border-border bg-card">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <div className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border ${FORMAT_CONFIG[activeFormat].bgColor}`}>
                <span className={FORMAT_CONFIG[activeFormat].color}>
                  {FORMAT_CONFIG[activeFormat].icon}
                </span>
                <span className="font-mono">
                  {FORMAT_CONFIG[activeFormat].label} ({FORMAT_CONFIG[activeFormat].extension})
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Button
                variant="ghost"
                onClick={() => onOpenChange(false)}
                className="h-10 px-5 text-sm text-muted-foreground hover:text-foreground"
              >
                {translate("common:cancel")}
              </Button>

              {!needsBackgroundReport && activeFormat === "html" && (
                <Button variant="outline" onClick={printHtmlReport} disabled={!preview.content}>
                  {translate("agent:printOrSavePdf")}
                </Button>
              )}
              {needsBackgroundReport ? (
                reportJob ? (
                  <Link
                    to={`/projects/${task.project_id}?tab=reports`}
                    onClick={() => onOpenChange(false)}
                    className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-6 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    <FileText className="size-4" aria-hidden="true" />
                    {translate("agent:reportGoToManagement")}
                  </Link>
                ) : (
                  <Button
                    onClick={() => void handleCreateBackgroundReport()}
                    disabled={creatingJob || awaitingTranslationStatus}
                    className="h-10 px-6 text-sm font-medium bg-primary hover:bg-primary/90"
                  >
                    {creatingJob ? (
                      <Loader2 className="mr-2 size-4 motion-safe:animate-spin" aria-hidden="true" />
                    ) : (
                      <FileText className="mr-2 size-4" aria-hidden="true" />
                    )}
                    {translate(creatingJob ? "agent:reportCreatingJob" : "agent:reportCreateJob")}
                  </Button>
                )
              ) : (
                <Button
                  onClick={handleDownload}
                  disabled={downloading || preview.loading || !preview.content}
                  className={`
                  h-10 px-6 text-sm font-medium transition-all duration-300
                  ${downloadSuccess
                    ? "bg-emerald-600 hover:bg-emerald-600"
                    : "bg-primary hover:bg-primary/90"
                  }
                `}
                >
                  {downloading ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      {translate("common:exporting")}
                    </>
                  ) : downloadSuccess ? (
                    <>
                      <Check className="w-4 h-4 mr-2" />
                      {translate("common:exportComplete")}
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4 mr-2" />
                      {translate("agent:download")} {FORMAT_CONFIG[activeFormat].label}
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
});

export default ReportExportDialog;
