/**
 * Project Detail Page
 * Cyberpunk Terminal Aesthetic
 */

import { uiLocale } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useMemo, useState, useEffect, useRef } from "react";
import { useParams, useSearchParams, Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ArrowLeft,
  CalendarDays,
  Edit,
  ExternalLink,
  FileText,
  Languages,
  LayoutDashboard,
  ListChecks,
  Shield,
  Activity,
  AlertTriangle,
  CheckCircle,
  Clock,
  XCircle,
  GitBranch,
  Terminal,
  UserRound
} from "lucide-react";
import { api } from "@/shared/config/database";
import type { Project, CreateProjectForm } from "@/shared/types";
import type { AgentFinding, AgentTask } from "@/shared/api/agentTasks";
import { deleteAgentTask, getAgentFindings, getAgentTasks, updateAgentFinding } from "@/shared/api/agentTasks";
import { isRepositoryProject, getSourceTypeLabel, getRepositoryPlatformLabel, PROJECT_NAME_MAX_LENGTH } from "@/shared/utils/projectUtils";
import { toast } from "sonner";
import CreateTaskDialog from "@/components/audit/CreateTaskDialog";
import { SUPPORTED_LANGUAGES } from "@/shared/constants";
import type { AggregatedAgentFinding, IssuesSummary, LatestProblem } from "@/shared/types";
import {
  PROJECT_DETAIL_ISSUES_FETCH_CONCURRENCY as ISSUES_FETCH_CONCURRENCY,
  PROJECT_DETAIL_ISSUES_MAX_TASKS as ISSUES_MAX_TASKS,
  PROJECT_DETAIL_REQUEST_TIMEOUT_MS as REQUEST_TIMEOUT_MS
} from "@/shared/constants";
import { useAuth } from "@/shared/context/AuthContext";
import { getProjectCapabilities } from "@/shared/utils/permissions";
import { ProjectMembersTab } from "@/pages/project-detail/components/ProjectMembersTab";
import { ProjectIssuesTab } from "@/pages/project-detail/components/ProjectIssuesTab";
import { ProjectSettingsSection } from "@/pages/project-detail/components/ProjectSettingsSection";
import { ProjectTasksTab } from "@/pages/project-detail/components/ProjectTasksTab";
import { ProjectReportsTab } from "@/pages/project-detail/components/ProjectReportsTab";
import { ProjectStatsCards, type ProjectCombinedStats } from "@/pages/project-detail/components/ProjectStatsCards";

function formatRepositoryDisplayUrl(url: string) {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

function parseProjectLanguages(value?: string | null): string[] {
  if (!value) return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((language): language is string => typeof language === "string" && language.trim().length > 0)
      : [];
  } catch {
    return value
      .split(",")
      .map((language) => language.trim())
      .filter(Boolean);
  }
}

function toProjectSettingsForm(project: Project): CreateProjectForm {
  return {
    name: project.name,
    description: project.description || "",
    source_type: project.source_type || "repository",
    repository_url: project.repository_url || "",
    repository_type: project.repository_type || "github",
    default_branch: project.default_branch || "main",
    programming_languages: parseProjectLanguages(project.programming_languages),
  };
}

export default function ProjectDetail() {
  const { t: translate } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const [project, setProject] = useState<Project | null>(null);
  const { user } = useAuth();
  const caps = getProjectCapabilities(project, user);
  const [agentTasks, setAgentTasks] = useState<AgentTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateTaskDialog, setShowCreateTaskDialog] = useState(false);
  const [editForm, setEditForm] = useState<CreateProjectForm>({
    name: "",
    description: "",
    source_type: "repository",
    repository_url: "",
    repository_type: "github",
    default_branch: "main",
    programming_languages: []
  });
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState(() =>
    initialTab && ["tasks", "issues", "reports"].includes(initialTab) ? initialTab : "overview"
  );
  const settingsSectionRef = useRef<HTMLElement>(null);
  const [latestFindings, setLatestFindings] = useState<AggregatedAgentFinding[]>([]);
  const [loadingIssues, setLoadingIssues] = useState(false);
  const [issuesSummary, setIssuesSummary] = useState<IssuesSummary>({
    completedAgentTasksCount: 0,
    fetchedAgentTasksCount: 0,
    isLimited: false,
    maxTasks: 20
  });
  const activeTaskStatuses = new Set([
    "running", "initializing", "planning", "indexing", "analyzing", "verifying", "reporting",
  ]);

  // ============ Helpers ============

  async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
    let timeoutId: number | undefined;
    const timeoutPromise = new Promise<T>((_resolve, reject) => {
      timeoutId = window.setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    });
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timeoutId != null) window.clearTimeout(timeoutId);
    }
  }

  async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    mapper: (item: T) => Promise<R>
  ): Promise<PromiseSettledResult<R>[]> {
    const results: PromiseSettledResult<R>[] = new Array(items.length);
    let nextIndex = 0;

    async function worker(): Promise<void> {
      while (true) {
        const currentIndex = nextIndex++;
        if (currentIndex >= items.length) return;
        try {
          const value = await mapper(items[currentIndex]);
          results[currentIndex] = { status: "fulfilled", value };
        } catch (reason) {
          results[currentIndex] = { status: "rejected", reason };
        }
      }
    }

    const workers = Array.from({ length: Math.max(1, concurrency) }, () => worker());
    await Promise.all(workers);
    return results;
  }

  async function fetchAgentFindings(taskId: string): Promise<AgentFinding[]> {
    return withTimeout(
      getAgentFindings(taskId),
      REQUEST_TIMEOUT_MS,
      `GET /agent-tasks/${taskId}/findings`
    );
  }

  useEffect(() => {
    if (activeTab === 'issues' && agentTasks.length > 0) {
      loadLatestIssues();
    }
  }, [activeTab, agentTasks]);

  const loadLatestIssues = async () => {
    const completedAgentTasks = agentTasks
      .filter((t: AgentTask) => t.status === 'completed')
      .sort((a: AgentTask, b: AgentTask) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const limitedAgentTasks = completedAgentTasks.slice(0, ISSUES_MAX_TASKS);

    setIssuesSummary({
      completedAgentTasksCount: completedAgentTasks.length,
      fetchedAgentTasksCount: limitedAgentTasks.length,
      isLimited: completedAgentTasks.length > ISSUES_MAX_TASKS,
      maxTasks: ISSUES_MAX_TASKS
    });

    if (limitedAgentTasks.length === 0) {
      setLatestFindings([]);
      return;
    }

    setLoadingIssues(true);
    try {
      const findingsResults = await mapWithConcurrency(
        limitedAgentTasks,
        ISSUES_FETCH_CONCURRENCY,
        async (task: AgentTask) => {
          const findings = await fetchAgentFindings(task.id);
          const enriched: AggregatedAgentFinding[] = (findings || []).map((finding) => ({
            ...(finding as AgentFinding),
            task_created_at: task.created_at,
            task_completed_at: task.completed_at,
            analysis_mode: task.analysis_mode
          }));
          return enriched;
        }
      );
      const flatFindings = findingsResults
        .filter((r: PromiseSettledResult<AggregatedAgentFinding[]>): r is PromiseFulfilledResult<AggregatedAgentFinding[]> => r.status === 'fulfilled')
        .flatMap((r: PromiseFulfilledResult<AggregatedAgentFinding[]>) => r.value);

      const severityRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
      flatFindings.sort((a: AggregatedAgentFinding, b: AggregatedAgentFinding) => {
        const createdAtA = new Date(a.created_at).getTime();
        const createdAtB = new Date(b.created_at).getTime();
        if (createdAtA !== createdAtB) return createdAtB - createdAtA;

        const severityA = severityRank[String(a.severity || '').toLowerCase()] ?? 0;
        const severityB = severityRank[String(b.severity || '').toLowerCase()] ?? 0;
        if (severityA !== severityB) return severityB - severityA;

        const taskCreatedAtA = a.task_created_at ? new Date(a.task_created_at).getTime() : 0;
        const taskCreatedAtB = b.task_created_at ? new Date(b.task_created_at).getTime() : 0;
        return taskCreatedAtB - taskCreatedAtA;
      });
      setLatestFindings(flatFindings);
    } catch (error) {
      console.error('Failed to load issues:', error);
      toast.error(translate("projects:couldNotLoadIssues"));
    } finally {
      setLoadingIssues(false);
    }
  };

  const latestProblems: LatestProblem[] = useMemo(() => {
    const parsePathLineFromTitle = (title: string) => {
      // Pattern examples:
      // "path/to/File.java:66 - Something"
      // "path/to/File.java:137-138 - Something"
      // Security hardening:
      // - Cap title length
      // - Restrict acceptable path characters
      // - Reject absolute paths and path traversal segments
      const safeTitle = String(title || "").slice(0, 500);
      const match = safeTitle.match(/^([A-Za-z0-9_.\-\/]+):(\d+)(?:-(\d+))?\s*-\s*(.+)$/);
      if (!match) return null;
      const [, rawPath, lineStartStr, lineEndStr, rest] = match;

      if (rawPath.startsWith("/") || rawPath.includes("..") || rawPath.includes("\u0000")) return null;

      const lineStart = Number(lineStartStr);
      const lineEnd = lineEndStr ? Number(lineEndStr) : null;
      const normalizedLineStart = Number.isFinite(lineStart) ? lineStart : NaN;
      const normalizedLineEnd = lineEnd != null && Number.isFinite(lineEnd) ? lineEnd : null;
      if (!Number.isFinite(normalizedLineStart) || normalizedLineStart <= 0) return null;
      return {
        file_path: rawPath,
        line_start: normalizedLineStart,
        line_end: normalizedLineEnd != null && normalizedLineEnd > 0 ? normalizedLineEnd : null,
        rest_title: rest,
      };
    };

    const normalizeSeverity = (s: unknown): LatestProblem['severity'] => {
      const v = String(s || '').toLowerCase();
      if (v === 'critical') return 'critical';
      if (v === 'high') return 'high';
      if (v === 'medium') return 'medium';
      return 'low';
    };

    const findings: LatestProblem[] = latestFindings.map((f) => {
      const rawTitle = f.title || translate("projects:untitledVulnerability");
      const parsed = (!f.file_path || f.file_path === '-') ? parsePathLineFromTitle(rawTitle) : null;

      return {
        id: f.id,
        task_id: f.task_id,
        task_created_at: f.task_created_at,
        analysis_mode: f.analysis_mode,
        created_at: f.created_at,
        severity: normalizeSeverity(f.severity),
        title: parsed?.rest_title || rawTitle,
        description: f.description,
        file_path: f.file_path ?? parsed?.file_path ?? null,
        line_number: f.line_start ?? parsed?.line_start ?? null,
        line_end: f.line_end ?? parsed?.line_end ?? null,
        category: f.vulnerability_type ?? null,
        status: f.status ?? null,
        translation: f.translation ?? null,
      };
    });

    const severityRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
    findings.sort((a, b) => {
      const createdAtA = new Date(a.created_at).getTime();
      const createdAtB = new Date(b.created_at).getTime();
      if (createdAtA !== createdAtB) return createdAtB - createdAtA;

      const severityA = severityRank[a.severity] ?? 0;
      const severityB = severityRank[b.severity] ?? 0;
      if (severityA !== severityB) return severityB - severityA;

      const taskCreatedAtA = a.task_created_at ? new Date(a.task_created_at).getTime() : 0;
      const taskCreatedAtB = b.task_created_at ? new Date(b.task_created_at).getTime() : 0;
      return taskCreatedAtB - taskCreatedAtA;
    });
    return findings;
  }, [latestFindings, translate]);

  const handleStatusChange = async (problem: LatestProblem, newStatus: string) => {
    try {
      await updateAgentFinding(problem.task_id, problem.id, { status: newStatus });
      toast.success(translate("common:statusUpdated"));
      await loadLatestIssues();
    } catch (error) {
      console.error("Failed to update status:", error);
      toast.error(translate("common:couldNotUpdateStatus"));
    }
  };

  const handleOpenSettings = () => {
    if (!project) return;

    setEditForm(toProjectSettingsForm(project));
    setActiveTab("overview");

    window.setTimeout(() => {
      const section = settingsSectionRef.current;
      if (section && typeof section.scrollIntoView === "function") {
        const reduceMotion =
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        section.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      }
      document.getElementById("edit-name")?.focus({ preventScroll: true });
    }, 0);
  };

  const formatLanguageName = (lang: string): string => {
    const nameMap: Record<string, string> = {
      'javascript': 'JavaScript',
      'typescript': 'TypeScript',
      'python': 'Python',
      'java': 'Java',
      'go': 'Go',
      'rust': 'Rust',
      'cpp': 'C++',
      'csharp': 'C#',
      'php': 'PHP',
      'ruby': 'Ruby',
      'swift': 'Swift',
      'kotlin': 'Kotlin'
    };
    return nameMap[lang] || lang.charAt(0).toUpperCase() + lang.slice(1);
  };

  const projectLanguages = useMemo(() => {
    return parseProjectLanguages(project?.programming_languages);
  }, [project?.programming_languages]);

  const supportedLanguages = SUPPORTED_LANGUAGES.map(formatLanguageName);

  useEffect(() => {
    if (id) {
      loadProjectData();
    }
  }, [id]);

  const loadProjectData = async () => {
    if (!id) return;

    try {
      setLoading(true);
      const [projectRes, agentTasksRes] = await Promise.allSettled([
        api.getProjectById(id),
        getAgentTasks({ project_id: id })
      ]);

      if (projectRes.status === 'fulfilled') {
        setProject(projectRes.value);
        setEditForm(toProjectSettingsForm(projectRes.value));
      } else {
        console.error('Failed to load project:', projectRes.reason);
        setProject(null);
      }

      if (agentTasksRes.status === 'fulfilled') {
        setAgentTasks(Array.isArray(agentTasksRes.value) ? agentTasksRes.value : []);
      } else {
        // do not silently swallow: log for debugging and degrade gracefully
        console.warn('Failed to load agent tasks:', agentTasksRes.reason);
        setAgentTasks([]);
      }

    } catch (error) {
      console.error('Failed to load project data:', error);
      toast.error(translate("projects:couldNotLoadProjectData"));
    } finally {
      setLoading(false);
    }
  };

  const sortedAgentTasks = useMemo(
    () => [...agentTasks].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    [agentTasks]
  );

  const combinedStats: ProjectCombinedStats = useMemo(() => {
    const totalTasks = agentTasks.length;
    const completedTasks = agentTasks.filter((t) => t.status === 'completed').length;
    const totalIssues = agentTasks.reduce((sum, t) => sum + (t.findings_count || 0), 0);
    const avgQualityScore = totalTasks > 0
      ? agentTasks.reduce((sum, t) => sum + (t.quality_score || 0), 0) / totalTasks
      : 0;
    return { totalTasks, completedTasks, totalIssues, avgQualityScore };
  }, [agentTasks]);

  const handleRunAudit = () => {
    setShowCreateTaskDialog(true);
  };

  const handleSaveSettings = async () => {
    if (!id || !caps.can_edit) return;

    const projectName = editForm.name.trim();
    if (!projectName) {
      toast.error(translate("projects:enterAProjectName"));
      document.getElementById("edit-name")?.focus({ preventScroll: true });
      return;
    }
    if (projectName.length > PROJECT_NAME_MAX_LENGTH) {
      toast.error(translate("projects:projectNameTooLong", { max: PROJECT_NAME_MAX_LENGTH }));
      document.getElementById("edit-name")?.focus({ preventScroll: true });
      return;
    }

    try {
      await api.updateProject(id, { ...editForm, name: projectName });
      toast.success(translate("projects:projectDetailsSaved"));
      loadProjectData();
    } catch (error) {
      console.error('Failed to update project:', error);
      toast.error(translate("projects:couldNotSave"));
    }
  };

  const getStatusBadge = (status: string) => {
    if (activeTaskStatuses.has(status)) {
      return <Badge className="cyber-badge-info">{translate("common:running")}</Badge>;
    }
    switch (status) {
      case 'completed':
        return <Badge className="cyber-badge-success">{translate("common:complete")}</Badge>;
      case 'failed':
        return <Badge className="cyber-badge-danger">{translate("common:failed")}</Badge>;
      case 'cancelled':
        return <Badge className="cyber-badge-muted">{translate("common:cancelled")}</Badge>;
      default:
        return <Badge className="cyber-badge-muted">{translate("common:waiting")}</Badge>;
    }
  };

  const getStatusIcon = (status: string) => {
    if (activeTaskStatuses.has(status)) {
      return <Activity className="w-4 h-4 text-sky-700 dark:text-sky-400" />;
    }
    switch (status) {
      case 'completed': return <CheckCircle className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />;
      case 'failed': return <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />;
      case 'cancelled': return <XCircle className="w-4 h-4 text-muted-foreground" />;
      default: return <Clock className="w-4 h-4 text-muted-foreground" />;
    }
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString(uiLocale(), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const handleCreateTask = () => {
    setShowCreateTaskDialog(true);
  };

  const handleTaskCreated = () => {
    toast.success(translate("projects:auditTaskCreated"), {
      description: translate("projects:auditsUsuallyTakeAtLeastAMinuteDependingOn"),
      duration: 5000
    });
    loadProjectData();
  };

  const getModeLabel = (task: AgentTask) => (
    task.analysis_mode === "file_scan"
      ? translate("agent:quickScanMode")
      : translate("common:agentAuditMode")
  );

  const canDeleteTask = (task: AgentTask) => {
    const createdBy = task.created_by;
    return caps.can_manage_tasks || (caps.can_scan && !!user?.id && createdBy === user.id);
  };

  const handleDeleteTask = async (task: AgentTask): Promise<boolean> => {
    const taskId = task.id;
    try {
      await deleteAgentTask(taskId);
      setAgentTasks(prev => prev.filter(item => item.id !== taskId));
      toast.success(translate("audit:taskDeleted"));
      return true;
    } catch (error: any) {
      console.error("Could not delete task:", error);
      toast.error(error?.response?.data?.detail || translate("audit:couldNotDeleteTask"));
      return false;
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center space-y-4">
          <div className="loading-spinner mx-auto" />
          <p className="text-muted-foreground font-mono text-sm uppercase tracking-wider">{translate("projects:loadingProjectData")}</p>
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="cyber-card p-8 text-center">
          <AlertTriangle className="w-16 h-16 text-rose-600 dark:text-rose-400 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-foreground mb-2 uppercase">{translate("projects:projectNotFound")}</h2>
          <p className="text-muted-foreground mb-4 font-mono">{translate("projects:checkTheProjectId")}</p>
          <Link to="/projects">
            <Button className="cyber-btn-primary">
              <ArrowLeft className="w-4 h-4 mr-2" />
              {translate("projects:backToProjects")}
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const isRepository = isRepositoryProject(project);
  const ownerName =
    project.owner?.full_name ||
    project.owner?.email ||
    project.owner?.username ||
    translate("common:unknown");
  const detailTabs = [
    { value: "overview", label: "common:projectOverview", icon: LayoutDashboard },
    { value: "tasks", label: "common:auditTasks", icon: ListChecks, count: combinedStats.totalTasks },
    { value: "issues", label: "projects:issueManagement", icon: AlertTriangle, count: combinedStats.totalIssues },
    { value: "reports", label: "projects:reportManagement", icon: FileText },
  ];

  return (
    <div className="cyber-bg-elevated relative min-h-screen overflow-x-hidden p-4 pt-16 font-mono md:p-6">
      {/* Grid background */}
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />

      <div className="relative z-10 mx-auto flex w-full max-w-[1500px] flex-col gap-5">
        {/* 项目身份与操作 */}
        <div className="space-y-4 border-b border-border/80 pb-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <Link
                to="/projects"
                aria-label={translate("projects:backToProjects")}
                className="mt-0.5 shrink-0"
              >
                <Button
                  variant="outline"
                  size="icon"
                  className="cyber-btn-ghost size-10"
                  title={translate("projects:backToProjects")}
                >
                  <ArrowLeft className="size-5" aria-hidden="true" />
                </Button>
              </Link>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <h1 className="font-display text-2xl font-bold tracking-normal text-foreground sm:text-3xl">
                    {project.name}
                  </h1>
                  <Badge
                    className={`px-2.5 py-1 text-xs tracking-normal ${
                      project.is_active ? "cyber-badge-success" : "cyber-badge-muted"
                    }`}
                  >
                    {project.is_active
                      ? translate("common:activeStatus")
                      : translate("common:pausedStatus")}
                  </Badge>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Terminal className="size-3.5" aria-hidden="true" />
                    {getSourceTypeLabel(project.source_type)}
                  </span>
                  {isRepository && (
                    <>
                      <span>{getRepositoryPlatformLabel(project.repository_type)}</span>
                      <span className="inline-flex items-center gap-1.5">
                        <GitBranch className="size-3.5" aria-hidden="true" />
                        <span className="font-mono text-foreground">{project.default_branch}</span>
                      </span>
                    </>
                  )}
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="max-w-[240px] truncate" title={ownerName}>{ownerName}</span>
                  </span>
                </div>

                {project.description && (
                  <p className="mt-3 max-w-3xl whitespace-pre-line font-sans text-sm leading-6 text-muted-foreground">
                    {project.description}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2 lg:pl-4">
              {caps.can_scan && (
                <Button onClick={handleRunAudit} className="cyber-btn-primary">
                  <Shield className="w-4 h-4" aria-hidden="true" />
                  {translate("projects:startAudit")}
                </Button>
              )}
              {caps.can_edit && (
                <Button variant="outline" onClick={handleOpenSettings} className="cyber-btn-outline">
                  <Edit className="w-4 h-4" aria-hidden="true" />
                  {translate("common:edit")}
                </Button>
              )}
            </div>
          </div>

          {project.repository_url && (
            <a
              href={project.repository_url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={translate("projects:viewRepository")}
              title={project.repository_url}
              className="group flex min-w-0 items-center gap-3 rounded-sm border border-border bg-[var(--cyber-bg)] px-3.5 py-2.5 shadow-sm transition-colors hover:border-primary/40 hover:bg-primary/[0.03] sm:ml-[52px]"
            >
              <span className="hidden shrink-0 text-xs font-medium text-muted-foreground sm:inline">
                {translate("projects:repositoryUrl")}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-sm text-foreground transition-colors group-hover:text-primary">
                {formatRepositoryDisplayUrl(project.repository_url)}
              </span>
              <ExternalLink
                className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
                aria-hidden="true"
              />
            </a>
          )}
        </div>

        {/* 关键指标 */}
        <ProjectStatsCards stats={combinedStats} />

        {/* 工作区导航与内容 */}
        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          className="relative z-10 w-full"
        >
          <TabsList className="grid h-auto w-full grid-cols-4 gap-0 rounded-none border-0 border-b border-border bg-transparent p-0">
            {detailTabs.map(({ value, label, icon: Icon, count }) => (
              <TabsTrigger
                key={value}
                value={value}
                className="group relative h-12 flex-1 rounded-none border-0 bg-transparent px-3 py-2 font-sans text-sm font-semibold normal-case tracking-normal text-muted-foreground shadow-none after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:bg-primary after:opacity-0 motion-safe:transition-colors data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none data-[state=active]:after:opacity-100 hover:text-foreground"
              >
                <Icon
                  className="size-4 shrink-0 transition-colors group-data-[state=active]:text-primary"
                  aria-hidden="true"
                />
                <span>{translate(label)}</span>
                {count !== undefined && (
                  <span
                    aria-hidden="true"
                    className="ml-0.5 rounded-sm border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-muted-foreground group-data-[state=active]:border-primary/25 group-data-[state=active]:bg-primary/10 group-data-[state=active]:text-primary"
                  >
                    {count}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="overview" className="mt-5 data-[state=active]:flex flex-col gap-5">
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              {/* 项目信息 */}
              <section className="cyber-card rounded-sm p-0 xl:col-span-8">
                <div className="flex items-center gap-2.5 border-b border-border bg-[var(--cyber-bg-elevated)] px-5 py-4">
                  <span className="flex size-8 items-center justify-center rounded-sm border border-primary/20 bg-primary/10 text-primary">
                    <Terminal className="size-4" aria-hidden="true" />
                  </span>
                  <h3 className="font-sans text-base font-semibold text-foreground">
                    {translate("common:projectInformation")}
                  </h3>
                </div>

                <div className="p-5">
                  <dl className="grid grid-cols-1 gap-x-8 gap-y-5 font-mono sm:grid-cols-2 2xl:grid-cols-3">
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        {translate("common:projectType")}
                      </dt>
                      <dd className="mt-2">
                        <Badge
                          className={`px-2.5 py-1 text-xs tracking-normal ${
                            isRepository ? "cyber-badge-info" : "cyber-badge-warning"
                          }`}
                        >
                          {getSourceTypeLabel(project.source_type)}
                        </Badge>
                      </dd>
                    </div>

                    {isRepository && (
                      <div>
                        <dt className="text-xs font-medium text-muted-foreground">
                          {translate("common:repositoryPlatform")}
                        </dt>
                        <dd className="mt-2">
                          <Badge className="cyber-badge-muted px-2.5 py-1 text-xs tracking-normal">
                            {getRepositoryPlatformLabel(project.repository_type)}
                          </Badge>
                        </dd>
                      </div>
                    )}

                    {isRepository && (
                      <div>
                        <dt className="text-xs font-medium text-muted-foreground">
                          {translate("common:defaultBranch")}
                        </dt>
                        <dd className="mt-1.5 inline-flex items-center gap-1.5 rounded-sm border border-border bg-muted/50 px-2.5 py-1 font-mono text-xs font-semibold text-foreground">
                          <GitBranch className="size-3.5 text-muted-foreground" aria-hidden="true" />
                          {project.default_branch}
                        </dd>
                      </div>
                    )}

                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        {translate("projects:owner")}
                      </dt>
                      <dd className="mt-2 min-w-0 text-sm font-medium text-foreground">
                        <span className="block truncate" title={ownerName}>{ownerName}</span>
                      </dd>
                    </div>

                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        {translate("common:created")}
                      </dt>
                      <dd className="mt-2 flex items-center gap-2 text-sm text-foreground">
                        <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span>{formatDate(project.created_at)}</span>
                      </dd>
                    </div>
                  </dl>

                  {projectLanguages.length > 0 && (
                    <div className="mt-6 border-t border-border pt-5">
                      <h4 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                        <Languages className="size-4" aria-hidden="true" />
                        {translate("projects:supportedLanguages")}
                      </h4>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {projectLanguages.map((language) => (
                          <span
                            key={language}
                            className="inline-flex items-center rounded-sm border border-primary/25 bg-primary/10 px-2.5 py-1 font-mono text-xs font-semibold text-primary"
                          >
                            {formatLanguageName(language)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* 最近活动 */}
              <aside className="cyber-card flex flex-col rounded-sm p-0 xl:col-span-4">
                <div className="flex items-center justify-between gap-3 border-b border-border bg-[var(--cyber-bg-elevated)] px-5 py-4">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-8 items-center justify-center rounded-sm border border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                      <Clock className="size-4" aria-hidden="true" />
                    </span>
                    <h3 className="font-sans text-base font-semibold text-foreground">
                      {translate("projects:recentActivity")}
                    </h3>
                  </div>
                  {sortedAgentTasks.length > 0 && (
                    <span
                      className="rounded-sm border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-muted-foreground"
                      aria-hidden="true"
                    >
                      {sortedAgentTasks.length}
                    </span>
                  )}
                </div>

                <div className="flex-1 p-4">
                  {sortedAgentTasks.length > 0 ? (
                    <div className="space-y-2.5">
                      {sortedAgentTasks.slice(0, 5).map((task) => (
                        <Link
                          key={task.id}
                          to={`/agent-audit/${task.id}`}
                          className="group flex items-start gap-3 rounded-sm border border-border/80 bg-muted/30 p-3 transition-colors hover:border-primary/30 hover:bg-muted/60"
                        >
                          <span
                            className={`flex size-8 shrink-0 items-center justify-center rounded-sm ${
                              task.status === "completed"
                                ? "bg-emerald-500/15"
                                : activeTaskStatuses.has(task.status)
                                  ? "bg-sky-500/15"
                                  : task.status === "failed"
                                    ? "bg-rose-500/15"
                                    : "bg-muted"
                            }`}
                          >
                            {getStatusIcon(task.status)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="min-w-0 truncate font-sans text-sm font-semibold text-foreground transition-colors group-hover:text-primary">
                                {task.name || task.project_name || translate("common:agentAuditTask")}
                              </p>
                              {getStatusBadge(task.status)}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span className="font-mono">{formatDate(task.created_at)}</span>
                              <Badge
                                className={`px-2 py-0.5 text-[11px] tracking-normal ${
                                  task.analysis_mode === "file_scan"
                                    ? "cyber-badge-warning"
                                    : "cyber-badge-info"
                                }`}
                              >
                                {getModeLabel(task)}
                              </Badge>
                            </div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <div className="flex min-h-[220px] flex-col items-center justify-center px-4 py-6 text-center">
                      <span className="flex size-11 items-center justify-center rounded-sm border border-border bg-muted/40 text-muted-foreground">
                        <Activity className="size-5" aria-hidden="true" />
                      </span>
                      <p className="mt-3 font-sans text-sm font-semibold text-foreground">
                        {translate("common:noActivityYet")}
                      </p>
                      <p className="mt-1 max-w-xs font-sans text-sm leading-5 text-muted-foreground">
                        {translate("common:createATaskToStartAnalyzingCodeQuality")}
                      </p>
                      {caps.can_scan && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleRunAudit}
                          className="cyber-btn-outline mt-4"
                        >
                          <Shield className="size-4" aria-hidden="true" />
                          {translate("common:createTask")}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </aside>
            </div>

            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
              {caps.can_edit && (
                <ProjectSettingsSection
                  form={editForm}
                  supportedLanguages={supportedLanguages}
                  sectionRef={settingsSectionRef}
                  onChange={setEditForm}
                  onSave={handleSaveSettings}
                />
              )}

              <div className={`min-w-0 self-start ${caps.can_edit ? "xl:col-span-4" : "xl:col-span-12"}`}>
                <ProjectMembersTab key={project.id} project={project} />
              </div>
            </div>
          </TabsContent>

        <TabsContent value="tasks" className="data-[state=active]:flex flex-col gap-6 mt-6">
          <ProjectTasksTab
            tasks={sortedAgentTasks}
            projectName={project.name}
            canCreateTask={caps.can_scan}
            canDeleteTask={canDeleteTask}
            onCreateTask={handleCreateTask}
            onDeleteTask={handleDeleteTask}
            formatDate={formatDate}
            renderStatusBadge={getStatusBadge}
            renderStatusIcon={getStatusIcon}
          />
        </TabsContent>

        <TabsContent value="issues" className="data-[state=active]:flex flex-col gap-6 mt-6">
          <ProjectIssuesTab
            hasAnyTasks={agentTasks.length > 0}
            tasks={sortedAgentTasks}
            issuesSummary={issuesSummary}
            loading={loadingIssues}
            latestProblems={latestProblems}
            formatDate={formatDate}
            onStatusChange={caps.can_triage ? handleStatusChange : undefined}
          />
        </TabsContent>

        <TabsContent value="reports" className="data-[state=active]:flex flex-col gap-6 mt-6">
          <ProjectReportsTab projectId={project.id} formatDate={formatDate} />
        </TabsContent>
        </Tabs>
      </div>

      {/* 创建任务对话框 */}
      {caps.can_scan && <CreateTaskDialog
        open={showCreateTaskDialog}
        onOpenChange={setShowCreateTaskDialog}
        onTaskCreated={handleTaskCreated}
        preselectedProjectId={id}
      />}
    </div>
  );
}
