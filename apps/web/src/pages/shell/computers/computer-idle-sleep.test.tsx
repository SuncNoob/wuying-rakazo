// @vitest-environment jsdom

import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const rpcMock = vi.hoisted(() => ({ computer: { setIdleSleep: vi.fn() } }));
vi.mock("../../../lib/query/rpc", () => ({
  rpc: rpcMock,
  rpcForSpace: () => rpcMock,
  createSpaceRpc: () => rpcMock,
  selectedSpaceId: () => null,
}));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: parts }, ...values);
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("../bots/bot-settings-sections", () => ({
  SwitchRow: (props: {
    id: string;
    label: ReactNode;
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
  }) => (
    <label htmlFor={props.id}>
      {props.label}
      <input
        id={props.id}
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.checked)}
      />
    </label>
  ),
}));

import { QueryUserProvider } from "../../../lib/query/query";
import { ComputerIdleSleep } from "./computer-idle-sleep";

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function render(enabled: boolean) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const show = (next: boolean) =>
    act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <QueryUserProvider value="user-1">
            <ComputerIdleSleep botId="bot-1" enabled={next} />
          </QueryUserProvider>
        </QueryClientProvider>,
      );
    });
  await show(enabled);
  const box = () => container.querySelector<HTMLInputElement>("input")!;
  return {
    container,
    box,
    show,
    toggle: () => act(async () => box().click()),
    async cleanup() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

it("saves the moment it changes and keeps showing what was saved", async () => {
  const saving = deferred<{ ok: true }>();
  rpcMock.computer.setIdleSleep.mockReturnValue(saving.promise);
  const view = await render(true);
  expect(view.box().checked).toBe(true);

  await view.toggle();
  expect(rpcMock.computer.setIdleSleep).toHaveBeenCalledExactlyOnceWith({
    botId: "bot-1",
    enabled: false,
  });
  // Held at the new value while the save is on its way.
  expect(view.box().checked).toBe(false);
  expect(view.box().disabled).toBe(true);

  await act(async () => saving.resolve({ ok: true }));
  expect(view.box().checked).toBe(false);
  expect(view.box().disabled).toBe(false);

  // The computer's own status takes over once it is read again.
  await view.show(false);
  expect(view.box().checked).toBe(false);
  await view.show(true);
  expect(view.box().checked).toBe(true);
  await view.cleanup();
});

it("goes back and says so when the save is refused", async () => {
  rpcMock.computer.setIdleSleep.mockRejectedValue(new Error("offline"));
  const view = await render(false);
  await view.toggle();
  expect(view.box().checked).toBe(false);
  expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
  await view.cleanup();
});
