import { lazy, type ReactNode } from "react";
import { routeMetadata } from "./navigation";

export interface RouteConfig {
  titleKey: string;
  path: string;
  element: ReactNode;
  visible?: boolean;
  adminOnly?: boolean;
  aliasPaths?: readonly string[];
}

const pages = {
  Dashboard: lazy(() => import("@/pages/Dashboard")),
  Projects: lazy(() => import("@/pages/Projects")),
  ProjectDetail: lazy(() => import("@/pages/ProjectDetail")),
  RecycleBin: lazy(() => import("@/pages/RecycleBin")),
  InstantAnalysis: lazy(() => import("@/pages/InstantAnalysis")),
  AgentAudit: lazy(() => import("@/pages/AgentAudit")),
  AgentTasks: lazy(() => import("@/pages/AgentTasks")),
  RuntimeMonitor: lazy(() => import("@/pages/RuntimeMonitor")),
  LogCenter: lazy(() => import("@/pages/LogCenter")),
  AdminDashboard: lazy(() => import("@/pages/AdminDashboard")),
  SystemSettings: lazy(() => import("@/pages/SystemSettings")),
  Settings: lazy(() => import("@/pages/Settings")),
  Account: lazy(() => import("@/pages/Account")),
  AuditConfig: lazy(() => import("@/pages/AuditConfig")),
};

const routes: RouteConfig[] = routeMetadata.map(({ page, ...route }) => {
  const Page = pages[page];
  return { ...route, element: <Page /> };
});

export default routes;
