import {
  Activity,
  CircleAlert,
  CircleCheck,
  Clock3,
  ListTodo,
  LoaderCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { uiLocale } from "@/i18n";
import type { RuntimeActiveTask } from "@/shared/api/adminRuntime";
import { formatTokenCount } from "@/shared/utils/utils";
import {
  displayModeKey,
  formatDateTime,
  formatDurationMs,
  formatNumber,
  knownPhaseKey,
  knownStatusKey,
  statusKey,
} from "./runtimeFormat";

interface RuntimeActiveTasksProps {
  tasks: RuntimeActiveTask[];
}

export function RuntimeActiveTasks({ tasks }: RuntimeActiveTasksProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const columns = [
    "task",
    "status",
    "phase",
    "progress",
    "startedAt",
    "tokens",
    "duration",
    "toolCalls",
  ];

  return (
    <section className="cyber-card p-0" aria-labelledby="active-tasks-title">
      <div className="cyber-card-header flex-wrap">
        <ListTodo className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h2 id="active-tasks-title" className="section-title text-base">
          {t("admin:runtime.activeTasks.title")}
        </h2>
        <Badge className="cyber-badge-muted ml-auto text-xs">
          {t("admin:runtime.activeTasks.count", { count: tasks.length })}
        </Badge>
      </div>
      {tasks.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                {columns.map(column => (
                  <th
                    key={column}
                    scope="col"
                    className="whitespace-nowrap px-4 py-3 font-semibold"
                  >
                    {t(`admin:runtime.activeTasks.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              {tasks.map(task => {
                const modeKey = displayModeKey(task.engine_mode);
                return (
                  <tr key={task.id} className="align-top hover:bg-muted/40">
                    <td className="max-w-xs px-4 py-3">
                      <a
                        href={`/agent-audit/${encodeURIComponent(task.id)}`}
                        className="break-words font-semibold underline-offset-2 hover:underline"
                      >
                        {task.name?.trim() || t("admin:runtime.activeTasks.unnamed")}
                      </a>
                      <div className="mt-1 break-words text-xs text-muted-foreground">
                        {task.project_name || t("admin:runtime.activeTasks.unknownProject")}
                      </div>
                      <div className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                        {task.id}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <TaskStatus status={task.status} />
                      <p className="mt-2 text-xs text-muted-foreground">
                        {modeKey ? t(`admin:runtime.modes.${modeKey}`) : task.engine_mode}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <PhaseLabel phase={task.current_phase} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="w-36">
                        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs tabular-nums">
                          <span>{t("admin:runtime.activeTasks.progress")}</span>
                          <span>{formatNumber(task.progress_percentage, locale, 1)}%</span>
                        </div>
                        <Progress
                          value={Math.min(100, Math.max(0, task.progress_percentage))}
                          aria-label={`${task.name || task.id} ${t("admin:runtime.activeTasks.progress")}`}
                        />
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                      <div>{formatDateTime(task.started_at, locale)}</div>
                      {task.updated_at && (
                        <div className="mt-1 text-[11px]">
                          {t("admin:runtime.activeTasks.updatedAt")}{" "}
                          {formatDateTime(task.updated_at, locale)}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      <span
                        title={`${formatNumber(task.tokens_used, locale)} ${t("common:tokenUnit")}`}
                      >
                        {formatTokenCount(task.tokens_used, locale)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {formatDurationMs(task.active_duration_ms, locale)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {formatNumber(task.tool_calls_count, locale)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p role="status" className="p-10 text-center text-sm text-muted-foreground">
          {t("admin:runtime.activeTasks.empty")}
        </p>
      )}
    </section>
  );
}

function PhaseLabel({ phase }: { phase: string | null }) {
  const { t } = useTranslation();
  if (!phase) return "—";
  const phaseKey = knownPhaseKey(phase);
  if (phaseKey) return t(`admin:runtime.phases.${phaseKey}`);
  const status = knownStatusKey(phase);
  return status ? t(`admin:runtime.status.${status}`) : phase;
}

function TaskStatus({ status }: { status: string }) {
  const { t } = useTranslation();
  const key = statusKey(status);

  if (status === "running" || status === "analyzing" || status === "verifying") {
    return (
      <Badge className="cyber-badge-info text-xs">
        <Activity aria-hidden="true" />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  if (status === "completed") {
    return (
      <Badge className="cyber-badge-success text-xs">
        <CircleCheck aria-hidden="true" />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  if (status === "failed" || status === "dead") {
    return (
      <Badge className="cyber-badge-danger text-xs">
        <CircleAlert aria-hidden="true" />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  if (["initializing", "planning", "indexing", "reporting", "restarting"].includes(status)) {
    return (
      <Badge className="cyber-badge-info text-xs">
        <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  if (status === "paused") {
    return (
      <Badge className="cyber-badge-warning text-xs">
        <Clock3 aria-hidden="true" />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  return (
    <Badge className="cyber-badge-muted text-xs">
      <Clock3 aria-hidden="true" />
      {t(`admin:runtime.status.${key}`)}
    </Badge>
  );
}
