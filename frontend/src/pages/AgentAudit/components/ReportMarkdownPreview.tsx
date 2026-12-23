import { Fragment, memo, useMemo, type CSSProperties, type ReactNode } from "react";
import { Marked, type Token, type Tokens } from "marked";
import i18n from "@/i18n";
import { safeReportUrl } from "../reportHtml";

const reportLexer = new Marked({ gfm: true, breaks: false });
const severityPattern = /(\[(?:CRITICAL|HIGH|MEDIUM|LOW|INFO)\])/gi;

const severityBadgeClasses: Record<string, string> = {
  critical: "border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  high: "border-orange-500/50 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  medium: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  low: "border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  info: "border-teal-500/50 bg-teal-500/10 text-teal-700 dark:text-teal-300",
};

const findingSurfaceClasses: Record<string, string> = {
  critical: "border-rose-500/30 border-l-rose-600 bg-rose-500/[0.06] dark:bg-rose-950/20",
  high: "border-orange-500/30 border-l-orange-600 bg-orange-500/[0.06] dark:bg-orange-950/15",
  medium: "border-amber-500/30 border-l-amber-600 bg-amber-500/[0.06] dark:bg-amber-950/15",
  low: "border-sky-500/30 border-l-sky-600 bg-sky-500/[0.06] dark:bg-sky-950/15",
  info: "border-teal-500/30 border-l-teal-600 bg-teal-500/[0.06] dark:bg-teal-950/15",
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tokenText(tokens?: Token[]): string {
  if (!tokens?.length) return "";
  return tokens
    .map((token) => {
      if ("tokens" in token && Array.isArray(token.tokens) && token.tokens.length) {
        return tokenText(token.tokens);
      }
      if ("text" in token && typeof token.text === "string") return token.text;
      return "";
    })
    .join("");
}

function headingSeverity(token: Tokens.Heading): string {
  const match = token.depth === 3
    ? /\[(CRITICAL|HIGH|MEDIUM|LOW|INFO)\]/i.exec(tokenText(token.tokens))
    : null;
  return match?.[1]?.toLowerCase() ?? "";
}

function SearchText({ text, query }: { text: string; query: string }): ReactNode {
  const needle = query.trim();
  if (!needle) return text;
  const pattern = new RegExp(`(${escapeRegExp(needle)})`, "gi");
  return text.split(pattern).map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className="rounded bg-primary/25 px-0.5 text-foreground">
        {part}
      </mark>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

function SeverityAwareText({ text, query }: { text: string; query: string }): ReactNode {
  return text.split(severityPattern).map((part, index) => {
    if (index % 2 === 0) return <SearchText key={index} text={part} query={query} />;
    const severity = part.slice(1, -1).toLowerCase();
    return (
      <span
        key={index}
        className={`mx-1 inline-flex items-center rounded border px-1.5 py-0.5 align-[0.1em] text-[10px] font-bold ${severityBadgeClasses[severity] ?? ""}`}
      >
        {part}
      </span>
    );
  });
}

function renderInlineToken(
  token: Token,
  query: string,
  severityBadges: boolean,
  key: string,
): ReactNode {
  switch (token.type) {
    case "text":
      return severityBadges
        ? <SeverityAwareText key={key} text={token.text ?? ""} query={query} />
        : <SearchText key={key} text={token.text ?? token.raw ?? ""} query={query} />;
    case "escape":
      return <SearchText key={key} text={token.text ?? ""} query={query} />;
    case "strong":
      return (
        <strong key={key} className="font-semibold text-foreground">
          {renderInlineTokens(token.tokens, query, severityBadges, key)}
        </strong>
      );
    case "em":
      return (
        <em key={key} className="italic">
          {renderInlineTokens(token.tokens, query, severityBadges, key)}
        </em>
      );
    case "del":
      return (
        <del key={key} className="text-muted-foreground">
          {renderInlineTokens(token.tokens, query, severityBadges, key)}
        </del>
      );
    case "codespan":
      return (
        <code
          key={key}
          className="mx-0.5 rounded border border-border/80 bg-muted px-1.5 py-0.5 font-mono text-[0.84em] text-primary"
        >
          <SearchText text={token.text} query={query} />
        </code>
      );
    case "br":
      return <br key={key} />;
    case "link": {
      const href = safeReportUrl(token.href);
      const label = renderInlineTokens(token.tokens, query, severityBadges, key);
      if (!href) return <span key={key}>{label}</span>;
      return (
        <a
          key={key}
          href={href}
          title={token.title || undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
        >
          {label}
        </a>
      );
    }
    case "image": {
      const src = safeReportUrl(token.href);
      if (!src) return <SearchText key={key} text={token.text || ""} query={query} />;
      return (
        <img
          key={key}
          src={src}
          alt={token.text || ""}
          title={token.title || undefined}
          loading="lazy"
          className="my-3 max-w-full rounded border border-border"
        />
      );
    }
    case "html":
      return (
        <span key={key} className="font-mono text-[0.94em] text-muted-foreground">
          <SearchText text={token.text} query={query} />
        </span>
      );
    default: {
      const generic = token as Tokens.Generic;
      if (generic.tokens?.length) {
        return (
          <Fragment key={key}>
            {renderInlineTokens(generic.tokens, query, severityBadges, key)}
          </Fragment>
        );
      }
      if (typeof generic.text === "string") {
        return <SearchText key={key} text={generic.text} query={query} />;
      }
      return null;
    }
  }
}

function renderInlineTokens(
  tokens: Token[] | undefined,
  query: string,
  severityBadges = false,
  keyPrefix = "inline",
): ReactNode[] {
  if (!tokens?.length) return [];
  return tokens.map((token, index) =>
    renderInlineToken(token, query, severityBadges, `${keyPrefix}-${index}`),
  );
}

function cellAlignment(align: "center" | "left" | "right" | null | undefined): CSSProperties {
  return align ? { textAlign: align } : {};
}

function renderCodeBlock(token: Tokens.Code, query: string, key: string): ReactNode {
  const language = token.lang?.trim().split(/\s+/)[0] || i18n.t("common:codeSnippet");
  const code = token.text.replace(/\n$/, "");
  const lines = code ? code.split("\n") : [""];

  return (
    <div key={key} className="my-4 overflow-hidden rounded-lg border border-border bg-muted/35">
      <div className="flex items-center justify-between border-b border-border/80 bg-muted/60 px-3 py-2">
        <span className="font-mono text-[11px] font-medium text-muted-foreground">{language}</span>
        <span className="font-mono text-[10px] text-muted-foreground/80">
          {i18n.t("agent:codeLines", { count: lines.length })}
        </span>
      </div>
      <div className="flex overflow-x-auto">
        <div
          aria-hidden="true"
          className="select-none border-r border-border/70 bg-background/45 px-2.5 py-3 text-right font-mono text-[11px] leading-5 text-muted-foreground/70"
        >
          {lines.map((_, index) => (
            <div key={index}>{index + 1}</div>
          ))}
        </div>
        <pre className="min-w-0 flex-1 px-3 py-3 font-mono text-[11.5px] leading-5 text-foreground">
          <code>
            {lines.map((line, index) => (
              <span key={index} className="block min-h-5 whitespace-pre">
                {line ? <SearchText text={line} query={query} /> : "\u00a0"}
              </span>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}

function renderBlockToken(token: Token, query: string, key: string): ReactNode {
  switch (token.type) {
    case "space":
    case "def":
      return null;
    case "heading": {
      const heading = token as Tokens.Heading;
      const severity = headingSeverity(heading);
      const content = renderInlineTokens(heading.tokens, query, heading.depth === 3, key);
      let className = "font-serif font-semibold text-foreground";
      if (heading.depth === 1) {
        className += " mb-5 border-b border-border pb-4 text-2xl leading-tight";
      } else if (heading.depth === 2) {
        className += " mt-8 mb-3 border-t border-border pt-5 text-xl leading-snug first:mt-0 first:border-t-0 first:pt-0";
      } else if (heading.depth === 3) {
        className += severity
          ? ` mt-6 mb-3 rounded border border-l-4 px-3.5 py-3 text-base leading-snug ${findingSurfaceClasses[severity]}`
          : " mt-6 mb-2 border-l-2 border-primary pl-3 text-base leading-snug";
      } else {
        className += " mt-5 mb-2 text-sm text-primary";
      }
      const HeadingTag = `h${Math.min(Math.max(heading.depth, 1), 4)}` as "h1" | "h2" | "h3" | "h4";
      return <HeadingTag key={key} className={className}>{content}</HeadingTag>;
    }
    case "paragraph":
      return (
        <p key={key} className="my-2 text-sm leading-7 text-foreground/90">
          {renderInlineTokens(token.tokens, query, false, key)}
        </p>
      );
    case "blockquote": {
      const blockquote = token as Tokens.Blockquote;
      return (
        <blockquote
          key={key}
          className="my-4 rounded-r-md border-l-[3px] border-primary bg-primary/[0.06] px-4 py-3 text-sm leading-6 text-foreground/90"
        >
          {blockquote.tokens.map((child, index) =>
            child.type === "paragraph" ? (
              <p key={`${key}-${index}`} className="m-0">
                {(child as Tokens.Paragraph).tokens.length
                  ? renderInlineTokens((child as Tokens.Paragraph).tokens, query, false, `${key}-${index}`)
                  : <SearchText text={(child as Tokens.Paragraph).text} query={query} />}
              </p>
            ) : (
              renderBlockToken(child, query, `${key}-${index}`)
            ),
          )}
        </blockquote>
      );
    }
    case "list": {
      const list = token as Tokens.List;
      const ListTag = list.ordered ? "ol" : "ul";
      const start = list.ordered && list.start !== "" ? Number(list.start) : undefined;
      return (
        <ListTag
          key={key}
          start={start}
          className={`my-3 space-y-1 pl-5 text-sm leading-6 text-foreground/90 ${
            list.ordered ? "list-decimal" : "list-disc"
          } marker:font-semibold marker:text-primary`}
        >
          {list.items.map((item, itemIndex) => (
            <li key={`${key}-${itemIndex}`} className="pl-1">
              {item.task && (
                <input
                  type="checkbox"
                  checked={Boolean(item.checked)}
                  readOnly
                  className="mr-2 align-middle accent-primary"
                />
              )}
              {item.tokens.map((child, childIndex) => {
                if (child.type === "text") {
                  const text = child as Tokens.Text;
                  return (
                    <span key={`${key}-${itemIndex}-${childIndex}`}>
                      {text.tokens?.length
                        ? renderInlineTokens(text.tokens, query, false, `${key}-${itemIndex}-${childIndex}`)
                        : <SearchText text={text.text} query={query} />}
                    </span>
                  );
                }
                return renderBlockToken(child, query, `${key}-${itemIndex}-${childIndex}`);
              })}
            </li>
          ))}
        </ListTag>
      );
    }
    case "table": {
      const table = token as Tokens.Table;
      return (
        <div key={key} className="my-4 overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[560px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-border bg-primary/[0.06]">
                {table.header.map((cell, index) => (
                  <th
                    key={`${key}-h-${index}`}
                    style={cellAlignment(cell.align)}
                    className="whitespace-nowrap px-3 py-2.5 font-semibold text-foreground"
                  >
                    {renderInlineTokens(cell.tokens, query, false, `${key}-h-${index}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {table.rows.map((row, rowIndex) => (
                <tr key={`${key}-r-${rowIndex}`} className="even:bg-muted/20">
                  {row.map((cell, cellIndex) => (
                    <td
                      key={`${key}-r-${rowIndex}-c-${cellIndex}`}
                      style={cellAlignment(cell.align)}
                      className="px-3 py-2.5 align-top leading-5 text-foreground/90"
                    >
                      {renderInlineTokens(cell.tokens, query, false, `${key}-r-${rowIndex}-c-${cellIndex}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "code":
      return renderCodeBlock(token as Tokens.Code, query, key);
    case "hr":
      return <hr key={key} className="my-7 border-border" />;
    case "html":
      return (
        <pre
          key={key}
          className="my-3 overflow-x-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/35 px-3 py-2 font-mono text-xs text-muted-foreground"
        >
          <SearchText text={token.text} query={query} />
        </pre>
      );
    case "text": {
      const text = token as Tokens.Text;
      if (text.tokens?.length) {
        return (
          <p key={key} className="my-2 text-sm leading-7 text-foreground/90">
            {renderInlineTokens(text.tokens, query, false, key)}
          </p>
        );
      }
      return (
        <p key={key} className="my-2 whitespace-pre-wrap text-sm leading-7 text-foreground/90">
          <SearchText text={text.text} query={query} />
        </p>
      );
    }
    default: {
      const generic = token as Tokens.Generic;
      if (generic.tokens?.length) {
        return (
          <div key={key}>{renderBlockTokens(generic.tokens, query, key)}</div>
        );
      }
      return null;
    }
  }
}

function renderBlockTokens(tokens: Token[], query: string, keyPrefix = "block"): ReactNode[] {
  return tokens.map((token, index) =>
    renderBlockToken(token, query, `${keyPrefix}-${index}`),
  );
}

export const ReportMarkdownPreview = memo(function ReportMarkdownPreview({
  content,
  searchQuery = "",
}: {
  content: string;
  searchQuery?: string;
}) {
  const tokens = useMemo(() => reportLexer.lexer(content), [content]);

  return (
    <div className="mx-auto max-w-[78ch] text-foreground">
      {renderBlockTokens(tokens, searchQuery)}
    </div>
  );
});

export default ReportMarkdownPreview;
