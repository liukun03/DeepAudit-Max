import { Loader2, ShieldAlert, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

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
	const statusMeta = record
		? getInstantAnalysisStatusMeta(record.status)
		: null;
	const recordNumber = record?.sequence ?? record?.id.slice(0, 8);
	const confirmDisabled =
		deleting || !record || !canDeleteAnalysisStatus(record.status);

	return (
		<AlertDialog
			open={open && Boolean(record)}
			onOpenChange={(nextOpen) => {
				if (!deleting) onOpenChange(nextOpen);
			}}
		>
			<AlertDialogContent className="cyber-card cyber-dialog !fixed max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[32rem] gap-0 overflow-y-auto border-rose-500/25 p-0 motion-reduce:animate-none">
				<div className="flex items-center gap-2 border-b border-rose-500/25 bg-rose-500/[0.08] px-5 py-3">
					<div className="flex items-center gap-1.5" aria-hidden="true">
						<span className="h-2.5 w-2.5 rounded-full bg-rose-500/85" />
						<span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
						<span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
					</div>
					<span className="ml-1 font-mono text-[11px] text-rose-700 dark:text-rose-300">
						delete@analysis
					</span>
				</div>

				<AlertDialogHeader className="gap-2.5 px-5 pb-4 pt-5 text-left sm:text-left">
					<AlertDialogTitle className="flex items-center gap-3 text-lg text-foreground">
						<span
							className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400"
							aria-hidden="true"
						>
							<Trash2 className="h-4 w-4" />
						</span>
						{translate("audit:deleteAnalysisTitle")}
					</AlertDialogTitle>
					<AlertDialogDescription className="max-w-prose text-sm leading-relaxed text-muted-foreground">
						{translate("audit:deleteAnalysisConfirmation")}
					</AlertDialogDescription>
				</AlertDialogHeader>

				{record && statusMeta && (
					<div className="space-y-3 px-5 pb-5">
						<dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-md border border-border bg-muted/35 p-4 text-xs">
							<div className="min-w-0">
								<dt className="text-[11px] font-semibold text-muted-foreground">
									{translate("audit:recordNumber")}
								</dt>
								<dd className="mt-1 break-all font-mono font-semibold text-foreground">
									#{recordNumber}
								</dd>
							</div>
							<div className="min-w-0">
								<dt className="text-[11px] font-semibold text-muted-foreground">
									{translate("common:programmingLanguage")}
								</dt>
								<dd className="mt-1 break-words font-semibold text-foreground">
									{record.language}
								</dd>
							</div>
							<div className="min-w-0">
								<dt className="text-[11px] font-semibold text-muted-foreground">
									{translate("audit:currentStatus")}
								</dt>
								<dd className="mt-1">
									<Badge
										className={`${statusMeta.className} gap-1 px-1.5 py-0.5 text-[10px]`}
									>
										<span aria-hidden="true">{statusMeta.icon}</span>
										{translate(statusMeta.labelKey)}
									</Badge>
								</dd>
							</div>
							<div className="min-w-0">
								<dt className="text-[11px] font-semibold text-muted-foreground">
									{translate("common:created")}
								</dt>
								<dd className="mt-1 break-words text-foreground tabular-nums">
									{formatRecordTime(record.created_at)}
								</dd>
							</div>
						</dl>

						<div className="flex gap-2.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
							<ShieldAlert
								className="mt-0.5 h-4 w-4 shrink-0"
								aria-hidden="true"
							/>
							<p>{translate("audit:deleteAnalysisEligibility")}</p>
						</div>
					</div>
				)}

				<AlertDialogFooter className="flex-row justify-end gap-2 border-t border-border bg-muted/35 px-5 py-4">
					<AlertDialogCancel className="cyber-btn-outline" disabled={deleting}>
						{translate("common:cancel")}
					</AlertDialogCancel>
					<AlertDialogAction
						className="cyber-btn cyber-btn-danger min-w-28 motion-reduce:animate-none"
						disabled={confirmDisabled}
						onClick={(event) => {
							event.preventDefault();
							onConfirm();
						}}
					>
						{deleting ? (
							<Loader2
								className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
								aria-hidden="true"
							/>
						) : (
							<Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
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
