import { Boxes, CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { uiLocale } from "@/i18n";
import type { ManagedContainer } from "@/shared/api/adminRuntime";
import {
  type ContainerAction,
  ContainerActions,
  ContainerStatusBadge,
} from "./RuntimeContainerControls";
import {
  formatBytes,
  formatNumber,
  formatPercent,
  formatUptime,
  shortContainerId,
} from "./runtimeFormat";

interface RuntimeSandboxTableProps {
  containers: ManagedContainer[];
  dockerAvailable: boolean;
  pending: { containerId: string; action: ContainerAction } | null;
  onStart: (container: ManagedContainer) => void;
  onStop: (container: ManagedContainer) => void;
}

export function RuntimeSandboxTable({
  containers,
  dockerAvailable,
  pending,
  onStart,
  onStop,
}: RuntimeSandboxTableProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const columns = [
    "container",
    "status",
    "ownership",
    "cpu",
    "memory",
    "uptime",
    "restarts",
    "actions",
  ];

  return (
    <section className="cyber-card p-0" aria-labelledby="sandbox-containers-title">
      <div className="cyber-card-header flex-wrap">
        <Boxes className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h2 id="sandbox-containers-title" className="section-title text-base">
          {t("admin:runtime.containers.title")}
        </h2>
        {dockerAvailable && (
          <Badge className="cyber-badge-muted ml-auto text-xs">
            {t("admin:runtime.containers.count", { count: containers.length })}
          </Badge>
        )}
      </div>
      {!dockerAvailable ? (
        <div
          role="status"
          className="flex min-h-32 items-center justify-center gap-3 p-8 text-center text-muted-foreground"
        >
          <CircleAlert className="size-5 shrink-0" aria-hidden="true" />
          <p className="text-sm">{t("admin:runtime.containers.unavailable")}</p>
        </div>
      ) : containers.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[940px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                {columns.map(column => (
                  <th
                    key={column}
                    scope="col"
                    className={
                      column === "actions"
                        ? "sticky right-0 z-20 whitespace-nowrap border-l border-border bg-background px-3 py-3 text-right font-semibold"
                        : "whitespace-nowrap px-3 py-3 font-semibold"
                    }
                  >
                    {t(`admin:runtime.containers.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              {containers.map(container => {
                const stopped = !["running", "restarting"].includes(container.status);
                const taskName = container.task_name?.trim();
                const projectName = container.project_name?.trim();
                const ownerName =
                  container.created_by_name?.trim() || container.created_by;
                const hasOwnership = Boolean(
                  taskName ||
                  container.task_id ||
                  container.project_id ||
                  container.project_name ||
                  container.created_by ||
                  container.created_by_name,
                );
                return (
                  <tr key={container.id} className="align-top hover:bg-muted/40">
                    <td className="max-w-64 px-3 py-3">
                      <div className="break-all font-semibold">
                        {container.name || container.id}
                      </div>
                      {container.name && container.name !== container.id && (
                        <div
                          className="mt-1 truncate font-mono text-[11px] text-muted-foreground"
                          title={container.id}
                        >
                          {shortContainerId(container.id)}
                        </div>
                      )}
                      <div
                        className="mt-1 truncate font-mono text-[11px] text-muted-foreground"
                        title={container.image || undefined}
                      >
                        {container.image || t("admin:runtime.containers.noImage")}
                      </div>
                      {container.metrics_error && (
                        <p className="mt-1 break-words text-xs text-amber-700 dark:text-amber-400">
                          {t("admin:runtime.containers.metricsUnavailable", {
                            error: container.metrics_error,
                          })}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <ContainerStatusBadge status={container.status} />
                      {stopped && container.exit_code !== null && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("admin:runtime.containers.exitCode", {
                            code: container.exit_code,
                          })}
                        </p>
                      )}
                    </td>
                    <td className="max-w-64 px-3 py-3">
                      <div className="space-y-2">
                        <div className="break-words font-semibold">
                          {taskName ||
                            container.task_id ||
                            t("admin:runtime.containers.noReference")}
                        </div>
                        {taskName && container.task_id && (
                          <div className="break-all font-mono text-[11px] text-muted-foreground">
                            {container.task_id}
                          </div>
                        )}
                        {hasOwnership && (
                          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
                            <dt className="text-muted-foreground">
                              {t("admin:runtime.containers.project")}
                            </dt>
                            <dd className="min-w-0 break-words">
                              {projectName ||
                                t("admin:runtime.containers.unknownProject")}
                            </dd>
                            <dt className="text-muted-foreground">
                              {t("admin:runtime.containers.createdBy")}
                            </dt>
                            <dd className="min-w-0 break-words">
                              {ownerName ||
                                t("admin:runtime.containers.unknownUser")}
                            </dd>
                          </dl>
                        )}
                        {container.run_id && (
                          <div className="text-[11px]">
                            <Reference
                              id={container.run_id}
                              label={t("admin:runtime.containers.runId")}
                            />
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                      {formatPercent(container.cpu_percent, locale)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs">
                      <div className="tabular-nums">
                        {formatBytes(container.memory_usage_bytes, locale)}
                      </div>
                      {container.memory_limit_bytes ? (
                        <div className="mt-1 text-muted-foreground">
                          {formatPercent(container.memory_percent, locale, 2)} /{" "}
                          {formatBytes(container.memory_limit_bytes, locale)}
                        </div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                      {formatUptime(container.uptime_seconds, locale)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                      {formatNumber(container.restart_count, locale)}
                    </td>
                    <td className="sticky right-0 z-10 whitespace-nowrap border-l border-border bg-background px-3 py-3 text-right">
                      <ContainerActions
                        container={container}
                        pending={pending}
                        disabled={Boolean(pending)}
                        onStart={onStart}
                        onStop={onStop}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p role="status" className="p-10 text-center text-sm text-muted-foreground">
          {t("admin:runtime.containers.empty")}
        </p>
      )}
    </section>
  );
}

function Reference({ id, label }: { id: string | null; label: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-1.5">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-all font-mono">
        {id || t("admin:runtime.containers.noReference")}
      </span>
    </div>
  );
}
