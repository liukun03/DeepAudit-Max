import { describe, expect, it } from "vitest";
import {
	extractApiErrorMessage,
	isBackendUnavailableError,
	isCanceledRequestError,
} from "../apiError";

describe("apiError", () => {
	it("extracts and cleans FastAPI validation details", () => {
		const error = {
			isAxiosError: true,
			response: {
				status: 422,
				data: {
					detail: [
						{ msg: "Value error, first problem" },
						{ message: "second problem" },
					],
				},
			},
		};

		expect(extractApiErrorMessage(error, "fallback")).toBe(
			"first problem; second problem",
		);
	});

	it("recognizes backend-unavailable network errors", () => {
		expect(
			isBackendUnavailableError({ isAxiosError: true, code: "ERR_NETWORK" }),
		).toBe(true);
		expect(isBackendUnavailableError({ response: { status: 503 } })).toBe(true);
		expect(isBackendUnavailableError({ response: { status: 401 } })).toBe(
			false,
		);
	});

	it("does not classify canceled requests as backend failures", () => {
		expect(isCanceledRequestError({ code: "ERR_CANCELED" })).toBe(true);
		expect(isBackendUnavailableError({ code: "ERR_CANCELED" })).toBe(false);
	});
});
