/**
 * Background report export jobs.
 */

import { downloadBlob } from "@/shared/utils/utils";
import { buildReportFilename } from "@/shared/utils/reportFilename";
import { apiClient } from "./serverClient";

export type ReportJobFormat = "markdown" | "json" | "html" | "pdf";
export type ReportJobStatus = "queued" | "translating" | "generating" | "completed" | "failed";

export interface AgentReportJob {
  id: string;
  task_id: string;
  task_name: string;
  project_id: string;
  format: ReportJobFormat;
  locale: string;
  status: ReportJobStatus;
  progress_current: number;
  progress_total: number;
  error_message: string | null;
  filename: string | null;
  media_type: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface CreateReportJobInput {
  format: ReportJobFormat;
  locale: string;
  include_code_snippets: boolean;
  include_remediation: boolean;
  include_metadata: boolean;
  compact: boolean;
}

export interface ReportTranslationStatus {
  task_id: string;
  total_findings: number;
  translated_findings: number;
  missing_findings: number;
}

export const ACTIVE_REPORT_JOB_STATUSES: ReportJobStatus[] = [
  "queued",
  "translating",
  "generating",
];

export async function createReportJob(
  taskId: string,
  input: CreateReportJobInput
): Promise<AgentReportJob> {
  const response = await apiClient.post(`/agent-tasks/${taskId}/report-jobs`, input);
  return response.data;
}

export async function listReportJobs(projectId: string): Promise<AgentReportJob[]> {
  const response = await apiClient.get("/agent-tasks/report-jobs", {
    params: { project_id: projectId },
  });
  return Array.isArray(response.data) ? response.data : [];
}

export async function downloadReportJob(job: AgentReportJob): Promise<void> {
  const response = await apiClient.get(`/agent-tasks/report-jobs/${job.id}/download`, {
    responseType: "blob",
  });
  const fallback = buildReportFilename({
    subject: job.task_name || job.task_id.slice(0, 8),
    locale: job.locale,
    extension: job.format,
    date: job.completed_at || job.created_at ? new Date(job.completed_at || job.created_at) : new Date(),
  });
  downloadBlob(response.data, job.filename || fallback);
}

export async function getReportTranslationStatus(taskId: string): Promise<ReportTranslationStatus> {
  const response = await apiClient.get(`/agent-tasks/${taskId}/report-translation-status`);
  return response.data;
}