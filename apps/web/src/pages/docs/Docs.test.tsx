// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocsPage } from "./Docs";

const ui = vi.hoisted(() => ({ locale: "zh-CN" }));
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n: { locale: ui.locale } }) }));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let at = "";

function Where() {
  at = useLocation().pathname;
  return null;
}

async function open(path: string) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/docs/*" element={<DocsPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  // The page's text arrives as its own chunk.
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector("article")?.textContent).not.toBe("");
  });
}

const links = (scope: string) =>
  [...container.querySelectorAll<HTMLAnchorElement>(`${scope} a`)].map((link) => [
    link.textContent,
    link.getAttribute("href"),
  ]);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  ui.locale = "zh-CN";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("opens on the quick start in the reader's language", async () => {
  await open("/docs");
  expect(at).toBe("/docs/zh-CN/rakazo-com-cn");
  expect(container.querySelector("h1")?.textContent).toBe("rakazo.com.cn 快速上手");
  expect(container.querySelector("[data-rakazo-surface='docs']")?.getAttribute("lang")).toBe(
    "zh-CN",
  );
  expect(document.title).toBe("rakazo.com.cn 快速上手 | Rakazo 文档");
});

it("shows a page with its place in the contents, its sections and its neighbours", async () => {
  await open("/docs/zh-CN/model-tokens");
  expect(container.querySelector("h1")?.textContent).toBe("用 Token 连接模型");
  expect(container.querySelector("aside [aria-current='page']")?.textContent).toBe(
    "用 Token 连接模型",
  );
  expect(links("nav[aria-label='本页内容']")).toContainEqual(["三个输入框", "#三个输入框"]);
  expect(container.querySelector("h2")?.id).toBe("在哪里填");
  // The repository's own language line gives way to the switch in the bar.
  expect(container.querySelector("article")?.textContent).not.toContain("English");
  expect(links("header")).toContainEqual(["EN", "/docs/model-tokens"]);
  expect(links("article footer")).toEqual([
    ["上一篇快速上手", "/docs/zh-CN/rakazo-com-cn"],
    ["下一篇认识 Rakazo", "/docs/zh-CN/getting-started"],
    ["在 GitHub 上查看本页", expect.stringMatching(/\/blob\/main\/docs\/zh-CN\/model-tokens\.md$/)],
  ]);
});

it("keeps a link to another doc on the site", async () => {
  await open("/docs/zh-CN/model-tokens");
  expect(links("article .rk-doc")).toContainEqual(["模型", "/docs/zh-CN/models"]);
});

it("lists a page that has no translation under its English name", async () => {
  await open("/docs/zh-CN/self-host");
  const item = [...container.querySelectorAll("aside nav a")].find(
    (link) => link.getAttribute("href") === "/docs/self-host-production",
  );
  expect(item?.textContent).toBe("Production deployment英文");
});

it("says so when there is no such page", async () => {
  ui.locale = "en";
  await open("/docs/no-such-page");
  expect(container.querySelector("article")?.textContent).toBe("No such pageBack to the docs");
  expect(links("article")).toEqual([["Back to the docs", "/docs/rakazo-com-cn"]]);
});
