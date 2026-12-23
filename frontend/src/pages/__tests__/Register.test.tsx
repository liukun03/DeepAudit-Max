import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import i18n from "@/i18n";
import { apiClient } from "@/shared/api/serverClient";
import Register from "../Register";

function renderRegister() {
  render(
    <MemoryRouter
      initialEntries={["/register"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/register" element={<Register />} />
        <Route path="/login" element={<h1>Login destination</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fillAndSubmit() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Name"), "New Member");
  expect(screen.getByText("Your username is used to sign in. Set it to your employee ID.")).toBeVisible();
  await user.type(screen.getByLabelText("Username (Employee ID)"), "newmember");
  await user.type(screen.getByLabelText("Password"), "MemberPass1");
  await user.click(screen.getByRole("button", { name: "Register" }));
  return user;
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.spyOn(apiClient, "get").mockResolvedValue({
    data: { publicRegistrationEnabled: true, registrationApprovalRequired: true },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps pending registrations on the page until the approval notice is acknowledged", async () => {
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { approval_status: "pending" },
  });
  renderRegister();

  const user = await fillAndSubmit();
  expect(post).toHaveBeenCalledWith("/auth/register", {
    username: "newmember",
    email: undefined,
    password: "MemberPass1",
    full_name: "New Member",
  });
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent("Registration submitted");
  expect(dialog).toHaveTextContent("waiting for administrator approval");
  expect(screen.queryByText("Login destination")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Got it" }));
  expect(await screen.findByText("Login destination")).toBeVisible();
});

it("signs in immediately after registration when approval is not required", async () => {
  vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { approval_status: "approved" },
  });
  const success = vi.spyOn(toast, "success");
  renderRegister();

  await fillAndSubmit();
  await waitFor(() => expect(success).toHaveBeenCalledWith("Account created. Sign in to continue."));
  expect(await screen.findByText("Login destination")).toBeVisible();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
