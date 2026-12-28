import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import i18n from "@/i18n";
import { apiClient } from "@/shared/api/serverClient";
import { useAuth } from "@/shared/context/AuthContext";
import Login from "../Login";

vi.mock("@/shared/context/AuthContext", () => ({
	useAuth: vi.fn(() => ({ login: vi.fn(), isAuthenticated: false })),
}));

function networkError() {
	return { isAxiosError: true, code: "ERR_NETWORK", message: "Network Error" };
}

function renderLogin() {
	render(
		<MemoryRouter
			future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
		>
			<Login />
		</MemoryRouter>,
	);
}

beforeEach(async () => {
	await i18n.changeLanguage("en");
	vi.spyOn(apiClient, "get").mockRejectedValue(networkError());
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

it("shows an offline banner instead of implying invalid credentials", async () => {
	renderLogin();

	expect(await screen.findByText("Backend service unavailable")).toBeVisible();
	expect(screen.getByText("AUTH: OFFLINE")).toBeVisible();
	expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
});

it("describes network failures during sign-in as backend unavailability", async () => {
	const post = vi.spyOn(apiClient, "post").mockRejectedValue(networkError());
	const errorToast = vi.spyOn(toast, "error");
	renderLogin();
	const user = userEvent.setup();

	await user.type(
		screen.getByLabelText(/username \(employee id\) or email/i),
		"admin",
	);
	await user.type(screen.getByLabelText("Password"), "AdminPass123");
	await user.click(screen.getByRole("button", { name: /sign in/i }));

	await waitFor(() => expect(post).toHaveBeenCalled());
	expect(errorToast).toHaveBeenCalledWith(
		"The backend service is unavailable. Try again later.",
	);
	expect(errorToast).not.toHaveBeenCalledWith(
		expect.stringMatching(/check your username/i),
	);
	expect(screen.getByText("AUTH: OFFLINE")).toBeVisible();
});
