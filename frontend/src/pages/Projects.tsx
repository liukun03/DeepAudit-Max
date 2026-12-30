/**
 * Projects Page
 * Cyberpunk Terminal Aesthetic
 */

import { uiLocale } from "@/i18n";
import { useTranslation } from "react-i18next";
import { sanitizeLogData } from "@/shared/utils/logRedaction";
import { extractApiErrorMessage } from "@/shared/utils/apiError";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { useLocalStorage } from "@/shared/hooks/useLocalStorage";
import { useState, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import {
  Plus,
  Search,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Calendar,
  Users,
  Code,
  Shield,
  Upload,
  FileText,
  AlertCircle,
  AlertTriangle,
  Trash2,
  Edit,
  CheckCircle,
  Terminal,
  Github,
  Folder,
  ArrowUpRight,
  Key,
  LayoutGrid,
  List,
  ListChecks,
  Gauge
} from "lucide-react";
import { api } from "@/shared/config/database";
import { validateZipFile } from "@/shared/utils/zipValidation";
import { useAuth } from "@/shared/context/AuthContext";
import { getProjectCapabilities, getProjectRole, projectRoleLabels } from "@/shared/utils/permissions";
import type { Project, ProjectScope, CreateProjectForm } from "@/shared/types";
import { uploadZipFile, getZipFileInfo, type ZipFileMeta } from "@/shared/utils/zipStorage";
import { defaultRepositoryPlatform, isRepositoryProject, isZipProject, PROJECT_NAME_MAX_LENGTH, repositoryUrlPlaceholder, withRepositoryUrl } from "@/shared/utils/projectUtils";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import CreateTaskDialog from "@/components/audit/CreateTaskDialog";
import { SUPPORTED_LANGUAGES, REPOSITORY_PLATFORMS } from "@/shared/constants";

const PAGE_SIZE = 24;

function parseProjectLanguages(value?: string): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export default function Projects() {
  const { t: translate } = useTranslation();
  const repositoryUrlHint = (platform: CreateProjectForm["repository_type"]) => {
    if (platform === "gitblit") return translate("projects:gitblitRepositoryUrlHint");
    if (platform === "other") return translate("projects:forSshKeyAuthenticationUseAnSshUrlStarting");
    return translate("projects:forTokenAuthenticationUseAnHttpsUrl");
  };
  const ensureProjectNameLength = (name: string, inputId: string) => {
    if (name.trim().length <= PROJECT_NAME_MAX_LENGTH) return true;
    toast.error(translate("projects:projectNameTooLong", { max: PROJECT_NAME_MAX_LENGTH }));
    document.getElementById(inputId)?.focus({ preventScroll: true });
    return false;
  };
  const { user, isAdmin } = useAuth();
  const [scope, setScope] = useState<ProjectScope>("all");
  const [projects, setProjects] = useState<Project[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [listStatus, setListStatus] = useState<"loading" | "ready" | "error">("loading");
  const [listVersion, setListVersion] = useState(0);
  const [searchTerm, setSearchTerm] = useState("");
  const [sourceType, setSourceType] = useState("all");
  const [storedProjectView, setStoredProjectView] = useLocalStorage<"grid" | "list">("deepaudit_projects_view", "grid");
  const viewMode = storedProjectView === "list" ? "list" : "grid";
  const trimmedSearch = searchTerm.trim();
  const search = useDebounce(trimmedSearch, 275);
  const hasFilters = Boolean(search || sourceType !== "all");
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const ready = listStatus === "ready";
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [createTab, setCreateTab] = useState<"repository" | "upload">("repository");
  const [showCreateTaskDialog, setShowCreateTaskDialog] = useState(false);
  const [selectedProjectForTask, setSelectedProjectForTask] = useState<string>("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [projectToEdit, setProjectToEdit] = useState<Project | null>(null);
  const editCaps = getProjectCapabilities(projectToEdit, user);
  const [focusEditDescription, setFocusEditDescription] = useState(false);
  const editDescriptionRef = useRef<HTMLTextAreaElement>(null);
  const [editForm, setEditForm] = useState<CreateProjectForm>({
    name: "",
    description: "",
    source_type: "repository",
    repository_url: "",
    repository_type: "github",
    default_branch: "main",
    programming_languages: []
  });
  const [createForm, setCreateForm] = useState<CreateProjectForm>({
    name: "",
    description: "",
    source_type: "repository",
    repository_url: "",
    default_branch: "main",
    programming_languages: []
  });
  const createPlatform = createForm.repository_type ?? defaultRepositoryPlatform(createForm.repository_url);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  // 编辑对话框中的ZIP文件状态
  const [editZipInfo, setEditZipInfo] = useState<ZipFileMeta | null>(null);
  const [editZipFile, setEditZipFile] = useState<File | null>(null);
  const [loadingEditZipInfo, setLoadingEditZipInfo] = useState(false);
  const editZipInputRef = useRef<HTMLInputElement>(null);

  // 将小写语言名转换为显示格式
  const formatLanguageName = (lang: string): string => {
    const nameMap: Record<string, string> = {
      'javascript': 'JavaScript',
      'typescript': 'TypeScript',
      'python': 'Python',
      'java': 'Java',
      'go': 'Go',
      'rust': 'Rust',
      'cpp': 'C++',
      'csharp': 'C#',
      'php': 'PHP',
      'ruby': 'Ruby',
      'swift': 'Swift',
      'kotlin': 'Kotlin'
    };
    return nameMap[lang] || lang.charAt(0).toUpperCase() + lang.slice(1);
  };

  const supportedLanguages = SUPPORTED_LANGUAGES.map(formatLanguageName);

  useEffect(() => {
    setListStatus("loading");
    if (search !== trimmedSearch) return;

    let ignore = false;
    api.getProjectsPage({
      skip: (page - 1) * PAGE_SIZE,
      limit: PAGE_SIZE,
      ...(isAdmin && { scope }),
      search: search || undefined,
      source_type: sourceType === "all" ? undefined : sourceType,
    }).then(({ items, total }) => {
      if (ignore) return;
      const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setProjects(items);
      setTotal(total);
      setListStatus("ready");
    }).catch(error => {
      if (ignore) return;
      console.error('Failed to load projects:', sanitizeLogData(error));
      setListStatus("error");
    });
    return () => { ignore = true; };
  }, [page, trimmedSearch, search, sourceType, listVersion, isAdmin, scope]);

  const refreshProjects = () => setListVersion(version => version + 1);

  const handleCreateDialogOpenChange = (open: boolean) => {
    if (open) setCreateTab("repository");
    setShowCreateDialog(open);
  };

  const handleCreateProject = async () => {
    const projectName = createForm.name.trim();
    if (!projectName) {
      toast.error(translate("projects:projectNamePrompt"));
      return;
    }
    if (!ensureProjectNameLength(projectName, "name")) return;

    const repositoryUrl = createForm.repository_url?.trim() || "";
    if (!repositoryUrl) {
      toast.error(translate("projects:enterARepositoryUrl"));
      document.getElementById("repository_url")?.focus({ preventScroll: true });
      return;
    }

    try {
      await api.createProject({
        ...createForm,
        name: projectName,
        repository_url: repositoryUrl,
        repository_type: createPlatform,
      } as any);

      import('@/shared/utils/logger').then(({ logger }) => {
        logger.logUserAction('Create project', {
          projectName: createForm.name,
          repositoryType: createPlatform,
          languages: createForm.programming_languages,
        });
      });

      toast.success(translate("projects:projectCreated"));
      setShowCreateDialog(false);
      resetCreateForm();
      setPage(1);
      refreshProjects();
    } catch (error) {
      import('@/shared/utils/errorHandler').then(({ handleError }) => {
        handleError(error, translate("projects:couldNotCreateProject"));
      });
    }
  };

  const resetCreateForm = () => {
    setCreateForm({
      name: "",
      description: "",
      source_type: "repository",
      repository_url: "",
      default_branch: "main",
      programming_languages: []
    });
    setSelectedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const validation = validateZipFile(file);
    if (!validation.valid) {
      toast.error(validation.error);
      return;
    }

    setSelectedFile(file);
    event.target.value = '';
  };

  const handleUploadAndCreate = async () => {
    if (!selectedFile) {
      toast.error(translate("projects:selectAZipFileFirst"));
      return;
    }

    const projectName = createForm.name.trim();
    if (!projectName) {
      toast.error(translate("projects:enterAProjectNameFirst"));
      document.getElementById("upload-name")?.focus({ preventScroll: true });
      return;
    }
    if (!ensureProjectNameLength(projectName, "upload-name")) return;

    try {
      setUploading(true);
      setUploadProgress(0);

      const progressInterval = setInterval(() => {
        setUploadProgress(prev => {
          if (prev >= 100) {
            clearInterval(progressInterval);
            return 100;
          }
          return prev + 20;
        });
      }, 100);

      const project = await api.createProject({
        ...createForm,
        name: projectName,
        source_type: "zip",
        repository_type: "other",
        repository_url: undefined
      } as any);

      try {
        await uploadZipFile(project.id, selectedFile);
      } catch (error) {
        console.error('Could not save ZIP file:', sanitizeLogData(error));
      }

      clearInterval(progressInterval);
      setUploadProgress(100);

      import('@/shared/utils/logger').then(({ logger }) => {
        logger.logUserAction('Create project from ZIP', {
          projectName: project.name,
          fileName: selectedFile.name,
          fileSize: selectedFile.size,
        });
      });

      setShowCreateDialog(false);
      resetCreateForm();
      setPage(1);
      refreshProjects();

      toast.success(translate("projects:namedProjectCreated", { name: project.name }), {
        description: translate("projects:zipSavedTheProjectIsReadyToAudit"),
        duration: 4000
      });

    } catch (error: unknown) {
      import('@/shared/utils/errorHandler').then(({ handleError }) => {
        handleError(error, translate("projects:couldNotUploadZip"));
      });
      const errorMessage = extractApiErrorMessage(error, translate("common:unknownError"));
      toast.error(translate("projects:uploadFailed", { errorMessage }));
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const getRepositoryIcon = (type?: string) => {
    switch (type) {
      case 'github': return <Github className="w-5 h-5" />;
      case 'gitlab': return <GitBranch className="w-5 h-5 text-orange-500" />;
      case 'gitea': return <GitBranch className="w-5 h-5 text-green-600" />;
      case 'bitbucket': return <GitBranch className="w-5 h-5 text-blue-600" />;
      case 'gitblit': return <GitBranch className="w-5 h-5 text-sky-600" />;
      case 'other': return <Key className="w-5 h-5 text-cyan-500" />;
      default: return <Folder className="w-5 h-5 text-muted-foreground" />;
    }
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString(uiLocale());
  };

  const handleCreateTask = (projectId: string) => {
    setSelectedProjectForTask(projectId);
    setShowCreateTaskDialog(true);
  };

  const handleEditClick = async (project: Project, options?: { focusDescription?: boolean }) => {
    setProjectToEdit(project);
    setFocusEditDescription(Boolean(options?.focusDescription));
    setEditForm({
      name: project.name,
      description: project.description || "",
      source_type: project.source_type || "repository",
      repository_url: project.repository_url || "",
      repository_type: project.repository_type || "github",
      default_branch: project.default_branch || "main",
      programming_languages: project.programming_languages ? JSON.parse(project.programming_languages) : []
    });
    setEditZipFile(null);
    setEditZipInfo(null);
    setShowEditDialog(true);

    if (project.source_type === 'zip') {
      setLoadingEditZipInfo(true);
      try {
        const zipInfo = await getZipFileInfo(project.id);
        setEditZipInfo(zipInfo);
      } catch (error) {
        console.error('Could not load ZIP details:', sanitizeLogData(error));
      } finally {
        setLoadingEditZipInfo(false);
      }
    }
  };

  const handleSaveEdit = async () => {
    if (!projectToEdit || !editCaps.can_edit) return;

    const projectName = editForm.name.trim();
    if (!projectName) {
      toast.error(translate("projects:enterAProjectName"));
      return;
    }
    if (!ensureProjectNameLength(projectName, "edit-name")) return;

    try {
      await api.updateProject(projectToEdit.id, { ...editForm, name: projectName });

      if (editCaps.can_manage_source && editZipFile && editForm.source_type === 'zip') {
        const result = await uploadZipFile(projectToEdit.id, editZipFile);
        if (result.success) {
          toast.success(translate("projects:zipUpdated", { original_filename: result.original_filename }));
        } else {
          toast.error(translate("projects:zipUploadFailed", { message: result.message }));
        }
      }

      toast.success(translate("projects:projectUpdated", { name: projectName }));
      setShowEditDialog(false);
      setProjectToEdit(null);
      setEditZipFile(null);
      setEditZipInfo(null);
      refreshProjects();
    } catch (error) {
      console.error('Failed to update project:', sanitizeLogData(error));
      toast.error(translate("projects:couldNotUpdateProject"));
    }
  };

  const handleToggleLanguage = (lang: string) => {
    const currentLanguages = editForm.programming_languages || [];
    const newLanguages = currentLanguages.includes(lang)
      ? currentLanguages.filter(l => l !== lang)
      : [...currentLanguages, lang];

    setEditForm({ ...editForm, programming_languages: newLanguages });
  };

  const handleDeleteClick = (project: Project) => {
    setProjectToDelete(project);
    setShowDeleteDialog(true);
  };

  const handleConfirmDelete = async () => {
    if (!projectToDelete) return;

    try {
      await api.deleteProject(projectToDelete.id);

      import('@/shared/utils/logger').then(({ logger }) => {
        logger.logUserAction('Delete project', {
          projectId: projectToDelete.id,
          projectName: projectToDelete.name,
        });
      });

      toast.success(translate("projects:projectMovedToTheRecycleBin", { name: projectToDelete.name }), {
        description: translate("projects:restoreThisProjectFromTheRecycleBin"),
        duration: 4000
      });
      setShowDeleteDialog(false);
      setProjectToDelete(null);
      refreshProjects();
    } catch (error) {
      import('@/shared/utils/errorHandler').then(({ handleError }) => {
        handleError(error, translate("projects:couldNotDeleteProject"));
      });
      const errorMessage = extractApiErrorMessage(error, translate("common:unknownError"));
      toast.error(translate("projects:projectDeletionError", { errorMessage }));
    }
  };

  const handleTaskCreated = () => {
    toast.success(translate("projects:auditTaskCreated"), {
      description: translate("projects:auditsUsuallyTakeAtLeastAMinuteDependingOn"),
      duration: 5000
    });
  };

  return (
    <div className="relative min-h-screen p-4 font-mono cyber-bg-elevated sm:p-6">
      {/* Grid background */}
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />

      <div className="relative z-10 mx-auto w-full max-w-[1600px] space-y-4">
      {/* 创建项目对话框 */}
      <Dialog open={showCreateDialog} onOpenChange={handleCreateDialogOpenChange}>
        <DialogTrigger asChild className="hidden">
          <Button className="cyber-btn-primary">
            <Plus className="w-5 h-5 mr-2" />
            {translate("projects:initializeProject")}
          </Button>
        </DialogTrigger>
        <DialogContent className="!w-[min(90vw,700px)] !max-w-none max-h-[85vh] flex flex-col p-0 gap-0 cyber-dialog border border-border rounded-lg">
          {/* Terminal Header */}
          <div className="flex items-center gap-2 px-4 py-3 cyber-bg-elevated border-b border-border flex-shrink-0">
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full bg-red-500/80" />
              <div className="w-3 h-3 rounded-full bg-yellow-500/80" />
              <div className="w-3 h-3 rounded-full bg-green-500/80" />
            </div>
            <span className="ml-2 font-mono text-xs text-muted-foreground tracking-wider">
              new_project@deepaudit
            </span>
          </div>

          <DialogHeader className="px-6 pt-4 flex-shrink-0">
            <DialogTitle className="font-mono text-lg uppercase tracking-wider flex items-center gap-2 text-foreground">
              <Terminal className="w-5 h-5 text-primary" />
              {translate("projects:initializeNewProject")}
            </DialogTitle>
          </DialogHeader>

          <Tabs
            value={createTab}
            onValueChange={value => setCreateTab(value === "upload" ? "upload" : "repository")}
            className="flex-1 min-h-0 gap-0"
          >
            <div className="shrink-0 px-6 pt-4">
              <TabsList className="flex w-full bg-muted border border-border p-1 h-auto gap-1 rounded">
                <TabsTrigger
                  value="repository"
                  disabled={uploading}
                  className="flex-1 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground font-mono font-bold uppercase py-2 text-muted-foreground transition-all rounded-sm"
                >
                  <GitBranch className="w-4 h-4 mr-2" />
                  {translate("projects:gitRepository")}
                </TabsTrigger>
                <TabsTrigger
                  value="upload"
                  className="flex-1 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground font-mono font-bold uppercase py-2 text-muted-foreground transition-all rounded-sm"
                >
                  <Upload className="w-4 h-4 mr-2" />
                  {translate("projects:uploadSource")}
                </TabsTrigger>
              </TabsList>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
              <TabsContent value="repository" className="data-[state=active]:flex flex-col gap-5">
                <div className="grid grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <Label htmlFor="name" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("projects:projectName")}</Label>
                    <Input
                      id="name"
                      maxLength={PROJECT_NAME_MAX_LENGTH}
                      value={createForm.name}
                      onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                      placeholder={translate("projects:enterProjectName")}
                      className="cyber-input"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="repository_type" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("common:repositoryPlatform")}</Label>
                    <Select
                      value={createPlatform}
                      onValueChange={(value: any) => setCreateForm({ ...createForm, repository_type: value })}
                    >
                      <SelectTrigger id="repository_type" className="cyber-input">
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
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="description" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("common:description")}</Label>
                  <Textarea
                    id="description"
                    value={createForm.description}
                    onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
                    placeholder={translate("projects:projectDescription")}
                    rows={3}
                    className="cyber-input min-h-[80px]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <Label htmlFor="repository_url" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("projects:repositoryUrl")}</Label>
                    <Input
                      id="repository_url"
                      value={createForm.repository_url}
                      onChange={(e) => setCreateForm({ ...createForm, repository_url: e.target.value })}
                      placeholder={repositoryUrlPlaceholder(createPlatform)}
                      className="cyber-input"
                    />
                    <p className="text-xs text-muted-foreground font-mono">
                      {repositoryUrlHint(createPlatform)}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="default_branch" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("common:defaultBranch")}</Label>
                    <Input
                      id="default_branch"
                      value={createForm.default_branch}
                      onChange={(e) => setCreateForm({ ...createForm, default_branch: e.target.value })}
                      placeholder="main"
                      className="cyber-input"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("projects:technologyStack")}</Label>
                  <div className="flex flex-wrap gap-2">
                    {supportedLanguages.map((lang) => (
                      <label key={lang} className={`flex items-center space-x-2 px-3 py-1.5 border cursor-pointer transition-all rounded ${createForm.programming_languages.includes(lang)
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border hover:border-border text-muted-foreground'
                        }`}>
                        <input
                          type="checkbox"
                          checked={createForm.programming_languages.includes(lang)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setCreateForm({
                                ...createForm,
                                programming_languages: [...createForm.programming_languages, lang]
                              });
                            } else {
                              setCreateForm({
                                ...createForm,
                                programming_languages: createForm.programming_languages.filter(l => l !== lang)
                              });
                            }
                          }}
                          className="rounded border border-border w-3.5 h-3.5 text-primary focus:ring-0 bg-transparent"
                        />
                        <span className="text-xs font-mono font-bold uppercase">{lang}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="upload" className="data-[state=active]:flex flex-col gap-5">
                <div className="space-y-1.5">
                  <Label htmlFor="upload-name" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("projects:projectName")}</Label>
                  <Input
                    id="upload-name"
                    maxLength={PROJECT_NAME_MAX_LENGTH}
                    value={createForm.name}
                    onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                    placeholder={translate("projects:enterProjectName")}
                    className="cyber-input"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="upload-description" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("common:description")}</Label>
                  <Textarea
                    id="upload-description"
                    value={createForm.description}
                    onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
                    placeholder={translate("projects:projectDescription")}
                    rows={3}
                    className="cyber-input min-h-[80px]"
                  />
                </div>

                <div className="space-y-2">
                  <Label className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("projects:technologyStack")}</Label>
                  <div className="flex flex-wrap gap-2">
                    {supportedLanguages.map((lang) => (
                      <label key={lang} className={`flex items-center space-x-2 px-3 py-1.5 border cursor-pointer transition-all rounded ${createForm.programming_languages.includes(lang)
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border hover:border-border text-muted-foreground'
                        }`}>
                        <input
                          type="checkbox"
                          checked={createForm.programming_languages.includes(lang)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setCreateForm({
                                ...createForm,
                                programming_languages: [...createForm.programming_languages, lang]
                              });
                            } else {
                              setCreateForm({
                                ...createForm,
                                programming_languages: createForm.programming_languages.filter(l => l !== lang)
                              });
                            }
                          }}
                          className="rounded border border-border w-3.5 h-3.5 text-primary focus:ring-0 bg-transparent"
                        />
                        <span className="text-xs font-mono font-bold uppercase">{lang}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-4">
                  <Label className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("projects:sourceCode")}</Label>

                  {!selectedFile ? (
                    <div
                      className="border border-dashed border-border bg-muted/50 rounded p-6 text-center hover:bg-muted hover:border-border transition-colors cursor-pointer group"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="w-10 h-10 text-muted-foreground mx-auto mb-3 group-hover:text-primary transition-colors" />
                      <h3 className="text-base font-bold text-foreground uppercase mb-1">{translate("projects:uploadZipArchive")}</h3>
                      <p className="text-xs font-mono text-muted-foreground mb-3">
                        {translate("projects:maximum500MbFormatZip")}
                      </p>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".zip"
                        onChange={handleFileSelect}
                        className="hidden"
                        disabled={uploading}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        className="cyber-btn-outline h-8 text-xs"
                        disabled={uploading || !createForm.name.trim()}
                        onClick={(e) => {
                          e.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                      >
                        <FileText className="w-3 h-3 mr-2" />
                        {translate("common:selectFiles")}
                      </Button>
                    </div>
                  ) : (
                    <div className="border border-border bg-muted/50 p-4 flex items-center justify-between rounded">
                      <div className="flex items-center space-x-3 overflow-hidden">
                        <div className="w-10 h-10 bg-muted border border-border rounded flex items-center justify-center flex-shrink-0">
                          <FileText className="w-5 h-5 text-primary" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-mono font-bold text-sm text-foreground truncate">{selectedFile.name}</p>
                          <p className="font-mono text-xs text-muted-foreground">{(selectedFile.size / 1024 / 1024).toFixed(2)} MB</p>
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setSelectedFile(null)}
                        disabled={uploading}
                        className="hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  )}

                  {uploading && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-mono text-muted-foreground">
                        <span>{translate("projects:uploadingAndAnalyzing")}</span>
                        <span className="text-primary">{uploadProgress}%</span>
                      </div>
                      <Progress value={uploadProgress} className="h-2 bg-muted [&>div]:bg-primary" />
                    </div>
                  )}

                  <div className="bg-amber-500/10 border border-amber-500/30 p-3 rounded">
                    <div className="flex items-start space-x-3">
                      <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 mt-0.5" />
                      <div className="text-xs font-mono text-amber-800 dark:text-amber-300">
                        <p className="font-bold mb-1 uppercase">{translate("projects:uploadChecklist")}</p>
                        <ul className="space-y-0.5 list-disc list-inside text-amber-700 dark:text-amber-400/90">
                          <li>{translate("projects:includeTheCompleteProjectSource")}</li>
                          <li>{translate("projects:removeDependencyDirectoriesSuchAsNodeModules")}</li>
                          <li>{translate("projects:includeRequiredConfigurationFiles")}</li>
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
              </TabsContent>
            </div>
          </Tabs>

          <div className="sticky bottom-0 shrink-0 border-t border-border px-6 py-4 flex justify-end gap-3 cyber-bg-elevated">
            <Button variant="outline" onClick={() => setShowCreateDialog(false)} disabled={uploading} className="cyber-btn-outline">
              {translate("common:cancel")}
            </Button>
            <Button
              onClick={createTab === "upload" ? handleUploadAndCreate : handleCreateProject}
              disabled={uploading || (createTab === "upload" && !selectedFile)}
              className="cyber-btn-primary"
            >
              {uploading ? translate("projects:uploading") : translate("projects:createProject")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2.5 max-md:pl-12">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
            <Folder className="h-4 w-4" />
          </span>
          <h1 className="break-words text-xl font-bold uppercase text-foreground sm:text-2xl">
            {translate("common:projects")}
          </h1>
        </div>
        <Button className="cyber-btn-primary h-9 w-full sm:w-auto" onClick={() => handleCreateDialogOpenChange(true)}>
          <Plus className="h-4 w-4" />
          {translate("projects:newProject")}
        </Button>
      </header>

      {/* Stats Section */}
      <div className="cyber-card grid grid-cols-1 gap-px overflow-hidden bg-border sm:grid-cols-3">
        {[
          {
            label: translate(hasFilters ? "projects:matchingProjects" : "projects:totalProjects"),
            value: ready ? total : "—",
            icon: Code,
            tone: "text-primary",
          },
          {
            label: translate("projects:repositoriesOnPage"),
            value: ready ? projects.filter(isRepositoryProject).length : "—",
            icon: GitBranch,
            tone: "text-sky-700 dark:text-sky-400",
          },
          {
            label: translate("projects:zipUploadsOnPage"),
            value: ready ? projects.filter(isZipProject).length : "—",
            icon: Upload,
            tone: "text-amber-700 dark:text-amber-400",
          },
        ].map(stat => {
          const StatIcon = stat.icon;
          return (
            <div key={stat.label} className="flex min-w-0 items-center gap-3 bg-card px-3 py-3 sm:px-4">
              <div className={`hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 sm:flex ${stat.tone}`}>
                <StatIcon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase leading-tight text-muted-foreground">
                  {stat.label}
                </p>
                <p className={`mt-1 text-xl font-bold leading-none tabular-nums ${stat.tone}`}>{stat.value}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Search and Filter */}
      <section className="cyber-card flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
        {isAdmin && (
          <div role="group" aria-label={translate("projects:allProjects")} className="grid shrink-0 grid-cols-2 gap-1 rounded-md border border-border bg-muted/45 p-1">
            {(["all", "mine"] as const).map(value => (
              <Button
                key={value}
                size="sm"
                variant="ghost"
                aria-pressed={scope === value}
                className={`h-8 rounded-sm px-3 text-xs font-bold motion-reduce:transition-none ${
                  scope === value
                    ? "border-primary/40 bg-background text-primary shadow-sm"
                    : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground"
                }`}
                onClick={() => { setScope(value); setPage(1); }}
              >
                {translate(value === "all" ? "projects:allProjects" : "projects:myProjects")}
              </Button>
            ))}
          </div>
        )}
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={translate("projects:searchProjectsByCreator")}
            placeholder={translate("projects:searchProjectsByCreator")}
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setPage(1);
            }}
            className="cyber-input h-9 !pl-9"
          />
        </div>
        <Select value={sourceType} onValueChange={value => {
          setSourceType(value);
          setPage(1);
        }}>
          <SelectTrigger aria-label={translate("projects:projectSource")} className="cyber-input h-9 lg:w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="cyber-dialog border-border">
            <SelectItem value="all">{translate("projects:allSources")}</SelectItem>
            <SelectItem value="repository">{translate("common:remoteRepository")}</SelectItem>
            <SelectItem value="zip">{translate("common:zipUpload")}</SelectItem>
          </SelectContent>
        </Select>
        <div role="group" aria-label={translate("projects:projectView")} className="grid shrink-0 self-end grid-cols-2 gap-1 rounded-md border border-border bg-muted/45 p-1 lg:self-auto">
          {([
            { value: "grid", icon: LayoutGrid, label: translate("projects:cardView") },
            { value: "list", icon: List, label: translate("projects:listView") },
          ] as const).map(option => (
            <Button
              key={option.value}
              size="sm"
              variant="ghost"
              aria-pressed={viewMode === option.value}
              aria-label={option.label}
              title={option.label}
              className={`h-8 rounded-sm px-2.5 text-xs font-bold motion-reduce:transition-none ${
                viewMode === option.value
                  ? "border-primary/40 bg-background text-primary shadow-sm"
                  : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground"
              }`}
              onClick={() => setStoredProjectView(option.value)}
            >
              <option.icon className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          ))}
        </div>
      </section>

      {/* Project List */}
      <div aria-busy={listStatus === "loading"} className={viewMode === "list" ? "min-w-0" : "grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"}>
        {listStatus === "loading" ? (
          <>
            <span role="status" className="sr-only">{translate("projects:loadingProjectData")}</span>
            {viewMode === "list" ? (
              <div aria-hidden="true" className="cyber-card divide-y divide-border">
                {Array.from({ length: 5 }).map((_, index) => (
                  <div key={index} className="flex items-center gap-3 px-4 py-3.5 motion-reduce:animate-none animate-pulse">
                    <div className="h-8 w-8 shrink-0 rounded-md bg-muted" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-1/3 rounded bg-muted" />
                      <div className="h-3 w-1/2 rounded bg-muted" />
                    </div>
                    <div className="hidden h-3 w-24 rounded bg-muted md:block" />
                    <div className="h-7 w-32 rounded bg-muted" />
                  </div>
                ))}
              </div>
            ) : Array.from({ length: 6 }).map((_, index) => (
              <div key={index} aria-hidden="true" className="cyber-card space-y-3 p-4 motion-reduce:animate-none animate-pulse">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-md bg-muted" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-2/3 rounded bg-muted" />
                    <div className="h-3 w-1/3 rounded bg-muted" />
                  </div>
                </div>
                <div className="h-3 w-full rounded bg-muted" />
                <div className="h-3 w-4/5 rounded bg-muted" />
                <div className="h-7 w-full rounded bg-muted" />
              </div>
            ))}
          </>
        ) : listStatus === "error" ? (
          <div className="col-span-full cyber-card p-8 text-center">
            <AlertCircle className="mx-auto mb-3 h-8 w-8 text-rose-600 dark:text-rose-400" />
            <p role="alert" className="mb-4 text-sm text-muted-foreground">{translate("common:couldNotLoadProjects")}</p>
            <Button variant="outline" className="cyber-btn-outline" onClick={refreshProjects}>{translate("common:retry")}</Button>
          </div>
        ) : projects.length > 0 ? (
          viewMode === "list" ? (
            <div className="cyber-card overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr className="border-b border-border">
                    <th scope="col" className="px-4 py-2.5 font-bold">{translate("projects:projectColumn")}</th>
                    <th scope="col" className="hidden px-4 py-2.5 font-bold lg:table-cell">{translate("projects:sourceColumn")}</th>
                    <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-center font-bold">{translate("common:auditTasks")}</th>
                    <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-center font-bold">{translate("common:issuesFound")}</th>
                    <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-center font-bold" title={translate("common:averageQualityScore")}>{translate("common:averageQualityScoreShort")}</th>
                    <th scope="col" className="hidden px-4 py-2.5 font-bold xl:table-cell">{translate("projects:owner")}</th>
                    <th scope="col" className="hidden whitespace-nowrap px-4 py-2.5 font-bold xl:table-cell">{translate("common:created")}</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-bold">{translate("projects:actionsColumn")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {projects.map((project) => {
                    const caps = getProjectCapabilities(project, user);
                    const role = getProjectRole(project, user);
                    const languages = parseProjectLanguages(project.programming_languages);
                    const ownerName = project.owner?.full_name?.trim()
                      || project.owner?.username?.trim()
                      || project.owner?.email?.trim()
                      || project.owner_id;
                    const ownerUsername = project.owner?.username?.trim();
                    const showOwnerUsername = Boolean(ownerUsername && ownerUsername.toLowerCase() !== ownerName.toLowerCase());
                    const taskCount = project.task_count ?? 0;
                    const issueCount = project.issue_count ?? 0;
                    const avgQualityScore = project.avg_quality_score ?? 0;
                    return <tr key={project.id} className="align-middle transition-colors hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="flex items-start gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground">
                            {getRepositoryIcon(project.repository_type)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Link to={`/projects/${project.id}`} className="break-words text-[13px] font-bold leading-snug text-foreground transition-colors hover:text-primary">
                                {project.name}
                              </Link>
                              {role && (
                                <Badge className="cyber-badge-primary shrink-0 !px-2 !py-0.5 !text-[10px]">
                                  {translate(projectRoleLabels[role])}
                                </Badge>
                              )}
                              <Badge className={`cyber-badge !px-2 !py-0.5 !text-[10px] ${project.is_active ? 'cyber-badge-success' : 'cyber-badge-muted'}`}>
                                {project.is_active ? translate("common:activeStatus") : translate("common:pausedStatus")}
                              </Badge>
                              {languages.slice(0, 3).map(lang => (
                                <span key={lang} className="rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                                  {lang.toUpperCase()}
                                </span>
                              ))}
                              {languages.length > 3 && (
                                <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
                                  +{languages.length - 3}
                                </span>
                              )}
                            </div>
                            <p className={`mt-1 line-clamp-1 max-w-[360px] break-words text-xs leading-relaxed ${project.description ? "text-muted-foreground" : "italic text-muted-foreground/70"}`}>
                              {project.description || translate("projects:noDescription")}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden max-w-[220px] px-4 py-3 text-xs text-muted-foreground lg:table-cell">
                        {project.repository_url ? (
                          <a
                            href={project.repository_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex min-w-0 items-center gap-1.5 transition-colors hover:text-primary"
                            title={project.repository_url}
                          >
                            <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 truncate">{project.repository_url.replace('https://', '')}</span>
                          </a>
                        ) : (
                          <span className="flex min-w-0 items-center gap-1.5 italic text-muted-foreground/80">
                            {isZipProject(project) ? (
                              <>
                                <Upload className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span className="min-w-0 truncate">{translate("projects:sourceZipUpload")}</span>
                              </>
                            ) : (
                              <>
                                <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span className="min-w-0 truncate">{translate("projects:noRepositoryLinked")}</span>
                              </>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-center font-mono text-[13px] font-bold tabular-nums text-foreground">
                        {taskCount.toLocaleString(uiLocale())}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-3 text-center font-mono text-[13px] font-bold tabular-nums ${issueCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-foreground"}`}>
                        {issueCount.toLocaleString(uiLocale())}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-3 text-center font-mono text-[13px] font-bold tabular-nums ${avgQualityScore > 0 ? "text-primary" : "text-foreground"}`}>
                        {avgQualityScore.toFixed(1)}
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 text-xs text-muted-foreground xl:table-cell">
                        <span
                          className="flex min-w-0 items-center gap-1.5"
                          title={`${translate("projects:owner")}: ${ownerName}${showOwnerUsername ? ` (${ownerUsername})` : ""}`}
                        >
                          <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="max-w-[140px] truncate text-foreground/85">{ownerName}</span>
                          {showOwnerUsername && (
                            <span className="max-w-[100px] truncate text-muted-foreground">({ownerUsername})</span>
                          )}
                        </span>
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 text-xs text-muted-foreground xl:table-cell">
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" aria-hidden="true" />
                          {formatDate(project.created_at)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <Button asChild variant="outline" className="cyber-btn-outline h-8 px-2.5 text-[11px]">
                            <Link to={`/projects/${project.id}`}>
                              <Code className="h-3.5 w-3.5 shrink-0" />
                              <span>{translate("common:viewDetails")}</span>
                            </Link>
                          </Button>
                          {caps.can_scan && (
                            <Button size="sm" className="cyber-btn-primary h-8 shrink-0 px-2.5 text-[11px]" onClick={() => handleCreateTask(project.id)}>
                              <Shield className="h-3.5 w-3.5" />
                              {translate("projects:audit")}
                            </Button>
                          )}
                          {caps.can_edit && (
                            <Button size="sm" variant="outline" aria-label={translate("projects:editProjectSettings")} title={translate("projects:editProjectSettings")} className="cyber-btn-ghost h-8 w-8 shrink-0 px-0" onClick={() => handleEditClick(project)}>
                              <Edit className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {caps.can_delete && (
                            <Button size="sm" variant="outline" aria-label={translate("projects:moveProjectToRecycleBin", { name: project.name })} title={translate("projects:moveProjectToRecycleBin", { name: project.name })} className="cyber-btn-ghost h-8 w-8 shrink-0 px-0 hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400" onClick={() => handleDeleteClick(project)}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          ) : projects.map((project) => {
            const caps = getProjectCapabilities(project, user);
            const role = getProjectRole(project, user);
            const languages = parseProjectLanguages(project.programming_languages);
            const ownerName = project.owner?.full_name?.trim()
              || project.owner?.username?.trim()
              || project.owner?.email?.trim()
              || project.owner_id;
            const ownerUsername = project.owner?.username?.trim();
            const showOwnerUsername = Boolean(ownerUsername && ownerUsername.toLowerCase() !== ownerName.toLowerCase());
            const taskCount = project.task_count ?? 0;
            const issueCount = project.issue_count ?? 0;
            const avgQualityScore = project.avg_quality_score ?? 0;
            return <article key={project.id} className="cyber-card flex min-w-0 flex-col group">
              {/* Card Header */}
              <div className="flex items-start gap-3 px-4 pt-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground">
                  {getRepositoryIcon(project.repository_type)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="min-w-0 break-words text-[15px] font-bold leading-snug text-foreground">
                      <Link to={`/projects/${project.id}`} className="transition-colors hover:text-primary">
                        {project.name}
                      </Link>
                    </h3>
                    {role && (
                      <Badge className="cyber-badge-primary shrink-0 !px-2 !py-0.5 !text-[10px]">
                        {translate(projectRoleLabels[role])}
                      </Badge>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge className={`cyber-badge !px-2 !py-0.5 !text-[10px] ${project.is_active ? 'cyber-badge-success' : 'cyber-badge-muted'}`}>
                      {project.is_active ? translate("common:activeStatus") : translate("common:pausedStatus")}
                    </Badge>
                    {languages.slice(0, 4).map(lang => (
                      <span key={lang} className="rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                        {lang.toUpperCase()}
                      </span>
                    ))}
                    {languages.length > 4 && (
                      <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
                        +{languages.length - 4}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Card Body */}
              <div className="flex flex-1 flex-col gap-2.5 px-4 py-3">
                {project.description ? (
                  <p className="line-clamp-2 min-h-[2.5rem] break-words text-xs leading-relaxed text-muted-foreground">
                    {project.description}
                  </p>
                ) : caps.can_edit ? (
                  <button
                    type="button"
                    onClick={() => void handleEditClick(project, { focusDescription: true })}
                    title={translate("projects:addDescriptionHint")}
                    className="flex min-h-[2.5rem] items-start gap-1.5 rounded text-left text-xs italic leading-relaxed text-muted-foreground transition-colors hover:text-primary"
                  >
                    <Edit className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 truncate underline decoration-muted-foreground/50 decoration-dotted underline-offset-2">
                      {translate("projects:addDescription")}
                    </span>
                  </button>
                ) : (
                  <p className="min-h-[2.5rem] text-xs italic leading-relaxed text-muted-foreground/70">
                    {translate("projects:noDescription")}
                  </p>
                )}

                <div className="mt-auto space-y-2">
                  <dl className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2 border-y border-border/70 py-2 text-[11px] leading-none">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground" title={translate("common:auditTasks")}>
                        <ListChecks className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        <span className="truncate">{translate("common:auditTasks")}</span>
                      </dt>
                      <dd className="min-w-0 flex-1 text-center font-mono font-bold tabular-nums text-foreground">
                        {taskCount.toLocaleString(uiLocale())}
                      </dd>
                    </div>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground" title={translate("common:issuesFound")}>
                        <AlertTriangle
                          className={`h-3.5 w-3.5 shrink-0 ${issueCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{translate("common:issuesFound")}</span>
                      </dt>
                      <dd className={`min-w-0 flex-1 text-center font-mono font-bold tabular-nums ${issueCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-foreground"}`}>
                        {issueCount.toLocaleString(uiLocale())}
                      </dd>
                    </div>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground" title={translate("common:averageQualityScore")}>
                        <Gauge
                          className={`h-3.5 w-3.5 shrink-0 ${avgQualityScore > 0 ? "text-primary" : "text-muted-foreground"}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{translate("common:averageQualityScoreShort")}</span>
                      </dt>
                      <dd className={`min-w-0 flex-1 text-center font-mono font-bold tabular-nums ${avgQualityScore > 0 ? "text-primary" : "text-foreground"}`}>
                        {avgQualityScore.toFixed(1)}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex min-w-0 items-center justify-between gap-3 text-[11px] text-muted-foreground">
                    <span
                      className="flex min-w-0 items-center gap-1.5"
                      title={`${translate("projects:owner")}: ${ownerName}${showOwnerUsername ? ` (${ownerUsername})` : ""}`}
                    >
                      <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate text-foreground/85">{ownerName}</span>
                      {showOwnerUsername && (
                        <span className="shrink-0 text-muted-foreground">({ownerUsername})</span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <Calendar className="h-3 w-3" aria-hidden="true" />
                      {formatDate(project.created_at)}
                    </span>
                  </div>

                  {project.repository_url ? (
                    <div className="flex min-w-0 items-center gap-2 rounded border border-border bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                      <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <a
                        href={project.repository_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-w-0 truncate transition-colors hover:text-primary"
                        title={project.repository_url}
                      >
                        {project.repository_url.replace('https://', '')}
                      </a>
                    </div>
                  ) : (
                    <div className="flex min-w-0 items-center gap-2 rounded border border-dashed border-border bg-muted/20 px-2.5 py-1.5 text-[11px] text-muted-foreground/80">
                      {isZipProject(project) ? (
                        <>
                          <Upload className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 truncate">{translate("projects:sourceZipUpload")}</span>
                        </>
                      ) : (
                        <>
                          <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 truncate">{translate("projects:noRepositoryLinked")}</span>
                        </>
                      )}
                    </div>
                  )}
                </div>

              </div>

              {/* Card Footer */}
              <div className="flex items-center gap-1.5 border-t border-border bg-muted/30 px-3 py-2.5">
                <Button asChild variant="outline" className="cyber-btn-outline h-8 min-w-0 flex-1 px-2.5 text-[11px]">
                  <Link to={`/projects/${project.id}`}>
                    <Code className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{translate("common:viewDetails")}</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0" />
                  </Link>
                </Button>
                {caps.can_scan && (
                  <Button size="sm" className="cyber-btn-primary h-8 shrink-0 px-2.5 text-[11px]" onClick={() => handleCreateTask(project.id)}>
                    <Shield className="h-3.5 w-3.5" />
                    {translate("projects:audit")}
                  </Button>
                )}
                {caps.can_edit && (
                  <Button size="sm" variant="outline" aria-label={translate("projects:editProjectSettings")} title={translate("projects:editProjectSettings")} className="cyber-btn-ghost h-8 w-8 shrink-0 px-0" onClick={() => handleEditClick(project)}>
                    <Edit className="h-3.5 w-3.5" />
                  </Button>
                )}
                {caps.can_delete && (
                  <Button size="sm" variant="outline" aria-label={translate("projects:moveProjectToRecycleBin", { name: project.name })} title={translate("projects:moveProjectToRecycleBin", { name: project.name })} className="cyber-btn-ghost h-8 w-8 shrink-0 px-0 hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400" onClick={() => handleDeleteClick(project)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </article>;
          })
        ) : (
          <div className="col-span-full">
            <div className="cyber-card border-dashed p-10 text-center">
              <Code className="mx-auto mb-3 h-12 w-12 text-muted-foreground" />
              <h3 className="mb-1.5 text-base font-bold text-foreground">
                {hasFilters ? translate("projects:noMatches") : translate("projects:noProjectsYet")}
              </h3>
              <p className="mb-5 text-sm text-muted-foreground">
                {hasFilters ? translate("audit:tryChangingYourSearchOrFilters") : translate("projects:initializeYourFirstProjectToGetStarted")}
              </p>
              {!hasFilters && (
                <Button onClick={() => handleCreateDialogOpenChange(true)} className="cyber-btn-primary">
                  <Plus className="w-4 h-4 mr-2" />
                  {translate("projects:initializeProject")}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <nav aria-label={translate("common:uiPagination")} className="flex flex-wrap items-center justify-center gap-3">
          <Button variant="outline" size="sm" className="cyber-btn-outline" disabled={!ready || page === 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft /> {translate("common:uiPrevious")}
          </Button>
          <span aria-live="polite" className="text-sm tabular-nums text-muted-foreground">
            {translate("projects:pageIndicator", { page, totalPages })}
          </span>
          <Button variant="outline" size="sm" className="cyber-btn-outline" disabled={!ready || page === totalPages} onClick={() => setPage(page + 1)}>
            {translate("common:uiNext")} <ChevronRight />
          </Button>
        </nav>
      )}

      {/* Create Task Dialog */}
      <CreateTaskDialog
        open={showCreateTaskDialog}
        onOpenChange={setShowCreateTaskDialog}
        onTaskCreated={handleTaskCreated}
        preselectedProjectId={selectedProjectForTask}
      />

      {/* Edit Dialog */}
      <Dialog
        open={showEditDialog}
        onOpenChange={(open) => {
          setShowEditDialog(open);
          if (!open) setFocusEditDescription(false);
        }}
      >
        <DialogContent
          onOpenAutoFocus={(event) => {
            if (focusEditDescription) {
              event.preventDefault();
              editDescriptionRef.current?.focus();
            }
          }}
          className="!w-[min(90vw,700px)] !max-w-none max-h-[85vh] flex flex-col p-0 gap-0 cyber-dialog border border-border rounded-lg"
        >
          {/* Terminal Header */}
          <div className="flex items-center gap-2 px-4 py-3 cyber-bg-elevated border-b border-border flex-shrink-0">
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full bg-red-500/80" />
              <div className="w-3 h-3 rounded-full bg-yellow-500/80" />
              <div className="w-3 h-3 rounded-full bg-green-500/80" />
            </div>
            <span className="ml-2 font-mono text-xs text-muted-foreground tracking-wider">
              edit_project@deepaudit
            </span>
          </div>

          <DialogHeader className="px-6 pt-4 flex-shrink-0">
            <DialogTitle className="font-mono text-lg uppercase tracking-wider flex items-center gap-2 text-foreground">
              <Edit className="w-5 h-5 text-primary" />
              {translate("projects:editProjectSettings")}
              {projectToEdit && (
                <Badge className={`ml-2 ${editForm.source_type === 'repository' ? 'cyber-badge-info' : 'cyber-badge-warning'}`}>
                  {editForm.source_type === 'repository' ? translate("common:remoteRepository") : translate("common:zipUpload")}
                </Badge>
              )}
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-6">
            {/* 基本信息 */}
            <div className="space-y-4">
              <h3 className="font-mono font-bold uppercase text-sm text-muted-foreground border-b border-border pb-2">{translate("common:profileDetails")}</h3>
              <div>
                <Label htmlFor="edit-name" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("projects:projectName")}</Label>
                <Input
                  id="edit-name"
                  maxLength={PROJECT_NAME_MAX_LENGTH}
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="cyber-input mt-1"
                />
              </div>
              <div>
                <Label htmlFor="edit-description" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("common:description")}</Label>
                <Textarea
                  id="edit-description"
                  ref={editDescriptionRef}
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  rows={3}
                  className="cyber-input mt-1"
                />
              </div>
            </div>

            {/* 仓库信息 - 仅远程仓库类型显示 */}
            {editForm.source_type === 'repository' && (
              <div className="space-y-4">
                <h3 className="font-mono font-bold uppercase text-sm text-muted-foreground border-b border-border pb-2 flex items-center gap-2">
                  <GitBranch className="w-4 h-4" />
                  {translate("projects:repositoryDetails")}
                </h3>

                <div>
                  <Label htmlFor="edit-repo-url" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("projects:repositoryUrl")}</Label>
                  <Input
                    id="edit-repo-url"
                    value={editForm.repository_url}
                    onChange={(e) => setEditForm(withRepositoryUrl(editForm, e.target.value))}
                    placeholder={repositoryUrlPlaceholder(editForm.repository_type)}
                    className="cyber-input mt-1"
                  />
                  <p className="text-xs text-muted-foreground font-mono mt-1">
                    {repositoryUrlHint(editForm.repository_type)}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="edit-repo-type" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("common:repositoryPlatform")}</Label>
                    <Select
                      value={editForm.repository_type}
                      onValueChange={(value: any) => setEditForm({ ...editForm, repository_type: value })}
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
                    <Label htmlFor="edit-default-branch" className="font-mono font-bold uppercase text-xs text-muted-foreground">{translate("common:defaultBranch")}</Label>
                    <Input
                      id="edit-default-branch"
                      value={editForm.default_branch}
                      onChange={(e) => setEditForm({ ...editForm, default_branch: e.target.value })}
                      placeholder="main"
                      className="cyber-input mt-1"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* ZIP项目文件管理 */}
            {editForm.source_type === 'zip' && editCaps.can_manage_source && (
              <div className="space-y-4">
                <h3 className="font-mono font-bold uppercase text-sm text-muted-foreground border-b border-border pb-2 flex items-center gap-2">
                  <Upload className="w-4 h-4" />
                  {translate("projects:manageZipFile")}
                </h3>

                {loadingEditZipInfo ? (
                  <div className="flex items-center space-x-3 p-4 bg-sky-500/10 border border-sky-500/30 rounded">
                    <div className="loading-spinner w-5 h-5"></div>
                    <p className="text-sm text-sky-700 dark:text-sky-400 font-bold font-mono">{translate("projects:loadingZipDetails")}</p>
                  </div>
                ) : editZipInfo?.has_file ? (
                  <div className="bg-emerald-500/10 border border-emerald-500/30 p-4 rounded">
                    <div className="flex items-start space-x-3">
                      <FileText className="w-5 h-5 text-emerald-700 dark:text-emerald-400 mt-0.5" />
                      <div className="flex-1 text-sm font-mono">
                        <p className="font-bold text-emerald-800 dark:text-emerald-300 mb-1 uppercase">{translate("projects:storedZipFile")}</p>
                        <p className="text-emerald-700 dark:text-emerald-400/90 text-xs">
                          {translate("projects:filename")} {editZipInfo.original_filename}
                          {editZipInfo.file_size && (
                            <> ({editZipInfo.file_size >= 1024 * 1024
                              ? `${(editZipInfo.file_size / 1024 / 1024).toFixed(2)} MB`
                              : `${(editZipInfo.file_size / 1024).toFixed(2)} KB`
                            })</>
                          )}
                        </p>
                        {editZipInfo.uploaded_at && (
                          <p className="text-emerald-700 dark:text-emerald-400/90 text-xs mt-0.5">
                            {translate("projects:uploaded")} {new Date(editZipInfo.uploaded_at).toLocaleString(uiLocale())}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded">
                    <div className="flex items-start space-x-3">
                      <AlertCircle className="w-5 h-5 text-amber-700 dark:text-amber-400 mt-0.5" />
                      <div className="text-sm font-mono">
                        <p className="font-bold text-amber-800 dark:text-amber-300 mb-1 uppercase">{translate("projects:noZipFileYet")}</p>
                        <p className="text-amber-700 dark:text-amber-400/90 text-xs">
                          {translate("projects:uploadAZipFileToAuditThisProject")}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* 上传新文件 */}
                <div className="space-y-2">
                  <Label className="font-mono font-bold uppercase text-xs text-muted-foreground">
                    {editZipInfo?.has_file ? translate("projects:updateZip") : translate("projects:uploadZip")}
                  </Label>
                  <input
                    ref={editZipInputRef}
                    type="file"
                    accept=".zip"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const validation = validateZipFile(file);
                        if (!validation.valid) {
                          toast.error(validation.error || translate("common:invalidFile"));
                          e.target.value = '';
                          return;
                        }
                        setEditZipFile(file);
                        toast.success(translate("projects:selectedFile", { name: file.name }));
                      }
                    }}
                  />

                  {editZipFile ? (
                    <div className="flex items-center justify-between p-3 bg-sky-500/10 border border-sky-500/30 rounded">
                      <div className="flex items-center space-x-2">
                        <FileText className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                        <span className="text-sm font-mono font-bold text-sky-800 dark:text-sky-300">{editZipFile.name}</span>
                        <span className="text-xs text-muted-foreground">
                          ({(editZipFile.size / 1024 / 1024).toFixed(2)} MB)
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditZipFile(null)}
                        className="cyber-btn-ghost h-7 text-xs"
                      >
                        {translate("common:cancel")}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      onClick={() => editZipInputRef.current?.click()}
                      className="cyber-btn-outline w-full"
                    >
                      <Upload className="w-4 h-4 mr-2" />
                      {editZipInfo?.has_file ? translate("projects:selectReplacementFile") : translate("projects:selectZipFile")}
                    </Button>
                  )}
                </div>
              </div>
            )}

            {/* 技术栈 */}
            <div className="space-y-4">
              <h3 className="font-mono font-bold uppercase text-sm text-muted-foreground border-b border-border pb-2">{translate("projects:technologyStack")}</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {supportedLanguages.map((lang) => (
                  <div
                    key={lang}
                    className={`flex items-center space-x-2 p-2 border cursor-pointer transition-all rounded ${editForm.programming_languages?.includes(lang)
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border hover:border-border text-muted-foreground'
                      }`}
                    onClick={() => handleToggleLanguage(lang)}
                  >
                    <div
                      className={`w-4 h-4 border-2 rounded-sm flex items-center justify-center ${editForm.programming_languages?.includes(lang)
                        ? 'bg-primary border-primary'
                        : 'border-border'
                        }`}
                    >
                      {editForm.programming_languages?.includes(lang) && (
                        <CheckCircle className="w-3 h-3 text-foreground" />
                      )}
                    </div>
                    <span className="text-sm font-mono font-bold uppercase">{lang}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex-shrink-0 flex justify-end gap-3 px-6 py-4 bg-muted border-t border-border">
            <Button variant="outline" onClick={() => setShowEditDialog(false)} className="cyber-btn-outline">
              {translate("common:cancel")}
            </Button>
            <Button onClick={handleSaveEdit} className="cyber-btn-primary">
              {translate("projects:saveChanges")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent className="cyber-card border-border cyber-dialog p-0 !fixed">
          {/* Terminal Header */}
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
              {translate("common:confirmDeletion")}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground font-mono">
              {translate("projects:recycleProjectPrompt", { name: projectToDelete?.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="px-6 pb-6">
            <div className="bg-sky-500/10 border border-sky-500/30 p-4 rounded">
              <p className="text-sky-800 dark:text-sky-300 font-bold mb-2 font-mono uppercase text-sm">{translate("projects:systemNotice")}</p>
              <ul className="list-none text-sky-700 dark:text-sky-400/90 space-y-1 text-xs font-mono">
                <li className="flex items-center gap-2"><span className="text-sky-700 dark:text-sky-400">&gt;</span> {translate("projects:projectMovesToTheRecycleBin")}</li>
                <li className="flex items-center gap-2"><span className="text-sky-700 dark:text-sky-400">&gt;</span> {translate("projects:recoverable")}</li>
                <li className="flex items-center gap-2"><span className="text-sky-700 dark:text-sky-400">&gt;</span> {translate("projects:auditDataIsRetained")}</li>
                <li className="flex items-center gap-2"><span className="text-sky-700 dark:text-sky-400">&gt;</span> {translate("projects:deletePermanentlyFromTheRecycleBin")}</li>
              </ul>
            </div>
          </div>

          <AlertDialogFooter className="p-4 border-t border-border bg-muted/50">
            <AlertDialogCancel className="cyber-btn-outline">{translate("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              className="cyber-btn bg-rose-500/90 border-rose-500/50 text-foreground hover:bg-rose-500"
            >
              {translate("common:confirmDeletion")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
    </div>
  );
}
