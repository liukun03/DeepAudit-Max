/**
 * Administrator-managed resource limits (memory, CPU, processes) for task sandboxes.
 * Saved limits apply to every sandbox an audit task starts afterwards.
 */

import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import {
  AlertCircle,
  CheckCircle2,
  Container,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type SystemSettings } from "@/shared/api/database";
import { SettingsHelpPopover } from "./SettingsHelpPopover";

const MEMORY = { min: 256, max: 65536, fallback: 1024 };
const CPU = { min: 0.5, max: 16, fallback: 2 };
const PIDS = { min: 32, max: 4096, fallback: 256 };

interface Limits {
  memory: number;
  cpu: number;
  pids: number;
}

type Draft = Record<keyof Limits, string>;

const DEFAULT_LIMITS: Limits = {
  memory: MEMORY.fallback,
  cpu: CPU.fallback,
  pids: PIDS.fallback,
};

function parseInteger(value: string, bounds: { min: number; max: number }): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= bounds.min && parsed <= bounds.max ? parsed : null;
}

function parseCpu(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return parsed >= CPU.min && parsed <= CPU.max ? parsed : null;
}

function parseDraft(draft: Draft): Partial<Limits> {
  const parsed: Partial<Limits> = {};
  const memory = parseInteger(draft.memory, MEMORY);
  if (memory !== null) parsed.memory = memory;
  const cpu = parseCpu(draft.cpu);
  if (cpu !== null) parsed.cpu = cpu;
  const pids = parseInteger(draft.pids, PIDS);
  if (pids !== null) parsed.pids = pids;
  return parsed;
}

function normalizeLimits(data: Partial<SystemSettings>): Limits {
  const within = (value: unknown, bounds: { min: number; max: number }): number | null =>
    typeof value === "number" && Number.isFinite(value) && value >= bounds.min && value <= bounds.max
      ? value
      : null;
  return {
    memory: within(data.sandboxMemoryLimitMb, MEMORY) ?? DEFAULT_LIMITS.memory,
    cpu: within(data.sandboxCpuLimit, CPU) ?? DEFAULT_LIMITS.cpu,
    pids: within(data.sandboxPidsLimit, PIDS) ?? DEFAULT_LIMITS.pids,
  };
}

function toDraft(limits: Limits): Draft {
  return { memory: String(limits.memory), cpu: String(limits.cpu), pids: String(limits.pids) };
}

function isDirty(draft: Draft, saved: Limits): boolean {
  const parsed = parseDraft(draft);
  return (
    parsed.memory !== saved.memory || parsed.cpu !== saved.cpu || parsed.pids !== saved.pids
  );
}

function errorMessage(error: unknown): string | null {
  if (isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }
  }
  return error instanceof Error && error.message ? error.message : null;
}

export function SandboxResourceLimitsSettings() {
  const { t: translate } = useTranslation();
  const [saved, setSaved] = useState<Limits>(DEFAULT_LIMITS);
  const [draft, setDraft] = useState<Draft>(toDraft(DEFAULT_LIMITS));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function loadSettings() {
    setLoading(true);
    setLoadError(false);
    try {
      const limits = normalizeLimits(await api.getSystemSettings());
      setSaved(limits);
      setDraft(toDraft(limits));
      setSaveError(null);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  const parsed = parseDraft(draft);
  const dirty = isDirty(draft, saved);

  function updateDraft(field: keyof Limits, value: string) {
    setDraft(current => ({ ...current, [field]: value }));
    setSaveError(null);
  }

  function resetDraft() {
    setDraft(toDraft(saved));
    setSaveError(null);
  }

  async function saveSettings() {
    if (saving || loading) return;
    const missing: string[] = [];
    if (parsed.memory === undefined) missing.push(translate("system:sandboxMemoryLimitRangeError"));
    if (parsed.cpu === undefined) missing.push(translate("system:sandboxCpuLimitRangeError"));
    if (parsed.pids === undefined) missing.push(translate("system:sandboxPidsLimitRangeError"));
    if (missing.length) {
      setSaveError(missing.join(" "));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const data = await api.updateSystemSettings({
        sandboxMemoryLimitMb: parsed.memory,
        sandboxCpuLimit: parsed.cpu,
        sandboxPidsLimit: parsed.pids,
      });
      const limits = normalizeLimits(data);
      setSaved(limits);
      setDraft(toDraft(limits));
      toast.success(translate("system:sandboxResourceLimitsSaved"));
    } catch (error) {
      const detail = errorMessage(error);
      const message = detail ?? translate("system:sandboxResourceLimitsSaveFailedUnknown");
      setSaveError(message);
      toast.error(translate("system:sandboxResourceLimitsSaveFailed", { message }));
    } finally {
      setSaving(false);
    }
  }

  const gigabytes = Math.round(((parsed.memory ?? saved.memory) / 1024) * 10) / 10;
  const fields: { key: keyof Limits; label: string; hint: string }[] = [
    {
      key: "memory",
      label: translate("system:sandboxMemoryLimitLabel"),
      hint: translate("system:sandboxMemoryLimitRangeHint"),
    },
    {
      key: "cpu",
      label: translate("system:sandboxCpuLimitLabel"),
      hint: translate("system:sandboxCpuLimitRangeHint"),
    },
    {
      key: "pids",
      label: translate("system:sandboxPidsLimitLabel"),
      hint: translate("system:sandboxPidsLimitRangeHint"),
    },
  ];

  return (
    <div className="cyber-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-muted/20 px-6 py-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <Container className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold uppercase tracking-wider text-foreground">
                {translate("system:sandboxResourceLimits")}
              </h3>
              <SettingsHelpPopover label={translate("system:sandboxResourceLimitsHelp")}>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{translate("system:sandboxEffectiveHint")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Container className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>{translate("system:sandboxSizingHint")}</span>
                </p>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{translate("system:sandboxSecurityHint")}</span>
                </p>
              </SettingsHelpPopover>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {translate("system:sandboxResourceLimitsDescription")}
            </p>
          </div>
        </div>
        <Badge className="cyber-badge-primary shrink-0">
          {translate("system:sandboxResourceLimitsBadge", {
            memory: saved.memory,
            cpu: saved.cpu,
            pids: saved.pids,
          })}
        </Badge>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="m-6 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <AlertCircle className="size-4 shrink-0 text-destructive" />
          <span>{translate("system:sandboxResourceLimitsLoadFailed")}</span>
          <Button onClick={() => void loadSettings()} size="sm" variant="outline" type="button">
            {translate("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-5 p-6">
          <div className="grid gap-4 rounded-lg border border-border bg-muted/20 p-4 md:grid-cols-3">
            {fields.map(({ key, label, hint }) => (
              <div key={key} className="min-w-0 space-y-1">
                <label
                  htmlFor={`sandbox-limit-${key}`}
                  className="text-sm font-semibold text-foreground"
                >
                  {label}
                </label>
                <p
                  id={`sandbox-limit-${key}-hint`}
                  className="text-xs leading-5 text-muted-foreground"
                >
                  {hint}
                </p>
                <Input
                  id={`sandbox-limit-${key}`}
                  aria-label={label}
                  aria-invalid={Boolean(saveError)}
                  aria-describedby={
                    saveError ? `sandbox-limit-${key}-error` : `sandbox-limit-${key}-hint`
                  }
                  className="cyber-input h-10 w-full text-center font-mono text-base font-semibold"
                  type="text"
                  inputMode="decimal"
                  disabled={loading || saving}
                  value={draft[key]}
                  onChange={event => updateDraft(key, event.target.value)}
                />
                {key === "memory" && (
                  <p className="text-center text-xs text-muted-foreground">
                    {translate("system:sandboxMemoryGigabytes", { size: gigabytes })}
                  </p>
                )}
              </div>
            ))}
          </div>
          {saveError && (
            <p
              id="sandbox-limit-memory-error"
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{saveError}</span>
            </p>
          )}
          {dirty && !loading && (
            <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
              {translate("system:unsavedChanges")}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-dashed border-border pt-4">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={resetDraft}
                disabled={loading || saving || !dirty}
              >
                <RotateCcw />
                {translate("common:reset")}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void saveSettings()}
                disabled={loading || saving || !dirty}
              >
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                {translate("common:save")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
