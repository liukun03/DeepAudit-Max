import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/shared/config/database";
import type { LLMConfigProfile } from "@/shared/api/llmConfig";
import type { AgentModelRole, RoleModelOverrides } from "@/shared/api/agentTasks";

const ROLES: Array<{ role: AgentModelRole; labelKey: string; descriptionKey: string }> = [
  { role: "architect", labelKey: "agent:roleArchitect", descriptionKey: "agent:roleModelDescriptionArchitect" },
  { role: "hunter", labelKey: "agent:roleHunter", descriptionKey: "agent:roleModelDescriptionHunter" },
  { role: "critic", labelKey: "agent:roleCritic", descriptionKey: "agent:roleModelDescriptionCritic" },
  { role: "verifier", labelKey: "agent:roleVerifier", descriptionKey: "agent:roleModelDescriptionVerifier" },
];

export function compactRoleModelOverrides(value: RoleModelOverrides): Record<string, string> {
  return Object.fromEntries(
    Object.entries(value)
      .map(([role, model]) => [role, (model || "").trim()])
      .filter(([, model]) => !!model),
  );
}

export function RoleModelOverridesFields({
  configs,
  selectedConfigId,
  value,
  onChange,
  disabled = false,
}: {
  configs: LLMConfigProfile[];
  selectedConfigId: string;
  value: RoleModelOverrides;
  onChange: (value: RoleModelOverrides) => void;
  disabled?: boolean;
}) {
  const { t: translate } = useTranslation();
  const baseId = useId().replace(/:/g, "");
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const selectedConfig = configs.find(config => config.id === selectedConfigId);
  const primaryModel = selectedConfig?.llmConfig?.llmModel?.trim() || "";
  const activeCount = Object.keys(compactRoleModelOverrides(value)).length;
  const suggestions = primaryModel && !availableModels.includes(primaryModel)
    ? [primaryModel, ...availableModels]
    : availableModels;

  useEffect(() => {
    requestSeq.current += 1;
    setAvailableModels([]);
    setFetchError(null);
    setLoadingModels(false);
  }, [selectedConfigId]);

  async function fetchModels() {
    const provider = selectedConfig?.llmConfig?.llmProvider?.trim();
    if (!provider) {
      setFetchError(translate("agent:roleModelFetchUnavailable"));
      return;
    }
    const request = ++requestSeq.current;
    setLoadingModels(true);
    setFetchError(null);
    try {
      const response = await api.getLLMModels?.({ provider, configId: selectedConfigId });
      if (request !== requestSeq.current) return;
      if (response?.success && response.models?.length) {
        setAvailableModels([...new Set(response.models)]);
      } else {
        setAvailableModels(primaryModel ? [primaryModel] : []);
        setFetchError(response?.message || translate("agent:roleModelFetchEmpty"));
      }
    } catch (error) {
      if (request !== requestSeq.current) return;
      setFetchError(translate("agent:roleModelFetchFailed", {
        message: error instanceof Error ? error.message : translate("common:unknownError"),
      }));
    } finally {
      if (request === requestSeq.current) setLoadingModels(false);
    }
  }

  function updateRole(role: AgentModelRole, model: string) {
    const next = { ...value };
    if (model.trim()) next[role] = model;
    else delete next[role];
    onChange(next);
  }

  return (
    <details className="rounded-lg border border-border bg-muted/30 p-3">
      <summary className="cursor-pointer rounded font-mono text-xs font-bold uppercase text-muted-foreground hover:text-foreground">
        {translate("agent:roleModelOverrides")}
        {activeCount > 0 && (
          <span className="ml-2 font-normal normal-case text-primary">
            · {translate("agent:roleModelOverrideCount", { count: activeCount })}
          </span>
        )}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="font-mono text-xs leading-relaxed text-muted-foreground">
          {translate("agent:roleModelOverridesHint", {
            model: primaryModel || translate("agent:roleModelDefaultModel"),
          })}
        </p>
        <div className="grid gap-2.5">
          {ROLES.map(({ role, labelKey, descriptionKey }) => {
            const inputId = `role-model-${baseId}-${role}`;
            const listId = `role-model-list-${baseId}-${role}`;
            return (
              <div key={role} className="grid gap-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] sm:items-center sm:gap-3">
                <div className="min-w-0">
                  <Label htmlFor={inputId} className="block font-mono text-xs font-semibold text-foreground">
                    {translate(labelKey)}
                  </Label>
                  <p className="mt-0.5 font-mono text-[11px] leading-snug text-muted-foreground">
                    {translate(descriptionKey)}
                  </p>
                </div>
                <Input
                  id={inputId}
                  list={listId}
                  value={value[role] || ""}
                  placeholder={translate("agent:followPrimaryModel", {
                    model: primaryModel || translate("agent:roleModelDefaultModel"),
                  })}
                  onChange={event => updateRole(role, event.target.value)}
                  disabled={disabled}
                  className="h-9 cyber-input font-mono text-xs"
                  autoComplete="off"
                />
                <datalist id={listId}>
                  {suggestions.map(model => <option key={model} value={model} />)}
                </datalist>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="cyber-btn-outline h-8 font-mono text-xs"
            disabled={disabled || loadingModels || !selectedConfigId}
            onClick={() => void fetchModels()}
          >
            {loadingModels ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 motion-safe:animate-spin" />
            ) : (
              <RotateCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            {translate(loadingModels ? "agent:fetchingAvailableModels" : "agent:fetchAvailableModels")}
          </Button>
          {activeCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 font-mono text-xs text-muted-foreground hover:text-foreground"
              disabled={disabled}
              onClick={() => onChange({})}
            >
              <X className="mr-1.5 h-3.5 w-3.5" />
              {translate("agent:clearRoleModelOverrides")}
            </Button>
          )}
        </div>
        {fetchError && (
          <p role="alert" className="font-mono text-xs text-amber-700 dark:text-amber-300">
            {fetchError}
          </p>
        )}
      </div>
    </details>
  );
}