/* eslint-disable */
// Auto-generated from backend FastAPI OpenAPI schema.
// Do not edit manually; run: python3 backend/scripts/export_openapi_types.py

export interface ActiveTaskResponse {
  id: string;
  name?: string | null;
  project_id: string;
  project_name?: string | null;
  status: string;
  current_phase?: string | null;
  progress_percentage: number;
  engine_mode: string;
  tokens_used: number;
  tool_calls_count: number;
  active_duration_ms?: number | null;
  started_at?: string | null;
  updated_at?: string | null;
}

export interface AddMemberRequest {
  user_id?: string | null;
  email?: string | null;
  role?: "admin" | "member" | "viewer";
}

export interface AgentEventResponse {
  id: string;
  task_id: string;
  event_type: string;
  type?: string | null;
  agent_id?: string | null;
  agent_role?: string | null;
  phase?: string | null;
  message?: string | null;
  payload?: Record<string, unknown> | null;
  tool_name?: string | null;
  tool_input?: unknown | null;
  tool_output?: unknown | null;
  tool_duration_ms?: number | null;
  finding_id?: string | null;
  tokens_used?: number;
  metadata?: Record<string, unknown> | null;
  sequence: number;
  timestamp: string;
}

export interface AgentFindingResponse {
  id: string;
  candidate_id?: string | null;
  task_id: string;
  vulnerability_type: string;
  severity: string;
  title: string;
  description?: string | null;
  file_path?: string | null;
  line_start?: number | null;
  line_end?: number | null;
  code_snippet?: string | null;
  status?: string;
  is_verified?: boolean;
  has_poc?: boolean;
  poc_code?: string | null;
  suggestion?: string | null;
  fix_code?: string | null;
  ai_explanation?: string | null;
  ai_confidence?: number | null;
  cwe_id?: string | null;
  original_severity?: string | null;
  evidence_chain?: Array<Record<string, unknown>> | null;
  hard_gate_passed?: boolean | null;
  critic_verdict?: string | null;
  critic_confidence?: number | null;
  critic_reasoning?: string | null;
  counter_evidence?: Array<Record<string, unknown>> | null;
  attack_preconditions?: string | null;
  verification_tier?: string;
  poc_output?: string | null;
  poc_steps?: Array<string> | null;
  slice_id?: string | null;
  signal_id?: string | null;
  fix_description?: string | null;
  translation?: Record<string, unknown> | null;
  created_at: string;
}

export interface AgentTaskCreate {
  /** 项目 ID */
  project_id: string;
  /** 任务名称 */
  name?: string | null;
  /** 任务描述 */
  description?: string | null;
  analysis_mode?: "agent_audit" | "file_scan";
  engine_mode?: "standard" | "deep_joern" | "deep_codeql";
  audit_profile?: "standard" | "deep" | null;
  role_model_overrides?: RoleModelOverrides | null;
  max_concurrency?: number;
  audit_scope?: Record<string, unknown> | null;
  target_vulnerabilities?: Array<string> | null;
  verification_level?: string;
  branch_name?: string | null;
  exclude_patterns?: Array<string> | null;
  target_files?: Array<string> | null;
  max_iterations?: number;
  token_budget?: number | null;
  timeout_seconds?: number | null;
  llm_config_id?: string | null;
  rule_set_id?: string | null;
  prompt_template_id?: string | null;
}

export interface AgentTaskResponse {
  id: string;
  project_id: string;
  project_name?: string | null;
  created_by?: string | null;
  creator?: UserSummary | null;
  name?: string | null;
  description?: string | null;
  task_type?: string;
  analysis_mode?: string;
  rule_set_id?: string | null;
  prompt_template_id?: string | null;
  status: string;
  current_phase?: string | null;
  current_step?: string | null;
  engine_version?: string;
  engine_mode?: string;
  audit_profile?: string;
  role_model_overrides?: Record<string, string>;
  max_concurrency?: number;
  token_budget?: number | null;
  timeout_seconds?: number | null;
  repo_stats?: Record<string, unknown> | null;
  attack_surface_summary?: Record<string, unknown> | null;
  slices_total?: number;
  slices_completed?: number;
  signals_total?: number;
  signals_triaged?: number;
  findings_rejected_fp?: number;
  tokens_prompt?: number;
  tokens_completion?: number;
  tokens_cached?: number;
  estimated_cost_usd?: number | null;
  estimated_cost_cny?: number | null;
  total_files?: number;
  indexed_files?: number;
  analyzed_files?: number;
  files_with_findings?: number;
  total_chunks?: number;
  findings_count?: number;
  verified_count?: number;
  false_positive_count?: number;
  total_iterations?: number;
  tool_calls_count?: number;
  tokens_used?: number;
  critical_count?: number;
  high_count?: number;
  medium_count?: number;
  low_count?: number;
  quality_score?: number;
  security_score?: number | null;
  progress_percentage?: number;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  active_duration_ms?: number | null;
  /** UTC anchor for advancing active_duration_ms between running snapshots. */
  run_started_at?: string | null;
  audit_scope?: Record<string, unknown> | null;
  target_vulnerabilities?: Array<string> | null;
  verification_level?: string | null;
  exclude_patterns?: Array<string> | null;
  target_files?: Array<string> | null;
  error_message?: string | null;
  llm_config_id?: string | null;
}

export interface AgentTaskResumeRequest {
  checkpoint_id?: string | null;
  token_budget?: number | null;
  additional_token_budget?: number | null;
  timeout_seconds?: number | null;
}

export interface AgentTreeNodeResponse {
  id: string;
  agent_id: string;
  agent_name: string;
  agent_type: string;
  role?: string | null;
  slice_id?: string | null;
  parent_agent_id?: string | null;
  depth?: number;
  task_description?: string | null;
  knowledge_modules?: Array<string> | null;
  status?: string;
  result_summary?: string | null;
  findings_count?: number;
  iterations?: number;
  tokens_used?: number;
  tool_calls?: number;
  duration_ms?: number | null;
  children?: Array<AgentTreeNodeResponse>;
}

export interface AgentTreeResponse {
  task_id: string;
  root_agent_id?: string | null;
  total_agents?: number;
  running_agents?: number;
  completed_agents?: number;
  failed_agents?: number;
  total_findings?: number;
  nodes?: Array<AgentTreeNodeResponse>;
}

export interface AuditBlackboardNoteResponse {
  id: string;
  task_id: string;
  note_type: string;
  note_key: string;
  payload: Record<string, unknown>;
  author_agent_id?: string | null;
  created_at: string;
}

/** 创建审计规则 */
export interface AuditRuleCreate {
  /** 规则标识 */
  rule_code: string;
  /** 规则名称 */
  name: string;
  /** 规则描述 */
  description?: string | null;
  /** 规则类别: security/bug/performance/style/maintainability */
  category: string;
  /** 严重程度: critical/high/medium/low */
  severity?: string;
  /** 自定义检测提示词 */
  custom_prompt?: string | null;
  /** 修复建议模板 */
  fix_suggestion?: string | null;
  /** 参考链接 */
  reference_url?: string | null;
  /** 是否启用 */
  enabled?: boolean;
  /** 排序权重 */
  sort_order?: number;
}

/** 审计规则响应 */
export interface AuditRuleResponse {
  /** 规则标识 */
  rule_code: string;
  /** 规则名称 */
  name: string;
  /** 规则描述 */
  description?: string | null;
  /** 规则类别: security/bug/performance/style/maintainability */
  category: string;
  /** 严重程度: critical/high/medium/low */
  severity?: string;
  /** 自定义检测提示词 */
  custom_prompt?: string | null;
  /** 修复建议模板 */
  fix_suggestion?: string | null;
  /** 参考链接 */
  reference_url?: string | null;
  /** 是否启用 */
  enabled?: boolean;
  /** 排序权重 */
  sort_order?: number;
  id: string;
  rule_set_id: string;
  created_at?: string | null;
  updated_at?: string | null;
}

/** 创建审计规则集 */
export interface AuditRuleSetCreate {
  /** 规则集名称 */
  name: string;
  /** 规则集描述 */
  description?: string | null;
  /** 适用语言 */
  language?: string;
  /** 规则集类型: security/quality/performance/custom */
  rule_type?: string;
  /** 严重程度权重 */
  severity_weights?: Record<string, number> | null;
  /** 是否启用 */
  is_active?: boolean;
  /** 排序权重 */
  sort_order?: number;
  /** 规则列表 */
  rules?: Array<AuditRuleCreate> | null;
}

/** 规则集导入格式 */
export interface AuditRuleSetImport {
  name: string;
  description?: string | null;
  language?: string;
  rule_type?: string;
  severity_weights?: Record<string, number> | null;
  rules: Array<AuditRuleCreate>;
}

/** 审计规则集列表响应 */
export interface AuditRuleSetListResponse {
  items: Array<AuditRuleSetResponse>;
  total: number;
}

/** 审计规则集响应 */
export interface AuditRuleSetResponse {
  /** 规则集名称 */
  name: string;
  /** 规则集描述 */
  description?: string | null;
  /** 适用语言 */
  language?: string;
  /** 规则集类型: security/quality/performance/custom */
  rule_type?: string;
  /** 严重程度权重 */
  severity_weights?: Record<string, number> | null;
  /** 是否启用 */
  is_active?: boolean;
  /** 排序权重 */
  sort_order?: number;
  id: string;
  is_default?: boolean;
  is_system?: boolean;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  rules?: Array<AuditRuleResponse>;
  rules_count?: number;
  enabled_rules_count?: number;
}

/** 更新审计规则集 */
export interface AuditRuleSetUpdate {
  name?: string | null;
  description?: string | null;
  language?: string | null;
  rule_type?: string | null;
  severity_weights?: Record<string, number> | null;
  is_default?: boolean | null;
  is_active?: boolean | null;
  sort_order?: number | null;
}

/** 更新审计规则 */
export interface AuditRuleUpdate {
  rule_code?: string | null;
  name?: string | null;
  description?: string | null;
  category?: string | null;
  severity?: string | null;
  custom_prompt?: string | null;
  fix_suggestion?: string | null;
  reference_url?: string | null;
  enabled?: boolean | null;
  sort_order?: number | null;
}

export interface AuditSastSignalResponse {
  id: string;
  task_id: string;
  tool_name: string;
  rule_id: string;
  cwe_id?: string | null;
  severity: string;
  file_path: string;
  line_start?: number | null;
  line_end?: number | null;
  message: string;
  snippet?: string | null;
  cluster_key?: string | null;
  triage_status: string;
  linked_finding_id?: string | null;
}

export interface AuditSliceResponse {
  id: string;
  task_id: string;
  slice_key: string;
  slice_type: string;
  title: string;
  priority: string;
  target_files?: Array<string>;
  entry_points?: Array<string>;
  signal_ids?: Array<string>;
  status: string;
  assigned_agent_id?: string | null;
  findings_count?: number;
  duration_ms?: number | null;
}

export interface BackendProcessResourcesResponse {
  pid: number;
  cpu_percent?: number | null;
  memory_usage_bytes?: number | null;
  threads?: number | null;
  uptime_seconds?: number | null;
}

export interface Body_import_database_api_v1_database_import_post {
  file: string;
}

export interface Body_login_api_v1_auth_login_post {
  grant_type?: string | null;
  username: string;
  password: string;
  scope?: string;
  client_id?: string | null;
  client_secret?: string | null;
}

export interface Body_upload_project_zip_api_v1_projects__id__zip_post {
  file: string;
}

export interface CheckpointDetailResponse {
  id: string;
  agent_id: string;
  agent_name: string;
  agent_type: string;
  iteration?: number;
  status: string;
  total_tokens?: number;
  tool_calls?: number;
  findings_count?: number;
  checkpoint_type?: string;
  checkpoint_name?: string | null;
  created_at?: string | null;
  task_id: string;
  parent_agent_id?: string | null;
  state_data?: Record<string, unknown>;
  metadata?: Record<string, unknown> | null;
}

export interface CheckpointResponse {
  id: string;
  agent_id: string;
  agent_name: string;
  agent_type: string;
  iteration?: number;
  status: string;
  total_tokens?: number;
  tool_calls?: number;
  findings_count?: number;
  checkpoint_type?: string;
  checkpoint_name?: string | null;
  created_at?: string | null;
}

export interface ContainerActionResponse {
  message: string;
  container: ManagedContainerResponse;
}

/** 数据库导出响应 */
export interface DatabaseExportResponse {
  export_date: string;
  user_id: string;
  data: Record<string, unknown>;
}

/** 数据库健康检查响应 */
export interface DatabaseHealthResponse {
  status: string;
  database_connected: boolean;
  total_records: number;
  issues: Array<string>;
  warnings: Array<string>;
}

/** 数据库统计信息响应 */
export interface DatabaseStatsResponse {
  total_projects: number;
  active_projects: number;
  total_tasks: number;
  completed_tasks: number;
  pending_tasks: number;
  running_tasks: number;
  failed_tasks: number;
  total_issues: number;
  open_issues: number;
  resolved_issues: number;
  critical_issues: number;
  high_issues: number;
  medium_issues: number;
  low_issues: number;
  total_analyses: number;
  total_members: number;
  has_config: boolean;
}

export interface DockerStatusResponse {
  available: boolean;
  error?: string | null;
  running_containers?: number;
  stopped_containers?: number;
  running_services?: number;
  stopped_services?: number;
  unhealthy_services?: number;
}

export interface EngineStatusResponse {
  status: "active" | "idle";
  version: string;
  worker_instance: string;
  worker_pid: number;
  supported_modes: Array<string>;
}

export interface FindingTranslationResponse {
  finding_id: string;
  locale?: string;
  translation: Record<string, unknown>;
  model?: string | null;
  cached?: boolean;
}

export interface FindingUpdateRequest {
  status: string;
}

export interface HTTPValidationError {
  detail?: Array<ValidationError>;
}

export interface InstantAnalysisRequest {
  code: string;
  language: string;
  prompt_template_id?: string | null;
  llm_config_id?: string | null;
}

export interface InstantAnalysisResponse {
  id: string;
  user_id?: string | null;
  username?: string | null;
  full_name?: string | null;
  email?: string | null;
  sequence?: number;
  language: string;
  issues_count: number;
  quality_score: number;
  analysis_time: number;
  analysis_result: string;
  created_at: string;
  status?: string;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  prompt_template_id?: string | null;
  llm_config_id?: string | null;
}

/** 创建模型配置 */
export interface LLMConfigProfileCreate {
  name: string;
  llmConfig: LLMConfigSchema;
  isEnabled?: boolean;
  isPublic?: boolean;
  isDefault?: boolean;
}

/** 更新模型配置 */
export interface LLMConfigProfileUpdate {
  name?: string | null;
  llmConfig?: LLMConfigSchema | null;
  isEnabled?: boolean | null;
  isPublic?: boolean | null;
  isDefault?: boolean | null;
}

/** LLM配置Schema */
export interface LLMConfigSchema {
  llmProvider?: string | null;
  llmApiKey?: string | null;
  llmModel?: string | null;
  llmBaseUrl?: string | null;
  llmTimeout?: number | null;
  llmTemperature?: number | null;
  llmTopP?: number | null;
  llmMaxTokens?: number | null;
  llmCustomHeaders?: string | null;
  llmReasoningEffort?: "" | "none" | "low" | "medium" | "high" | "xhigh" | "max" | null;
  llmFirstTokenTimeout?: number | null;
  llmStreamTimeout?: number | null;
  agentTimeout?: number | null;
  subAgentTimeout?: number | null;
  toolTimeout?: number | null;
  geminiApiKey?: string | null;
  openaiApiKey?: string | null;
  openrouterApiKey?: string | null;
  siliconflowApiKey?: string | null;
  xaiApiKey?: string | null;
  mistralApiKey?: string | null;
  groqApiKey?: string | null;
  togetherApiKey?: string | null;
  fireworksApiKey?: string | null;
  azureApiKey?: string | null;
  claudeApiKey?: string | null;
  qwenApiKey?: string | null;
  deepseekApiKey?: string | null;
  zhipuApiKey?: string | null;
  moonshotApiKey?: string | null;
  baiduApiKey?: string | null;
  minimaxApiKey?: string | null;
  doubaoApiKey?: string | null;
  ollamaBaseUrl?: string | null;
}

/** 获取可用模型列表请求 */
export interface LLMModelsRequest {
  provider: string;
  apiKey?: string | null;
  baseUrl?: string | null;
  customHeaders?: string | null;
  configId?: string | null;
}

/** 可用模型列表响应 */
export interface LLMModelsResponse {
  success: boolean;
  message: string;
  models?: Array<string>;
}

/** LLM测试请求 */
export interface LLMTestRequest {
  provider: string;
  apiKey?: string | null;
  model?: string | null;
  baseUrl?: string | null;
  reasoningEffort?: "" | "none" | "low" | "medium" | "high" | "xhigh" | "max" | null;
  topP?: number | null;
  customHeaders?: string | null;
  configId?: string | null;
}

/** LLM测试响应 */
export interface LLMTestResponse {
  success: boolean;
  message: string;
  model?: string | null;
  response?: string | null;
  debug?: Record<string, unknown> | null;
}

export interface LogEntryListResponse {
  items: Array<LogEntryResponse>;
  total: number;
  skip: number;
  limit: number;
}

export interface LogEntryResponse {
  id: string;
  category: string;
  level: string;
  success: boolean;
  user_id?: string | null;
  username?: string | null;
  module?: string | null;
  action: string;
  resource_type?: string | null;
  resource_id?: string | null;
  status_code?: number | null;
  method?: string | null;
  path?: string | null;
  ip_address?: string | null;
  user_agent?: string | null;
  duration_ms?: number | null;
  detail?: string | null;
  created_at?: string | null;
}

export interface LogStatsResponse {
  total?: number;
  last_24h?: number;
  errors?: number;
  active_users_24h?: number;
  by_category?: Record<string, number>;
}

export interface ManagedContainerResponse {
  id: string;
  name: string;
  kind: "service" | "sandbox";
  service?: string | null;
  status: string;
  health_status?: string | null;
  image: string;
  task_id?: string | null;
  task_name?: string | null;
  project_id?: string | null;
  project_name?: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  run_id?: string | null;
  created_at?: string | null;
  started_at?: string | null;
  uptime_seconds?: number | null;
  cpu_percent?: number | null;
  memory_usage_bytes?: number | null;
  memory_limit_bytes?: number | null;
  memory_percent?: number | null;
  restart_count?: number;
  exit_code?: number | null;
  metrics_error?: string | null;
  can_start: boolean;
  can_stop: boolean;
  can_restart: boolean;
}

export interface MemberCandidateSchema {
  id: string;
  username?: string | null;
  email?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
}

/** 其他配置Schema */
export interface OtherConfigSchema {
  githubToken?: string | null;
  gitlabToken?: string | null;
  giteaToken?: string | null;
  bitbucketToken?: string | null;
  gitblitToken?: string | null;
  maxAnalyzeFiles?: number | null;
  llmConcurrency?: number | null;
  llmGapMs?: number | null;
  outputLanguage?: string | null;
}

export interface OwnerSchema {
  id: string;
  username?: string | null;
  email?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  role?: string | null;
}

export interface PerformanceBucketResponse {
  bucket_start: string;
  tokens_used: number;
  tool_calls: number;
  completed_tasks: number;
  failed_tasks: number;
  cancelled_tasks: number;
  avg_active_duration_ms?: number | null;
}

export interface PerformanceSummaryResponse {
  window_hours: number;
  total_tasks: number;
  completed_tasks: number;
  failed_tasks: number;
  cancelled_tasks: number;
  success_rate: number;
  failure_rate: number;
  tokens_used: number;
  tokens_completion: number;
  tokens_per_minute: number;
  output_tokens_per_minute: number;
  estimated_cost_usd: number;
  estimated_cost_cny: number;
  usd_to_cny_rate: number;
  costed_tasks?: number;
  active_duration_ms_total: number;
  avg_active_duration_ms?: number | null;
  duration_sample_count?: number;
  tool_calls_total: number;
  avg_tool_duration_ms?: number | null;
  tool_latency_samples?: number;
}

export interface ProjectCreate {
  name: string;
  source_type?: string | null;
  repository_url?: string | null;
  repository_type?: string | null;
  description?: string | null;
  default_branch?: string | null;
  programming_languages?: Array<string> | null;
}

export interface ProjectMemberSchema {
  id: string;
  project_id: string;
  user_id: string;
  role: string;
  permissions?: string | null;
  joined_at: string;
  created_at: string;
  user?: UserSchema | null;
}

export interface ProjectResponse {
  id: string;
  name: string;
  description?: string | null;
  source_type?: string | null;
  repository_url?: string | null;
  repository_type?: string | null;
  default_branch?: string | null;
  programming_languages?: string | null;
  owner_id: string;
  is_active: boolean;
  created_at: string;
  updated_at?: string | null;
  owner?: OwnerSchema | null;
  current_user_role?: string | null;
  capabilities?: Record<string, boolean> | null;
  task_count?: number | null;
  issue_count?: number | null;
  avg_quality_score?: number | null;
}

export interface ProjectUpdate {
  name?: string | null;
  source_type?: string | null;
  repository_url?: string | null;
  repository_type?: string | null;
  description?: string | null;
  default_branch?: string | null;
  programming_languages?: Array<string> | null;
}

/** 创建提示词模板 */
export interface PromptTemplateCreate {
  /** 模板名称 */
  name: string;
  /** 模板描述 */
  description?: string | null;
  /** 模板类型: system/user/analysis */
  template_type?: string;
  /** 中文提示词 */
  content_zh?: string | null;
  /** 英文提示词 */
  content_en?: string | null;
  /** 模板变量说明 */
  variables?: Record<string, string> | null;
  /** 是否启用 */
  is_active?: boolean;
  /** 排序权重 */
  sort_order?: number;
}

/** 提示词模板列表响应 */
export interface PromptTemplateListResponse {
  items: Array<PromptTemplateResponse>;
  total: number;
}

/** 提示词模板响应 */
export interface PromptTemplateResponse {
  /** 模板名称 */
  name: string;
  /** 模板描述 */
  description?: string | null;
  /** 模板类型: system/user/analysis */
  template_type?: string;
  /** 中文提示词 */
  content_zh?: string | null;
  /** 英文提示词 */
  content_en?: string | null;
  /** 模板变量说明 */
  variables?: Record<string, string> | null;
  /** 是否启用 */
  is_active?: boolean;
  /** 排序权重 */
  sort_order?: number;
  id: string;
  is_default?: boolean;
  is_system?: boolean;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/** 更新提示词模板 */
export interface PromptTemplateUpdate {
  name?: string | null;
  description?: string | null;
  template_type?: string | null;
  content_zh?: string | null;
  content_en?: string | null;
  variables?: Record<string, string> | null;
  is_default?: boolean | null;
  is_active?: boolean | null;
  sort_order?: number | null;
}

/** 提示词测试请求 */
export interface PromptTestRequest {
  /** 提示词内容 */
  content: string;
  /** 编程语言 */
  language?: string;
  /** 测试代码 */
  code: string;
  /** 输出语言: zh/en */
  output_language?: string;
  /** 模型配置 ID，不指定时使用默认配置 */
  llm_config_id?: string | null;
}

/** 提示词测试响应 */
export interface PromptTestResponse {
  success: boolean;
  result?: Record<string, unknown> | null;
  error?: string | null;
  execution_time?: number | null;
}

export interface QueueLeaseOwnerResponse {
  worker_id: string;
  running_jobs: number;
}

export interface QueueOverviewResponse {
  checked_at: string;
  counts: Record<string, number>;
  by_kind: Record<string, Record<string, number>>;
  oldest_queued_at?: string | null;
  oldest_queued_age_seconds?: number | null;
  lease_owners: Array<QueueLeaseOwnerResponse>;
  running_jobs: Array<QueueRunningJobResponse>;
  running_jobs_total?: number;
}

export interface QueueRunningJobResponse {
  id: string;
  kind: string;
  task_id: string;
  lease_owner?: string | null;
  lease_expires_at?: string | null;
  attempts?: number;
  priority?: number;
}

export interface RegisterRequest {
  username?: string | null;
  email?: string | null;
  password: string;
  full_name: string;
}

export interface ReportJobCreateRequest {
  format?: "markdown" | "json" | "html" | "pdf";
  locale?: string;
  include_code_snippets?: boolean;
  include_remediation?: boolean;
  include_metadata?: boolean;
  compact?: boolean;
}

export interface ReportJobResponse {
  id: string;
  task_id: string;
  task_name: string;
  project_id: string;
  format: string;
  locale: string;
  status: string;
  progress_current?: number;
  progress_total?: number;
  error_message?: string | null;
  filename?: string | null;
  media_type?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export interface ReportTranslationStatusResponse {
  task_id: string;
  total_findings: number;
  translated_findings: number;
  missing_findings: number;
}

export interface RoleModelOverrides {
  architect?: string | null;
  hunter?: string | null;
  critic?: string | null;
  verifier?: string | null;
}

export interface RuntimePerformanceWindowResponse {
  performance: PerformanceSummaryResponse;
  performance_trend: Array<PerformanceBucketResponse>;
}

export interface RuntimeResourcesResponse {
  available: boolean;
  error?: string | null;
  platform?: string | null;
  is_container?: boolean;
  cpu_percent?: number | null;
  cpu_count?: number | null;
  memory_used_bytes?: number | null;
  memory_total_bytes?: number | null;
  memory_percent?: number | null;
  disk_path?: string;
  disk_used_bytes?: number | null;
  disk_total_bytes?: number | null;
  disk_percent?: number | null;
  load_average?: Array<number> | null;
  backend_process: BackendProcessResourcesResponse;
}

export interface RuntimeSnapshotResponse {
  checked_at: string;
  engine: EngineStatusResponse;
  docker: DockerStatusResponse;
  resources: RuntimeResourcesResponse;
  containers: Array<ManagedContainerResponse>;
  services: Array<ManagedContainerResponse>;
  queue: QueueOverviewResponse;
  performance_windows: Record<string, RuntimePerformanceWindowResponse>;
  active_task_count: number;
  queued_task_count: number;
  active_tasks: Array<ActiveTaskResponse>;
}

export interface SSHKeyGenerateResponse {
  public_key: string;
  message: string;
}

export interface SSHKeyResponse {
  has_key: boolean;
  public_key?: string | null;
  fingerprint?: string | null;
}

export interface SSHKeyTestRequest {
  repo_url: string;
}

export interface SSHKeyTestResponse {
  success: boolean;
  message: string;
  output?: string | null;
}

export interface StatsResponse {
  total_projects: number;
  active_projects: number;
  total_tasks: number;
  completed_tasks: number;
  total_issues: number;
  resolved_issues: number;
  avg_quality_score?: number;
  issues_by_type: Record<string, number>;
}

export interface SystemSettingsResponse {
  publicRegistrationEnabled: boolean;
  registrationApprovalRequired: boolean;
  modelAllowedEndpoints: Array<string>;
  enabledEngines: Array<string>;
  instantAnalysisMaxConcurrentPerProfile: number;
  sandboxMemoryLimitMb: number;
  sandboxCpuLimit: number;
  sandboxPidsLimit: number;
  findingTranslationEnabled: boolean;
  findingTranslationLlmConfigId: string;
  logModelCallsEnabled?: boolean;
  logRetentionDays?: number;
}

export interface SystemSettingsUpdate {
  publicRegistrationEnabled?: boolean | null;
  registrationApprovalRequired?: boolean | null;
  modelAllowedEndpoints?: Array<string> | null;
  enabledEngines?: unknown;
  instantAnalysisMaxConcurrentPerProfile?: unknown;
  sandboxMemoryLimitMb?: unknown;
  sandboxCpuLimit?: unknown;
  sandboxPidsLimit?: unknown;
  findingTranslationEnabled?: boolean | null;
  findingTranslationLlmConfigId?: unknown;
  logModelCallsEnabled?: boolean | null;
  logRetentionDays?: unknown;
}

export interface TaskSummaryResponse {
  task_id: string;
  status: string;
  progress_percentage: number;
  security_score: number;
  quality_score: number;
  statistics: Record<string, number>;
  severity_distribution: Record<string, number>;
  vulnerability_types: Record<string, Record<string, number>>;
  duration_seconds?: number | null;
}

export interface Token {
  access_token: string;
  token_type: string;
  must_change_password?: boolean;
}

export interface UpdateMemberRequest {
  role?: "admin" | "member" | "viewer" | null;
  permissions?: string | null;
}

export interface User {
  username?: string | null;
  email?: string | null;
  is_active?: boolean | null;
  is_superuser?: boolean;
  full_name?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  role?: "admin" | "member";
  github_username?: string | null;
  gitlab_username?: string | null;
  id: string;
  approval_status?: "pending" | "approved";
  must_change_password?: boolean;
  created_at?: unknown | null;
  updated_at?: unknown | null;
}

/** 用户配置请求 */
export interface UserConfigRequest {
  llmConfig?: LLMConfigSchema | null;
  otherConfig?: OtherConfigSchema | null;
}

/** 用户配置响应 */
export interface UserConfigResponse {
  id: string;
  user_id: string;
  llmConfig: Record<string, unknown>;
  otherConfig: Record<string, unknown>;
  created_at: string;
  updated_at?: string | null;
  hasEnvApiKey?: boolean;
  envProvider?: string;
  allowCustomEndpoints?: boolean;
}

export interface UserCreate {
  username?: string | null;
  email?: string | null;
  is_active?: boolean | null;
  is_superuser?: boolean | null;
  full_name: string;
  phone?: string | null;
  avatar_url?: string | null;
  role?: "admin" | "member" | null;
  github_username?: string | null;
  gitlab_username?: string | null;
  password?: string;
}

export interface UserListResponse {
  users: Array<User>;
  total: number;
  skip: number;
  limit: number;
}

export interface UserSchema {
  id: string;
  username?: string | null;
  email?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  role?: string | null;
}

/** Minimal user identity that is safe to embed in shared task responses. */
export interface UserSummary {
  id: string;
  username?: string | null;
  email?: string | null;
  full_name?: string | null;
}

export interface UserUpdate {
  username?: string | null;
  email?: string | null;
  is_active?: boolean | null;
  is_superuser?: boolean | null;
  full_name?: string | null;
  phone?: string | null;
  avatar_url?: string | null;
  role?: "admin" | "member" | null;
  github_username?: string | null;
  gitlab_username?: string | null;
  password?: string | null;
}

export interface ValidationError {
  loc: Array<string | number>;
  msg: string;
  type: string;
}

export interface ZipFileMetaResponse {
  has_file: boolean;
  original_filename?: string | null;
  file_size?: number | null;
  uploaded_at?: string | null;
}
