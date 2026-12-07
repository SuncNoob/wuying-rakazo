import { existsSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import {
  docBody,
  docExists,
  docLanguage,
  docPathFor,
  docSlug,
  docSourceUrl,
  docsNav,
  docTitle,
  loadDoc,
  resolveDocLink,
} from "./docs-content";
import { DOCS_HOME, DOCS_NAV } from "./docs-nav";

it("reads the repository's own docs, in both languages", async () => {
  expect(docExists(DOCS_HOME)).toBe(true);
  expect(docExists(`zh-CN/${DOCS_HOME}`)).toBe(true);
  expect(docExists("no-such-page")).toBe(false);
  expect(loadDoc("no-such-page")).toBeNull();
  expect(docTitle(await loadDoc("zh-CN/model-tokens")!)).toBe("用 Token 连接模型");
});

it("lists only pages that exist, each under its English file", () => {
  for (const section of DOCS_NAV)
    for (const page of section.pages) expect(docExists(page.slug), page.slug).toBe(true);
});

it("offers a page's translation, and its English page where there is none", () => {
  const exists = (path: string) => ["models", "zh-CN/models", "self-host-billing"].includes(path);
  expect(docPathFor("models", "zh", exists)).toBe("zh-CN/models");
  expect(docPathFor("models", "en", exists)).toBe("models");
  expect(docPathFor("self-host-billing", "zh", exists)).toBe("self-host-billing");
  expect(docLanguage("zh-CN/models")).toBe("zh");
  expect(docSlug("zh-CN/models")).toBe("models");
  expect(docSlug("models")).toBe("models");

  const items = docsNav("zh", exists).flatMap((section) => section.items);
  expect(items).toEqual([
    { path: "zh-CN/models", label: "模型", translated: true },
    { path: "self-host-billing", label: "Billing", translated: false },
  ]);
});

it("keeps links between docs on the site and sends other files to the repository", () => {
  const exists = (path: string) =>
    ["models", "zh-CN/models", "self-host-production", "zh-CN/README"].includes(path);
  const from = (href: string) => resolveDocLink("zh-CN/getting-started", href, exists);
  expect(from("./models.md")).toEqual({ to: "/docs/zh-CN/models" });
  expect(from("./models.md#主模型")).toEqual({
    to: "/docs/zh-CN/models#%E4%B8%BB%E6%A8%A1%E5%9E%8B",
  });
  expect(from("../self-host-production.md")).toEqual({ to: "/docs/self-host-production" });
  expect(from("./README.md")).toEqual({ to: "/docs/zh-CN/README" });
  expect(from("#section")).toEqual({ to: "#section" });
  expect(from("https://example.com/a")).toEqual({ href: "https://example.com/a" });
  expect(from("mailto:someone@example.com")).toEqual({ href: "mailto:someone@example.com" });
  expect(from("/integrations/")).toEqual({ href: "https://rakazo.com/integrations/" });
  // A doc that is not there, and a file outside the docs, open where they are kept.
  expect(from("./missing.md")).toEqual({
    href: "https://github.com/SuncNoob/wuying-rakazo/blob/main/docs/zh-CN/missing.md",
  });
  expect(from("../../examples/plugins/README.md")).toEqual({
    href: "https://github.com/SuncNoob/wuying-rakazo/blob/main/examples/plugins/README.md",
  });
  expect(docSourceUrl("zh-CN/models")).toBe(
    "https://github.com/SuncNoob/wuying-rakazo/blob/main/docs/zh-CN/models.md",
  );
});

it("drops the repository's language line, which the page's own switch replaces", () => {
  expect(docBody("# 模型\n\n[English](../models.md) | 简体中文\n\n正文")).toBe("# 模型\n\n正文");
  expect(
    docBody("# Models\n\n[English](./models.md) | [简体中文](./zh-CN/models.md)\n\nBody"),
  ).toBe("# Models\n\nBody");
  expect(
    docBody("# Self-host\n\nLead.\n\nEnglish | [简体中文](./zh-CN/self-host.md)\n\nBody"),
  ).toBe("# Self-host\n\nLead.\n\nBody");
  expect(docBody("# Models\n\nBody")).toBe("# Models\n\nBody");
  expect(docBody("# T\n\nEnglish is the default | other")).toBe(
    "# T\n\nEnglish is the default | other",
  );
});

it("every link in every listed page leads somewhere", async () => {
  const repository = path.resolve(import.meta.dirname, "../../../../..");
  const broken: string[] = [];
  for (const language of ["zh", "en"] as const)
    for (const item of docsNav(language).flatMap((section) => section.items)) {
      const source = (await loadDoc(item.path)!).replace(/```[\s\S]*?```/g, "");
      for (const [, href] of source.matchAll(/\]\(([^)\s]+)\)/g)) {
        const link = resolveDocLink(item.path, href!);
        // A link sent to the repository must name a file that is there.
        const file = "href" in link ? /\/blob\/main\/([^#]+)/.exec(link.href)?.[1] : undefined;
        if (file && !/^[a-z]+:/i.test(href!) && !existsSync(path.join(repository, file)))
          broken.push(`${item.path}: ${href}`);
      }
    }
  expect(broken).toEqual([]);
});
