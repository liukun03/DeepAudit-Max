import {
  Activity,
  CircleAlert,
  CircleCheck,
  HeartPulse,
  LoaderCircle,
  Play,
  RotateCcw,
  Square,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ManagedContainer } from "@/shared/api/adminRuntime";
import { statusKey } from "./runtimeFormat";

export type ContainerAction = "start" | "stop" | "restart";

const knownHealthStatuses = new Set(["healthy", "unhealthy", "starting", "none"]);
const coreServiceNames = ["postgres", "postgresql", "redis", "mysql", "mongo", "mongodb"];

export function containerActionButtonClassName(action: ContainerAction) {
  if (action === "stop") return "cyber-btn-danger";
  if (action === "restart") return "cyber-btn-info";
  return "cyber-btn-success";
}

export function containerRowActionButtonClassName(action: ContainerAction) {
  if (action === "stop") return "cyber-btn-outline-danger";
  if (action === "restart") return "cyber-btn-outline-info";
  return "cyber-btn-outline-success";
}

export function isCoreServiceContainer(container: ManagedContainer) {
  if (container.kind !== "service") return false;
  const haystack = [container.service, container.name, container.image]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return coreServiceNames.some(name => haystack.includes(name));
}

export function ContainerStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const key = statusKey(status);

  if (status === "running") {
    return (
      <Badge className="cyber-badge-success text-xs">
        <Activity aria-hidden="true" />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  if (status === "restarting" || status === "created" || status === "removing") {
    return (
      <Badge className="cyber-badge-info text-xs">
        <LoaderCircle
          className={status === "restarting" ? "motion-safe:animate-spin" : undefined}
          aria-hidden="true"
        />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  if (status === "dead") {
    return (
      <Badge className="cyber-badge-danger text-xs">
        <CircleAlert aria-hidden="true" />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  if (status === "exited") {
    return (
      <Badge className="cyber-badge-muted text-xs">
        <CircleCheck aria-hidden="true" />
        {t(`admin:runtime.status.${key}`)}
      </Badge>
    );
  }
  return (
    <Badge className="cyber-badge-muted text-xs">
      <CircleAlert aria-hidden="true" />
      {t(`admin:runtime.status.${key}`)}
    </Badge>
  );
}

export function ContainerHealthBadge({ health }: { health: string | null }) {
  const { t } = useTranslation();
  if (!health) return <span className="text-muted-foreground">—</span>;
  const key = knownHealthStatuses.has(health) ? health : "unknown";
  if (key === "healthy") {
    return (
      <Badge className="cyber-badge-success text-xs">
        <HeartPulse aria-hidden="true" />
        {t("admin:runtime.health.healthy")}
      </Badge>
    );
  }
  if (key === "unhealthy") {
    return (
      <Badge className="cyber-badge-danger text-xs">
        <CircleAlert aria-hidden="true" />
        {t("admin:runtime.health.unhealthy")}
      </Badge>
    );
  }
  if (key === "starting") {
    return (
      <Badge className="cyber-badge-info text-xs">
        <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
        {t("admin:runtime.health.starting")}
      </Badge>
    );
  }
  if (key === "none") {
    return (
      <Badge className="cyber-badge-muted text-xs">
        {t("admin:runtime.health.none")}
      </Badge>
    );
  }
  return (
    <Badge className="cyber-badge-muted text-xs">
      {t("admin:runtime.health.unknown")}
    </Badge>
  );
}

export function ContainerActions({
  container,
  pending,
  disabled,
  showRestart = false,
  onStart,
  onStop,
  onRestart,
}: {
  container: ManagedContainer;
  pending: { containerId: string; action: ContainerAction } | null;
  disabled: boolean;
  showRestart?: boolean;
  onStart: (container: ManagedContainer) => void;
  onStop: (container: ManagedContainer) => void;
  onRestart?: (container: ManagedContainer) => void;
}) {
  const { t } = useTranslation();
  const activePending = pending?.containerId === container.id ? pending.action : null;
  const hasActions =
    container.can_start ||
    container.can_stop ||
    (showRestart && container.can_restart);
  if (!hasActions) return <span className="text-muted-foreground">—</span>;

  if (activePending) {
    return (
      <Button
        size="sm"
        className={containerRowActionButtonClassName(activePending)}
        disabled
      >
        <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
        {t(`admin:runtime.containers.${pendingLabel(activePending)}`)}
      </Button>
    );
  }

  return (
    <div className="flex justify-end gap-2">
      {showRestart && container.can_restart && onRestart && (
        <Button
          size="sm"
          className={containerRowActionButtonClassName("restart")}
          disabled={disabled}
          onClick={() => onRestart(container)}
        >
          <RotateCcw aria-hidden="true" />
          {t("admin:runtime.containers.restart")}
        </Button>
      )}
      {container.can_stop && (
        <Button
          size="sm"
          className={containerRowActionButtonClassName("stop")}
          disabled={disabled}
          onClick={() => onStop(container)}
        >
          <Square aria-hidden="true" />
          {t("admin:runtime.containers.stop")}
        </Button>
      )}
      {container.can_start && (
        <Button
          size="sm"
          className={containerRowActionButtonClassName("start")}
          disabled={disabled}
          onClick={() => onStart(container)}
        >
          <Play aria-hidden="true" />
          {t("admin:runtime.containers.start")}
        </Button>
      )}
    </div>
  );
}

function pendingLabel(action: ContainerAction) {
  if (action === "stop") return "stopping";
  if (action === "restart") return "restarting";
  return "starting";
}
