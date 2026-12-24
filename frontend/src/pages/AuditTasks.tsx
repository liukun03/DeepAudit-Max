/**
 * Audit Tasks Page
 * Cyberpunk Terminal Aesthetic
 * 支持普通审计任务和Agent审计任务
 */

import { uiLocale } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useState, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Activity,
  AlertTriangle,
  CheckCircle,
  Clock,
  Search,
  FileText,
  FolderGit2,
  Calendar,
  Plus,
  XCircle,
  ArrowUpRight,
  Shield,
  Terminal,
  Bot,
  Zap,
  UserRound,
  Download,
  Trash2,
} from "lucide-react";
import { api } from "@/shared/config/database";
import { apiClient } from "@/shared/api/serverClient";
import type { AuditTask, UserSummary } from "@/shared/types";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import CreateTaskDialog from "@/components/audit/CreateTaskDialog";
import { DeleteTaskDialog } from "@/components/audit/DeleteTaskDialog";
import TerminalProgressDialog, { getTerminalTaskType } from "@/components/audit/TerminalProgressDialog";
import ExportReportDialog from "@/components/reports/ExportReportDialog";
import TablePagination from "@/components/common/TablePagination";
import {
  calculateTaskProgress,
  formatNumber,
  formatTokenCount,
} from "@/shared/utils/utils";
import {
  getAgentTasks,
  cancelAgentTask,
  deleteAgentTask,
  getAgentFindings,
  type AgentTask,
  type AgentFinding,
} from "@/shared/api/agentTasks";
import ReportExportDialog from "@/pages/AgentAudit/components/LazyReportExportDialog";
import { phaseLabel } from "@/pages/AgentAudit/workbench";

// Zombie task detection config
const ZOMBIE_TIMEOUT = 180000; // 3 minutes without progress is potentially stuck
const AGENT_TASK_BATCH_SIZE = 100;

async function fetchAllAgentTasks(): Promise<AgentTask[]> {
  const allTasks: AgentTask[] = [];
  let skip = 0;

  while (true) {
    const batch = await getAgentTasks({ skip, limit: AGENT_TASK_BATCH_SIZE });
    allTasks.push(...batch);
    if (batch.length < AGENT_TASK_BATCH_SIZE) return allTasks;
    skip += AGENT_TASK_BATCH_SIZE;
  }
}

// 任务类型标签
type TaskTab = "regular" | "agent";
type DeleteTarget =
  | { kind: "agent"; id: string; name: string }
  | { kind: "regular"; id: string; name: string };

export default function AuditTasks() {
  const { t: translate } = useTranslation();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<TaskTab>("agent"); // 默认显示Agent任务

  // 普通任务状态
  const [tasks, setTasks] = useState<AuditTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [cancellingTaskId, setCancellingTaskId] = useState<string | null>(null);
  const [showTerminal, setShowTerminal] = useState(false);
  const [currentTaskId, setCurrentTaskId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const currentTaskType = getTerminalTaskType(tasks.find(task => task.id === currentTaskId)) ?? "repository";

  // Agent任务状态
  const [agentTasks, setAgentTasks] = useState<AgentTask[]>([]);
  const [agentLoading, setAgentLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [cancellingAgentTaskId, setCancellingAgentTaskId] = useState<string | null>(null);
  const [exportingTaskId, setExportingTaskId] = useState<string | null>(null);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [exportTask, setExportTask] = useState<AuditTask | null>(null);
  const [exportIssues, setExportIssues] = useState<any[]>([]);
  // Agent 任务导出对话框状态
  const [showAgentExportDialog, setShowAgentExportDialog] = useState(false);
  const [exportAgentTask, setExportAgentTask] = useState<AgentTask | null>(null);
  const [exportAgentFindings, setExportAgentFindings] = useState<AgentFinding[]>([]);

  // Zombie task detection: track progress and time for each task
  const taskProgressRef = useRef<Map<string, { progress: number; time: number }>>(new Map());

  useEffect(() => {
    loadTasks();
    loadAgentTasks();
  }, []);

  // 加载Agent任务（支持静默更新，不触发 loading 状态）
  const loadAgentTasks = async (silent = false) => {
    try {
      if (!silent) {
        setAgentLoading(true);
      }
      const data = await fetchAllAgentTasks();
      setAgentTasks(data);
    } catch (error) {
      console.error('Failed to load agent tasks:', error);
      if (!silent) {
        toast.error(translate("audit:couldNotLoadAgentTasks"));
      }
    } finally {
      if (!silent) {
        setAgentLoading(false);
      }
    }
  };

  // Silently update active tasks progress (no loading state trigger)
  useEffect(() => {
    const activeTasks = tasks.filter(
      task => task.status === 'running' || task.status === 'pending'
    );

    if (activeTasks.length === 0) {
      taskProgressRef.current.clear();
      return;
    }

    const intervalId = setInterval(async () => {
      try {
        const updatedData = await api.getAuditTasks();

        setTasks(prevTasks => {
          return prevTasks.map(prevTask => {
            const updated = updatedData.find(t => t.id === prevTask.id);
            if (!updated) return prevTask;

            // Zombie task detection
            if (updated.status === 'running') {
              const currentProgress = updated.scanned_files || 0;
              const lastRecord = taskProgressRef.current.get(updated.id);

              if (lastRecord) {
                if (currentProgress !== lastRecord.progress) {
                  taskProgressRef.current.set(updated.id, { progress: currentProgress, time: Date.now() });
                } else if (Date.now() - lastRecord.time > ZOMBIE_TIMEOUT) {
                  toast.warning(translate("audit:taskMayHaveStoppedResponding", { value1: updated.project?.name || translate("common:unknown") }), {
                    id: `zombie-${updated.id}`,
                    duration: 10000,
                    action: {
                      label: translate("audit:cancelTask"),
                      onClick: () => handleCancelTask(updated.id),
                    },
                  });
                  taskProgressRef.current.set(updated.id, { progress: currentProgress, time: Date.now() });
                }
              } else {
                taskProgressRef.current.set(updated.id, { progress: currentProgress, time: Date.now() });
              }
            } else {
              taskProgressRef.current.delete(updated.id);
            }

            if (
              updated.status !== prevTask.status ||
              updated.scanned_files !== prevTask.scanned_files ||
              updated.issues_count !== prevTask.issues_count
            ) {
              return updated;
            }
            return prevTask;
          });
        });
      } catch (error) {
        console.error('Could not refresh task list:', error);
        toast.error(translate("audit:couldNotGetTaskStatusCheckYourConnection"), {
          id: 'network-error',
          duration: 5000,
        });
      }
    }, 3000);

    return () => clearInterval(intervalId);
  }, [tasks.map(t => t.id + t.status).join(',')]);

  // 自动刷新Agent任务（静默更新，不显示 loading）
  useEffect(() => {
    const activeAgentTasks = agentTasks.filter(
      task => task.status === 'running' || task.status === 'pending'
    );

    if (activeAgentTasks.length === 0) return;

    const intervalId = setInterval(() => loadAgentTasks(true), 5000);
    return () => clearInterval(intervalId);
  }, [agentTasks.map(t => t.id + t.status).join(',')]);

  const handleCancelTask = async (taskId: string) => {
    if (cancellingTaskId) return;

    try {
      setCancellingTaskId(taskId);
      await api.cancelAuditTask(taskId);
      toast.success(translate("common:taskCancelled"));
      await loadTasks();
    } catch (error: any) {
      console.error('Could not cancel task:', error);
      toast.error(error?.response?.data?.detail || translate("audit:couldNotCancelTask"));
    } finally {
      setCancellingTaskId(null);
    }
  };

  const handleCancelAgentTask = async (taskId: string) => {
    if (cancellingAgentTaskId) return;

    try {
      setCancellingAgentTaskId(taskId);
      await cancelAgentTask(taskId);
      toast.success(translate("audit:agentTaskCancelled"));
      // 取消后刷新列表，不使用静默模式以显示最新状态
      await loadAgentTasks(false);
    } catch (error: any) {
      console.error('Could not cancel agent task:', error);
      toast.error(error?.response?.data?.detail || translate("audit:couldNotCancelAgentTask"));
    } finally {
      setCancellingAgentTaskId(null);
    }
  };

  const handleDeleteTask = async () => {
    if (!deleteTarget || deletingTask) return;

    try {
      setDeletingTask(true);
      if (deleteTarget.kind === "agent") {
        await deleteAgentTask(deleteTarget.id);
        setAgentTasks(prev => prev.filter(task => task.id !== deleteTarget.id));
      } else {
        await api.deleteAuditTask(deleteTarget.id);
        setTasks(prev => prev.filter(task => task.id !== deleteTarget.id));
      }
      toast.success(translate("audit:taskDeleted"));
      setDeleteTarget(null);
    } catch (error: any) {
      console.error('Could not delete task:', error);
      toast.error(error?.response?.data?.detail || translate("audit:couldNotDeleteTask"));
    } finally {
      setDeletingTask(false);
    }
  };

  // 打开快速扫描任务导出对话框
  const handleOpenExportDialog = async (task: AuditTask) => {
    try {
      setExportingTaskId(task.id);
      // 获取任务的问题列表
      const issuesResponse = await apiClient.get(`/tasks/${task.id}/issues`);
      setExportTask(task);
      setExportIssues(issuesResponse.data || []);
      setShowExportDialog(true);
    } catch (error: any) {
      console.error('Could not load issues:', error);
      toast.error(translate("audit:couldNotLoadIssues"));
    } finally {
      setExportingTaskId(null);
    }
  };

  // 打开 Agent 任务导出对话框
  const handleOpenAgentExportDialog = async (task: AgentTask) => {
    try {
      setExportingTaskId(task.id);
      // 获取任务的 findings 列表
      const findings = await getAgentFindings(task.id);
      setExportAgentTask(task);
      setExportAgentFindings(findings);
      setShowAgentExportDialog(true);
    } catch (error: any) {
      console.error('Could not load findings:', error);
      toast.error(translate("audit:couldNotLoadAuditResults"));
    } finally {
      setExportingTaskId(null);
    }
  };

  const loadTasks = async () => {
    try {
      setLoading(true);
      const data = await api.getAuditTasks();
      setTasks(data);
    } catch (error) {
      console.error('Failed to load tasks:', error);
      toast.error(translate("audit:couldNotLoadTask"));
    } finally {
      setLoading(false);
    }
  };

  const handleFastScanStarted = (taskId: string) => {
    setCurrentTaskId(taskId);
    setShowTerminal(true);
  };

  const getStatusBadge = (status: string) => {
    const compactBadgeClass = "px-2 py-0.5 text-[11px] leading-none tracking-normal";
    switch (status) {
      case 'completed':
        return <Badge className={`cyber-badge-success ${compactBadgeClass}`}>{translate("common:complete")}</Badge>;
      case 'running':
        return <Badge className={`cyber-badge-info ${compactBadgeClass}`}>{translate("common:running")}</Badge>;
      case 'failed':
        return <Badge className={`cyber-badge-danger ${compactBadgeClass}`}>{translate("common:failed")}</Badge>;
      case 'cancelled':
        return <Badge className={`cyber-badge-muted ${compactBadgeClass}`}>{translate("common:cancelled")}</Badge>;
      default:
        return <Badge className={`cyber-badge-muted ${compactBadgeClass}`}>{translate("common:waiting")}</Badge>;
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'completed': return <CheckCircle className="h-4 w-4" />;
      case 'running': return <Activity className="h-4 w-4" />;
      case 'failed': return <AlertTriangle className="h-4 w-4" />;
      case 'cancelled': return <XCircle className="h-4 w-4" />;
      default: return <Clock className="h-4 w-4" />;
    }
  };

  const getStatusTileClass = (status: string) => {
    switch (status) {
      case 'completed':
        return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
      case 'running':
        return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400";
      case 'failed':
        return "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400";
      case 'cancelled':
        return "border-border bg-muted text-muted-foreground";
      default:
        return "border-border bg-muted text-muted-foreground";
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

  const getCreatorName = (creator?: UserSummary | null) => {
    const fullName = creator?.full_name?.trim();
    const username = creator?.username?.trim();
    if (fullName && username && fullName.toLowerCase() !== username.toLowerCase()) {
      return `${fullName} (${username})`;
    }
    return fullName || username || creator?.email?.trim() || translate("audit:unknownUser");
  };

  const matchesSearch = (values: Array<string | null | undefined>, search: string) =>
    values.some(value => (value || "").toLowerCase().includes(search));

  const matchesCreator = (creator: UserSummary | null | undefined, search: string) =>
    matchesSearch([creator?.username, creator?.full_name, creator?.email], search);

  const filteredTasks = tasks.filter(task => {
    const search = searchTerm.trim().toLowerCase();
    const matchesQuery = matchesSearch([task.project?.name, task.task_type], search) ||
      matchesCreator(task.creator, search);
    const matchesStatus = statusFilter === "all" || task.status === statusFilter;
    return matchesQuery && matchesStatus;
  });

  const filteredAgentTasks = agentTasks.filter(task => {
    const search = searchTerm.trim().toLowerCase();
    const matchesQuery = matchesSearch(
      [task.name, task.project_name, task.task_type],
      search,
    ) || matchesCreator(task.creator, search);
    const matchesStatus = statusFilter === "all" || task.status === statusFilter;
    return matchesQuery && matchesStatus;
  });

  const activeFilteredCount = activeTab === "agent" ? filteredAgentTasks.length : filteredTasks.length;
  const totalPages = Math.max(1, Math.ceil(activeFilteredCount / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * pageSize;
  const pagedAgentTasks = filteredAgentTasks.slice(pageStart, pageStart + pageSize);
  const pagedTasks = filteredTasks.slice(pageStart, pageStart + pageSize);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const handleStatusFilterChange = (value: string) => {
    setStatusFilter(value);
    setPage(1);
  };

  const handlePageSizeChange = (value: number) => {
    setPageSize(value);
    setPage(1);
  };

  // 统计数据
  const regularStats = {
    total: tasks.length,
    completed: tasks.filter(t => t.status === 'completed').length,
    running: tasks.filter(t => t.status === 'running').length,
    failed: tasks.filter(t => t.status === 'failed').length,
  };

  const agentStats = {
    total: agentTasks.length,
    completed: agentTasks.filter(t => t.status === 'completed').length,
    running: agentTasks.filter(t => t.status === 'running').length,
    failed: agentTasks.filter(t => t.status === 'failed').length,
  };

  const currentStats = activeTab === "agent" ? agentStats : regularStats;

  if ((activeTab === "regular" && loading) || (activeTab === "agent" && agentLoading)) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center space-y-4">
          <div className="loading-spinner mx-auto" />
          <p className="text-muted-foreground font-mono text-sm uppercase tracking-wider">{translate("audit:loadingTaskData")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen p-4 font-mono cyber-bg-elevated sm:p-6">
      {/* Grid background */}
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />

      <div className="relative z-10 mx-auto w-full max-w-[1600px] space-y-4">
        <header className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 items-center gap-2.5 max-md:pl-12">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
              <Shield className="h-4 w-4" />
            </span>
            <h1 className="break-words text-xl font-bold uppercase text-foreground sm:text-2xl">
              {translate("common:auditTasks")}
            </h1>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div
              role="group"
              aria-label={translate("common:auditTasks")}
              className="grid w-full grid-cols-2 gap-1 rounded-md border border-border bg-muted/45 p-1 sm:w-auto"
            >
              <button
                type="button"
                aria-pressed={activeTab === "agent"}
                onClick={() => {
                  setActiveTab("agent");
                  setPage(1);
                }}
                className={`flex h-8 min-w-0 items-center justify-center gap-2 rounded-sm border px-3 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                  activeTab === "agent"
                    ? "border-primary/40 bg-background text-primary shadow-sm"
                    : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground"
                }`}
              >
                <Bot className="h-4 w-4 shrink-0" />
                <span className="truncate">{translate("common:agentAuditHeading")}</span>
              </button>
              <button
                type="button"
                aria-pressed={activeTab === "regular"}
                onClick={() => {
                  setActiveTab("regular");
                  setPage(1);
                }}
                className={`flex h-8 min-w-0 items-center justify-center gap-2 rounded-sm border px-3 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                  activeTab === "regular"
                    ? "border-cyan-500/40 bg-background text-cyan-700 shadow-sm dark:text-cyan-400"
                    : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground"
                }`}
              >
                <Zap className="h-4 w-4 shrink-0" />
                <span className="truncate">{translate("audit:quickScanTasks")}</span>
              </button>
            </div>

            {activeTab === "regular" ? (
              <Button className="cyber-btn-primary h-9 w-full sm:w-auto" onClick={() => setShowCreateDialog(true)}>
                <Plus className="h-4 w-4" />
                {translate("common:newTask")}
              </Button>
            ) : (
              <Button className="cyber-btn-primary h-9 w-full sm:w-auto" onClick={() => navigate("/")}>
                <Bot className="h-4 w-4" />
                {translate("audit:newAgentAudit")}
              </Button>
            )}
          </div>
        </header>

        <div className="cyber-card grid grid-cols-2 gap-px overflow-hidden bg-border sm:grid-cols-4">
          {[
            {
              label: translate("audit:totalTasks"),
              value: currentStats.total,
              icon: Activity,
              tone: "text-primary",
            },
            {
              label: translate("common:completed"),
              value: currentStats.completed,
              icon: CheckCircle,
              tone: "text-emerald-700 dark:text-emerald-400",
            },
            {
              label: translate("common:running"),
              value: currentStats.running,
              icon: Clock,
              tone: "text-sky-700 dark:text-sky-400",
            },
            {
              label: translate("common:failed"),
              value: currentStats.failed,
              icon: AlertTriangle,
              tone: "text-rose-600 dark:text-rose-400",
            },
          ].map(stat => {
            const StatIcon = stat.icon;
            return (
              <div key={stat.label} className="flex min-w-0 items-center gap-3 bg-card px-3 py-3 sm:px-4">
                <div className={`hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 sm:flex ${stat.tone}`}>
                  <StatIcon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase leading-tight text-muted-foreground">
                    {stat.label}
                  </p>
                  <p className={`mt-1 text-xl font-bold leading-none ${stat.tone}`}>{stat.value}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="cyber-card flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={activeTab === "agent" ? translate("audit:searchAgentTasksByName") : translate("audit:searchByProjectOrTaskType")}
              placeholder={activeTab === "agent" ? translate("audit:searchAgentTasksByName") : translate("audit:searchByProjectOrTaskType")}
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              className="cyber-input h-9 !pl-9 text-sm"
            />
          </div>
          <div className="flex w-full gap-1.5 overflow-x-auto pb-1 lg:w-auto lg:pb-0">
            <Button
              size="sm"
              onClick={() => handleStatusFilterChange("all")}
              className={`h-8 shrink-0 px-3 text-xs ${statusFilter === "all" ? "cyber-btn-primary" : "cyber-btn-outline"}`}
            >
              {translate("audit:all")}
            </Button>
            <Button
              size="sm"
              onClick={() => handleStatusFilterChange("running")}
              className={`h-8 shrink-0 px-3 text-xs ${statusFilter === "running" ? "border-sky-500/50 bg-sky-500/90 text-foreground hover:bg-sky-500" : "cyber-btn-outline"}`}
            >
              {translate("common:running")}
            </Button>
            <Button
              size="sm"
              onClick={() => handleStatusFilterChange("completed")}
              className={`h-8 shrink-0 px-3 text-xs ${statusFilter === "completed" ? "border-emerald-500/50 bg-emerald-500/90 text-foreground hover:bg-emerald-500" : "cyber-btn-outline"}`}
            >
              {translate("common:completed")}
            </Button>
            <Button
              size="sm"
              onClick={() => handleStatusFilterChange("failed")}
              className={`h-8 shrink-0 px-3 text-xs ${statusFilter === "failed" ? "border-rose-500/50 bg-rose-500/90 text-foreground hover:bg-rose-500" : "cyber-btn-outline"}`}
            >
              {translate("common:failed")}
            </Button>
          </div>
        </div>

      {/* Agent Task List */}
      {activeTab === "agent" && (
        <>
          {filteredAgentTasks.length > 0 ? (
            <div className="relative z-10 space-y-2.5">
              {pagedAgentTasks.map((task) => (
                <article key={task.id} className="cyber-card overflow-hidden p-0">
                  <div className="flex flex-col gap-3 px-4 py-3 xl:flex-row xl:items-start xl:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${getStatusTileClass(task.status)}`}>
                        <Bot className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-words text-base font-bold leading-tight text-foreground sm:text-lg">
                            {task.name || translate("common:agentAuditTask")}
                          </h3>
                          {getStatusBadge(task.status)}
                          {task.status === 'running' && (
                            <span className="relative flex h-2 w-2" aria-hidden="true">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">
                          {phaseLabel(task.current_phase) || task.task_type}
                        </p>
                        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                            <FolderGit2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="shrink-0">{translate("audit:projectName")}</span>
                            <span className="min-w-0 break-words text-foreground">
                              {task.project_name || translate("common:unknownProject")}
                            </span>
                          </span>
                          <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                            <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="shrink-0">{translate("audit:createdBy")}</span>
                            <span className="min-w-0 break-words text-foreground">
                              {getCreatorName(task.creator)}
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 xl:shrink-0 xl:justify-end">
                      {(task.status === 'running' || task.status === 'pending') && (
                        <>
                          <Link to={`/agent-audit/${task.id}`}>
                            <Button size="sm" className="cyber-btn h-8 border-sky-500/50 bg-sky-500/90 px-2.5 text-xs text-foreground hover:bg-sky-500">
                              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                              {translate("audit:viewLiveTrace")}
                            </Button>
                          </Link>
                          <Button
                            size="sm"
                            className="cyber-btn h-8 border-rose-500/50 bg-rose-500/90 px-2.5 text-xs text-foreground hover:bg-rose-500"
                            onClick={() => handleCancelAgentTask(task.id)}
                            disabled={cancellingAgentTaskId === task.id}
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            {cancellingAgentTaskId === task.id ? translate("audit:cancelling") : translate("common:cancel")}
                          </Button>
                        </>
                      )}
                      {(task.status === 'completed' || (task.findings_count != null && task.findings_count > 0)) && (
                        <Button
                          size="sm"
                          className="cyber-btn-outline h-8 px-2.5 text-xs"
                          onClick={() => handleOpenAgentExportDialog(task)}
                          disabled={exportingTaskId === task.id}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          {exportingTaskId === task.id ? translate("common:loading") : translate("common:exportReport")}
                        </Button>
                      )}
                      <Link to={`/agent-audit/${task.id}`}>
                        <Button size="sm" className="cyber-btn-outline h-8 px-2.5 text-xs">
                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                          {translate("common:viewDetails")}
                        </Button>
                      </Link>
                      <Button
                        size="sm"
                        className="cyber-btn-outline h-8 border-rose-500/50 px-2.5 text-xs text-rose-700 hover:bg-rose-500/10 dark:text-rose-400"
                        onClick={() => setDeleteTarget({
                          kind: "agent",
                          id: task.id,
                          name: task.name || translate("common:agentAuditTask"),
                        })}
                        disabled={deletingTask}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {translate("audit:deleteTask")}
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-5">
                    <div className="flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("audit:files")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-foreground">{task.total_files}</span>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("audit:analyzed")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-foreground">{task.analyzed_files || 0}</span>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("common:issuesFound")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">{task.findings_count || 0}</span>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("common:toolCalls")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-sky-700 dark:text-sky-400">{task.tool_calls_count || 0}</span>
                    </div>
                    <div className="col-span-2 flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2 sm:col-span-1">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("common:securityScore")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-primary">{task.security_score?.toFixed(1) || '-'}</span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5 px-4 py-2.5 lg:flex-row lg:items-center">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="shrink-0 text-[11px] font-semibold uppercase text-muted-foreground">{translate("common:auditProgress")}</span>
                      <Progress
                        value={task.progress_percentage || 0}
                        className="h-1.5 min-w-24 flex-1 border-0 bg-muted [&>div]:bg-primary"
                      />
                      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                        {task.analyzed_files || 0} / {task.total_files || 0} {translate("common:files")} · {(task.progress_percentage || 0).toFixed(0)}%
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground lg:justify-end">
                      {task.findings_count > 0 && (
                        <>
                          {task.critical_count > 0 && (
                            <span className="rounded-sm border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 text-rose-600 dark:text-rose-400">
                              {translate("common:uiCritical")} {task.critical_count}
                            </span>
                          )}
                          {task.high_count > 0 && (
                            <span className="rounded-sm border border-orange-500/25 bg-orange-500/10 px-1.5 py-0.5 text-orange-600 dark:text-orange-400">
                              {translate("common:uiHigh")} {task.high_count}
                            </span>
                          )}
                          {task.medium_count > 0 && (
                            <span className="rounded-sm border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-400">
                              {translate("common:uiMedium")} {task.medium_count}
                            </span>
                          )}
                          {task.low_count > 0 && (
                            <span className="rounded-sm border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-400">
                              {translate("common:uiLow")} {task.low_count}
                            </span>
                          )}
                        </>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" aria-hidden="true" />
                        {formatDate(task.created_at)}
                      </span>
                      {task.completed_at && (
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle className="h-3 w-3" aria-hidden="true" />
                          {formatDate(task.completed_at)}
                        </span>
                      )}
                      {task.tokens_used > 0 && (
                        <span
                          title={`${formatNumber(task.tokens_used)} ${translate("common:tokenUnit")}`}
                        >
                          {formatTokenCount(task.tokens_used, uiLocale())}{" "}
                          {translate("common:tokenUnit")}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="cyber-card relative z-10 border-dashed p-10 text-center">
              <Bot className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
              <h3 className="mb-1.5 text-lg font-bold uppercase text-foreground">
                {searchTerm || statusFilter !== "all" ? translate("audit:noMatchingAgentTasks") : translate("audit:noAgentAuditsYet")}
              </h3>
              <p className="mb-4 text-sm text-muted-foreground">
                {searchTerm || statusFilter !== "all" ? translate("audit:tryChangingYourSearchOrFilters") : translate("audit:createYourFirstAgentAuditToBeginASecurity")}
              </p>
              {!searchTerm && statusFilter === "all" && (
                <Button className="cyber-btn-primary" onClick={() => navigate("/")}>
                  <Bot className="w-4 h-4" aria-hidden="true" />
                  {translate("audit:createAgentAudit")}
                </Button>
              )}
            </div>
          )}
        </>
      )}

      {/* Regular Task List */}
      {activeTab === "regular" && (
        <>
          {filteredTasks.length > 0 ? (
            <div className="relative z-10 space-y-2.5">
              {pagedTasks.map((task) => (
                <article key={task.id} className="cyber-card overflow-hidden p-0">
                  <div className="flex flex-col gap-3 px-4 py-3 xl:flex-row xl:items-start xl:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${getStatusTileClass(task.status)}`}>
                        {getStatusIcon(task.status)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-words text-base font-bold leading-tight text-foreground sm:text-lg">
                            {task.project?.name || translate("common:unknownProject")}
                          </h3>
                          {getStatusBadge(task.status)}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">
                          {task.task_type === 'repository' ? translate("audit:repositoryAuditTask") : translate("common:instantAnalysisTask")}
                        </p>
                        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                            <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="shrink-0">{translate("audit:createdBy")}</span>
                            <span className="min-w-0 break-words text-foreground">
                              {getCreatorName(task.creator)}
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 xl:shrink-0 xl:justify-end">
                      {(task.status === 'running' || task.status === 'pending') && (
                        <Button
                          size="sm"
                          className="cyber-btn h-8 border-rose-500/50 bg-rose-500/90 px-2.5 text-xs text-foreground hover:bg-rose-500"
                          onClick={() => handleCancelTask(task.id)}
                          disabled={cancellingTaskId === task.id}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          {cancellingTaskId === task.id ? translate("audit:cancelling") : translate("common:cancel")}
                        </Button>
                      )}
                      {(task.issues_count > 0 || task.status === 'completed') && (
                        <Button
                          size="sm"
                          className="cyber-btn-outline h-8 px-2.5 text-xs"
                          onClick={() => handleOpenExportDialog(task)}
                          disabled={exportingTaskId === task.id}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          {exportingTaskId === task.id ? translate("common:loading") : translate("common:exportReport")}
                        </Button>
                      )}
                      <Link to={`/tasks/${task.id}`}>
                        <Button size="sm" className="cyber-btn-outline h-8 px-2.5 text-xs">
                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                          {translate("common:viewDetails")}
                        </Button>
                      </Link>
                      {task.project && (
                        <Link to={`/projects/${task.project.id}`}>
                          <Button size="sm" className="cyber-btn-primary h-8 px-2.5 text-xs">
                            {translate("audit:viewProject")}
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </Link>
                      )}
                      <Button
                        size="sm"
                        className="cyber-btn-outline h-8 border-rose-500/50 px-2.5 text-xs text-rose-700 hover:bg-rose-500/10 dark:text-rose-400"
                        onClick={() => setDeleteTarget({
                          kind: "regular",
                          id: task.id,
                          name: task.project?.name || translate("common:unknownProject"),
                        })}
                        disabled={deletingTask}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {translate("audit:deleteTask")}
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
                    <div className="flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("audit:files")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-foreground">{task.total_files}</span>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("common:linesOfCode")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-foreground">{task.total_lines.toLocaleString()}</span>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("common:issuesFound")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">{task.issues_count}</span>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2 bg-card px-3 py-2">
                      <span className="truncate text-[10px] font-semibold uppercase text-muted-foreground">{translate("common:qualityScore")}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-primary">{task.quality_score.toFixed(1)}</span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5 px-4 py-2.5 lg:flex-row lg:items-center">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="shrink-0 text-[11px] font-semibold uppercase text-muted-foreground">{translate("audit:scanProgress")}</span>
                      <Progress
                        value={calculateTaskProgress(task.scanned_files, task.total_files, task.status)}
                        className="h-1.5 min-w-24 flex-1 border-0 bg-muted [&>div]:bg-primary"
                      />
                      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                        {task.scanned_files || 0} / {task.total_files || 0} {translate("common:files")} · {calculateTaskProgress(task.scanned_files, task.total_files, task.status)}%
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground lg:justify-end">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" aria-hidden="true" />
                        {formatDate(task.created_at)}
                      </span>
                      {task.completed_at && (
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle className="h-3 w-3" aria-hidden="true" />
                          {formatDate(task.completed_at)}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="cyber-card relative z-10 border-dashed p-10 text-center">
              <Activity className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
              <h3 className="mb-1.5 text-lg font-bold uppercase text-foreground">
                {searchTerm || statusFilter !== "all" ? translate("audit:noMatchingTasks") : translate("common:noAuditTasksYet")}
              </h3>
              <p className="mb-4 text-sm text-muted-foreground">
                {searchTerm || statusFilter !== "all" ? translate("audit:tryChangingYourSearchOrFilters") : translate("common:createATaskToStartAnalyzingCodeQuality")}
              </p>
              {!searchTerm && statusFilter === "all" && (
                <Button className="cyber-btn-primary" onClick={() => setShowCreateDialog(true)}>
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  {translate("common:createTask")}
                </Button>
              )}
            </div>
          )}
        </>
      )}

      <TablePagination
        page={currentPage}
        pageSize={pageSize}
        total={activeFilteredCount}
        onPageChange={setPage}
        onPageSizeChange={handlePageSizeChange}
      />
      </div>

      {/* Create Task Dialog */}
      <CreateTaskDialog
        open={showCreateDialog}
        onOpenChange={setShowCreateDialog}
        onTaskCreated={loadTasks}
        onFastScanStarted={handleFastScanStarted}
      />

      {/* Terminal Progress Dialog for Fast Scan */}
      <TerminalProgressDialog
        open={showTerminal}
        onOpenChange={setShowTerminal}
        taskId={currentTaskId}
        taskType={currentTaskType}
      />

      {/* 快速扫描任务导出对话框 */}
      {exportTask && (
        <ExportReportDialog
          open={showExportDialog}
          onOpenChange={setShowExportDialog}
          task={exportTask}
          issues={exportIssues}
        />
      )}

      {/* Agent 任务导出对话框 */}
      {exportAgentTask && (
        <ReportExportDialog
          open={showAgentExportDialog}
          onOpenChange={setShowAgentExportDialog}
          task={exportAgentTask}
          findings={exportAgentFindings}
        />
      )}

      <DeleteTaskDialog
        open={deleteTarget !== null}
        taskName={deleteTarget?.name || ""}
        deleting={deletingTask}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        onConfirm={() => void handleDeleteTask()}
      />
    </div>
  );
}
