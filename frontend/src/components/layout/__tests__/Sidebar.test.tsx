import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { routeMetadata } from "@/app/navigation";
import { AdminRoute } from "@/app/AdminRoute";
import i18n from "@/i18n";
import Sidebar from "../Sidebar";

const auth = { isAdmin: true, isLoading: false };
vi.mock("@/shared/context/AuthContext", () => ({ useAuth: () => auth }));
beforeEach(() => { auth.isAdmin = true; auth.isLoading = false; });

it("keeps personal settings visible but hides admin menus for members", () => {
  auth.isAdmin = false;
  const nav = within(renderSidebar(false));
  expect(nav.queryByRole("link", { name: i18n.t("common:userManagement") })).toBeNull();
  expect(nav.queryByRole("link", { name: i18n.t("admin:runtimeMonitor") })).toBeNull();
  expect(nav.queryByRole("link", { name: i18n.t("admin:logCenter") })).toBeNull();
  expect(nav.queryByRole("link", { name: i18n.t("common:systemSettings") })).toBeNull();
  expect(nav.getByRole("link", { name: i18n.t("common:personalSettings") })).toHaveAttribute("href", "/settings");
  expect(routeMetadata.filter(route => route.adminOnly).map(route => route.path)).toEqual([
    "/system-settings",
    "/logs",
    "/admin/runtime",
    "/admin",
  ]);
});

it("shows separate system settings, runtime monitoring, and user management menus to administrators", () => {
  auth.isAdmin = true;
  const nav = within(renderSidebar(false));
  expect(nav.getByRole("link", { name: i18n.t("common:systemSettings") })).toHaveAttribute("href", "/system-settings");
  expect(nav.getByRole("link", { name: i18n.t("admin:logCenter") })).toHaveAttribute("href", "/logs");
  expect(nav.getByRole("link", { name: i18n.t("admin:runtimeMonitor") })).toHaveAttribute("href", "/admin/runtime");
  expect(nav.getByRole("link", { name: i18n.t("common:userManagement") })).toHaveAttribute("href", "/admin");
});

it.each([
  ["/admin", true],
  ["/admin", false],
  ["/admin/runtime", true],
  ["/admin/runtime", false],
])("waits for the profile and guards a direct %s visit with admin=%s", async (path, isAdmin) => {
  auth.isAdmin = isAdmin;
  auth.isLoading = true;
  const view = () => <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path={path} element={<AdminRoute><div>admin page</div></AdminRoute>} />
      <Route path="/settings" element={<div>settings page</div>} />
    </Routes>
  </MemoryRouter>;
  const { rerender } = render(view());
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.queryByText("admin page")).toBeNull();
  auth.isLoading = false;
  rerender(view());
  expect(await screen.findByText(isAdmin ? "admin page" : "settings page")).toBeVisible();
  expect(screen.queryByText(isAdmin ? "settings page" : "admin page")).toBeNull();
});

function renderSidebar(collapsed: boolean, initialEntry = "/") {
  render(
    <MemoryRouter initialEntries={[initialEntry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Sidebar collapsed={collapsed} setCollapsed={vi.fn()} />
    </MemoryRouter>,
  );
  return screen.getByRole("navigation");
}

it("lets the navigation shrink and scroll vertically", () => {
  expect(renderSidebar(false)).toHaveClass(
    "flex-1", "min-h-0", "overflow-y-auto", "overflow-x-hidden", "custom-scrollbar",
  );
});

it.each(["expanded", "collapsed"])("renders every visible route when %s", mode => {
  const collapsed = mode === "collapsed";
  const nav = within(renderSidebar(collapsed));
  const visibleRoutes = routeMetadata.filter(route => route.visible);
  expect(nav.getAllByRole("link")).toHaveLength(visibleRoutes.length);

  for (const { path, titleKey } of visibleRoutes) {
    const label = i18n.t(titleKey);
    const link = nav.getByRole("link", { name: label });
    expect(link).toHaveAttribute("href", path);
    if (collapsed) {
      expect(link).toHaveAttribute("title", label);
      expect(link.querySelector("svg")).toBeVisible();
    } else {
      expect(within(link).getByText(label)).toBeVisible();
    }
  }
});

it("highlights the merged audit config entry on the prompt template route", () => {
  const nav = within(renderSidebar(false, "/prompts"));
  const link = nav.getByRole("link", { name: i18n.t("common:auditConfig") });
  expect(link).toHaveAttribute("href", "/audit-rules");
  expect(link).toHaveAttribute("aria-current", "page");
  expect(nav.queryAllByRole("link", { name: i18n.t("rulesPrompts:promptTemplatesTab") })).toHaveLength(0);
});
