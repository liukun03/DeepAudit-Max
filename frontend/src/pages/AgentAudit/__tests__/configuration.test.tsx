import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { api } from "@/shared/config/database";
import { apiClient } from "@/shared/api/serverClient";
import CreateTaskDialog from "@/components/audit/CreateTaskDialog";
import * as zip from "@/shared/utils/zipStorage";

vi.mock("@/shared/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "owner", role: "member" } }) }));
vi.mock("@/shared/config/database", () => ({ api: { getProjects: vi.fn(), getProjectBranches: vi.fn() } }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("unified task configuration dialog", () => {
  it("excludes viewer projects and lets a member use only the stored archive", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: { items: [] } });
    const item = {
      id: "zip", name: "Stored", source_type: "zip" as const, default_branch: "main", owner_id: "other",
      programming_languages: "[]", is_active: true, created_at: "", updated_at: "",
    };
    vi.mocked(api.getProjects).mockResolvedValue([
      { ...item, current_user_role: "member" },
      { ...item, id: "read-only", name: "Read only", current_user_role: "viewer" },
    ]);
    vi.spyOn(zip, "getZipFileInfo").mockResolvedValue({ has_file: true, original_filename: "ready.zip" });
    const post = vi.spyOn(apiClient, "post").mockResolvedValue({ data: { id: "task" } });
    render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <CreateTaskDialog open onOpenChange={vi.fn()} onTaskCreated={vi.fn()} />
    </MemoryRouter>);
    const user = userEvent.setup();
    expect(await screen.findByText("Stored")).toBeVisible();
    expect(screen.queryByText("Read only")).toBeNull();
    await user.click(screen.getByText("Stored"));
    expect(await screen.findByText("ready.zip")).toBeVisible();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    await user.click(screen.getByRole("button", { name: /启动 Agent 审计/ }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][0]).toBe("/agent-tasks/");
    expect(post.mock.calls[0][1]).toEqual(expect.objectContaining({ project_id: "zip" }));
  });

  it("defaults to an unlimited deep scan and preserves the selected branch, engine and scope", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: { items: [] } });
    vi.mocked(api.getProjects).mockResolvedValue([{
      id: "project", name: "Example", source_type: "repository", default_branch: "main", owner_id: "owner",
      repository_url: "https://example.test/project", programming_languages: "TypeScript", is_active: true, created_at: "", updated_at: "",
    }]);
    vi.mocked(api.getProjectBranches).mockResolvedValue({ branches: ["release"], default_branch: "release" });
    const post = vi.spyOn(apiClient, "post").mockResolvedValue({ data: { id: "static-task" } });
    render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <CreateTaskDialog open onOpenChange={vi.fn()} onTaskCreated={vi.fn()} />
    </MemoryRouter>);
    const user = userEvent.setup();
    await user.click(await screen.findByText("Example"));
    expect(await screen.findByRole("radio", { name: /标准引擎/ })).toBeChecked();
    expect(screen.queryByText("审计档位")).toBeNull();
    const taskName = screen.getByLabelText("任务名称");
    expect(taskName).toBeVisible();
    expect(taskName.closest("details")).toBeNull();
    expect(screen.getByText("并发 6 · 预算 不限 · 超时 不限")).toBeVisible();
    await user.click(screen.getByText("并发与预算"));
    expect(screen.getByText("默认整仓库深度扫描（含变体扩扫）；Token 预算与超时填 0 表示不限")).toBeVisible();
    const concurrency = screen.getByLabelText("最大并发数");
    expect(concurrency).toHaveValue(6);
    expect(concurrency).toHaveAttribute("min", "1");
    expect(concurrency).toHaveAttribute("max", "16");
    const budget = screen.getByLabelText("Token 预算");
    expect(budget).toHaveValue(0);
    expect(budget).toHaveAttribute("min", "0");
    const timeout = screen.getByLabelText("超时（秒）");
    expect(timeout).toHaveValue(0);
    expect(timeout).toHaveAttribute("min", "0");
    expect(timeout).toBeValid();
    await screen.findByText("release");
    await user.click(screen.getByRole("radio", { name: /CodeQL/ }));
    expect(screen.getByRole("link", { name: /许可条款/ })).toBeVisible();
    expect(budget).toBeValid();
    await user.click(screen.getByRole("button", { name: /高级选项/ }));
    fireEvent.change(await screen.findByLabelText("目标漏洞类型（每行一项）"), { target: { value: "weak_crypto" } });
    await user.click(screen.getByRole("button", { name: /启动 Agent 审计/ }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][0]).toBe("/agent-tasks/");
    expect(post.mock.calls[0][1]).toEqual({
      project_id: "project", name: "Example Agent 审计", description: undefined, branch_name: "release",
      engine_mode: "deep_codeql", max_concurrency: 6, token_budget: 0, timeout_seconds: 0,
      target_files: undefined, target_vulnerabilities: ["weak_crypto"],
      exclude_patterns: ["node_modules/**", ".git/**", "dist/**", "build/**", "*.log"],
    });
  });
});