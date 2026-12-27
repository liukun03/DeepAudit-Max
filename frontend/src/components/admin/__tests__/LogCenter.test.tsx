import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { apiClient } from "@/shared/api/serverClient";
import { LogCenter } from "../LogCenter";

const entries = [
  {
    id: "log-1",
    category: "operation",
    level: "info",
    success: true,
    user_id: "member",
    username: "member",
    module: "projects",
    action: "project.create",
    resource_type: "project",
    resource_id: "project-1",
    status_code: 200,
    method: "POST",
    path: "/api/v1/projects",
    ip_address: "10.0.0.8",
    user_agent: "vitest",
    duration_ms: 42,
    detail: JSON.stringify({ name: "Demo" }),
    created_at: "2026-12-27T09:30:00Z",
  },
  {
    id: "log-2",
    category: "security",
    level: "warning",
    success: false,
    user_id: null,
    username: "intruder",
    module: "auth",
    action: "auth.login.failed",
    resource_type: null,
    resource_id: null,
    status_code: 400,
    method: "POST",
    path: "/api/v1/auth/login",
    ip_address: "10.0.0.9",
    user_agent: "curl",
    duration_ms: 12,
    detail: JSON.stringify({ reason: "invalid_credentials" }),
    created_at: "2026-12-27T09:20:00Z",
  },
];

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => vi.restoreAllMocks());

it("lists logs, expands details, filters and shows stats", async () => {
  const get = vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
    if (url === "/logs/stats") {
      return {
        data: {
          total: 2,
          last_24h: 2,
          errors: 1,
          active_users_24h: 1,
          by_category: { operation: 1, security: 1 },
        },
      };
    }
    return { data: { items: entries, total: 2, skip: 0, limit: 20 } };
  });
  const user = userEvent.setup();

  render(
    <MemoryRouter>
      <LogCenter />
    </MemoryRouter>,
  );

  expect(await screen.findByText("Created project")).toBeVisible();
  expect(screen.getByText("Sign-in failed")).toBeVisible();
  expect(await screen.findByText("Total logs")).toBeVisible();
  expect(get).toHaveBeenCalledWith("/logs", { params: { skip: 0, limit: 20 } });

  await user.click(screen.getByRole("button", { name: /Expand details: Created project/ }));
  expect(screen.getByText(/"name": "Demo"/)).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Security" }));
  await waitFor(() => expect(get).toHaveBeenCalledWith("/logs", {
    params: { category: "security", skip: 0, limit: 20 },
  }));
});

it("shows an empty state and exports the filtered logs", async () => {
  const get = vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
    if (url === "/logs/stats") {
      return {
        data: { total: 0, last_24h: 0, errors: 0, active_users_24h: 0, by_category: {} },
      };
    }
    if (url === "/logs/export") {
      return { data: new Blob(["created_at\n"], { type: "text/csv" }) };
    }
    return { data: { items: [], total: 0, skip: 0, limit: 20 } };
  });
  const user = userEvent.setup();

  render(
    <MemoryRouter>
      <LogCenter />
    </MemoryRouter>,
  );

  expect(await screen.findByText("No logs yet")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Export logs" }));
  await waitFor(() => expect(get).toHaveBeenCalledWith(
    "/logs/export",
    expect.objectContaining({ responseType: "blob" }),
  ));
});

it("registers the log center as an admin-only route", async () => {
  const { routeMetadata } = await import("@/app/navigation");
  const route = routeMetadata.find(item => item.path === "/logs");
  expect(route?.adminOnly).toBe(true);
  expect(route ? i18n.t(route.titleKey) : null).toBe("Log Center");
});
