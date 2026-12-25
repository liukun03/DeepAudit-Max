import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { FileText, Play, Activity, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { DeleteTaskDialog } from "@/components/audit/DeleteTaskDialog";
import type { AgentTask } from "@/shared/api/agentTasks";

export function ProjectTasksTab(props: {
  tasks: AgentTask[];
  projectName: string;
  canCreateTask: boolean;
  canDeleteTask: (task: AgentTask) => boolean;
  onCreateTask: () => void;
  onDeleteTask: (task: AgentTask) => Promise<boolean>;
  formatDate: (dateString: string) => string;
  renderStatusBadge: (status: string) => React.ReactNode;
  renderStatusIcon: (status: string) => React.ReactNode;
}) {
  const { t: translate } = useTranslation();
  const {
    tasks,
    projectName,
    canDeleteTask,
    onCreateTask,
    onDeleteTask,
    formatDate,
    renderStatusBadge,
    renderStatusIcon,
  } = props;
  const [deleteTarget, setDeleteTarget] = useState<AgentTask | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);

  const getTaskDisplayName = (task: AgentTask) =>
    task.name || projectName || translate("common:agentAuditTask");

  const getModeLabel = (task: AgentTask) => (
    task.analysis_mode === "file_scan"
      ? translate("agent:quickScanMode")
      : translate("common:agentAuditMode")
  );

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingTask) return;
    setDeletingTask(true);
    try {
      if (await onDeleteTask(deleteTarget)) {
        setDeleteTarget(null);
      }
    } finally {
      setDeletingTask(false);
    }
  };

  return (
    <>
      <div className="flex items-center justify-between">
        <div className="section-header mb-0 pb-0 border-0">
          <FileText className="w-5 h-5 text-primary" />
          <h3 className="section-title">{translate("projects:agentAuditTasks")}</h3>
        </div>
        {props.canCreateTask && (
          <Button onClick={onCreateTask} className="cyber-btn-primary">
            <Play className="w-4 h-4 mr-2" />
            {translate("common:newTask")}
          </Button>
        )}
      </div>

      {tasks.length > 0 ? (
        <div className="space-y-4">
          {tasks.map((task) => {
            const issueCount = task.findings_count ?? 0;
            const totalFiles = task.total_files ?? 0;
            const analyzedFiles = task.analyzed_files ?? 0;
            const qualityScore = typeof task.quality_score === "number" ? task.quality_score : 0;

            return (
              <div key={task.id} className="cyber-card p-6">
                <div className="flex items-center justify-between mb-4 pb-4 border-b border-border">
                  <div className="flex items-center space-x-3">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center ${task.status === "completed"
                        ? "bg-emerald-500/20"
                        : task.status === "running"
                          ? "bg-sky-500/20"
                          : task.status === "failed"
                            ? "bg-rose-500/20"
                            : "bg-muted"
                        }`}
                    >
                      {renderStatusIcon(task.status)}
                    </div>
                    <div>
                      <h4 className="font-bold text-foreground uppercase">
                        {getTaskDisplayName(task)}
                      </h4>
                      <p className="text-sm text-muted-foreground font-mono">{translate("projects:createdOn")} {formatDate(task.created_at)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={task.analysis_mode === "file_scan" ? "cyber-badge-warning" : "cyber-badge-info"}>
                      {getModeLabel(task)}
                    </Badge>
                    {renderStatusBadge(task.status)}
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4 font-mono">
                  <div className="text-center p-3 bg-muted rounded-lg border border-border">
                    <p className="text-2xl font-bold text-foreground">{totalFiles}</p>
                    <p className="text-xs text-muted-foreground uppercase">{translate("projects:totalFiles")}</p>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg border border-border">
                    <p className="text-2xl font-bold text-foreground">{analyzedFiles}</p>
                    <p className="text-xs text-muted-foreground uppercase">{translate("agent:filesAnalyzed")}</p>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg border border-border">
                    <p className="text-2xl font-bold text-amber-400">{issueCount}</p>
                    <p className="text-xs text-muted-foreground uppercase">{translate("agent:findings")}</p>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg border border-border">
                    <p className="text-2xl font-bold text-primary">{qualityScore.toFixed(1)}</p>
                    <p className="text-xs text-muted-foreground uppercase">{translate("common:qualityScore")}</p>
                  </div>
                </div>

                {task.status === "completed" && typeof qualityScore === "number" && (
                  <div className="space-y-2 mb-4">
                    <div className="flex items-center justify-between text-sm font-mono">
                      <span className="text-muted-foreground">{translate("common:qualityScore")}</span>
                      <span className="text-foreground font-bold">{qualityScore.toFixed(1)}/100</span>
                    </div>
                    <Progress value={qualityScore} className="h-2 bg-muted [&>div]:bg-primary" />
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-border">
                  <Link to={`/agent-audit/${task.id}`}>
                    <Button variant="outline" size="sm" className="cyber-btn-outline">
                      <FileText className="w-4 h-4 mr-2" />
                      {translate("common:viewDetails")}
                    </Button>
                  </Link>
                  {canDeleteTask(task) && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="cyber-btn-outline border-rose-500/50 text-rose-700 hover:bg-rose-500/10 dark:text-rose-400"
                      onClick={() => setDeleteTarget(task)}
                      disabled={deletingTask}
                    >
                      <Trash2 className="w-4 h-4 mr-2" />
                      {translate("audit:deleteTask")}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="cyber-card p-12 text-center">
          <Activity className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-bold text-foreground mb-2 uppercase">{translate("common:noAuditTasksYet")}</h3>
          {props.canCreateTask && (<>
            <p className="text-sm text-muted-foreground mb-6 font-mono">{translate("common:createATaskToStartAnalyzingCodeQuality")}</p>
            <Button onClick={onCreateTask} className="cyber-btn-primary">
              <Play className="w-4 h-4 mr-2" />
              {translate("common:createTask")}
            </Button>
          </>)}
        </div>
      )}

      <DeleteTaskDialog
        open={deleteTarget !== null}
        taskName={deleteTarget ? getTaskDisplayName(deleteTarget) : ""}
        deleting={deletingTask}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}


