/**
 * Public Registration Settings Component (administrator only)
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, CheckCircle2, Info, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/shared/api/database";

export function RegistrationSettings() {
  const { t: translate } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  async function loadSettings() {
    setLoading(true);
    try {
      const data = await api.getSystemSettings();
      setEnabled(data.publicRegistrationEnabled);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  async function toggleRegistration(checked: boolean) {
    if (saving) return;
    setSaving(true);
    try {
      const data = await api.updateSystemSettings({ publicRegistrationEnabled: checked });
      setEnabled(data.publicRegistrationEnabled);
      toast.success(translate("system:registrationSettingSaved"));
    } catch (error) {
      toast.error(translate("system:registrationSettingSaveFailed", {
        value1: error instanceof Error ? error.message : translate("common:unknownError"),
      }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cyber-card p-6 space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className={`flex size-11 items-center justify-center rounded-xl border ${
            enabled
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : "border-border bg-muted text-muted-foreground"
          }`}>
            <UserPlus className="size-5" />
          </div>
          <div>
            <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
              {translate("system:publicRegistration")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {translate(enabled ? "system:registrationEnabledHint" : "system:registrationDisabledHint")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Badge className={enabled ? "cyber-badge-success" : "cyber-badge-muted"}>
            {translate(enabled ? "system:registrationEnabledStatus" : "system:registrationDisabledStatus")}
          </Badge>
          <Switch
            aria-label={translate("system:publicRegistration")}
            checked={enabled}
            disabled={loading || saving || loadError}
            onCheckedChange={checked => void toggleRegistration(checked)}
          />
        </div>
      </div>

      {loadError ? (
        <div role="alert" className="flex items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <AlertCircle className="size-4 shrink-0 text-destructive" />
          <span>{translate("system:registrationSettingLoadFailed")}</span>
          <Button onClick={loadSettings} size="sm" variant="outline" type="button">
            {translate("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-4 text-xs text-muted-foreground">
          <p className="flex items-start gap-2">
            {enabled
              ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              : <Info className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />}
            <span>{translate("system:registrationOpenHint")}</span>
          </p>
          <p className="pl-5">{translate("system:registrationClosedHint")}</p>
        </div>
      )}
    </div>
  );
}
