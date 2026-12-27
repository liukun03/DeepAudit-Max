/**
 * Public Registration Settings Component (administrator only)
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, CheckCircle2, Info, UserCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/shared/api/database";
import { SettingsHelpPopover } from "./SettingsHelpPopover";

export function RegistrationSettings() {
  const { t: translate } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [approvalRequired, setApprovalRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  async function loadSettings() {
    setLoading(true);
    try {
      const data = await api.getSystemSettings();
      setEnabled(data.publicRegistrationEnabled);
      setApprovalRequired(data.registrationApprovalRequired);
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

  async function saveSettings(changes: {
    publicRegistrationEnabled?: boolean;
    registrationApprovalRequired?: boolean;
  }) {
    if (saving) return;
    setSaving(true);
    try {
      const data = await api.updateSystemSettings({
        publicRegistrationEnabled: changes.publicRegistrationEnabled ?? enabled,
        registrationApprovalRequired: changes.registrationApprovalRequired ?? approvalRequired,
      });
      setEnabled(data.publicRegistrationEnabled);
      setApprovalRequired(data.registrationApprovalRequired);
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
    <div className="cyber-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 px-6 py-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className={`flex size-11 shrink-0 items-center justify-center rounded-lg border ${
            enabled
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : "border-border bg-muted text-muted-foreground"
          }`}>
            <UserPlus className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
                {translate("system:publicRegistration")}
              </h3>
              <SettingsHelpPopover label={translate("system:publicRegistrationHelp")}>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{translate("system:registrationOpenHint")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>{translate("system:registrationClosedHint")}</span>
                </p>
              </SettingsHelpPopover>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {translate(enabled ? "system:registrationEnabledHint" : "system:registrationDisabledHint")}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <Badge className={enabled ? "cyber-badge-success" : "cyber-badge-muted"}>
            {translate(enabled ? "system:registrationEnabledStatus" : "system:registrationDisabledStatus")}
          </Badge>
          <Switch
            aria-label={translate("system:publicRegistration")}
            checked={enabled}
            disabled={loading || saving || loadError}
            onCheckedChange={checked => void saveSettings({ publicRegistrationEnabled: checked })}
          />
        </div>
      </div>

      {loadError ? (
        <div role="alert" className="m-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <AlertCircle className="size-4 shrink-0 text-destructive" />
          <span>{translate("system:registrationSettingLoadFailed")}</span>
          <Button onClick={loadSettings} size="sm" variant="outline" type="button">
            {translate("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-4 p-6">
          <div className="flex flex-col gap-4 rounded-lg border border-border bg-muted/20 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <UserCheck className={`mt-0.5 size-5 shrink-0 ${
                approvalRequired ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"
              }`} />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  {translate("system:registrationApproval")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {translate("system:registrationApprovalHint")}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3 self-end sm:self-auto">
              <Badge className={approvalRequired ? "cyber-badge-primary" : "cyber-badge-muted"}>
                {translate(approvalRequired
                  ? "system:registrationApprovalEnabledStatus"
                  : "system:registrationApprovalDisabledStatus")}
              </Badge>
              <Switch
                aria-label={translate("system:registrationApproval")}
                checked={approvalRequired}
                disabled={loading || saving}
                onCheckedChange={checked => void saveSettings({ registrationApprovalRequired: checked })}
              />
            </div>
          </div>
          <div className="flex items-center gap-2 border-t border-dashed border-border pt-4 text-xs text-muted-foreground">
            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{translate("system:settingsAutoSavedHint")}</span>
          </div>
        </div>
      )}
    </div>
  );
}
