import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";

const source = readFileSync(new URL("./wuying-screen/screen.js", import.meta.url), "utf8");

/** Runs the screen page against a stand-in SDK and returns what it tells the app. */
function runScreenPage() {
  const dom = new JSDOM('<iframe id="session"></iframe>', {
    url: "https://app.example.test/computer-screen/screen.html#desktop_id=ecd-1&auth_code=one",
    runScripts: "outside-only",
  });
  const handlers = new Map<string, (data?: unknown) => void>();
  const reports: unknown[] = [];
  Object.assign(dom.window, {
    Wuying: {
      WebSDK: {
        createSession: () => ({
          addHandle: (name: string, handler: (data?: unknown) => void) =>
            handlers.set(name, handler),
          start: () => undefined,
          stop: () => undefined,
          enableInput: () => undefined,
        }),
      },
    },
  });
  // The page talks to its parent; here it is its own.
  dom.window.postMessage = (message: unknown) => reports.push(message);
  dom.window.eval(source);
  return { handlers, reports };
}

it("names a refused sign-in without passing Wuying's own words to the app", () => {
  const { handlers, reports } = runScreenPage();
  handlers.get("getConnectionTicketInfo")?.({
    status: "error",
    Code: "MissingLoginToken",
    Message: "LoginToken is mandatory for this action.",
  });
  expect(reports.at(-1)).toEqual({ rakazoScreen: "failed", detail: "sign-in-refused" });
});

it("reports any other failure with no reason", () => {
  const { handlers, reports } = runScreenPage();
  handlers.get("getConnectionTicketInfo")?.({ status: "error", Code: "DesktopNotRunning" });
  expect(reports.at(-1)).toEqual({ rakazoScreen: "failed" });
  handlers.get("onError")?.(undefined);
  expect(reports.at(-1)).toEqual({ rakazoScreen: "failed" });
});

it("says when another window took the desktop, and only then", () => {
  const { handlers, reports } = runScreenPage();
  handlers.get("onDisConnected")?.(2002);
  expect(reports.at(-1)).toEqual({ rakazoScreen: "disconnected", detail: "taken-elsewhere" });
  // A network drop is still an ordinary disconnect the app reconnects.
  handlers.get("onDisConnected")?.(2220);
  expect(reports.at(-1)).toEqual({ rakazoScreen: "disconnected" });
  handlers.get("onDisConnected")?.({ reason: "user disconnect" });
  expect(reports.at(-1)).toEqual({ rakazoScreen: "disconnected" });
});
