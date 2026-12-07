import { useLingui } from "@lingui/react";
import { DocMarkdown, docHeadings } from "@rakazo/chat-ui/web";
import { Button, buttonVariants, cn } from "@rakazo/ui-web";
import { ArrowLeft, ArrowRight, ArrowUpRight, Menu, X } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import type { DocPath, DocsNavItem } from "./docs-content";
import {
  docBody,
  docExists,
  docLanguage,
  docPathFor,
  docRoute,
  docSlug,
  docSourceUrl,
  docsHome,
  docsNav,
  docTitle,
  loadDoc,
  resolveDocLink,
} from "./docs-content";
import type { DocsLanguage } from "./docs-nav";
import { CALLOUT_LABELS, DOCS_COPY } from "./docs-nav";

const LANGUAGES: { id: DocsLanguage; label: string; lang: string }[] = [
  { id: "zh", label: "中文", lang: "zh-CN" },
  { id: "en", label: "EN", lang: "en" },
];

type Loaded = { path: DocPath; body: string } | { path: DocPath; failed: true };

/** The documentation, drawn from the repository's own `docs/` files. Open to signed-out visitors. */
export function DocsPage() {
  const { i18n } = useLingui();
  const path = (useParams()["*"] ?? "").replace(/\/+$/, "");
  const { hash } = useLocation();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const language = path ? docLanguage(path) : i18n.locale.startsWith("zh") ? "zh" : "en";
  const copy = useCallback((key: keyof typeof DOCS_COPY) => DOCS_COPY[key][language], [language]);
  const known = path !== "" && docExists(path);

  // `attempt` asks for the same page again.
  useEffect(() => {
    if (!known) return;
    let current = true;
    setMenuOpen(false);
    const loading = loadDoc(path);
    loading?.then(
      (source) => current && setLoaded({ path, body: docBody(source) }),
      () => current && setLoaded({ path, failed: true }),
    );
    return () => {
      current = false;
    };
  }, [known, path, attempt]);

  const page = loaded?.path === path ? loaded : null;
  const body = page && "body" in page ? page.body : null;
  const title = body ? docTitle(body) : undefined;

  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = `${title} | Rakazo ${DOCS_COPY.title[language]}`;
    return () => {
      document.title = before;
    };
  }, [title, language]);

  // A link to a section lands on it once the page is there (`body`); any other page starts at its top.
  useEffect(() => {
    const target = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
    if (target) target.scrollIntoView();
    else scroller.current?.scrollTo({ top: 0 });
  }, [path, hash, body]);

  const nav = useMemo(() => docsNav(language), [language]);
  const order = useMemo(() => nav.flatMap((section) => section.items), [nav]);
  const headings = useMemo(() => (body ? docHeadings(body) : []), [body]);
  const renderLink = useCallback(
    ({ href, children }: { href: string; children: ReactNode }) => {
      const link = resolveDocLink(path, href);
      if ("href" in link)
        return (
          <a href={link.href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      return link.to.startsWith("#") ? (
        <a href={link.to}>{children}</a>
      ) : (
        <Link to={link.to}>{children}</Link>
      );
    },
    [path],
  );

  if (!path) return <Navigate to={docRoute(docsHome(language))} replace />;

  const at = order.findIndex((item) => item.path === path);
  const previous = at > 0 ? order[at - 1] : undefined;
  const next = at >= 0 ? order[at + 1] : undefined;
  const sidebar = (
    <nav aria-label={copy("contents")} className="grid gap-6">
      {nav.map((section) => (
        <div key={section.title}>
          <p className="px-3 text-label font-semibold text-foreground">{section.title}</p>
          <ul className="mt-1.5 grid gap-px">
            {section.items.map((item) => (
              <li key={item.path}>
                <Link
                  to={docRoute(item.path)}
                  aria-current={item.path === path ? "page" : undefined}
                  className={cn(
                    "flex items-baseline justify-between gap-2 rounded-lg px-3 py-1.5 text-body text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                    item.path === path && "bg-accent font-medium text-foreground",
                  )}
                >
                  {item.label}
                  {item.translated ? null : (
                    <span className="shrink-0 text-caption text-faint-foreground">
                      {copy("englishOnly")}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div
      ref={scroller}
      className="h-full overflow-y-auto bg-background text-foreground"
      lang={language === "zh" ? "zh-CN" : "en"}
      data-rakazo-surface="docs"
    >
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-background px-4 lg:px-8">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="lg:hidden"
          aria-label={copy("contents")}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? <X /> : <Menu />}
        </Button>
        <Link to="/" className="flex items-center gap-2.5 text-body-lg font-semibold">
          <svg viewBox="0 0 30 30" aria-hidden="true" className="size-6">
            <circle cx="15" cy="15" r="15" className="fill-primary" />
            <rect x="9.5" y="9" width="4" height="12" rx="2" className="fill-primary-foreground" />
            <rect x="16.5" y="9" width="4" height="12" rx="2" className="fill-primary-foreground" />
          </svg>
          <span className="max-sm:hidden">{copy("brand")}</span>
        </Link>
        <Link
          to={docRoute(docsHome(language))}
          className="me-auto text-body-lg text-muted-foreground hover:text-foreground"
        >
          {copy("title")}
        </Link>
        <fieldset className="inline-flex rounded-full border border-border p-0.5">
          <legend className="sr-only">{copy("language")}</legend>
          {LANGUAGES.map((option) => (
            <Link
              key={option.id}
              to={docRoute(docPathFor(docSlug(path), option.id))}
              lang={option.lang}
              aria-current={option.id === language ? "true" : undefined}
              className={cn(
                "rounded-full px-3 py-1 text-body-sm text-muted-foreground hover:text-foreground",
                option.id === language &&
                  "bg-primary text-primary-foreground hover:text-primary-foreground",
              )}
            >
              {option.label}
            </Link>
          ))}
        </fieldset>
        <Link to="/" className={buttonVariants({ variant: "secondary", size: "sm" })}>
          {copy("openApp")}
        </Link>
      </header>

      {menuOpen ? (
        <div className="border-b border-border px-2 py-5 lg:hidden">{sidebar}</div>
      ) : null}

      <div className="mx-auto flex w-full max-w-[90rem] items-start">
        <aside className="sticky top-14 hidden max-h-[calc(100dvh-3.5rem)] w-72 shrink-0 overflow-y-auto px-5 py-8 lg:block">
          {sidebar}
        </aside>

        <main className="min-w-0 flex-1 px-5 py-10 lg:px-12">
          <article className="mx-auto w-full max-w-3xl">
            {!known ? (
              <Notice
                title={copy("missingTitle")}
                action={
                  <Link
                    to={docRoute(docsHome(language))}
                    className={buttonVariants({ variant: "secondary", size: "sm" })}
                  >
                    {copy("missingAction")}
                  </Link>
                }
              />
            ) : page && "failed" in page ? (
              <Notice
                title={copy("loadFailed")}
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setAttempt((count) => count + 1)}
                  >
                    {copy("retry")}
                  </Button>
                }
              />
            ) : body ? (
              <>
                <DocMarkdown
                  source={body}
                  renderLink={renderLink}
                  calloutLabels={CALLOUT_LABELS[language]}
                />
                <footer className="mt-14 border-t border-border pt-6">
                  {previous || next ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {previous ? <PageTurn item={previous} label={copy("previous")} /> : <span />}
                      {next ? <PageTurn item={next} label={copy("next")} forward /> : null}
                    </div>
                  ) : null}
                  <a
                    href={docSourceUrl(path)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-6 inline-flex items-center gap-1 text-body-sm text-muted-foreground hover:text-foreground"
                  >
                    {copy("source")}
                    <ArrowUpRight className="size-3.5" aria-hidden />
                  </a>
                </footer>
              </>
            ) : (
              <div className="min-h-[60dvh]" aria-busy="true" />
            )}
          </article>
        </main>

        <aside className="sticky top-14 hidden max-h-[calc(100dvh-3.5rem)] w-60 shrink-0 overflow-y-auto py-10 pe-6 xl:block">
          {headings.length > 1 ? (
            <nav aria-label={copy("onThisPage")}>
              <p className="text-label font-semibold text-foreground">{copy("onThisPage")}</p>
              <ul className="mt-2 grid gap-1.5 border-s border-border">
                {headings.map((heading) => (
                  <li key={heading.id}>
                    <a
                      href={`#${heading.id}`}
                      className={cn(
                        "block ps-3 text-body-sm text-muted-foreground hover:text-foreground",
                        heading.depth === 3 && "ps-6",
                      )}
                    >
                      {heading.text}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function Notice({ title, action }: { title: string; action: ReactNode }) {
  return (
    <div className="grid min-h-[50dvh] place-content-center justify-items-center gap-4 text-center">
      <p className="text-body-lg text-muted-foreground">{title}</p>
      {action}
    </div>
  );
}

/** The page before or after this one in the sidebar's order. */
function PageTurn({
  item,
  label,
  forward = false,
}: {
  item: DocsNavItem;
  label: string;
  forward?: boolean;
}) {
  return (
    <Link
      to={docRoute(item.path)}
      className={cn(
        "group grid gap-1 rounded-xl border border-border px-4 py-3 outline-none hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50",
        forward && "text-end sm:col-start-2",
      )}
    >
      <span
        className={cn(
          "inline-flex items-center gap-1 text-label text-muted-foreground",
          forward && "justify-end",
        )}
      >
        {forward ? null : <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden />}
        {label}
        {forward ? <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden /> : null}
      </span>
      <span className="text-body-lg font-medium text-foreground">{item.label}</span>
    </Link>
  );
}
