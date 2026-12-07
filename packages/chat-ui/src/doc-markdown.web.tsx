import type { ReactNode } from "react";
import { memo } from "react";
import type { Components } from "react-markdown";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "./doc-markdown.web.css";

/** The kinds of callout a doc can open a quote with, as `> [!NOTE]`. */
export const DOC_CALLOUTS = ["note", "tip", "important", "warning", "caution"] as const;
export type DocCallout = (typeof DOC_CALLOUTS)[number];

type Hast = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Hast[];
};

/**
 * The anchor a heading gets, the way GitHub names it, so a `#section` link written for the
 * repository lands on the same heading here.
 */
export function docHeadingId(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "")
    .replace(/ /g, "-");
}

/** A doc's `##` and `###` headings in order, for its table of contents. */
export function docHeadings(source: string): { depth: 2 | 3; text: string; id: string }[] {
  const headings: { depth: 2 | 3; text: string; id: string }[] = [];
  let fence: string | null = null;
  for (const line of source.split("\n")) {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark[0] ?? null;
      else if (mark[0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const match = /^(#{2,3})\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;
    // Inline marks are not part of what the reader sees, or of the anchor.
    const text = (match[2] ?? "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "");
    headings.push({ depth: match[1]?.length === 2 ? 2 : 3, text, id: docHeadingId(text) });
  }
  return headings;
}

function plainText(node: Hast | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(plainText).join("");
}

/** Turns a quote that opens with `[!NOTE]` and the like into a callout of that kind. */
function markCallouts() {
  const visit = (node: Hast) => {
    if (node.type === "element" && node.tagName === "blockquote") {
      const paragraph = node.children?.find((child) => child.type === "element");
      const first = paragraph?.tagName === "p" ? paragraph.children?.[0] : undefined;
      const kind = /^\[!([A-Za-z]+)\]\s*/.exec(first?.value ?? "");
      const name = kind?.[1]?.toLowerCase() as DocCallout | undefined;
      if (first && kind && name && DOC_CALLOUTS.includes(name)) {
        first.value = (first.value ?? "").slice(kind[0].length);
        node.properties = { ...node.properties, dataCallout: name };
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  return (tree: Hast) => visit(tree);
}

const remarkPlugins = [remarkGfm];
const rehypePlugins = [markCallouts];

function heading(Tag: "h1" | "h2" | "h3" | "h4") {
  return function DocHeading({
    node,
    children,
  }: {
    node?: unknown;
    children?: ReactNode;
  }): ReactNode {
    return <Tag id={docHeadingId(plainText(node as Hast))}>{children}</Tag>;
  };
}

export type DocMarkdownProps = {
  source: string;
  /** Draws a link; the page decides which ones stay in the app. */
  renderLink: (link: { href: string; children: ReactNode }) => ReactNode;
  /** What each callout is called in the doc's language. */
  calloutLabels: Record<DocCallout, string>;
};

/** A documentation page: paragraphs as written (a line break is not a new line), no chat chrome. */
export const DocMarkdown = memo(function DocMarkdown({
  source,
  renderLink,
  calloutLabels,
}: DocMarkdownProps) {
  const components: Components = {
    h1: heading("h1"),
    h2: heading("h2"),
    h3: heading("h3"),
    h4: heading("h4"),
    a: ({ href, children }) => renderLink({ href: href ?? "", children }),
    table: ({ children }) => (
      <div className="rk-doc-table">
        <table>{children}</table>
      </div>
    ),
    blockquote: ({ node, children }) => {
      const kind = (node as Hast | undefined)?.properties?.dataCallout as DocCallout | undefined;
      if (!kind) return <blockquote>{children}</blockquote>;
      return (
        <aside className="rk-doc-callout" data-kind={kind}>
          <p className="rk-doc-callout-label">{calloutLabels[kind]}</p>
          {children}
        </aside>
      );
    },
  };
  return (
    <div className="rk-doc">
      <Markdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {source}
      </Markdown>
    </div>
  );
});
