import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../ErrorBoundary";

describe("ErrorBoundary", () => {
  it("offers retry and home actions without a duplicate page reload", async () => {
    const user = userEvent.setup();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    function BrokenChild(): never {
      throw new Error("temporary failure");
    }

    const { rerender } = render(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "返回首页" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "刷新页面" })).not.toBeInTheDocument();

    rerender(
      <ErrorBoundary>
        <p>内容已恢复</p>
      </ErrorBoundary>,
    );
    await user.click(screen.getByRole("button", { name: "重试" }));

    expect(screen.getByText("内容已恢复")).toBeInTheDocument();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
