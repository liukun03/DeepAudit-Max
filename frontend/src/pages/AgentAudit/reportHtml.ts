/** Safe URL and search helpers for backend-rendered HTML reports. */

export function safeReportUrl(href?: string | null): string | null {
  if (!href) return null;
  const value = href.trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const compact = value.replace(/[\u0000-\u0020]+/g, "");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact)?.[1]?.toLowerCase();
  if (scheme) {
    if (!["http", "https", "mailto"].includes(scheme)) return null;
    if (scheme === "mailto") return value;
    try {
      const parsed = new URL(compact);
      return parsed.protocol === `${scheme}:` ? value : null;
    } catch {
      return null;
    }
  }
  if (
    compact.startsWith("//") ||
    compact.startsWith("/\\") ||
    compact.startsWith("\\\\")
  ) {
    return null;
  }
  return value;
}

const SEARCH_SKIP_TAGS = new Set(["STYLE", "SCRIPT", "NOSCRIPT", "TEXTAREA", "MARK"]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isSearchableTextNode(node: Node): node is Text {
  const parent = node.parentElement;
  if (!parent || SEARCH_SKIP_TAGS.has(parent.tagName)) return false;
  return Boolean(node.nodeValue?.trim());
}

export function countHtmlReportMatches(html: string, query: string): number {
  const needle = query.trim();
  if (!needle || !html) return 0;
  const report = new DOMParser().parseFromString(html, "text/html");
  const pattern = new RegExp(escapeRegExp(needle), "gi");
  const walker = report.createTreeWalker(report.body, 4);
  let count = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!isSearchableTextNode(node)) continue;
    count += node.nodeValue?.match(pattern)?.length ?? 0;
  }
  return count;
}

export function highlightHtmlReport(html: string, query: string): string {
  const needle = query.trim();
  if (!needle || !html) return html;

  const report = new DOMParser().parseFromString(html, "text/html");
  const pattern = new RegExp(escapeRegExp(needle), "gi");
  const matches: Text[] = [];
  const walker = report.createTreeWalker(report.body, 4);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    pattern.lastIndex = 0;
    if (isSearchableTextNode(node) && pattern.test(node.nodeValue ?? "")) {
      matches.push(node);
    }
  }

  for (const node of matches) {
    const text = node.nodeValue ?? "";
    const fragment = report.createDocumentFragment();
    let lastIndex = 0;
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const index = match.index ?? 0;
      if (index > lastIndex) fragment.append(text.slice(lastIndex, index));
      const mark = report.createElement("mark");
      mark.className = "report-search-hit";
      mark.textContent = match[0];
      fragment.append(mark);
      lastIndex = index + match[0].length;
    }
    if (lastIndex < text.length) fragment.append(text.slice(lastIndex));
    node.replaceWith(fragment);
  }

  return `<!DOCTYPE html>\n${report.documentElement.outerHTML}`;
}
