/**
 * Git Integration Component (per-user repository tokens and SSH key)
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, CheckCircle2, Copy, Globe, Info, Key, RotateCcw, Save, ServerCrash, Terminal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";
import { api } from "@/shared/api/database";
import { clearKnownHosts, deleteSSHKey, generateSSHKey, getSSHKey, testSSHKey } from "@/shared/api/sshKeys";
import type { OtherSettings } from "@/shared/api/llmConfig";

type GitSettings = Pick<
  OtherSettings,
  "githubToken" | "gitlabToken" | "giteaToken" | "bitbucketToken" | "gitblitToken"
>;

const defaultGit: GitSettings = {
  githubToken: "",
  gitlabToken: "",
  giteaToken: "",
  bitbucketToken: "",
  gitblitToken: "",
};

function readGit(section: Partial<OtherSettings> | undefined): GitSettings {
  return {
    githubToken: section?.githubToken ?? "",
    gitlabToken: section?.gitlabToken ?? "",
    giteaToken: section?.giteaToken ?? "",
    bitbucketToken: section?.bitbucketToken ?? "",
    gitblitToken: section?.gitblitToken ?? "",
  };
}

export function GitIntegrationConfig() {
  const { isAdmin } = useAuth();
  const { t: translate } = useTranslation();
  const [saved, setSaved] = useState<GitSettings>(defaultGit);
  const [config, setConfig] = useState<GitSettings>(defaultGit);
  const dirty = (Object.keys(config) as (keyof GitSettings)[]).some(key => config[key] !== saved[key]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  const [sshKey, setSSHKey] = useState<{ has_key: boolean; public_key?: string; fingerprint?: string }>({ has_key: false });
  const [generatingKey, setGeneratingKey] = useState(false);
  const [deletingKey, setDeletingKey] = useState(false);
  const [clearingKnownHosts, setClearingKnownHosts] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [testRepoUrl, setTestRepoUrl] = useState("");
  const [showDeleteKeyDialog, setShowDeleteKeyDialog] = useState(false);

  async function loadConfig() {
    setLoading(true);
    try {
      const data = await api.getUserConfig();
      const section = readGit(data?.otherConfig);
      setSaved(section);
      setConfig(section);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadConfig();
    void loadSSHKey();
  }, []);

  const loadSSHKey = async () => {
    try {
      const data = await getSSHKey();
      setSSHKey(data);
    } catch (error) {
      console.error("Failed to load SSH key:", error);
    }
  };

  const handleGenerateSSHKey = async () => {
    try {
      setGeneratingKey(true);
      const data = await generateSSHKey();
      setSSHKey({ has_key: true, public_key: data.public_key, fingerprint: data.fingerprint });
      toast.success(data.message);
    } catch (error: any) {
      console.error("Failed to generate SSH key:", error);
      toast.error(error.response?.data?.detail || translate("system:couldNotGenerateSshKey"));
    } finally {
      setGeneratingKey(false);
    }
  };

  const handleDeleteSSHKey = async () => {
    try {
      setDeletingKey(true);
      await deleteSSHKey();
      setSSHKey({ has_key: false });
      toast.success(translate("system:sshKeyDeleted"));
      setShowDeleteKeyDialog(false);
    } catch (error: any) {
      console.error("Failed to delete SSH key:", error);
      toast.error(error.response?.data?.detail || translate("system:couldNotDeleteSshKey"));
    } finally {
      setDeletingKey(false);
    }
  };

  const handleTestSSHKey = async () => {
    if (!testRepoUrl) {
      toast.error(translate("system:enterARepositoryUrl"));
      return;
    }
    try {
      setTestingKey(true);
      const result = await testSSHKey(testRepoUrl);
      if (result.success) {
        toast.success(translate("system:sshConnectionSuccessful"));
        if (result.output) console.log("SSH测试输出:", result.output);
      } else {
        toast.error(result.message || translate("system:sshConnectionFailed"), {
          description: result.output
            ? translate("system:details", { value1: result.output.substring(0, 100) })
            : undefined,
          duration: 5000,
        });
        if (result.output) console.error("SSH test failed:", result.output);
      }
    } catch (error: any) {
      console.error("Failed to test SSH key:", error);
      toast.error(error.response?.data?.detail || translate("system:couldNotTestSshKey"));
    } finally {
      setTestingKey(false);
    }
  };

  const handleClearKnownHosts = async () => {
    try {
      setClearingKnownHosts(true);
      const result = await clearKnownHosts();
      if (result.success) {
        toast.success(result.message || translate("system:knownHostsCleared"));
      } else {
        toast.error(translate("system:couldNotClearKnownHosts"));
      }
    } catch (error: any) {
      console.error("Failed to clear known_hosts:", error);
      toast.error(error.response?.data?.detail || translate("system:couldNotClearKnownHosts"));
    } finally {
      setClearingKnownHosts(false);
    }
  };

  const handleCopyPublicKey = () => {
    if (sshKey.public_key) {
      navigator.clipboard.writeText(sshKey.public_key);
      toast.success(translate("system:publicKeyCopiedToClipboard"));
    }
  };

  function updateGit<K extends keyof GitSettings>(key: K, value: GitSettings[K]) {
    setConfig(previous => ({ ...previous, [key]: value }));
  }

  const saveConfig = async () => {
    if (loading || loadError || saving || !dirty) return;
    setSaving(true);
    try {
      const data = await api.updateUserConfig({ otherConfig: config });
      const section = readGit(data?.otherConfig);
      setSaved(section);
      setConfig(section);
      toast.success(translate("system:settingsSaved"));
    } catch (error) {
      toast.error(translate("system:saveFailed", {
        value1: error instanceof Error ? error.message : translate("common:unknownError"),
      }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset disabled={loading || saving} aria-busy={loading || saving} className="min-w-0 space-y-4">
      {(loadError || dirty) && (
        <div className={`cyber-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${loadError ? "border-destructive/50" : "border-primary/30"}`}>
          {loadError ? (
            <div role="alert" className="flex min-w-0 flex-wrap items-center gap-3 text-sm">
              <AlertCircle className="size-4 shrink-0 text-destructive" />
              <span>{translate("system:configLoadFailed")}</span>
              <Button onClick={loadConfig} type="button" size="sm" variant="outline">{translate("common:retry")}</Button>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <Info className="size-4 shrink-0 text-primary" />
              <span>{translate("common:saveChanges")}</span>
            </div>
          )}
          {!loadError && (
            <div className="flex shrink-0 gap-2">
              <Button onClick={saveConfig} disabled={saving} size="sm" type="button" className="cyber-btn-primary h-8">
                <Save className="mr-1.5 size-3.5" /> {translate("common:save")}
              </Button>
              <Button onClick={() => setConfig(saved)} disabled={saving} variant="outline" size="sm" type="button" className="cyber-btn-ghost h-8">
                <RotateCcw className="mr-1.5 size-3.5" /> {translate("common:reset")}
              </Button>
            </div>
          )}
        </div>
      )}

      <section className="cyber-card min-w-0">
        <div className="flex items-start gap-3 border-b border-border bg-muted/20 px-4 py-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary">
            <Globe className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-foreground">{translate("system:gitCredentials")}</h2>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              {translate("system:gitCredentialsDescription")}
            </p>
          </div>
        </div>

        <div className="grid gap-px bg-border md:grid-cols-2">
          <div className="min-w-0 space-y-2 bg-card p-4">
            <Label htmlFor="githubToken" className="text-xs font-semibold text-foreground">
              {translate("system:githubTokenOptional")}
            </Label>
            <Input
              id="githubToken"
              type="password"
              value={config.githubToken}
              onChange={event => updateGit("githubToken", event.target.value)}
              placeholder="ghp_xxxxxxxxxxxx"
              className="cyber-input h-10"
            />
            <p className="text-xs leading-5 text-muted-foreground">
              {translate("system:forPrivateRepositoriesGetATokenFrom")}{" "}
              <a href="https://github.com/settings/tokens" target="_blank" rel="noopener noreferrer" className="break-all text-primary underline-offset-2 hover:underline">
                github.com/settings/tokens
              </a>
            </p>
          </div>

          <div className="min-w-0 space-y-2 bg-card p-4">
            <Label htmlFor="gitlabToken" className="text-xs font-semibold text-foreground">
              {translate("system:gitlabTokenOptional")}
            </Label>
            <Input
              id="gitlabToken"
              type="password"
              value={config.gitlabToken}
              onChange={event => updateGit("gitlabToken", event.target.value)}
              placeholder="glpat-xxxxxxxxxxxx"
              className="cyber-input h-10"
            />
            <p className="text-xs leading-5 text-muted-foreground">
              {translate("system:forPrivateRepositoriesGetATokenFrom")}{" "}
              <a href="https://gitlab.com/-/profile/personal_access_tokens" target="_blank" rel="noopener noreferrer" className="break-all text-primary underline-offset-2 hover:underline">
                gitlab.com/-/profile/personal_access_tokens
              </a>
            </p>
          </div>

          <div className="min-w-0 space-y-2 bg-card p-4">
            <Label htmlFor="giteaToken" className="text-xs font-semibold text-foreground">
              {translate("system:giteaTokenOptional")}
            </Label>
            <Input
              id="giteaToken"
              type="password"
              value={config.giteaToken}
              onChange={event => updateGit("giteaToken", event.target.value)}
              placeholder="sha1_xxxxxxxxxxxx"
              className="cyber-input h-10"
            />
            <p className="text-xs leading-5 text-muted-foreground">
              {translate("system:forPrivateGiteaRepositoriesGetATokenFrom")}{" "}
              <span className="break-all text-primary">[your-gitea-instance]/user/settings/applications</span>
            </p>
          </div>

          <div className="min-w-0 space-y-2 bg-card p-4">
            <Label htmlFor="bitbucketToken" className="text-xs font-semibold text-foreground">
              {translate("system:bitbucketTokenOptional")}
            </Label>
            <Input
              id="bitbucketToken"
              type="password"
              value={config.bitbucketToken}
              onChange={event => updateGit("bitbucketToken", event.target.value)}
              aria-describedby="bitbucket-token-help"
              className="cyber-input h-10"
            />
            <p id="bitbucket-token-help" className="text-xs leading-5 text-muted-foreground">
              {translate("system:bitbucketTokenHelp")}
            </p>
          </div>

          <div className="min-w-0 space-y-2 bg-card p-4 md:col-span-2">
            <Label htmlFor="gitblitToken" className="text-xs font-semibold text-foreground">
              {translate("system:gitblitTokenOptional")}
            </Label>
            <Input
              id="gitblitToken"
              type="password"
              value={config.gitblitToken}
              onChange={event => updateGit("gitblitToken", event.target.value)}
              placeholder={translate("system:gitblitCredentialFormat")}
              className="cyber-input h-10"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5 border-t border-border bg-muted/20 px-4 py-3 text-xs sm:flex-row sm:items-start sm:gap-4">
          <span className="flex shrink-0 items-center gap-1.5 font-semibold text-foreground">
            <Info className="size-3.5 text-primary" />
            {translate("common:tip")}
          </span>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            <span>{translate("system:publicRepositoriesDoNotRequireAToken")}</span>
            <span>{translate("system:privateRepositoriesRequireATokenForTheirHostingPlatform")}</span>
          </div>
        </div>
      </section>

      <section className="cyber-card min-w-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/20 px-4 py-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Key className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-foreground">{translate("system:sshKeys")}</h2>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              {translate("system:accessGitRepositoriesOverSsh")}
            </p>
          </div>
          <span className={`shrink-0 rounded-md border px-2 py-1 text-[11px] font-semibold ${
            sshKey.has_key
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-border bg-muted text-muted-foreground"
          }`}>
            {sshKey.has_key ? translate("system:sshKeyReady") : translate("system:sshKeyNotConfigured")}
          </span>
        </div>

        {!sshKey.has_key ? (
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{translate("system:noSshKeyYet")}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {translate("system:generateAnSshKeyPairAndAddThePublic")}
              </p>
            </div>
            <Button
              onClick={handleGenerateSSHKey}
              disabled={generatingKey}
              type="button"
              className="cyber-btn-primary h-9 w-full shrink-0 sm:w-auto"
            >
              {generatingKey ? (
                <>
                  <span className="loading-spinner mr-2 size-4" />
                  {translate("system:generating")}
                </>
              ) : (
                <>
                  <Key className="mr-2 size-4" />
                  {translate("system:generateSshKey")}
                </>
              )}
            </Button>
          </div>
        ) : (
          <div className="space-y-4 p-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                  {translate("system:sshPublicKey")}
                </Label>
                <Button size="sm" variant="ghost" type="button" onClick={handleCopyPublicKey} className="h-8 text-xs">
                  <Copy className="mr-1 size-3.5" />
                  {translate("common:copy")}
                </Button>
              </div>
              <Textarea value={sshKey.public_key || ""} readOnly className="cyber-input h-24 resize-none font-mono text-xs" />
              {sshKey.fingerprint && (
                <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <Label className="shrink-0 text-[11px] font-semibold text-muted-foreground">
                    {translate("system:publicKeyFingerprintSha256")}
                  </Label>
                  <code className="min-w-0 break-all font-mono text-xs text-emerald-700 dark:text-emerald-400">
                    {sshKey.fingerprint}
                  </code>
                </div>
              )}
              <p className="text-xs leading-5 text-muted-foreground">
                {translate("system:addThisPublicKeyToYour")}{" "}
                <a href="https://github.com/settings/keys" target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">GitHub</a>{" "}
                {translate("system:or")}{" "}
                <a href="https://gitlab.com/-/profile/keys" target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">GitLab</a>{" "}
                {translate("system:account")}
              </p>
            </div>

            <div className="space-y-2 border-t border-border pt-4">
              <Label className="text-xs font-semibold text-foreground">
                {translate("system:testSshConnection")}
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  placeholder="git@github.com:username/repo.git"
                  value={testRepoUrl}
                  onChange={event => setTestRepoUrl(event.target.value)}
                  className="cyber-input min-w-0 flex-1 font-mono text-xs"
                />
                <Button
                  onClick={handleTestSSHKey}
                  disabled={testingKey}
                  type="button"
                  className="cyber-btn-outline h-10 w-full whitespace-nowrap sm:w-auto"
                >
                  {testingKey ? (
                    <>
                      <span className="loading-spinner mr-2 size-4" />
                      {translate("system:testing")}
                    </>
                  ) : (
                    <>
                      <Terminal className="mr-2 size-4" />
                      {translate("system:testConnection")}
                    </>
                  )}
                </Button>
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
              {isAdmin && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={handleClearKnownHosts}
                  disabled={clearingKnownHosts}
                  className="cyber-btn-outline h-9 w-full sm:w-auto"
                >
                  {clearingKnownHosts ? (
                    <>
                      <span className="loading-spinner mr-2 size-4" />
                      {translate("system:clearing")}
                    </>
                  ) : (
                    <>
                      <ServerCrash className="mr-2 size-4" />
                      {translate("system:clearKnownHosts")}
                    </>
                  )}
                </Button>
              )}
              <Button
                variant="destructive"
                type="button"
                onClick={() => setShowDeleteKeyDialog(true)}
                className="h-9 w-full border border-rose-500/30 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300 sm:w-auto"
              >
                <Trash2 className="mr-2 size-4" />
                {translate("system:deleteKey")}
              </Button>
            </div>
          </div>
        )}
      </section>

      <AlertDialog open={showDeleteKeyDialog} onOpenChange={setShowDeleteKeyDialog}>
        <AlertDialogContent className="cyber-card border-rose-500/30 cyber-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-bold uppercase text-foreground flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-rose-400" />
              {translate("system:deleteSshKey")}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              {translate("system:deletingTheKeyRemovesSshAccessToGitRepositories")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cyber-btn-outline" disabled={deletingKey}>
              {translate("common:cancel")}
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteSSHKey} disabled={deletingKey}
              className="bg-rose-500/20 hover:bg-rose-500/30 text-rose-400 border border-rose-500/30">
              {deletingKey ? (
                <>
                  <div className="loading-spinner w-4 h-4 mr-2" />
                  {translate("system:deleting")}
                </>
              ) : translate("common:confirmDeletion")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </fieldset>
  );
}
