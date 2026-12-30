import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";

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

interface DeleteTaskDialogProps {
  open: boolean;
  taskName: string;
  deleting: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export function DeleteTaskDialog({
  open,
  taskName,
  deleting,
  onOpenChange,
  onConfirm,
}: DeleteTaskDialogProps) {
  const { t: translate } = useTranslation();

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!deleting) onOpenChange(nextOpen);
      }}
    >
      <AlertDialogContent className="cyber-card border-border cyber-dialog p-0 !fixed">
        <div className="flex items-center gap-2 px-4 py-3 bg-rose-500/10 border-b border-rose-500/30">
          <div className="flex items-center gap-1.5">
            <div className="w-3 h-3 rounded-full bg-red-500/80" />
            <div className="w-3 h-3 rounded-full bg-yellow-500/80" />
            <div className="w-3 h-3 rounded-full bg-green-500/80" />
          </div>
          <span className="ml-2 font-mono text-xs text-rose-600 dark:text-rose-400 tracking-wider">
            confirm_delete@deepaudit
          </span>
        </div>
        <AlertDialogHeader className="p-6">
          <AlertDialogTitle className="font-mono text-lg uppercase tracking-wider flex items-center gap-2 text-foreground">
            <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" />
            {translate("audit:deleteTaskTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-muted-foreground font-mono">
            {translate("audit:deleteTaskConfirmation", { name: taskName })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="p-4 border-t border-border bg-muted/50">
          <AlertDialogCancel className="cyber-btn-outline" disabled={deleting}>
            {translate("common:cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            className="cyber-btn bg-rose-500/90 border-rose-500/50 text-foreground hover:bg-rose-500"
            disabled={deleting}
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
          >
            {deleting
              ? translate("audit:deletingTask")
              : translate("common:confirmDeletion")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
