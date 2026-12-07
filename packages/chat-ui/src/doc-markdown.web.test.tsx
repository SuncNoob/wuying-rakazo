// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { DocMarkdown, docHeadingId, docHeadings } from "./doc-markdown.web";

const labels = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};
let host: HTMLElement | undefined;

function render(source: string) {
  host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() =>
    root.render(
      <DocMarkdown
        source={source}
        calloutLabels={labels}
        renderLink={({ href, children }) => <a href={`resolved:${href}`}>{children}</a>}
      />,
    ),
  );
  return host;
}

afterEach(() => {
  host?.remove();
});

it("names headings the way the repository does, so its anchors work here", () => {
  expect(docHeadingId("Main model and fallbacks")).toBe("main-model-and-fallbacks");
  expect(docHeadingId("Linux 云电脑")).toBe("linux-云电脑");
  expect(docHeadingId("API, MCP & CLI: `run`")).toBe("api-mcp--cli-run");
  const page = render("# Title\n\n## Linux 云电脑\n\ntext");
  expect(page.querySelector("h2")?.id).toBe("linux-云电脑");
});

it("lists a page's sections, not what sits in its code", () => {
  const source =
    "# T\n\n## One\n\n```sh\n## not a heading\n```\n\n### Two `code`\n\n## [Three](./x.md)";
  expect(docHeadings(source)).toEqual([
    { depth: 2, text: "One", id: "one" },
    { depth: 3, text: "Two code", id: "two-code" },
    { depth: 2, text: "Three", id: "three" },
  ]);
});

it("keeps a paragraph written over several lines as one", () => {
  const page = render("first line\nsecond line");
  expect(page.querySelectorAll("p")).toHaveLength(1);
  expect(page.querySelector("br")).toBeNull();
});

it("draws a quote that opens with a kind as a callout, and leaves other quotes alone", () => {
  const page = render("> [!WARNING]\n> Do not keep private files there.\n\n> just a quote");
  const callout = page.querySelector(".rk-doc-callout");
  expect(callout?.getAttribute("data-kind")).toBe("warning");
  expect(callout?.querySelector(".rk-doc-callout-label")?.textContent).toBe("Warning");
  expect(callout?.textContent).toContain("Do not keep private files there.");
  expect(callout?.textContent).not.toContain("[!");
  expect(page.querySelectorAll("blockquote")).toHaveLength(1);
});

it("lets the page decide where each link goes", () => {
  const page = render("See [Models](./models.md).");
  expect(page.querySelector("a")?.getAttribute("href")).toBe("resolved:./models.md");
});

it("lets a wide table scroll inside its own frame", () => {
  const page = render("| a | b |\n| - | - |\n| 1 | 2 |");
  expect(page.querySelector(".rk-doc-table > table")).not.toBeNull();
});
