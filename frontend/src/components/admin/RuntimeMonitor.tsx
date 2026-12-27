import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AxiosError } from "axios";
import {
  Activity,
  Boxes,
  CircleAlert,
  Gauge,
  LayoutDashboard,
  ListTodo,
  LoaderCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DatabaseHealthCheck } from "@/components/database/DatabaseHealthCheck";
import { uiLocale } from "@/i18n";
import {
  getAdminRuntime,
  restartRuntimeContainer,
  startRuntimeContainer,
  stopRuntimeContainer,
  type AdminRuntimeSnapshot,
  type ContainerActionResponse,
  type ManagedContainer,
  type RuntimeWindow,
} from "@/shared/api/adminRuntime";
import { RuntimeActiveTasks } from "./runtime/RuntimeActiveTasks";
import {
  type ContainerAction,
  containerActionButtonClassName,
  isCoreServiceContainer,
} from "./runtime/RuntimeContainerControls";
import { RuntimePerformanceSummary } from "./runtime/RuntimePerformanceSummary";
import { RuntimeQueueSummary } from "./runtime/RuntimeQueueSummary";
import { RuntimeResourceSummary } from "./runtime/RuntimeResourceSummary";
import { RuntimeSandboxTable } from "./runtime/RuntimeSandboxTable";
import { RuntimeServiceTable } from "./runtime/RuntimeServiceTable";
import { RuntimeStatusSummary } from "./runtime/RuntimeStatusSummary";
import { RuntimeTrendChart } from "./runtime/RuntimeTrendChart";
import { formatDateTime } from "./runtime/runtimeFormat";

interface ActionTarget {
  container: ManagedContainer;
  action: ContainerAction;
}

const refreshIntervalMs = 15_000;

interface RuntimeMonitorHeaderProps {
  checkedAt?: string;
  autoRefresh: boolean;
  refreshing: boolean;
  onAutoRefreshChange: (checked: boolean) => void;
  onRefresh: () => void;
}

function RuntimeMonitorHeader({
  checkedAt,
  autoRefresh,
  refreshing,
  onAutoRefreshChange,
  onRefresh,
}: RuntimeMonitorHeaderProps) {
  const { t } = useTranslation();
  const locale = uiLocale();
  const autoRefreshId = useId();

  return (
    <header className="flex flex-col gap-3 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 items-center gap-2 max-md:pl-12">
        <Activity className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h1 className="min-w-0 text-xl font-bold uppercase tracking-wider sm:text-2xl">
          {t("admin:runtimeMonitor")}
        </h1>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 lg:justify-end">
        {checkedAt && (
          <p className="whitespace-nowrap text-xs text-muted-foreground">
            {t("admin:runtime.lastUpdated")}{" "}
            <time dateTime={checkedAt}>{formatDateTime(checkedAt, locale)}</time>
          </p>
        )}
        <label
          htmlFor={autoRefreshId}
          className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"
        >
          <Switch
            id={autoRefreshId}
            checked={autoRefresh}
            onCheckedChange={onAutoRefreshChange}
          />
          {t("admin:runtime.autoRefresh")}
        </label>
        <Button
          variant="outline"
          size="sm"
          className="cyber-btn-outline"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw
            className={refreshing ? "motion-safe:animate-spin" : undefined}
            aria-hidden="true"
          />
          {refreshing ? t("admin:runtime.refreshing") : t("admin:runtime.refresh")}
        </Button>
      </div>
    </header>
  );
}

function errorMessage(error: unknown, fallback: string) {
  const response = (error as AxiosError<{ detail?: unknown }>).response;
  const detail = response?.data?.detail;
  return typeof detail === "string" && detail.trim() ? detail : fallback;
}

function applyContainerAction(
  snapshot: AdminRuntimeSnapshot | null,
  container: ManagedContainer,
) {
  if (!snapshot) return null;
  const replace = (items: ManagedContainer[]) =>
    items.map(item =>
      item.id === container.id
        ? {
            ...item,
            ...container,
            task_name: container.task_name ?? item.task_name,
            project_id: container.project_id ?? item.project_id,
            project_name: container.project_name ?? item.project_name,
            created_by: container.created_by ?? item.created_by,
            created_by_name: container.created_by_name ?? item.created_by_name,
          }
        : item,
    );
  const containers = replace(snapshot.containers);
  const services = replace(snapshot.services);
  const isActive = (status: string) => ["running", "restarting"].includes(status);
  return {
    ...snapshot,
    containers,
    services,
    docker: {
      ...snapshot.docker,
      running_containers: containers.filter(item => isActive(item.status)).length,
      stopped_containers: containers.filter(item => !isActive(item.status)).length,
      running_services: services.filter(item => isActive(item.status)).length,
      stopped_services: services.filter(item => !isActive(item.status)).length,
      unhealthy_services: services.filter(
        item => isActive(item.status) && item.health_status === "unhealthy",
      ).length,
    },
  };
}

export function RuntimeMonitor() {
  const { t } = useTranslation();
  const locale = uiLocale();
  const [snapshot, setSnapshot] = useState<AdminRuntimeSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<ActionTarget | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [databaseRefreshToken, setDatabaseRefreshToken] = useState(0);
  const [performanceWindow, setPerformanceWindow] = useState<RuntimeWindow>("24h");
  const [pending, setPending] = useState<{
    containerId: string;
    action: ContainerAction;
  } | null>(null);
  const snapshotRef = useRef<AdminRuntimeSnapshot | null>(null);
  const requestSequence = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestSequence.current;
    setRefreshing(true);
    if (!snapshotRef.current) {
      setLoading(true);
      setError(null);
    }
    try {
      const next = await getAdminRuntime();
      if (requestId !== requestSequence.current) return;
      snapshotRef.current = next;
      setSnapshot(next);
      setError(null);
    } catch (requestError) {
      if (requestId !== requestSequence.current) return;
      setError(errorMessage(requestError, t("admin:runtime.loadFailed")));
    } finally {
      if (requestId === requestSequence.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [t]);

  const refreshAll = useCallback(async () => {
    setDatabaseRefreshToken(current => current + 1);
    await load();
  }, [load]);

  const refreshOnTabChange = useCallback(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void refreshAll();
    }, refreshIntervalMs);
    return () => window.clearInterval(timer);
  }, [autoRefresh, refreshAll]);

  const requestAction = (container: ManagedContainer, action: ContainerAction) => {
    if (pending) return;
    setActionError(null);
    setTarget({ container, action });
  };

  const closeAction = () => {
    if (pending) return;
    setTarget(null);
    setActionError(null);
  };

  const confirmAction = async () => {
    if (!target || pending) return;
    const { container, action } = target;
    setActionError(null);
    setPending({ containerId: container.id, action });
    try {
      let result: ContainerActionResponse;
      if (action === "stop") {
        result = await stopRuntimeContainer(container.id);
      } else if (action === "restart") {
        result = await restartRuntimeContainer(container.id);
      } else {
        result = await startRuntimeContainer(container.id);
      }
      const next = applyContainerAction(snapshotRef.current, result.container);
      if (next) {
        snapshotRef.current = next;
        setSnapshot(next);
      }
    } catch (requestError) {
      const section = container.kind === "service" ? "services" : "containers";
      const message = errorMessage(
        requestError,
        t(`admin:runtime.${section}.${action}Failed`),
      );
      setActionError(message);
      toast.error(message);
      setPending(null);
      return;
    }

    const section = container.kind === "service" ? "services" : "containers";
    setPending(null);
    setTarget(null);
    toast.success(t(`admin:runtime.${section}.${action}Success`));
    void refreshAll();
  };

  const header = (
    <RuntimeMonitorHeader
      checkedAt={snapshot?.checked_at}
      autoRefresh={autoRefresh}
      refreshing={refreshing}
      onAutoRefreshChange={setAutoRefresh}
      onRefresh={() => void refreshAll()}
    />
  );

  if (loading && !snapshot) {
    return (
      <div className="space-y-5">
        {header}
        <RuntimeSkeleton label={t("admin:runtime.loading")} />
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="space-y-5">
        {header}
        <div role="alert" className="cyber-card flex flex-col items-center gap-4 p-10 text-center">
          <CircleAlert className="size-9 text-destructive" aria-hidden="true" />
          <div>
            <h2 className="text-lg font-bold">{t("admin:runtime.loadFailed")}</h2>
            {error && <p className="mt-1 text-sm text-muted-foreground">{error}</p>}
          </div>
          <Button className="cyber-btn-primary" onClick={() => void load()} disabled={refreshing}>
            <RefreshCw
              className={refreshing ? "motion-safe:animate-spin" : undefined}
              aria-hidden="true"
            />
            {refreshing ? t("admin:runtime.refreshing") : t("common:retry")}
          </Button>
        </div>
      </div>
    );
  }

  const action = target?.action || "start";
  const actionSection = target?.container.kind === "service" ? "services" : "containers";
  const actionTitle = t(`admin:runtime.${actionSection}.${action}Title`);
  const actionDescription = t(`admin:runtime.${actionSection}.${action}Description`, {
    name: target?.container.name || target?.container.id || "",
  });
  const confirmLabel = t(`admin:runtime.containers.${action}`);
  const pendingLabel = t(
    `admin:runtime.containers.${
      action === "stop" ? "stopping" : action === "restart" ? "restarting" : "starting"
    }`,
  );
  const showCoreStopWarning =
    action === "stop" &&
    target?.container.kind === "service" &&
    isCoreServiceContainer(target.container);
  const containerAlertCount = snapshot.docker.available
    ? snapshot.docker.unhealthy_services
    : 1;
  const containerAlertLabel = snapshot.docker.available
    ? t("admin:runtime.tabs.unhealthyServiceCount", { count: containerAlertCount })
    : t("admin:runtime.docker.unavailable");
  const overviewAlertCount = containerAlertCount;
  const activeTaskCount = snapshot.active_task_count;
  const overviewTabLabel = overviewAlertCount > 0
    ? `${t("admin:runtime.tabs.overview")}, ${t("admin:runtime.tabs.issueCount", { count: overviewAlertCount })}`
    : t("admin:runtime.tabs.overview");
  const containersTabLabel = containerAlertCount > 0
    ? `${t("admin:runtime.tabs.containers")}, ${containerAlertLabel}`
    : t("admin:runtime.tabs.containers");
  const activeTasksTabLabel = activeTaskCount > 0
    ? `${t("admin:runtime.tabs.activeTasks")}, ${t("admin:runtime.tabs.activeTaskCount", { count: activeTaskCount })}`
    : t("admin:runtime.tabs.activeTasks");

  return (
    <div className="space-y-5">
      {header}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-sm border border-destructive/40 bg-destructive/10 p-3 text-sm"
        >
          <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{t("admin:runtime.refreshFailed")}</p>
            {error !== t("admin:runtime.loadFailed") && (
              <p className="break-words text-xs text-muted-foreground">{error}</p>
            )}
          </div>
          <Button
            size="sm"
            variant="outline"
            className="cyber-btn-outline"
            onClick={() => void refreshAll()}
            disabled={refreshing}
          >
            {t("common:retry")}
          </Button>
        </div>
      )}

      <Tabs defaultValue="overview" className="w-full" onValueChange={refreshOnTabChange}>
        <TabsList
          aria-label={t("admin:runtime.tabs.label")}
          className="grid h-auto w-full grid-cols-2 gap-1 rounded-sm border border-border bg-muted/70 p-1 sm:grid-cols-4"
        >
          <TabsTrigger
            value="overview"
            aria-label={overviewTabLabel}
            className="h-10 min-w-0 gap-2 px-2 py-2 text-xs font-semibold normal-case tracking-normal sm:px-3 sm:text-sm"
          >
            <LayoutDashboard className="size-4" aria-hidden="true" />
            <span className="truncate">{t("admin:runtime.tabs.overview")}</span>
            {overviewAlertCount > 0 && (
              <TabCount
                tone="danger"
                label={t("admin:runtime.tabs.issueCount", { count: overviewAlertCount })}
              >
                {overviewAlertCount}
              </TabCount>
            )}
          </TabsTrigger>
          <TabsTrigger
            value="containers"
            aria-label={containersTabLabel}
            className="h-10 min-w-0 gap-2 px-2 py-2 text-xs font-semibold normal-case tracking-normal sm:px-3 sm:text-sm"
          >
            <Boxes className="size-4" aria-hidden="true" />
            <span className="truncate">{t("admin:runtime.tabs.containers")}</span>
            {containerAlertCount > 0 && (
              <TabCount tone="danger" label={containerAlertLabel}>
                {containerAlertCount}
              </TabCount>
            )}
          </TabsTrigger>
          <TabsTrigger
            value="performance"
            className="h-10 min-w-0 gap-2 px-2 py-2 text-xs font-semibold normal-case tracking-normal sm:px-3 sm:text-sm"
          >
            <Gauge className="size-4" aria-hidden="true" />
            <span className="truncate">{t("admin:runtime.tabs.performance")}</span>
          </TabsTrigger>
          <TabsTrigger
            value="activeTasks"
            aria-label={activeTasksTabLabel}
            className="h-10 min-w-0 gap-2 px-2 py-2 text-xs font-semibold normal-case tracking-normal sm:px-3 sm:text-sm"
          >
            <ListTodo className="size-4" aria-hidden="true" />
            <span className="truncate">{t("admin:runtime.tabs.activeTasks")}</span>
            {activeTaskCount > 0 && (
              <TabCount
                tone="info"
                label={t("admin:runtime.tabs.activeTaskCount", { count: activeTaskCount })}
              >
                {activeTaskCount}
              </TabCount>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-2 space-y-5">
          <RuntimeStatusSummary engine={snapshot.engine} docker={snapshot.docker} />
          <RuntimeQueueSummary queue={snapshot.queue} locale={locale} />
          <DatabaseHealthCheck refreshToken={databaseRefreshToken} />
        </TabsContent>
        <TabsContent value="containers" className="mt-2 space-y-5">
          <RuntimeServiceTable
            services={snapshot.services}
            dockerAvailable={snapshot.docker.available}
            pending={pending}
            onStart={container => requestAction(container, "start")}
            onStop={container => requestAction(container, "stop")}
            onRestart={container => requestAction(container, "restart")}
          />
          <RuntimeSandboxTable
            containers={snapshot.containers}
            dockerAvailable={snapshot.docker.available}
            pending={pending}
            onStart={container => requestAction(container, "start")}
            onStop={container => requestAction(container, "stop")}
          />
        </TabsContent>
        <TabsContent value="performance" className="mt-2 space-y-5">
          <RuntimeResourceSummary resources={snapshot.resources} />
          <RuntimePerformanceSummary
            activeTaskCount={snapshot.active_task_count}
            queuedTaskCount={snapshot.queued_task_count}
            windows={snapshot.performance_windows}
            selectedWindow={performanceWindow}
            onWindowChange={setPerformanceWindow}
          />
          <RuntimeTrendChart
            windows={snapshot.performance_windows}
            selectedWindow={performanceWindow}
            onWindowChange={setPerformanceWindow}
          />
        </TabsContent>
        <TabsContent value="activeTasks" className="mt-2">
          <RuntimeActiveTasks tasks={snapshot.active_tasks} />
        </TabsContent>
      </Tabs>

      <AlertDialog
        open={Boolean(target)}
        onOpenChange={open => {
          if (!open) closeAction();
        }}
      >
        <AlertDialogContent className="cyber-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              {action === "stop"
                ? <Square className="size-5 text-destructive" aria-hidden="true" />
                : action === "restart"
                  ? <RotateCcw className="size-5 text-secondary" aria-hidden="true" />
                  : <Play className="size-5 text-success" aria-hidden="true" />}
              {actionTitle}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {actionDescription}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {showCoreStopWarning && (
            <div
              role="alert"
              className="mx-6 flex items-start gap-2 rounded-sm border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p className="break-words font-semibold">
                {t("admin:runtime.services.coreStopWarning", {
                  name: target?.container.name || target?.container.service || "",
                })}
              </p>
            </div>
          )}
          {actionError && (
            <div
              role="alert"
              className="mx-6 flex items-start gap-2 rounded-sm border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p className="break-words">{actionError}</p>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel className="cyber-btn-outline" disabled={Boolean(pending)}>
              {t("admin:runtime.containers.cancel")}
            </AlertDialogCancel>
            <Button
              className={containerActionButtonClassName(target?.action ?? "start")}
              onClick={() => void confirmAction()}
              disabled={Boolean(pending)}
            >
              {pending
                ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
                : action === "stop"
                  ? <Square aria-hidden="true" />
                  : action === "restart"
                    ? <RotateCcw aria-hidden="true" />
                    : <Play aria-hidden="true" />}
              {pending ? pendingLabel : confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function TabCount({
  tone,
  label,
  children,
}: {
  tone: "danger" | "info";
  label: string;
  children: ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      title={label}
      className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border px-1.5 text-[10px] font-bold leading-none tabular-nums ${
        tone === "danger"
          ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
          : "border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300"
      }`}
    >
      {children}
    </span>
  );
}

function RuntimeSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />
        {label}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" aria-hidden="true">
        {[0, 1].map(index => (
          <div key={index} className="cyber-card p-4">
            <div className="h-4 w-32 rounded-sm bg-muted motion-safe:animate-pulse" />
            <div className="mt-5 grid grid-cols-2 gap-4">
              {[0, 1, 2, 3].map(cell => (
                <div key={cell}>
                  <div className="h-2.5 w-16 rounded-sm bg-muted motion-safe:animate-pulse" />
                  <div className="mt-2 h-4 w-24 rounded-sm bg-muted motion-safe:animate-pulse" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 text-sm text-muted-foreground" aria-hidden="true">
        <Wrench className="size-5 motion-safe:animate-pulse" />
        <div className="h-3 w-40 rounded-sm bg-muted motion-safe:animate-pulse" />
      </div>
    </div>
  );
}
