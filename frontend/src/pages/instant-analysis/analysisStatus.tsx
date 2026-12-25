import { AlertTriangle, CheckCircle, CirclePause, Clock, Loader2, X } from "lucide-react";

import type { InstantAnalysisStatus } from "@/shared/types";

export const ACTIVE_ANALYSIS_STATUSES = new Set<InstantAnalysisStatus>(["queued", "analyzing"]);
export const DELETABLE_ANALYSIS_STATUSES = new Set<InstantAnalysisStatus>([
  "completed",
  "failed",
  "cancelled",
  "paused",
]);

export function isActiveAnalysisStatus(status: InstantAnalysisStatus) {
  return ACTIVE_ANALYSIS_STATUSES.has(status);
}

export function isDeletableAnalysisStatus(status: InstantAnalysisStatus) {
  return DELETABLE_ANALYSIS_STATUSES.has(status);
}

export function getInstantAnalysisStatusMeta(status: InstantAnalysisStatus) {
  switch (status) {
    case "queued":
      return {
        className: "cyber-badge-warning",
        icon: <Clock className="h-3 w-3" />,
        labelKey: "audit:queuedForAnalysis",
      };
    case "analyzing":
      return {
        className: "cyber-badge-info",
        icon: <Loader2 className="h-3 w-3 animate-spin" />,
        labelKey: "common:analyzing",
      };
    case "completed":
      return {
        className: "cyber-badge-success",
        icon: <CheckCircle className="h-3 w-3" />,
        labelKey: "common:completed",
      };
    case "failed":
      return {
        className: "cyber-badge-danger",
        icon: <AlertTriangle className="h-3 w-3" />,
        labelKey: "common:failed",
      };
    case "paused":
      return {
        className: "cyber-badge-muted",
        icon: <CirclePause className="h-3 w-3" />,
        labelKey: "common:paused",
      };
    default:
      return {
        className: "cyber-badge-muted",
        icon: <X className="h-3 w-3" />,
        labelKey: "audit:stopped",
      };
  }
}
