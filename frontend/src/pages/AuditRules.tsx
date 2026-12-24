/**
 * Audit Rules Management Page
 * Cyberpunk Terminal Aesthetic
 */

import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { useState, useEffect } from 'react';
import { useAuth } from '@/shared/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  Plus,
  Trash2,
  Edit,
  Download,
  Upload,
  Shield,
  Bug,
  Zap,
  Code,
  Settings,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Activity,
  CheckCircle,
  Terminal,
} from 'lucide-react';
import {
  getRuleSets,
  createRuleSet,
  updateRuleSet,
  deleteRuleSet,
  exportRuleSet,
  importRuleSet,
  addRuleToSet,
  updateRule,
  deleteRule,
  toggleRule,
  type AuditRuleSet,
  type AuditRule,
  type AuditRuleSetCreate,
  type AuditRuleCreate,
} from '@/shared/api/rules';

const CATEGORIES = [
  { value: 'security', get label() { return i18n.t("rulesPrompts:security"); }, icon: Shield, color: 'text-rose-400', bg: 'bg-rose-500/20' },
  { value: 'bug', label: 'Bug', icon: Bug, color: 'text-orange-400', bg: 'bg-orange-500/20' },
  { value: 'performance', get label() { return i18n.t("common:performance"); }, icon: Zap, color: 'text-amber-400', bg: 'bg-amber-500/20' },
  { value: 'style', get label() { return i18n.t("common:codeStyle"); }, icon: Code, color: 'text-sky-400', bg: 'bg-sky-500/20' },
  { value: 'maintainability', get label() { return i18n.t("common:maintainability"); }, icon: Settings, color: 'text-violet-400', bg: 'bg-violet-500/20' },
];

const SEVERITIES = [
  { value: 'critical', get label() { return i18n.t("common:critical"); }, color: 'severity-critical' },
  { value: 'high', get label() { return i18n.t("common:high"); }, color: 'severity-high' },
  { value: 'medium', get label() { return i18n.t("rulesPrompts:medium"); }, color: 'severity-medium' },
  { value: 'low', get label() { return i18n.t("common:low"); }, color: 'severity-low' },
];

const LANGUAGES = [
  { value: 'all', get label() { return i18n.t("rulesPrompts:allLanguages"); } },
  { value: 'python', label: 'Python' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'java', label: 'Java' },
  { value: 'go', label: 'Go' },
];

const RULE_TYPES = [
  { value: 'security', get label() { return i18n.t("rulesPrompts:securityRules"); } },
  { value: 'quality', get label() { return i18n.t("rulesPrompts:qualityRules"); } },
  { value: 'performance', get label() { return i18n.t("rulesPrompts:performanceRules"); } },
  { value: 'custom', get label() { return i18n.t("rulesPrompts:customRules"); } },
];

export default function AuditRules() {
  const { t: translate } = useTranslation();
  const { isAdmin } = useAuth();
  const [ruleSets, setRuleSets] = useState<AuditRuleSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedSets, setExpandedSets] = useState<Set<string>>(new Set());
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [showRuleDialog, setShowRuleDialog] = useState(false);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [selectedRuleSet, setSelectedRuleSet] = useState<AuditRuleSet | null>(null);
  const [selectedRule, setSelectedRule] = useState<AuditRule | null>(null);

  const [ruleSetForm, setRuleSetForm] = useState<AuditRuleSetCreate>({
    name: '', description: '', language: 'all', rule_type: 'custom',
  });
  const [ruleForm, setRuleForm] = useState<AuditRuleCreate>({
    rule_code: '', name: '', description: '', category: 'security',
    severity: 'medium', custom_prompt: '', fix_suggestion: '', reference_url: '', enabled: true,
  });
  const [importJson, setImportJson] = useState('');

  useEffect(() => { loadRuleSets(); }, []);

  const loadRuleSets = async () => {
    try {
      setLoading(true);
      const response = await getRuleSets();
      setRuleSets(response.items);
    } catch (error) {
      toast.error(translate("rulesPrompts:couldNotLoadRuleSets"));
    } finally {
      setLoading(false);
    }
  };

  const toggleExpand = (id: string) => {
    const newExpanded = new Set(expandedSets);
    if (newExpanded.has(id)) newExpanded.delete(id);
    else newExpanded.add(id);
    setExpandedSets(newExpanded);
  };

  const handleCreateRuleSet = async () => {
    try {
      await createRuleSet(ruleSetForm);
      toast.success(translate("rulesPrompts:ruleSetCreated"));
      setShowCreateDialog(false);
      setRuleSetForm({ name: '', description: '', language: 'all', rule_type: 'custom' });
      loadRuleSets();
    } catch (error) { toast.error(translate("rulesPrompts:couldNotCreate")); }
  };

  const handleUpdateRuleSet = async () => {
    if (!selectedRuleSet) return;
    try {
      await updateRuleSet(selectedRuleSet.id, ruleSetForm);
      toast.success(translate("rulesPrompts:updated"));
      setShowEditDialog(false);
      loadRuleSets();
    } catch (error) { toast.error(translate("common:updateFailed")); }
  };

  const handleDeleteRuleSet = async (id: string) => {
    if (!confirm(translate("rulesPrompts:deleteThisRuleSet"))) return;
    try {
      await deleteRuleSet(id);
      toast.success(translate("common:deleted"));
      loadRuleSets();
    } catch (error: any) { toast.error(error.message || translate("common:couldNotDelete")); }
  };

  const handleExport = async (ruleSet: AuditRuleSet) => {
    try {
      const blob = await exportRuleSet(ruleSet.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${ruleSet.name}.json`; a.click();
      URL.revokeObjectURL(url);
      toast.success(translate("common:exportComplete"));
    } catch (error) { toast.error(translate("rulesPrompts:exportFailed")); }
  };

  const handleImport = async () => {
    try {
      const data = JSON.parse(importJson);
      await importRuleSet(data);
      toast.success(translate("rulesPrompts:imported"));
      setShowImportDialog(false);
      setImportJson('');
      loadRuleSets();
    } catch (error: any) { toast.error(error.message || translate("rulesPrompts:importFailed")); }
  };

  const handleAddRule = async () => {
    if (!selectedRuleSet) return;
    try {
      await addRuleToSet(selectedRuleSet.id, ruleForm);
      toast.success(translate("rulesPrompts:added"));
      setShowRuleDialog(false);
      setRuleForm({ rule_code: '', name: '', description: '', category: 'security', severity: 'medium', custom_prompt: '', fix_suggestion: '', reference_url: '', enabled: true });
      loadRuleSets();
    } catch (error) { toast.error(translate("rulesPrompts:couldNotAdd")); }
  };

  const handleUpdateRule = async () => {
    if (!selectedRuleSet || !selectedRule) return;
    try {
      await updateRule(selectedRuleSet.id, selectedRule.id, ruleForm);
      toast.success(translate("rulesPrompts:updated"));
      setShowRuleDialog(false);
      loadRuleSets();
    } catch (error) { toast.error(translate("common:updateFailed")); }
  };

  const handleDeleteRule = async (ruleSetId: string, ruleId: string) => {
    if (!confirm(translate("rulesPrompts:deleteThisRule"))) return;
    try {
      await deleteRule(ruleSetId, ruleId);
      toast.success(translate("common:deleted"));
      loadRuleSets();
    } catch (error) { toast.error(translate("common:couldNotDelete")); }
  };

  const handleToggleRule = async (ruleSetId: string, ruleId: string) => {
    try {
      const result = await toggleRule(ruleSetId, ruleId);
      toast.success(result.message);
      loadRuleSets();
    } catch (error) { toast.error(translate("rulesPrompts:operationFailed")); }
  };

  const openEditRuleSetDialog = (ruleSet: AuditRuleSet) => {
    setSelectedRuleSet(ruleSet);
    setRuleSetForm({ name: ruleSet.name, description: ruleSet.description || '', language: ruleSet.language, rule_type: ruleSet.rule_type });
    setShowEditDialog(true);
  };

  const openAddRuleDialog = (ruleSet: AuditRuleSet) => {
    setSelectedRuleSet(ruleSet);
    setSelectedRule(null);
    setRuleForm({ rule_code: '', name: '', description: '', category: 'security', severity: 'medium', custom_prompt: '', fix_suggestion: '', reference_url: '', enabled: true });
    setShowRuleDialog(true);
  };

  const openEditRuleDialog = (ruleSet: AuditRuleSet, rule: AuditRule) => {
    setSelectedRuleSet(ruleSet);
    setSelectedRule(rule);
    setRuleForm({ rule_code: rule.rule_code, name: rule.name, description: rule.description || '', category: rule.category, severity: rule.severity, custom_prompt: rule.custom_prompt || '', fix_suggestion: rule.fix_suggestion || '', reference_url: rule.reference_url || '', enabled: rule.enabled });
    setShowRuleDialog(true);
  };

  const getCategoryInfo = (category: string) => CATEGORIES.find(c => c.value === category) || CATEGORIES[0];
  const getSeverityInfo = (severity: string) => SEVERITIES.find(s => s.value === severity) || SEVERITIES[2];

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen cyber-bg-elevated">
        <div className="text-center space-y-4">
          <div className="loading-spinner mx-auto" />
          <p className="text-muted-foreground font-mono text-sm uppercase tracking-wider">{translate("common:loading")}</p>
        </div>
      </div>
    );
  }

  const ruleSetStats = [
    {
      label: translate("rulesPrompts:totalRuleSets"),
      value: ruleSets.length,
      icon: Shield,
      tone: "text-primary",
    },
    {
      label: translate("rulesPrompts:systemRuleSets"),
      value: ruleSets.filter(r => r.is_system).length,
      icon: Settings,
      tone: "text-sky-600 dark:text-sky-400",
    },
    {
      label: translate("rulesPrompts:totalRules"),
      value: ruleSets.reduce((acc, r) => acc + r.rules_count, 0),
      icon: CheckCircle,
      tone: "text-emerald-600 dark:text-emerald-400",
    },
    {
      label: translate("rulesPrompts:enabledRules"),
      value: ruleSets.reduce((acc, r) => acc + r.enabled_rules_count, 0),
      icon: Activity,
      tone: "text-amber-600 dark:text-amber-400",
    },
  ];

  return (
    <div className="relative min-h-screen p-4 font-mono cyber-bg-elevated sm:p-6">
      {/* Grid background */}
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />

      <div className="relative z-10 mx-auto w-full max-w-[1600px] space-y-4">
        <header className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 max-md:pl-12">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
                <Shield className="h-4 w-4" />
              </span>
              <h1 className="break-words text-xl font-bold uppercase tracking-wider text-foreground sm:text-2xl">
                {translate("rulesPrompts:auditRuleManagement")}
              </h1>
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {translate("rulesPrompts:auditRulesDescription")}
            </p>
          </div>
          <div className="grid w-full shrink-0 grid-cols-2 gap-2 sm:flex sm:w-auto">
            <Button variant="outline" onClick={() => setShowImportDialog(true)} className="cyber-btn-outline h-10 w-full sm:h-9 sm:w-auto">
              <Upload className="mr-2 h-4 w-4" />
              {translate("rulesPrompts:importRuleSet")}
            </Button>
            <Button onClick={() => setShowCreateDialog(true)} className="cyber-btn-primary h-10 w-full sm:h-9 sm:w-auto">
              <Plus className="mr-2 h-4 w-4" />
              {translate("rulesPrompts:newRuleSet")}
            </Button>
          </div>
        </header>

        <div className="cyber-card grid grid-cols-2 gap-px overflow-hidden bg-border sm:grid-cols-4">
          {ruleSetStats.map(stat => {
            const StatIcon = stat.icon;
            return (
              <div key={stat.label} className="flex min-w-0 items-center gap-3 bg-card px-3 py-3 sm:px-4">
                <div className={`hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 sm:flex ${stat.tone}`}>
                  <StatIcon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase leading-tight tracking-wider text-muted-foreground">
                    {stat.label}
                  </p>
                  <p className={`mt-1 text-xl font-bold leading-none ${stat.tone}`}>{stat.value}</p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Rule Sets List */}
        <div className="space-y-3">
          {ruleSets.length === 0 ? (
            <div className="cyber-card px-6 py-14">
              <div className="empty-state">
                <Shield className="empty-state-icon" />
                <p className="empty-state-title">{translate("rulesPrompts:noRuleSetsYet")}</p>
                <p className="empty-state-description">{translate("rulesPrompts:selectNewRuleSetToDefineCustomAuditRules")}</p>
                <Button className="cyber-btn-primary mt-6 h-11 px-6" onClick={() => setShowCreateDialog(true)}>
                  <Plus className="mr-2 h-4 w-4" />
                  {translate("rulesPrompts:createRuleSet")}
                </Button>
              </div>
            </div>
          ) : (
            ruleSets.map(ruleSet => {
              const isExpanded = expandedSets.has(ruleSet.id);
              const rules = ruleSet.rules || [];
              const languageLabel = LANGUAGES.find(l => l.value === ruleSet.language)?.label;
              const ruleTypeLabel = RULE_TYPES.find(t => t.value === ruleSet.rule_type)?.label;

              return (
                <article key={ruleSet.id} className={`cyber-card p-0 ${!ruleSet.is_active ? 'opacity-60' : ''}`}>
                  <div className="flex flex-col gap-3 p-4 sm:p-5 lg:flex-row lg:items-start lg:justify-between">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleExpand(ruleSet.id)}
                      className="group flex min-w-0 flex-1 items-start gap-3 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground transition-colors group-hover:border-primary/40 group-hover:text-primary">
                        {isExpanded
                          ? <ChevronDown className="h-4 w-4" />
                          : <ChevronRight className="h-4 w-4" />}
                      </span>
                      <span className="block min-w-0 flex-1">
                        <span className="block break-words text-base font-bold leading-snug text-foreground sm:text-lg">
                          {ruleSet.name}
                        </span>
                        <span className="mt-1 flex min-w-0 max-w-3xl items-center gap-2">
                          {(ruleSet.is_system || ruleSet.is_default) && (
                            <span className="flex shrink-0 items-center gap-1.5">
                              {ruleSet.is_system && <Badge className="cyber-badge-info shrink-0">{translate("common:system")}</Badge>}
                              {ruleSet.is_default && <Badge className="cyber-badge-success shrink-0">{translate("rulesPrompts:default")}</Badge>}
                            </span>
                          )}
                          <span
                            className="block min-w-0 flex-1 truncate text-sm text-muted-foreground"
                            title={ruleSet.description || translate("rulesPrompts:noDescription")}
                          >
                            {ruleSet.description || translate("rulesPrompts:noDescription")}
                          </span>
                        </span>
                      </span>
                    </button>

                    <div className="flex w-full flex-wrap items-center gap-2 border-t border-border pt-3 lg:w-auto lg:flex-nowrap lg:justify-end lg:border-t-0 lg:pt-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {languageLabel && <Badge className="cyber-badge-muted shrink-0">{languageLabel}</Badge>}
                        {ruleTypeLabel && <Badge className="cyber-badge-muted shrink-0">{ruleTypeLabel}</Badge>}
                        <span className="whitespace-nowrap rounded-sm border border-border bg-muted px-2.5 py-1.5 font-mono text-xs font-semibold text-muted-foreground">
                          {ruleSet.enabled_rules_count}/{ruleSet.rules_count} {translate("rulesPrompts:enabled")}
                        </span>
                      </div>
                      <div className="ml-auto flex shrink-0 items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={translate("rulesPrompts:exportRuleSet")}
                          title={translate("rulesPrompts:exportRuleSet")}
                          onClick={() => handleExport(ruleSet)}
                          className="cyber-btn-ghost h-9 w-9 text-muted-foreground hover:text-primary lg:h-8 lg:w-8"
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                        {!ruleSet.is_system && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={translate("rulesPrompts:editRuleSet")}
                              title={translate("rulesPrompts:editRuleSet")}
                              onClick={() => openEditRuleSetDialog(ruleSet)}
                              className="cyber-btn-ghost h-9 w-9 lg:h-8 lg:w-8"
                            >
                              <Edit className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={translate("rulesPrompts:deleteRuleSet")}
                              title={translate("rulesPrompts:deleteRuleSet")}
                              onClick={() => handleDeleteRuleSet(ruleSet.id)}
                              className="h-9 w-9 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 lg:h-8 lg:w-8"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-border">
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/30 px-4 py-2.5 sm:px-5">
                        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          {translate("rulesPrompts:ruleCount", { count: rules.length })}
                        </span>
                        {!ruleSet.is_system && (
                          <Button variant="outline" size="sm" onClick={() => openAddRuleDialog(ruleSet)} className="cyber-btn-outline h-8">
                            <Plus className="mr-1.5 h-4 w-4" />
                            {translate("rulesPrompts:addRule")}
                          </Button>
                        )}
                      </div>

                      {rules.length === 0 ? (
                        <div className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">
                          {translate("rulesPrompts:noRules")}
                        </div>
                      ) : (
                        <div className="divide-y divide-border">
                          {rules.map(rule => {
                            const categoryInfo = getCategoryInfo(rule.category);
                            const severityInfo = getSeverityInfo(rule.severity);
                            const CategoryIcon = categoryInfo.icon;
                            return (
                              <div
                                key={rule.id}
                                className={`grid gap-3 px-4 py-3.5 transition-colors hover:bg-muted/20 sm:px-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center ${!rule.enabled ? 'opacity-60' : ''}`}
                              >
                                <div className="flex min-w-0 items-start gap-3">
                                  <div
                                    role="img"
                                    aria-label={categoryInfo.label}
                                    title={categoryInfo.label}
                                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border ${categoryInfo.bg}`}
                                  >
                                    <CategoryIcon className={`h-4 w-4 ${categoryInfo.color}`} />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                                        {rule.rule_code}
                                      </span>
                                      <h4 className="min-w-0 break-words text-sm font-bold leading-snug text-foreground sm:text-base">
                                        {rule.name}
                                      </h4>
                                      <Badge className={`${severityInfo.color} shrink-0`}>{severityInfo.label}</Badge>
                                    </div>
                                    {rule.description && (
                                      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                                        {rule.description}
                                      </p>
                                    )}
                                    {rule.reference_url && (
                                      <a
                                        href={rule.reference_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="mt-1.5 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                                      >
                                        {translate("rulesPrompts:references")}
                                        <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-end gap-2">
                                  <div className={`flex items-center gap-2 rounded-full border px-2.5 py-1 ${
                                    rule.enabled
                                      ? "border-emerald-500/40 bg-emerald-500/10"
                                      : "border-border bg-muted/50"
                                  }`}>
                                    <span className={`font-mono text-[11px] font-bold uppercase tracking-wide ${
                                      rule.enabled
                                        ? "text-emerald-700 dark:text-emerald-400"
                                        : "text-muted-foreground"
                                    }`}>
                                      {translate(rule.enabled ? "system:enabledLabel" : "system:disabledLabel")}
                                    </span>
                                    <Switch
                                      aria-label={rule.name}
                                      disabled={ruleSet.is_system && !isAdmin}
                                      checked={rule.enabled}
                                      onCheckedChange={() => handleToggleRule(ruleSet.id, rule.id)}
                                    />
                                  </div>
                                  {!ruleSet.is_system && (
                                    <>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        aria-label={translate("rulesPrompts:editRule")}
                                        title={translate("rulesPrompts:editRule")}
                                        onClick={() => openEditRuleDialog(ruleSet, rule)}
                                        className="cyber-btn-ghost h-9 w-9 lg:h-8 lg:w-8"
                                      >
                                        <Edit className="h-4 w-4" />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        aria-label={translate("rulesPrompts:deleteRule")}
                                        title={translate("rulesPrompts:deleteRule")}
                                        onClick={() => handleDeleteRule(ruleSet.id, rule.id)}
                                        className="h-9 w-9 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 lg:h-8 lg:w-8"
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </Button>
                                    </>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>

      {/* Create Rule Set Dialog */}
      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent className="!w-[min(90vw,500px)] !max-w-none max-h-[85vh] flex flex-col p-0 gap-0 cyber-dialog border border-border rounded-lg">
          <DialogHeader className="px-6 py-4 border-b border-border flex-shrink-0 bg-muted">
            <DialogTitle className="flex items-center gap-3 font-mono text-foreground">
              <div className="p-2 bg-primary/20 rounded border border-primary/30">
                <Terminal className="w-5 h-5 text-primary" />
              </div>
              <span className="text-base font-bold uppercase tracking-wider">{translate("rulesPrompts:newRuleSet")}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:name")}</Label>
              <Input value={ruleSetForm.name} onChange={e => setRuleSetForm({ ...ruleSetForm, name: e.target.value })} placeholder={translate("rulesPrompts:ruleSetName")} className="cyber-input" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("common:description")}</Label>
              <Textarea value={ruleSetForm.description} onChange={e => setRuleSetForm({ ...ruleSetForm, description: e.target.value })} placeholder={translate("rulesPrompts:ruleSetDescription")} className="cyber-input" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:languages")}</Label>
                <Select value={ruleSetForm.language} onValueChange={v => setRuleSetForm({ ...ruleSetForm, language: v })}>
                  <SelectTrigger className="cyber-input"><SelectValue /></SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">
                    {LANGUAGES.map(l => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:ruleType")}</Label>
                <Select value={ruleSetForm.rule_type} onValueChange={v => setRuleSetForm({ ...ruleSetForm, rule_type: v })}>
                  <SelectTrigger className="cyber-input"><SelectValue /></SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">
                    {RULE_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter className="flex-shrink-0 flex justify-end gap-3 px-6 py-4 bg-muted border-t border-border">
            <Button variant="outline" onClick={() => setShowCreateDialog(false)} className="cyber-btn-outline">{translate("common:cancel")}</Button>
            <Button onClick={handleCreateRuleSet} className="cyber-btn-primary">{translate("rulesPrompts:create")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Rule Set Dialog */}
      <Dialog open={showEditDialog} onOpenChange={setShowEditDialog}>
        <DialogContent className="!w-[min(90vw,500px)] !max-w-none max-h-[85vh] flex flex-col p-0 gap-0 cyber-dialog border border-border rounded-lg">
          <DialogHeader className="px-6 py-4 border-b border-border flex-shrink-0 bg-muted">
            <DialogTitle className="flex items-center gap-3 font-mono text-foreground">
              <div className="p-2 bg-primary/20 rounded border border-primary/30">
                <Edit className="w-5 h-5 text-primary" />
              </div>
              <span className="text-base font-bold uppercase tracking-wider">{translate("rulesPrompts:editRuleSet")}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:nameLabel")}</Label>
              <Input value={ruleSetForm.name} onChange={e => setRuleSetForm({ ...ruleSetForm, name: e.target.value })} className="cyber-input" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("common:description")}</Label>
              <Textarea value={ruleSetForm.description} onChange={e => setRuleSetForm({ ...ruleSetForm, description: e.target.value })} className="cyber-input" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:languages")}</Label>
                <Select value={ruleSetForm.language} onValueChange={v => setRuleSetForm({ ...ruleSetForm, language: v })}>
                  <SelectTrigger className="cyber-input"><SelectValue /></SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">{LANGUAGES.map(l => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:ruleType")}</Label>
                <Select value={ruleSetForm.rule_type} onValueChange={v => setRuleSetForm({ ...ruleSetForm, rule_type: v })}>
                  <SelectTrigger className="cyber-input"><SelectValue /></SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">{RULE_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter className="flex-shrink-0 flex justify-end gap-3 px-6 py-4 bg-muted border-t border-border">
            <Button variant="outline" onClick={() => setShowEditDialog(false)} className="cyber-btn-outline">{translate("common:cancel")}</Button>
            <Button onClick={handleUpdateRuleSet} className="cyber-btn-primary">{translate("common:save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rule Edit Dialog */}
      <Dialog open={showRuleDialog} onOpenChange={setShowRuleDialog}>
        <DialogContent className="!w-[min(90vw,700px)] !max-w-none max-h-[85vh] flex flex-col p-0 gap-0 cyber-dialog border border-border rounded-lg">
          <DialogHeader className="px-6 py-4 border-b border-border flex-shrink-0 bg-muted">
            <DialogTitle className="flex items-center gap-3 font-mono text-foreground">
              <div className="p-2 bg-primary/20 rounded border border-primary/30">
                <Code className="w-5 h-5 text-primary" />
              </div>
              <span className="text-base font-bold uppercase tracking-wider">{selectedRule ? translate("rulesPrompts:editRule") : translate("rulesPrompts:addRule")}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:ruleId")}</Label>
                <Input value={ruleForm.rule_code} onChange={e => setRuleForm({ ...ruleForm, rule_code: e.target.value })} placeholder={translate("rulesPrompts:eGSec001")} className="cyber-input" />
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:ruleName")}</Label>
                <Input value={ruleForm.name} onChange={e => setRuleForm({ ...ruleForm, name: e.target.value })} placeholder={translate("rulesPrompts:ruleNameLabel")} className="cyber-input" />
              </div>
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("common:description")}</Label>
              <Textarea value={ruleForm.description} onChange={e => setRuleForm({ ...ruleForm, description: e.target.value })} placeholder={translate("rulesPrompts:ruleDescription")} className="cyber-input" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:category")}</Label>
                <Select value={ruleForm.category} onValueChange={v => setRuleForm({ ...ruleForm, category: v })}>
                  <SelectTrigger className="cyber-input"><SelectValue /></SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">{CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:severity")}</Label>
                <Select value={ruleForm.severity} onValueChange={v => setRuleForm({ ...ruleForm, severity: v })}>
                  <SelectTrigger className="cyber-input"><SelectValue /></SelectTrigger>
                  <SelectContent className="cyber-dialog border-border">{SEVERITIES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:customDetectionPrompt")}</Label>
              <Textarea value={ruleForm.custom_prompt} onChange={e => setRuleForm({ ...ruleForm, custom_prompt: e.target.value })} placeholder={translate("rulesPrompts:aCustomPromptToGuideLlmDetection")} rows={3} className="cyber-input" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("common:remediation")}</Label>
              <Textarea value={ruleForm.fix_suggestion} onChange={e => setRuleForm({ ...ruleForm, fix_suggestion: e.target.value })} placeholder={translate("rulesPrompts:remediationTemplate")} rows={2} className="cyber-input" />
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold text-muted-foreground uppercase">{translate("rulesPrompts:references")}</Label>
              <Input value={ruleForm.reference_url} onChange={e => setRuleForm({ ...ruleForm, reference_url: e.target.value })} placeholder={translate("rulesPrompts:eGHttpsOwaspOrg")} className="cyber-input" />
            </div>
          </div>
          <DialogFooter className="flex-shrink-0 flex justify-end gap-3 px-6 py-4 bg-muted border-t border-border">
            <Button variant="outline" onClick={() => setShowRuleDialog(false)} className="cyber-btn-outline">{translate("common:cancel")}</Button>
            <Button onClick={selectedRule ? handleUpdateRule : handleAddRule} className="cyber-btn-primary">{selectedRule ? translate("common:save") : translate("common:add")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Import Dialog */}
      <Dialog open={showImportDialog} onOpenChange={setShowImportDialog}>
        <DialogContent className="!w-[min(90vw,700px)] !max-w-none max-h-[85vh] flex flex-col p-0 gap-0 cyber-dialog border border-border rounded-lg">
          <DialogHeader className="px-6 py-4 border-b border-border flex-shrink-0 bg-muted">
            <DialogTitle className="flex items-center gap-3 font-mono text-foreground">
              <div className="p-2 bg-primary/20 rounded border border-primary/30">
                <Upload className="w-5 h-5 text-primary" />
              </div>
              <div>
                <span className="text-base font-bold uppercase tracking-wider">{translate("rulesPrompts:importRuleSet")}</span>
                <p className="text-xs text-muted-foreground font-normal mt-0.5">{translate("rulesPrompts:pasteExportedJson")}</p>
              </div>
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto p-6">
            <Textarea value={importJson} onChange={e => setImportJson(e.target.value)} placeholder='{"name": "...", "rules": [...]}' rows={15} className="cyber-input font-mono text-sm text-emerald-400" />
          </div>
          <DialogFooter className="flex-shrink-0 flex justify-end gap-3 px-6 py-4 bg-muted border-t border-border">
            <Button variant="outline" onClick={() => setShowImportDialog(false)} className="cyber-btn-outline">{translate("common:cancel")}</Button>
            <Button onClick={handleImport} className="cyber-btn-primary">{translate("rulesPrompts:import")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
