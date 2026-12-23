import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { apiClient } from "@/shared/api/serverClient";
import AdminDashboard from "../AdminDashboard";

const auth = { user: null, refreshUser: vi.fn(), logout: vi.fn() };
vi.mock("@/shared/context/AuthContext", () => ({ useAuth: () => auth }));

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("renders user management directly without embedding runtime monitoring", async () => {
  const get = vi.spyOn(apiClient, "get").mockResolvedValue({
    data: {
      users: [],
      total: 0,
      skip: 0,
      limit: 20,
    },
  });
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AdminDashboard />
    </MemoryRouter>,
  );

  expect(screen.getByRole("heading", { name: "User Management" })).toBeVisible();
  expect(
    await screen.findByRole("searchbox", {
      name: "Search username (employee ID), name, email, or phone",
    }),
  ).toBeVisible();
  expect(screen.queryByRole("tab", { name: "Runtime Monitoring" })).toBeNull();
  expect(get).toHaveBeenCalled();
  expect(get.mock.calls.every(([url]) => url !== "/admin/runtime")).toBe(true);
});
