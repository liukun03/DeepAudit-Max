import { CircleAlert, Server } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { uiLocale } from "@/i18n";
import type { ManagedContainer } from "@/shared/api/adminRuntime";
import {
  type ContainerAction,
  ContainerActions,
  ContainerHealthBadge,
  ContainerStatusBadge,
} from "./RuntimeContainerControls";
import {
  formatBytes,
  formatNumber,
  formatPercent,
  formatUptime,
  shortContainerId,
} from "./runtimeFormat";

interface RuntimeServiceTableProps {
  services: ManagedContainer[];
  dockerAvailable: boolean;
  pending: { containerId: string; action: ContainerAction } | null;
  onStart: (container: ManagedContainer) => void;
  onStop: (container: ManagedContainer) => void;
  onRestart: (container: ManagedContainer) => void;
}

const serviceNames: Record<string, string> = {
  db: "PostgreSQL",
  postgres: "PostgreSQL",
  postgresql: "PostgreSQL",
  redis: "Redis",
};

export function RuntimeServiceTable({
  services,
  dockerAvailable,
  pending,
  onStart,
  onStop,
  onRestart,
}: RuntimeServiceTableProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const columns = [
    "service",
    "status",
    "health",
    "cpu",
    "memory",
    "uptime",
    "restarts",
    "actions",
  ];
  const unhealthyCount = services.filter(
    service =>
      ["running", "restarting"].includes(service.status) &&
      service.health_status === "unhealthy",
  ).length;

  return (
    <section className="cyber-card p-0" aria-labelledby="service-containers-title">
      <div className="cyber-card-header flex-wrap">
        <Server className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h2 id="service-containers-title" className="section-title text-base">
          {t("admin:runtime.services.title")}
        </h2>
        {dockerAvailable && (
          <>
            {unhealthyCount > 0 && (
              <Badge className="cyber-badge-danger text-xs">
                <CircleAlert aria-hidden="true" />
                {t("admin:runtime.services.unhealthyCount", { count: unhealthyCount })}
              </Badge>
            )}
            <Badge className="cyber-badge-muted ml-auto text-xs">
              {t("admin:runtime.services.count", { count: services.length })}
            </Badge>
          </>
        )}
      </div>
      {!dockerAvailable ? (
        <div
          role="status"
          className="flex min-h-32 items-center justify-center gap-3 p-8 text-center text-muted-foreground"
        >
          <CircleAlert className="size-5 shrink-0" aria-hidden="true" />
          <p className="text-sm">{t("admin:runtime.services.unavailable")}</p>
        </div>
      ) : services.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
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
                    {t(`admin:runtime.services.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              {services.map(container => {
                const stopped = !["running", "restarting"].includes(container.status);
                return (
                  <tr key={container.id} className="align-top hover:bg-muted/40">
                    <td className="max-w-64 px-3 py-3">
                      <div className="font-semibold">
                        {serviceDisplayName(container.service, container.name)}
                      </div>
                      {container.name && (
                        <div
                          className="mt-1 truncate font-mono text-[11px] text-muted-foreground"
                          title={container.name}
                        >
                          {container.name}
                        </div>
                      )}
                      {container.name !== container.id && (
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
                        {container.image || t("admin:runtime.services.noImage")}
                      </div>
                      {container.metrics_error && (
                        <p className="mt-1 break-words text-xs text-amber-700 dark:text-amber-400">
                          {t("admin:runtime.services.metricsUnavailable", {
                            error: container.metrics_error,
                          })}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <ContainerStatusBadge status={container.status} />
                      {stopped && container.exit_code !== null && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("admin:runtime.services.exitCode", {
                            code: container.exit_code,
                          })}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <ContainerHealthBadge health={container.health_status} />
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
                        showRestart
                        onStart={onStart}
                        onStop={onStop}
                        onRestart={onRestart}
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
          {t("admin:runtime.services.empty")}
        </p>
      )}
    </section>
  );
}

function serviceDisplayName(service: string | null, containerName: string) {
  const normalized = service?.trim().toLowerCase();
  if (normalized && serviceNames[normalized]) return serviceNames[normalized];
  return service?.trim() || containerName || "—";
}
