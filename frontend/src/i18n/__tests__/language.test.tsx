import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import i18n, { resources } from "@/i18n";
import PageMeta, { AppWrapper } from "@/components/layout/PageMeta";
import { LanguageToggle } from "@/components/ui/language-toggle";
import { severityLabels } from "@/pages/AgentAudit/workbench";

afterEach(async () => { await act(() => i18n.changeLanguage("zh")); });

function flattenTranslations(value: unknown, prefix = ""): Record<string, string> {
  if (typeof value === "string") return { [prefix]: value };
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};

  return Object.entries(value).reduce<Record<string, string>>((flattened, [key, nested]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    Object.assign(flattened, flattenTranslations(nested, path));
    return flattened;
  }, {});
}

it("normalizes regional languages and updates live controls, metadata and utility labels", async () => {
  await i18n.changeLanguage("zh-TW");
  render(<AppWrapper><LanguageToggle /><PageMeta titleKey="common:projects" /></AppWrapper>);
  const user = userEvent.setup();
  expect(document.documentElement.lang).toBe("zh-CN");
  expect(severityLabels.critical).toBe("严重");
  await user.click(screen.getByRole("button", { name: "EN" }));
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem("deepaudit_ui_lang")).toBe("en");
  expect(screen.getByRole("button", { name: "EN" })).toHaveAttribute("aria-pressed", "true");
  await waitFor(() => expect(document.title).toBe("Projects - DEEPAUDIT"));
  expect(severityLabels.critical).toBe("Critical");
  await user.click(screen.getByRole("button", { name: "中文" }));
  await waitFor(() => expect(document.title).toBe("项目管理 - DEEPAUDIT"));
  await act(() => i18n.changeLanguage("en-GB"));
  expect(i18n.resolvedLanguage).toBe("en");
});

it("has the same nonempty keys in every namespace", () => {
  expect(Object.keys(resources.en).sort()).toEqual(Object.keys(resources.zh).sort());
  for (const ns of Object.keys(resources.zh) as (keyof typeof resources.zh)[]) {
    const en = flattenTranslations(resources.en[ns]);
    const zh = flattenTranslations(resources.zh[ns]);
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const value of [...Object.values(en), ...Object.values(zh)]) {
      expect(value.trim()).not.toBe("");
    }
  }
});
