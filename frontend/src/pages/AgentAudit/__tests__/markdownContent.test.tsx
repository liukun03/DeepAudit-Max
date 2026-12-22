import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { MarkdownContent } from "../components/MarkdownContent";

it("renders fenced code blocks and escapes raw HTML from model reasoning", () => {
  const { container } = render(
    <MarkdownContent content={'分析：\n\n```java\nint x = 1;\n```\n\n<script>alert(1)</script>\n[bad](javascript:alert(1))'} />,
  );
  expect(container.querySelector("pre code")).toHaveTextContent("int x = 1;");
  expect(container.querySelector("script")).toBeNull();
  expect(container.textContent).toContain("<script>alert(1)</script>");
  expect(screen.queryByRole("link", { name: "bad" })).toBeNull();
});
