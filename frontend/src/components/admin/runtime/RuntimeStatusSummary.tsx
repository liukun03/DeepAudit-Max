import { Activity, CircleAlert, CircleCheck, Container, Server } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { DockerRuntime, EngineRuntime } from "@/shared/api/adminRuntime";

interface RuntimeStatusSummaryProps {
  engine: EngineRuntime;
  docker: DockerRuntime;
}

export function RuntimeStatusSummary({ engine, docker }: RuntimeStatusSummaryProps) {
  const { t } = useTranslation();
  const engineActive = engine.status === "active";

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <section className="cyber-card p-0" aria-labelledby="engine-status-title">
        <div className="cyber-card-header flex-wrap">
          <Server className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <h2 id="engine-status-title" className="section-title text-base">
            {t("admin:runtime.engine.title")}
          </h2>
          <Badge className="cyber-badge-muted ml-auto text-[11px]">
            {t("admin:runtime.engine.scope")}
          </Badge>
          <Badge className={engineActive ? "cyber-badge-info" : "cyber-badge-muted"}>
            <Activity aria-hidden="true" />
            {t(`admin:runtime.engine.${engineActive ? "active" : "idle"}`)}
          </Badge>
          <Badge className={engine.healthy ? "cyber-badge-success" : "cyber-badge-danger"}>
            {engine.healthy
              ? <CircleCheck aria-hidden="true" />
              : <CircleAlert aria-hidden="true" />}
            {t(`admin:runtime.engine.${engine.healthy ? "healthy" : "unhealthy"}`)}
          </Badge>
        </div>
        <div className="space-y-5 p-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <EngineDatum label={t("admin:runtime.engine.version")} value={engine.version || "—"} />
            <EngineDatum
              label={t("admin:runtime.engine.executionModel")}
              value={t("admin:runtime.engine.inProcess")}
            />
            <EngineDatum
              label={t("admin:runtime.engine.workerInstance")}
              value={engine.worker_instance}
              breakAll
            />
            <EngineDatum label={t("admin:runtime.engine.workerPid")} value={engine.worker_pid} />
          </dl>
          <div>
            <p className="stat-label mb-2 text-xs">{t("admin:runtime.engine.supportedModes")}</p>
            <div className="flex flex-wrap gap-2">
              {engine.supported_modes.length
                ? engine.supported_modes.map(mode => (
                  <Badge key={mode} className="cyber-badge-primary text-xs">
                    {["standard", "deep_joern", "deep_codeql"].includes(mode)
                      ? t(`admin:runtime.modes.${mode}`)
                      : mode}
                  </Badge>
                ))
                : <span className="text-sm text-muted-foreground">
                  {t("admin:runtime.engine.noModes")}
                </span>}
            </div>
          </div>
        </div>
      </section>

      <section className="cyber-card p-0" aria-labelledby="docker-status-title">
        <div className="cyber-card-header flex-wrap">
          <Container className="size-5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          <h2 id="docker-status-title" className="section-title text-base">
            {t("admin:runtime.docker.title")}
          </h2>
          <Badge
            className={`ml-auto ${docker.available ? "cyber-badge-success" : "cyber-badge-danger"}`}
          >
            {docker.available
              ? <CircleCheck aria-hidden="true" />
              : <CircleAlert aria-hidden="true" />}
            {t(`admin:runtime.docker.${docker.available ? "available" : "unavailable"}`)}
          </Badge>
        </div>
        <div className="space-y-5 p-4">
          <p className="text-sm text-muted-foreground">{t("admin:runtime.docker.managedScope")}</p>
          {docker.available ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
              <EngineDatum
                label={t("admin:runtime.docker.runningServices")}
                value={docker.running_services}
                emphasis={docker.running_services > 0 ? "success" : "muted"}
              />
              <EngineDatum
                label={t("admin:runtime.docker.stoppedServices")}
                value={docker.stopped_services}
                emphasis={docker.stopped_services > 0 ? "danger" : "muted"}
              />
              <EngineDatum
                label={t("admin:runtime.docker.unhealthyServices")}
                value={docker.unhealthy_services}
                emphasis={docker.unhealthy_services > 0 ? "danger" : "success"}
              />
              <EngineDatum
                label={t("admin:runtime.docker.runningSandboxes")}
                value={docker.running_containers}
                emphasis="success"
              />
              <EngineDatum
                label={t("admin:runtime.docker.stoppedSandboxes")}
                value={docker.stopped_containers}
                emphasis="muted"
              />
            </dl>
          ) : (
            <div
              role="note"
              className="rounded-sm border border-destructive/40 bg-destructive/10 p-4 text-sm"
            >
              <div className="mb-2 flex items-center gap-2 font-semibold text-destructive">
                <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
                {t("admin:runtime.docker.error")}
              </div>
              <p className="break-words text-foreground/80">
                {docker.error || t("admin:runtime.docker.unavailable")}
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function EngineDatum({
  label,
  value,
  breakAll = false,
  emphasis = "default",
}: {
  label: string;
  value: string | number;
  breakAll?: boolean;
  emphasis?: "default" | "success" | "muted" | "danger";
}) {
  return (
    <div className="min-w-0">
      <dt className="stat-label text-[11px]">{label}</dt>
      <dd
        className={`mt-1 font-semibold tabular-nums ${
          emphasis === "success"
            ? "text-emerald-700 dark:text-emerald-400"
            : emphasis === "muted"
              ? "text-muted-foreground"
              : emphasis === "danger"
                ? "text-rose-700 dark:text-rose-400"
              : ""
        } ${breakAll ? "break-all font-mono text-sm" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}
