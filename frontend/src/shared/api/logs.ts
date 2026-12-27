import { apiClient } from "./serverClient";

export type LogCategory = "operation" | "auth" | "task" | "system" | "security";
export type LogLevel = "info" | "warning" | "error" | "critical";

export interface LogEntry {
  id: string;
  category: LogCategory | string;
  level: LogLevel | string;
  success: boolean;
  user_id: string | null;
  username: string | null;
  module: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  status_code: number | null;
  method: string | null;
  path: string | null;
  ip_address: string | null;
  user_agent: string | null;
  duration_ms: number | null;
  detail: string | null;
  created_at: string | null;
}

export interface LogFilters {
  category?: LogCategory | string;
  level?: LogLevel | string;
  module?: string;
  success?: boolean;
  search?: string;
  start?: string;
  end?: string;
  skip?: number;
  limit?: number;
}

export interface LogPage {
  items: LogEntry[];
  total: number;
  skip: number;
  limit: number;
}

export interface LogStats {
  total: number;
  last_24h: number;
  errors: number;
  active_users_24h: number;
  by_category: Record<string, number>;
}

function compact(filters: LogFilters) {
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value !== undefined && value !== ""),
  );
}

export async function getLogs(filters: LogFilters = {}) {
  return (await apiClient.get<LogPage>("/logs", { params: compact(filters) })).data;
}

export async function getLogStats() {
  return (await apiClient.get<LogStats>("/logs/stats")).data;
}

export async function exportLogs(filters: LogFilters = {}, format: "csv" | "json" = "csv") {
  const response = await apiClient.get<Blob>("/logs/export", {
    params: compact({ ...filters, format }),
    responseType: "blob",
  });
  return response.data;
}