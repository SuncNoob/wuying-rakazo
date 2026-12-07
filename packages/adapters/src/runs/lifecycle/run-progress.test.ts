import { describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import { showCommandOutputStatus } from "./run-progress.js";

function context(trigger = "user") {
  const append = vi.fn(async () => undefined);
  const ctx = {
    deps: { events: { append } },
    run: { spaceId: "space", trigger },
    runId: "run",
    bot: { id: "bot" },
    thread: { id: "thread" },
    scripted: false,
    allowSilentEmptyRun: false,
  } as unknown as RunContext;
  return { ctx, append };
}

describe("a running command's output as the working line", () => {
  it("is its latest line, without what only a terminal reads", async () => {
    const { ctx, append } = context();
    await showCommandOutputStatus(
      ctx,
      "Fra:1 Sample 32/128\r\u001b[2KFra:1 \u001b[32mSample 64/128\u001b[0m\r\n\n",
    );
    expect(append).toHaveBeenCalledExactlyOnceWith({
      spaceId: "space",
      threadId: "thread",
      botId: "bot",
      type: "thread.progress",
      runId: "run",
      payload: { text: "Fra:1 Sample 64/128", activity: true },
    });
  });

  it("is cut to the working line's length", async () => {
    const { ctx, append } = context();
    await showCommandOutputStatus(ctx, "x".repeat(500));
    const [event] = append.mock.calls[0] as unknown as [{ payload: { text: string } }];
    expect(event.payload.text).toHaveLength(61);
  });

  it("shows nothing for blank output or on a run that holds its live view", async () => {
    const quiet = context();
    await showCommandOutputStatus(quiet.ctx, " \n\n");
    expect(quiet.append).not.toHaveBeenCalled();
    const routine = context("routine");
    await showCommandOutputStatus(routine.ctx, "done");
    expect(routine.append).not.toHaveBeenCalled();
  });
});
