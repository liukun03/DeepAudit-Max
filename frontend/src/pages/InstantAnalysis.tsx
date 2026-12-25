/**
 * Instant Analysis Workbench
 * Desktop console with a full-height code editor and bounded analysis queue.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { isAxiosError } from "axios";
import {
  Code,
  Loader2,
  MessageSquare,
  Settings2,
  Terminal,
  Upload,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import InstantExportDialog from "@/components/reports/InstantExportDialog";
import AnalysisHistoryPanel from "@/pages/instant-analysis/AnalysisHistoryPanel";
import { DeleteAnalysisDialog } from "@/pages/instant-analysis/DeleteAnalysisDialog";
import InstantReportDialog from "@/pages/instant-analysis/InstantReportDialog";
import {
  canDeleteAnalysisStatus,
  isActiveAnalysisStatus,
} from "@/pages/instant-analysis/analysisStatus";
import { CodeAnalysisEngine } from "@/features/analysis/services";
import { api } from "@/shared/config/database";
import { useAuth } from "@/shared/context/AuthContext";
import { getPromptTemplates, type PromptTemplate } from "@/shared/api/prompts";
import type { LLMConfigProfile } from "@/shared/api/llmConfig";
import type {
  CodeAnalysisResult,
  InstantAnalysis as InstantAnalysisType,
} from "@/shared/types";

const HISTORY_PAGE_SIZE = 10;

function sortHistoryRecords(records: InstantAnalysisType[]) {
  return [...records]
    .sort((left, right) => {
      const leftTime = Date.parse(left.created_at);
      const rightTime = Date.parse(right.created_at);
      const timeDifference =
        (Number.isNaN(rightTime) ? 0 : rightTime) - (Number.isNaN(leftTime) ? 0 : leftTime);
      return timeDifference || right.id.localeCompare(left.id);
    });
}

export default function InstantAnalysis() {
  const { t: translate } = useTranslation();
  const { user, isAdmin } = useAuth();

  const [code, setCode] = useState("");
  const [language, setLanguage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [promptTemplates, setPromptTemplates] = useState<PromptTemplate[]>([]);
  const [selectedPromptTemplateId, setSelectedPromptTemplateId] = useState("");
  const [llmConfigs, setLLMConfigs] = useState<LLMConfigProfile[]>([]);
  const [selectedLLMConfigId, setSelectedLLMConfigId] = useState("");

  const [historyRecords, setHistoryRecords] = useState<InstantAnalysisType[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyAnalyzingCount, setHistoryAnalyzingCount] = useState(0);
  const [historyQueuedCount, setHistoryQueuedCount] = useState(0);
  const [historyNonDeletableCount, setHistoryNonDeletableCount] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyScope, setHistoryScope] = useState<"mine" | "all">(isAdmin ? "all" : "mine");
  const [pendingActions, setPendingActions] = useState<
    Record<string, "cancel" | "delete" | undefined>
  >({});
  const [deleteTarget, setDeleteTarget] = useState<InstantAnalysisType | null>(null);
  const [clearingHistory, setClearingHistory] = useState(false);
  const historyRequestId = useRef(0);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportRecord, setReportRecord] = useState<InstantAnalysisType | null>(null);
  const [reportResult, setReportResult] = useState<CodeAnalysisResult | null>(null);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  const supportedLanguages = useMemo(() => CodeAnalysisEngine.getSupportedLanguages(), []);

  const exampleCodes = useMemo<Record<string, string>>(
    () => ({
      javascript: `// Sample JavaScript with multiple issues
var userName = "admin";
var password = "123456"; // Hardcoded password

function validateUser(input) {
    if (input == userName) { // Loose equality comparison
        console.log("User validated"); // Console output in production
        return true;
    }
    return false;
}

// Performance: repeated length checks
function processItems(items) {
    for (var i = 0; i < items.length; i++) {
        for (var j = 0; j < items.length; j++) {
            console.log(items[i] + items[j]);
        }
    }
}

// Security: dynamic evaluation
function executeCode(userInput) {
    eval(userInput); // Unsafe eval
}`,
      python: `# Sample Python with multiple issues
import *  # Wildcard import

password = "secret123"  # Hardcoded password

def process_data(data):
    try:
        result = []
        for item in data:
            print(item)  # Print instead of logging
            result.append(item * 2)
        return result
    except:  # Bare except clause
        pass`,
      java: `// Sample Java with multiple issues
public class Example {
    private String password = "admin123"; // Hardcoded password

    public void processData() {
        System.out.println("Processing..."); // Console output

        try {
            String data = getData();
        } catch (Exception e) {
            // Empty exception handler
        }
    }
}`,
    }),
    [],
  );

  useEffect(() => {
    let active = true;
    getPromptTemplates({ is_active: true })
      .then(response => {
        if (!active) return;
        setPromptTemplates(response.items);
        const defaultTemplate = response.items.find(template => template.is_default);
        const preferred = defaultTemplate ?? response.items[0];
        if (preferred) setSelectedPromptTemplateId(preferred.id);
      })
      .catch(error => {
        console.error("Could not load prompt templates:", error);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const request = api.getLLMConfigs?.({ enabled_only: true });
    Promise.resolve(request ?? [])
      .then(items => {
        if (!active) return;
        setLLMConfigs(items);
        const preferred = items.find(item => item.isDefault) ?? items[0];
        setSelectedLLMConfigId(previous =>
          previous && items.some(item => item.id === previous) ? previous : preferred?.id || "",
        );
      })
      .catch(() => {
        if (active) setLLMConfigs([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setHistoryScope(isAdmin ? "all" : "mine");
  }, [isAdmin]);

  const loadHistory = useCallback(
    async (
      scope: "mine" | "all",
      page: number,
      options: { silent?: boolean } = {},
    ) => {
      const requestId = ++historyRequestId.current;
      if (!options.silent) setLoadingHistory(true);

      try {
        const result = await api.getInstantAnalysisHistoryPage({
          scope,
          skip: (page - 1) * HISTORY_PAGE_SIZE,
          limit: HISTORY_PAGE_SIZE,
        });
        if (requestId !== historyRequestId.current) return;
        const totalPages = Math.max(1, Math.ceil(result.total / HISTORY_PAGE_SIZE));
        setHistoryTotal(result.total);
        setHistoryAnalyzingCount(result.analyzingCount);
        setHistoryQueuedCount(result.queuedCount);
        setHistoryNonDeletableCount(result.nonDeletableCount);
        setHistoryRecords(sortHistoryRecords(result.items));
        setHistoryError(null);
        if (page > totalPages) setHistoryPage(totalPages);
      } catch (error) {
        if (requestId !== historyRequestId.current) return;
        console.error("Failed to load instant analysis history:", error);
        if (!options.silent) {
          setHistoryError(translate("audit:historyLoadFailed"));
          toast.error(translate("audit:historyLoadFailed"));
        }
      } finally {
        if (requestId === historyRequestId.current && !options.silent) {
          setLoadingHistory(false);
        }
      }
    },
    [translate],
  );

  useEffect(() => {
    void loadHistory(historyScope, historyPage);
  }, [historyScope, historyPage, loadHistory]);

  const hasActiveRecords = historyAnalyzingCount > 0 || historyQueuedCount > 0;

  useEffect(() => {
    if (!hasActiveRecords) return;
    const timer = window.setInterval(() => {
      void loadHistory(historyScope, historyPage, { silent: true });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveRecords, historyScope, historyPage, loadHistory]);

  const changeHistoryScope = (scope: "mine" | "all") => {
    if (scope === historyScope) return;
    historyRequestId.current++;
    setHistoryError(null);
    setHistoryRecords([]);
    setHistoryTotal(0);
    setHistoryAnalyzingCount(0);
    setHistoryQueuedCount(0);
    setHistoryNonDeletableCount(0);
    setHistoryPage(1);
    setHistoryScope(scope);
  };

  const setPendingAction = (recordId: string, action?: "cancel" | "delete") => {
    setPendingActions(previous => {
      const next = { ...previous };
      if (action) next[recordId] = action;
      else delete next[recordId];
      return next;
    });
  };

  const handleAnalyze = async () => {
    if (isSubmitting) return;
    if (!code.trim()) {
      toast.error(translate("audit:enterTheCodeToAnalyze"));
      return;
    }
    if (!language) {
      toast.error(translate("audit:selectAProgrammingLanguage"));
      return;
    }

    setIsSubmitting(true);
    try {
      const record = await CodeAnalysisEngine.createAnalysis(
        code,
        language,
        selectedPromptTemplateId || undefined,
        selectedLLMConfigId || undefined,
      );
      setHistoryError(null);
      if (historyPage === 1) {
        const optimisticRecord = { ...record, sequence: 1 };
        setHistoryRecords(previous =>
          sortHistoryRecords([
            optimisticRecord,
            ...previous.filter(item => item.id !== optimisticRecord.id),
          ])
            .slice(0, HISTORY_PAGE_SIZE)
            .map((item, index) => ({ ...item, sequence: index + 1 })),
        );
        setHistoryTotal(previous => previous + 1);
        setHistoryQueuedCount(previous => previous + 1);
        void loadHistory(historyScope, 1, { silent: true });
      } else {
        setHistoryPage(1);
      }
      toast.success(translate("audit:submittedToQueue"));
    } catch (error) {
      console.error("Could not submit instant analysis:", error);
      toast.error(
        error instanceof Error
          ? error.message
          : translate("audit:analysisFailedTryAgainLater"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = loadEvent => {
      setCode((loadEvent.target?.result as string) || "");

      const extension = file.name.split(".").pop()?.toLowerCase();
      const languageMap: Record<string, string> = {
        js: "javascript",
        jsx: "javascript",
        ts: "typescript",
        tsx: "typescript",
        py: "python",
        java: "java",
        go: "go",
        rs: "rust",
        cpp: "cpp",
        c: "cpp",
        cs: "csharp",
        php: "php",
        rb: "ruby",
        swift: "swift",
        kt: "kotlin",
      };

      if (extension && languageMap[extension]) {
        setLanguage(languageMap[extension]);
      }
      toast.success(translate("audit:fileUploaded"));
    };
    reader.readAsText(file);
    event.target.value = "";
  };

  const loadExampleCode = (sampleLanguage: string) => {
    const example = exampleCodes[sampleLanguage];
    if (!example) return;
    setCode(example);
    setLanguage(sampleLanguage);
    toast.success(translate("audit:loadedSample", { lang: sampleLanguage }));
  };

  const handleCancel = async (record: InstantAnalysisType) => {
    if (record.user_id !== user?.id) {
      toast.error(translate("common:permissionDenied"));
      return;
    }
    if (!isActiveAnalysisStatus(record.status)) return;

    setPendingAction(record.id, "cancel");
    try {
      const updated = await api.cancelInstantAnalysis(record.id);
      setHistoryRecords(previous =>
        previous.map(item =>
          item.id === record.id
            ? {
                ...item,
                status: updated.status,
                error_message: updated.error_message,
                completed_at: updated.completed_at,
              }
            : item,
        ),
      );
      if (record.status === "analyzing") {
        setHistoryAnalyzingCount(previous => Math.max(0, previous - 1));
      } else if (record.status === "queued") {
        setHistoryQueuedCount(previous => Math.max(0, previous - 1));
      }
      void loadHistory(historyScope, historyPage, { silent: true });
      toast.success(translate("audit:analysisStopped"));
    } catch (error) {
      console.error("Could not stop instant analysis:", error);
      toast.error(translate("audit:couldNotStopAnalysis"));
    } finally {
      setPendingAction(record.id);
    }
  };

  const handleDeleteRequest = (record: InstantAnalysisType) => {
    if (record.user_id !== user?.id) {
      toast.error(translate("common:permissionDenied"));
      return;
    }
    if (!canDeleteAnalysisStatus(record.status)) {
      toast.error(
        translate(
          isActiveAnalysisStatus(record.status)
            ? "audit:deleteAnalyzingAnalysisBlocked"
            : "audit:deleteAnalysisStatusBlocked",
        ),
      );
      return;
    }
    setDeleteTarget(record);
  };

  const confirmDelete = async () => {
    const record = deleteTarget;
    if (!record) return;
    if (!canDeleteAnalysisStatus(record.status)) {
      toast.error(
        translate(
          isActiveAnalysisStatus(record.status)
            ? "audit:deleteAnalyzingAnalysisBlocked"
            : "audit:deleteAnalysisStatusBlocked",
        ),
      );
      setDeleteTarget(null);
      return;
    }
    if (record.user_id !== user?.id) {
      toast.error(translate("common:permissionDenied"));
      setDeleteTarget(null);
      return;
    }

    setPendingAction(record.id, "delete");
    try {
      await api.deleteInstantAnalysis(record.id);
      const wasLastRecordOnPage = historyRecords.length === 1;
      setHistoryRecords(previous => previous.filter(item => item.id !== record.id));
      setHistoryTotal(previous => Math.max(0, previous - 1));
      if (record.status === "queued") {
        setHistoryQueuedCount(previous => Math.max(0, previous - 1));
      }
      if (wasLastRecordOnPage && historyPage > 1) {
        setHistoryPage(historyPage - 1);
      } else {
        void loadHistory(historyScope, historyPage, { silent: true });
      }
      if (reportRecord?.id === record.id) {
        setReportOpen(false);
        setExportDialogOpen(false);
        setReportRecord(null);
        setReportResult(null);
      }
      toast.success(translate("common:deleted"));
    } catch (error) {
      console.error("Could not delete instant analysis:", error);
      toast.error(
        translate(
          isAxiosError(error) && error.response?.status === 409
            ? "audit:deleteAnalysisStatusBlocked"
            : "common:couldNotDelete",
        ),
      );
    } finally {
      setPendingAction(record.id);
      setDeleteTarget(null);
    }
  };

  const handleClearHistory = async () => {
    if (hasActiveRecords || historyNonDeletableCount > 0) {
      toast.error(translate("audit:clearHistoryBlockedByStatus"));
      return;
    }
    if (!window.confirm(translate("audit:permanentlyClearAllAnalysisHistory"))) return;

    setClearingHistory(true);
    try {
      await api.deleteAllInstantAnalyses();
      historyRequestId.current++;
      setHistoryRecords([]);
      setHistoryTotal(0);
      setHistoryAnalyzingCount(0);
      setHistoryQueuedCount(0);
      setHistoryNonDeletableCount(0);
      setHistoryPage(1);
      setReportOpen(false);
      setExportDialogOpen(false);
      setReportRecord(null);
      setReportResult(null);
      toast.success(translate("audit:analysisHistoryCleared"));
    } catch (error) {
      console.error("Could not clear instant analysis history:", error);
      toast.error(
        translate(
          isAxiosError(error) && error.response?.status === 409
            ? "audit:clearHistoryBlockedByStatus"
            : "audit:couldNotClearHistory",
        ),
      );
    } finally {
      setClearingHistory(false);
    }
  };

  const handleViewReport = (record: InstantAnalysisType) => {
    try {
      const parsed = JSON.parse(record.analysis_result) as CodeAnalysisResult;
      if (!parsed || !Array.isArray(parsed.issues)) {
        throw new Error("Invalid analysis result");
      }
      setReportRecord(record);
      setReportResult(parsed);
      setExportDialogOpen(false);
      setReportOpen(true);
    } catch (error) {
      console.error("Could not parse instant analysis report:", error);
      toast.error(translate("audit:couldNotReadAnalysisHistory"));
    }
  };

  return (
    <div className="relative h-screen overflow-hidden p-5 font-mono cyber-bg-elevated">
      <div className="cyber-grid-subtle pointer-events-none absolute inset-0" />

      <div className="relative z-10 mx-auto flex h-full w-full max-w-[1800px] flex-col gap-4">
        <header className="flex shrink-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
            <Zap className="h-4 w-4" />
          </span>
          <h1 className="text-2xl font-bold uppercase text-foreground">
            {translate("common:instantAnalysis")}
          </h1>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,0.95fr)_minmax(340px,1.05fr)] gap-4">
          <section
            className="cyber-card flex min-h-0 min-w-0 flex-col p-0"
            aria-labelledby="instant-code-analysis-title"
          >
            <div className="cyber-card-header shrink-0">
              <Terminal className="h-4 w-4 shrink-0 text-primary" />
              <h2
                id="instant-code-analysis-title"
                className="text-base font-bold uppercase text-foreground"
              >
                {translate("audit:codeAnalysis")}
              </h2>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
              <div className="grid shrink-0 grid-cols-3 gap-2.5">
                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor="instant-analysis-language"
                    className="block text-[10px] font-bold uppercase text-muted-foreground"
                  >
                    {translate("common:programmingLanguage")}
                  </label>
                  <Select value={language} onValueChange={setLanguage}>
                    <SelectTrigger id="instant-analysis-language" className="cyber-input h-9 w-full">
                      <SelectValue placeholder={translate("audit:selectLanguage")} />
                    </SelectTrigger>
                    <SelectContent className="cyber-dialog border-border">
                      {supportedLanguages.map(lang => (
                        <SelectItem key={lang} value={lang}>
                          {lang.charAt(0).toUpperCase() + lang.slice(1)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-0 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="instant-analysis-prompt"
                      className="block truncate text-[10px] font-bold uppercase text-muted-foreground"
                    >
                      {translate("common:promptTemplate")}
                    </label>
                    <Link
                      to="/prompts?returnTo=instant-analysis"
                      className="inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 text-[10px] font-bold text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                    >
                      <Settings2 className="h-3 w-3" />
                      {translate("common:managePromptTemplates")}
                    </Link>
                  </div>
                  <Select
                    value={selectedPromptTemplateId}
                    onValueChange={setSelectedPromptTemplateId}
                  >
                    <SelectTrigger id="instant-analysis-prompt" className="cyber-input h-9 w-full">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 text-violet-700 dark:text-violet-400" />
                        <SelectValue placeholder={translate("audit:selectPromptTemplate")} />
                      </div>
                    </SelectTrigger>
                    <SelectContent className="cyber-dialog border-border">
                      {promptTemplates.map(template => (
                        <SelectItem key={template.id} value={template.id}>
                          {template.name} {template.is_default && translate("audit:default")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor="instant-analysis-model"
                    className="block text-[10px] font-bold uppercase text-muted-foreground"
                  >
                    {translate("system:selectModelConfig")}
                  </label>
                  <Select
                    value={selectedLLMConfigId}
                    onValueChange={setSelectedLLMConfigId}
                    disabled={llmConfigs.length === 0}
                  >
                    <SelectTrigger
                      id="instant-analysis-model"
                      aria-label={translate("system:selectModelConfig")}
                      className="cyber-input h-9 w-full"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Zap className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                        <SelectValue
                          placeholder={translate(
                            llmConfigs.length
                              ? "system:selectModelConfig"
                              : "system:noEnabledModelConfigs",
                          )}
                        />
                      </div>
                    </SelectTrigger>
                    <SelectContent className="cyber-dialog border-border">
                      {llmConfigs.map(config => (
                        <SelectItem key={config.id} value={config.id}>
                          {config.name}
                          {config.isPublic && !config.isOwner
                            ? ` · ${translate("system:publicConfig")}`
                            : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-card">
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/45 px-3 py-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-muted-foreground">
                    <Code className="h-3.5 w-3.5" />
                    {translate("common:uiEditor")}
                  </div>
                  <div className="ml-auto flex items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      {translate("audit:samples")}
                    </span>
                    {["javascript", "python", "java"].map(sampleLanguage => (
                      <Button
                        key={sampleLanguage}
                        variant="outline"
                        size="sm"
                        onClick={() => loadExampleCode(sampleLanguage)}
                        className="cyber-btn-ghost h-7 px-2 text-[10px]"
                      >
                        {sampleLanguage.charAt(0).toUpperCase() + sampleLanguage.slice(1)}
                      </Button>
                    ))}
                  </div>
                  <div className="h-4 w-px bg-border" />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="cyber-btn-outline h-7 px-2.5 text-[10px]"
                  >
                    <Upload className="mr-1 h-3 w-3" />
                    {translate("audit:uploadFile")}
                  </Button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".js,.jsx,.ts,.tsx,.py,.java,.go,.rs,.cpp,.c,.cc,.h,.hh,.cs,.php,.rb,.swift,.kt"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </div>

                <Textarea
                  aria-label={translate("common:uiEditor")}
                  placeholder={translate("audit:pasteCodeOrUploadAFile")}
                  value={code}
                  onChange={event => setCode(event.target.value)}
                  spellCheck={false}
                  className="h-full min-h-[220px] flex-1 resize-none overflow-y-auto [field-sizing:fixed] rounded-none border-0 bg-transparent p-3 text-sm text-slate-900 placeholder:text-muted-foreground focus:border-transparent focus:shadow-none focus:ring-0 dark:text-emerald-400"
                />
              </div>

              <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border pt-3">
                <p className="min-w-0 truncate text-[11px] text-muted-foreground">
                  {translate("audit:editorSize", {
                    characters: code.length,
                    lines: code.split("\n").length,
                  })}
                </p>
                <Button
                  onClick={handleAnalyze}
                  disabled={!code.trim() || !language || isSubmitting}
                  className="cyber-btn-primary h-10 min-w-[150px] shrink-0 px-5"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {translate("audit:submittingAnalysis")}
                    </>
                  ) : (
                    <>
                      <Zap className="mr-2 h-4 w-4" />
                      {translate("audit:startAnalysis")}
                    </>
                  )}
                </Button>
              </div>
            </div>
          </section>

          <AnalysisHistoryPanel
            records={historyRecords}
            total={historyTotal}
            page={historyPage}
            pageSize={HISTORY_PAGE_SIZE}
            analyzingCount={historyAnalyzingCount}
            queuedCount={historyQueuedCount}
            nonDeletableCount={historyNonDeletableCount}
            loading={loadingHistory || clearingHistory}
            error={historyError}
            scope={historyScope}
            isAdmin={isAdmin}
            currentUserId={user?.id ?? null}
            pendingActions={pendingActions}
            onScopeChange={changeHistoryScope}
            onPageChange={setHistoryPage}
            onRefresh={() => void loadHistory(historyScope, historyPage)}
            onClear={() => void handleClearHistory()}
            onCancel={record => void handleCancel(record)}
            onDelete={handleDeleteRequest}
            onViewReport={handleViewReport}
          />
        </div>
      </div>

      <DeleteAnalysisDialog
        open={Boolean(deleteTarget)}
        record={deleteTarget}
        deleting={Boolean(deleteTarget && pendingActions[deleteTarget.id] === "delete")}
        onOpenChange={open => {
          if (!open) setDeleteTarget(null);
        }}
        onConfirm={() => void confirmDelete()}
      />

      <InstantReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        record={reportRecord}
        result={reportResult}
        onExport={() => setExportDialogOpen(true)}
      />

      {reportRecord && reportResult && (
        <InstantExportDialog
          open={exportDialogOpen}
          onOpenChange={setExportDialogOpen}
          analysisId={reportRecord.id}
          analysisResult={reportResult}
          language={reportRecord.language}
          analysisTime={reportRecord.analysis_time}
        />
      )}
    </div>
  );
}
