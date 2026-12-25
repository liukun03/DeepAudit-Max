import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Check, GitBranch, Save, Settings, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { REPOSITORY_PLATFORMS } from "@/shared/constants";
import type { CreateProjectForm, RepositoryPlatform } from "@/shared/types";
import { PROJECT_NAME_MAX_LENGTH, repositoryUrlPlaceholder, withRepositoryUrl } from "@/shared/utils/projectUtils";

type ProjectSettingsSectionProps = {
  form: CreateProjectForm;
  supportedLanguages: string[];
  sectionRef: RefObject<HTMLElement | null>;
  onChange: (form: CreateProjectForm) => void;
  onSave: () => void;
};

export function ProjectSettingsSection({
  form,
  supportedLanguages,
  sectionRef,
  onChange,
  onSave,
}: ProjectSettingsSectionProps) {
  const { t: translate } = useTranslation();
  const selectedLanguages = form.programming_languages ?? [];

  const toggleLanguage = (language: string) => {
    const nextLanguages = selectedLanguages.includes(language)
      ? selectedLanguages.filter((item) => item !== language)
      : [...selectedLanguages, language];
    onChange({ ...form, programming_languages: nextLanguages });
  };

  return (
    <section
      ref={sectionRef}
      aria-labelledby="project-settings-title"
      className="cyber-card min-w-0 scroll-mt-24 rounded-sm p-0 xl:col-span-8"
    >
      <div className="flex items-center gap-2.5 border-b border-border bg-[var(--cyber-bg-elevated)] px-5 py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-sm border border-primary/20 bg-primary/10 text-primary">
          <Settings className="size-4" aria-hidden="true" />
        </span>
        <h3 id="project-settings-title" className="font-sans text-base font-semibold text-foreground">
          {translate("projects:projectSettings")}
        </h3>
      </div>

      <div className="space-y-6 p-5">
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div>
            <Label htmlFor="edit-name" className="font-mono text-xs font-bold uppercase text-muted-foreground">
              {translate("projects:projectName")}
            </Label>
            <Input
              id="edit-name"
              maxLength={PROJECT_NAME_MAX_LENGTH}
              value={form.name}
              onChange={(event) => onChange({ ...form, name: event.target.value })}
              placeholder={translate("projects:enterProjectName")}
              className="cyber-input mt-1"
            />
          </div>

          <div>
            <Label htmlFor="edit-description" className="font-mono text-xs font-bold uppercase text-muted-foreground">
              {translate("common:projectDescription")}
            </Label>
            <Textarea
              id="edit-description"
              value={form.description ?? ""}
              onChange={(event) => onChange({ ...form, description: event.target.value })}
              placeholder={translate("projects:enterProjectDescription")}
              rows={2}
              className="cyber-input mt-1 min-h-[72px]"
            />
          </div>
        </div>

        {form.source_type === "repository" && (
          <div className="space-y-4 border-t border-border pt-4">
            <h4 className="flex items-center gap-2 font-mono text-sm font-bold uppercase text-muted-foreground">
              <GitBranch className="size-4" aria-hidden="true" />
              {translate("projects:repositoryDetails")}
            </h4>

            <div>
              <Label htmlFor="edit-repo-url" className="font-mono text-xs font-bold uppercase text-muted-foreground">
                {translate("projects:repositoryUrl")}
              </Label>
              <Input
                id="edit-repo-url"
                value={form.repository_url ?? ""}
                onChange={(event) => onChange(withRepositoryUrl(form, event.target.value))}
                placeholder={repositoryUrlPlaceholder(form.repository_type)}
                className="cyber-input mt-1"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <Label htmlFor="edit-repo-type" className="font-mono text-xs font-bold uppercase text-muted-foreground">
                  {translate("common:repositoryPlatform")}
                </Label>
                <Select
                  value={form.repository_type ?? "github"}
                  onValueChange={(value) =>
                    onChange({ ...form, repository_type: value as RepositoryPlatform })
                  }
                >
                  <SelectTrigger id="edit-repo-type" className="cyber-input mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">
                    {REPOSITORY_PLATFORMS.map((platform) => (
                      <SelectItem key={platform.value} value={platform.value}>
                        {platform.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="edit-branch" className="font-mono text-xs font-bold uppercase text-muted-foreground">
                  {translate("common:defaultBranch")}
                </Label>
                <Input
                  id="edit-branch"
                  value={form.default_branch ?? ""}
                  onChange={(event) => onChange({ ...form, default_branch: event.target.value })}
                  placeholder="main"
                  className="cyber-input mt-1"
                />
              </div>
            </div>
          </div>
        )}

        {form.source_type === "zip" && (
          <div className="rounded-sm border border-amber-500/30 bg-amber-500/10 p-4">
            <div className="flex items-start gap-3">
              <Upload className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
              <div className="font-mono text-sm">
                <p className="mb-1 font-bold uppercase text-amber-800 dark:text-amber-300">
                  {translate("projects:zipProject")}
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-400/90">
                  {translate("projects:thisProjectWasCreatedFromAZipFileUpload")}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-4 border-t border-border pt-4">
          <h4 className="font-mono text-sm font-bold uppercase text-muted-foreground">
            {translate("common:programmingLanguage")}
          </h4>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {supportedLanguages.map((language) => {
              const selected = selectedLanguages.includes(language);
              return (
                <button
                  key={language}
                  type="button"
                  aria-pressed={selected}
                  className={`flex items-center gap-2 rounded-sm border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                    selected
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  }`}
                  onClick={() => toggleLanguage(language)}
                >
                  <span
                    className={`flex size-4 shrink-0 items-center justify-center rounded-sm border ${
                      selected ? "border-primary bg-primary" : "border-border"
                    }`}
                  >
                    {selected && <Check className="size-3 text-background" strokeWidth={3} aria-hidden="true" />}
                  </span>
                  <span className="font-mono text-sm font-bold">{language}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end border-t border-border pt-5">
          <Button onClick={onSave} className="cyber-btn-primary">
            <Save className="size-4" aria-hidden="true" />
            {translate("common:saveChanges")}
          </Button>
        </div>
      </div>
    </section>
  );
}
