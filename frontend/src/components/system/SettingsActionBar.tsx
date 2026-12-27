import type { ReactNode } from "react";
import { Loader2, RotateCcw, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

interface SettingsActionBarProps {
  dirty: boolean;
  loading?: boolean;
  saving?: boolean;
  onReset: () => void;
  onSave: () => void;
  resetAriaLabel?: string;
  saveAriaLabel?: string;
  status?: ReactNode;
}

/**
 * Shared footer for editable settings cards: status on the left and reset/save on the right.
 */
export function SettingsActionBar({
  dirty,
  loading = false,
  saving = false,
  onReset,
  onSave,
  resetAriaLabel,
  saveAriaLabel,
  status,
}: SettingsActionBarProps) {
  const { t: translate } = useTranslation();
  const inactive = loading || saving;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-border pt-4">
      <div className="flex min-h-5 flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {status}
        {dirty && !loading && (
          <span className="font-medium text-amber-600 dark:text-amber-400">
            {translate("system:unsavedChanges")}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={resetAriaLabel}
          onClick={onReset}
          disabled={inactive || !dirty}
        >
          <RotateCcw />
          {translate("common:reset")}
        </Button>
        <Button
          type="button"
          size="sm"
          aria-label={saveAriaLabel}
          onClick={onSave}
          disabled={inactive || !dirty}
        >
          {saving ? <Loader2 className="animate-spin" /> : <Save />}
          {translate("common:save")}
        </Button>
      </div>
    </div>
  );
}