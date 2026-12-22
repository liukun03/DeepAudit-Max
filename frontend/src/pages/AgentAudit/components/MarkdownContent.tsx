import { Marked } from "marked";
import { useMemo } from "react";
import { cn } from "@/shared/utils/utils";

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const safeUrl = (href?: string | null): string | null => {
  if (!href) return null;
  const trimmed = href.trim();
  if (trimmed.startsWith("#") || trimmed.startsWith("/")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:"
      ? trimmed
      : null;
  } catch {
    return null;
  }
};

const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      const safeHref = safeUrl(href);
      if (!safeHref) return label;
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${escapeHtml(safeHref)}"${titleAttr} target="_blank" rel="noopener noreferrer">${label}</a>`;
    },
    image({ href, title, text }) {
      const safeHref = safeUrl(href);
      if (!safeHref) return escapeHtml(text || "");
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<img src="${escapeHtml(safeHref)}" alt="${escapeHtml(text || "")}"${titleAttr} loading="lazy" />`;
    },
  },
});

export function MarkdownContent({ content, className }: { content: string; className?: string }) {
  const html = useMemo(() => {
    try {
      return markdown.parse(content || "") as string;
    } catch {
      return escapeHtml(content || "");
    }
  }, [content]);
  return <div className={cn("audit-markdown select-text", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
