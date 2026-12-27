const entries = [
  {
    titleKey: "common:agentAudit",
    path: "/",
    page: "AgentAudit",
    visible: true,
  },
  {
    titleKey: "common:agentAuditTask",
    path: "/agent-audit/:taskId?",
    page: "AgentAudit",
    visible: false,
  },
  {
    titleKey: "common:dashboard",
    path: "/dashboard",
    page: "Dashboard",
    visible: true,
  },
  {
    titleKey: "common:projects",
    path: "/projects",
    page: "Projects",
    visible: true,
  },
  {
    titleKey: "common:projectDetails",
    path: "/projects/:id",
    page: "ProjectDetail",
    visible: false,
  },
  {
    titleKey: "agent:taskList",
    path: "/agent-audit/tasks",
    page: "AgentTasks",
    visible: true,
  },
  {
    titleKey: "common:instantAnalysis",
    path: "/instant-analysis",
    page: "InstantAnalysis",
    visible: true,
  },
  {
    titleKey: "common:auditConfig",
    path: "/audit-rules",
    page: "AuditConfig",
    visible: true,
    aliasPaths: ["/prompts"],
  },
  {
    titleKey: "rulesPrompts:promptTemplatesTab",
    path: "/prompts",
    page: "AuditConfig",
    visible: false,
  },
  {
    titleKey: "common:personalSettings",
    path: "/settings",
    page: "Settings",
    visible: true,
  },
  {
    titleKey: "common:systemSettings",
    path: "/system-settings",
    page: "SystemSettings",
    visible: true,
    adminOnly: true,
  },
  {
    titleKey: "admin:logCenter",
    path: "/logs",
    page: "LogCenter",
    visible: true,
    adminOnly: true,
  },
  {
    titleKey: "admin:runtimeMonitor",
    path: "/admin/runtime",
    page: "RuntimeMonitor",
    visible: true,
    adminOnly: true,
  },
  {
    titleKey: "common:userManagement",
    path: "/admin",
    page: "AdminDashboard",
    visible: true,
    adminOnly: true,
  },
  {
    titleKey: "common:recycleBin",
    path: "/recycle-bin",
    page: "RecycleBin",
    visible: true,
  },
  {
    titleKey: "common:account",
    path: "/account",
    page: "Account",
    visible: false, // 不在主导航显示，在侧边栏底部单独显示
  },
] as const;

export const routeMetadata: ReadonlyArray<typeof entries[number] & { adminOnly?: boolean }> = entries;
