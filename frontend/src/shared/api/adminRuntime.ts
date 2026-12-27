import { apiClient } from "./serverClient";

export type EngineStatus = "active" | "idle";
export type RuntimeWindow = "24h" | "7d";

export interface EngineRuntime {
  status: EngineStatus;
  version: string;
  worker_instance: string;
  worker_pid: number;
  supported_modes: string[];
}

export interface DockerRuntime {
  available: boolean;
  error: string | null;
  running_containers: number;
  stopped_containers: number;
  running_services: number;
  stopped_services: number;
  unhealthy_services: number;
}

export interface BackendProcessResources {
  pid: number;
  cpu_percent: number | null;
  memory_usage_bytes: number | null;
  threads: number | null;
  uptime_seconds: number | null;
}

export interface RuntimeResources {
  available: boolean;
  error: string | null;
  platform: string | null;
  is_container: boolean;
  cpu_percent: number | null;
  cpu_count: number | null;
  memory_used_bytes: number | null;
  memory_total_bytes: number | null;
  memory_percent: number | null;
  disk_path: string;
  disk_used_bytes: number | null;
  disk_total_bytes: number | null;
  disk_percent: number | null;
  load_average: [number, number, number] | null;
  backend_process: BackendProcessResources;
}

export interface ManagedContainer {
  id: string;
  name: string;
  kind: "service" | "sandbox";
  service: string | null;
  status: string;
  health_status: string | null;
  image: string;
  task_id: string | null;
  task_name: string | null;
  project_id: string | null;
  project_name: string | null;
  created_by: string | null;
  created_by_name: string | null;
  run_id: string | null;
  created_at: string | null;
  started_at: string | null;
  uptime_seconds: number | null;
  cpu_percent: number | null;
  memory_usage_bytes: number | null;
  memory_limit_bytes: number | null;
  memory_percent: number | null;
  restart_count: number;
  exit_code: number | null;
  metrics_error: string | null;
  can_start: boolean;
  can_stop: boolean;
  can_restart: boolean;
}

export interface RuntimePerformance {
  window_hours: number;
  total_tasks: number;
  completed_tasks: number;
  failed_tasks: number;
  cancelled_tasks: number;
  success_rate: number;
  failure_rate: number;
  tokens_used: number;
  tokens_completion: number;
  tokens_per_minute: number;
  output_tokens_per_minute: number;
  estimated_cost_usd: number;
  estimated_cost_cny: number;
  usd_to_cny_rate: number;
  costed_tasks: number;
  active_duration_ms_total: number;
  avg_active_duration_ms: number | null;
  duration_sample_count: number;
  tool_calls_total: number;
  avg_tool_duration_ms: number | null;
  tool_latency_samples: number;
}

export interface RuntimePerformanceBucket {
  bucket_start: string;
  tokens_used: number;
  tool_calls: number;
  completed_tasks: number;
  failed_tasks: number;
  cancelled_tasks: number;
  avg_active_duration_ms: number | null;
}

export interface RuntimeWindowPerformance {
  performance: RuntimePerformance;
  performance_trend: RuntimePerformanceBucket[];
}

export interface RuntimeActiveTask {
  id: string;
  name: string | null;
  project_id: string;
  project_name: string | null;
  status: string;
  current_phase: string | null;
  progress_percentage: number;
  engine_mode: string;
  tokens_used: number;
  tool_calls_count: number;
  active_duration_ms: number | null;
  started_at: string | null;
  updated_at: string | null;
}

export interface QueueLeaseOwner {
  worker_id: string;
  running_jobs: number;
}

export interface QueueRunningJob {
  id: string;
  kind: string;
  task_id: string;
  lease_owner: string | null;
  lease_expires_at: string | null;
  attempts: number;
  priority: number;
}

export interface QueueOverview {
  checked_at: string;
  counts: Record<string, number>;
  by_kind: Record<string, Record<string, number>>;
  oldest_queued_at: string | null;
  oldest_queued_age_seconds: number | null;
  lease_owners: QueueLeaseOwner[];
  running_jobs: QueueRunningJob[];
  running_jobs_total: number;
}

export interface AdminRuntimeSnapshot {
  checked_at: string;
  engine: EngineRuntime;
  docker: DockerRuntime;
  resources: RuntimeResources;
  containers: ManagedContainer[];
  services: ManagedContainer[];
  performance_windows: Record<RuntimeWindow, RuntimeWindowPerformance>;
  queue: QueueOverview;
  active_task_count: number;
  queued_task_count: number;
  active_tasks: RuntimeActiveTask[];
}

export interface ContainerActionResponse {
  message: string;
  container: ManagedContainer;
}

export async function getAdminRuntime() {
  return (await apiClient.get<AdminRuntimeSnapshot>("/admin/runtime")).data;
}

export async function startRuntimeContainer(containerId: string) {
  return (
    await apiClient.post<ContainerActionResponse>(
      `/admin/runtime/containers/${encodeURIComponent(containerId)}/start`,
    )
  ).data;
}

export async function stopRuntimeContainer(containerId: string) {
  return (
    await apiClient.post<ContainerActionResponse>(
      `/admin/runtime/containers/${encodeURIComponent(containerId)}/stop`,
    )
  ).data;
}

export async function restartRuntimeContainer(containerId: string) {
  return (
    await apiClient.post<ContainerActionResponse>(
      `/admin/runtime/containers/${encodeURIComponent(containerId)}/restart`,
    )
  ).data;
}
