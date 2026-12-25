import { useTranslation } from "react-i18next";
import { Loader2, ShieldAlert, Trash2 } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { uiLocale } from "@/i18n";
import type { InstantAnalysis } from "@/shared/types";
import {
  canDeleteAnalysisStatus,
  getInstantAnalysisStatusMeta,
} from "./analysisStatus";

interface DeleteAnalysisDialogProps {
  open: boolean;
  record: InstantAnalysis | null;
  deleting: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

function formatRecordTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(uiLocale(), {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function DeleteAnalysisDialog({
  open,
  record,
  deleting,
  onOpenChange,
  onConfirm,
}: DeleteAnalysisDialogProps) {
  const { t: translate } = useTranslation();
  const statusMeta = record ? getInstantAnalysisStatusMeta(record.status) : null;
  const recordNumber = record?.sequence ?? record?.id.slice(0, 8);
  const confirmDisabled =
    deleting || !record || !canDeleteAnalysisStatus(record.status);

  return (
    <AlertDialog
      open={open && Boolean(record)}
      onOpenChange={nextOpen => {
        if (!deleting) onOpenChange(nextOpen);
      }}
    >
      <AlertDialogContent className="cyber-card cyber-dialog flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[30rem] flex-col gap-0 overflow-hidden border-border p-0 !fixed motion-reduce:animate-none">
        <div className="flex shrink-0 items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-3">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500/85" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
          </div>
          <span className="ml-1 font-mono text-[11px] tracking-wider text-rose-700 dark:text-rose-300">
            confirm_delete@analysis
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <AlertDialogHeader className="gap-2 px-5 pb-3 pt-4 text-left sm:px-6 sm:pb-4 sm:pt-5">
            <AlertDialogTitle className="flex items-center gap-2 text-lg text-foreground">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400">
                <Trash2 className="h-4 w-4" />
              </span>
              {translate("audit:deleteAnalysisTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm leading-relaxed text-muted-foreground">
              {translate("audit:deleteAnalysisConfirmation")}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {record && statusMeta && (
            <div className="space-y-3 px-5 pb-4 sm:px-6 sm:pb-5">
              <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-x-4 gap-y-2 rounded-md border border-border bg-muted/35 p-3.5 text-xs">
                <div className="min-w-0">
                  <dt className="text-[10px] font-bold uppercase text-muted-foreground">
                    {translate("audit:recordNumber")}
                  </dt>
                  <dd className="mt-0.5 break-all font-bold text-foreground">#{recordNumber}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-bold uppercase text-muted-foreground">
                    {translate("common:programmingLanguage")}
                  </dt>
                  <dd className="mt-0.5 break-words font-bold text-foreground">{record.language}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-bold uppercase text-muted-foreground">
                    {translate("audit:currentStatus")}
                  </dt>
                  <dd className="mt-1">
                    <Badge
                      className={`${statusMeta.className} gap-1 px-1.5 py-0.5 text-[10px] tracking-normal`}
                    >
                      {statusMeta.icon}
                      {translate(statusMeta.labelKey)}
                    </Badge>
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-bold uppercase text-muted-foreground">
                    {translate("common:created")}
                  </dt>
                  <dd className="mt-0.5 break-words font-bold tabular-nums text-foreground">
                    {formatRecordTime(record.created_at)}
                  </dd>
                </div>
              </dl>

              <div className="flex gap-2.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <p>{translate("audit:deleteAnalysisEligibility")}</p>
              </div>
            </div>
          )}
        </div>

        <AlertDialogFooter className="flex shrink-0 flex-row justify-end gap-2 border-t border-border bg-muted/45 px-5 py-3 sm:px-6 sm:py-4">
          <AlertDialogCancel className="cyber-btn-outline" disabled={deleting}>
            {translate("common:cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            className="cyber-btn cyber-btn-danger min-w-28 motion-reduce:animate-none"
            disabled={confirmDisabled}
            onClick={event => {
              event.preventDefault();
              onConfirm();
            }}
          >
            {deleting ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            )}
            {deleting
              ? translate("audit:deletingAnalysis")
              : translate("common:confirmDeletion")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
