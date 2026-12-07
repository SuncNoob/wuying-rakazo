import type { DocsLanguage } from "./docs-nav";
import { CHINESE_FOLDER, DOCS_HOME, DOCS_NAV, DOCS_REPOSITORY } from "./docs-nav";

/** Where the docs live in the app. */
export const DOCS_ROUTE = "/docs";

const FOLDER = "../../../../../docs/";
// The same files the repository shows, so the site never drifts from them; each loads when opened.
const SOURCES = import.meta.glob<string>(
  ["../../../../../docs/*.md", "../../../../../docs/zh-CN/*.md"],
  { query: "?raw", import: "default" },
);
const LOADERS = new Map(
  Object.entries(SOURCES).map(([file, load]) => [file.slice(FOLDER.length, -".md".length), load]),
);

/** A page's path under `docs/`, without `.md`: `models`, or `zh-CN/models` for the Chinese one. */
export type DocPath = string;

export function docExists(path: DocPath): boolean {
  return LOADERS.has(path);
}

export function loadDoc(path: DocPath): Promise<string> | null {
  return LOADERS.get(path)?.() ?? null;
}

export function docLanguage(path: DocPath): DocsLanguage {
  return path.startsWith(`${CHINESE_FOLDER}/`) ? "zh" : "en";
}

/** The page's name whatever its language: `models` for both `models` and `zh-CN/models`. */
export function docSlug(path: DocPath): string {
  return docLanguage(path) === "zh" ? path.slice(CHINESE_FOLDER.length + 1) : path;
}

/** A page in a language: its translation when there is one, else the English page. */
export function docPathFor(
  slug: string,
  language: DocsLanguage,
  exists: (path: DocPath) => boolean = docExists,
): DocPath {
  const translated = `${CHINESE_FOLDER}/${slug}`;
  return language === "zh" && exists(translated) ? translated : slug;
}

export function docRoute(path: DocPath): string {
  return `${DOCS_ROUTE}/${path}`;
}

export function docsHome(language: DocsLanguage): DocPath {
  return docPathFor(DOCS_HOME, language);
}

export type DocsNavItem = { path: DocPath; label: string; translated: boolean };

/** The sidebar in one language. A page with no translation is still listed, marked as English. */
export function docsNav(
  language: DocsLanguage,
  exists: (path: DocPath) => boolean = docExists,
): { title: string; items: DocsNavItem[] }[] {
  return DOCS_NAV.map((section) => ({
    title: section.title[language],
    items: section.pages
      .filter((page) => exists(page.slug))
      .map((page) => {
        const path = docPathFor(page.slug, language, exists);
        const translated = docLanguage(path) === language;
        return { path, label: page.label[translated ? language : "en"], translated };
      }),
  }));
}

const REPO = new URL("https://repo.invalid/");

/**
 * Where a link written in a doc leads. The docs are written for the repository, so a relative
 * link names a file there: another doc opens here, and any other file opens in the repository.
 */
export function resolveDocLink(
  from: DocPath,
  href: string,
  exists: (path: DocPath) => boolean = docExists,
): { to: string } | { href: string } {
  if (href.startsWith("#")) return { to: href };
  // The upstream docs point at pages of the upstream site by path.
  if (href.startsWith("/")) return { href: `https://rakazo.com${href}` };
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return { href };
  const target = new URL(href, new URL(`docs/${from}.md`, REPO));
  const doc = /^\/docs\/(.+)\.md$/.exec(decodeURIComponent(target.pathname))?.[1];
  if (doc && exists(doc)) return { to: `${docRoute(doc)}${target.hash}` };
  return { href: `${DOCS_REPOSITORY}/blob/main${target.pathname}${target.hash}` };
}

/** The same page in the repository. */
export function docSourceUrl(path: DocPath): string {
  return `${DOCS_REPOSITORY}/blob/main/docs/${path}.md`;
}

/** `English | [简体中文](./zh-CN/page.md)`: language names, each plain or a link, English first. */
const LANGUAGE_LINE =
  /^(?:\[English\]\([^)]*\)|English)(?: \| (?:\[[^\]]+\]\([^)]*\)|[^\s|[\]]+))+\n+/m;

/**
 * A doc as the site shows it. In the repository each page opens with a line of links to its
 * other language; here the page's own language switch does that.
 */
export function docBody(source: string): string {
  return source.replace(LANGUAGE_LINE, "");
}

/** The page's title: its first heading. */
export function docTitle(source: string): string | undefined {
  return /^# (.+)$/m.exec(source)?.[1]?.trim();
}
