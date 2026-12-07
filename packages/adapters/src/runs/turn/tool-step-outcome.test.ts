import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { toolStepDetail } from "../../runtime/pi/tools/pi-runtime-tools.js";
import type { ReplyState } from "../assembly/run-context.js";
import { flushPendingTools, withReplyToolOutcomes } from "../lifecycle/run-progress.js";
import { toolFailureLine } from "./tool-completion-audit.js";

/** Only the fields a reply's steps are built from. */
function replyState(): ReplyState {
  return {
    messageSegments: [],
    pendingToolNames: [],
    currentTextSegment: "",
    toolCalls: [],
    toolOutcomes: new Map(),
    toolFailures: new Map(),
    toolStepCalls: new Map(),
  } as unknown as ReplyState;
}

const steps = (blocks: MessageBlock[]) =>
  blocks.flatMap((block) => (block.kind === "steps" ? block.steps : []));

describe("what a step did", () => {
  it("keeps the line that says what a call acted on", () => {
    expect(toolStepDetail("shell", { command: "uname  -sr\n" })).toBe("Running: uname -sr");
    expect(toolStepDetail("read_file", { path: "out/report.md" })).toBe("Reading out/report.md");
    expect(toolStepDetail("web_search", { query: "ubuntu 24.04 kernel" })).toBe(
      "Searching the web: ubuntu 24.04 kernel",
    );
  });

  it("keeps nothing when the line would only name the tool again", () => {
    expect(toolStepDetail("save_event", {})).toBeUndefined();
  });
});

describe("why a step failed", () => {
  const base = { name: "shell", executionId: "call-1", durationMs: 5 };

  it("is the first line of the error, without the secrets the run holds", () => {
    expect(
      toolFailureLine(
        { ...base, error: new Error("The computer gateway could not be reached\n  at x") },
        [],
      ),
    ).toBe("The computer gateway could not be reached");
    expect(
      toolFailureLine({ ...base, error: new Error("bad key sk-secret-1") }, ["sk-secret-1"]),
    ).not.toContain("sk-secret-1");
  });

  it("counts a command that ran and exited non-zero, with the first thing it said", () => {
    expect(
      toolFailureLine({ ...base, result: { stdout: "py ok\n", stderr: "boom\nmore", code: 1 } }),
    ).toBe("exit code 1: boom");
    expect(toolFailureLine({ ...base, result: { stdout: "", stderr: "", code: 3 } })).toBe(
      "exit code 3",
    );
  });

  it("is nothing for a call that worked or only paused for an answer", () => {
    expect(
      toolFailureLine({ ...base, result: { stdout: "ok", stderr: "", code: 0 } }),
    ).toBeUndefined();
    expect(toolFailureLine({ ...base, result: "done" })).toBeUndefined();
    expect(toolFailureLine({ ...base, error: new Error("waiting"), paused: true })).toBeUndefined();
  });
});

describe("a failure reaches its step", () => {
  const call = (executionId: string, detail: string) => ({
    label: "Shell",
    executionId,
    tool: "shell",
    detail,
  });

  it("whether the call finished before or after its step was listed", () => {
    const reply = replyState();
    // The first call is already listed when it fails; the second fails while still waiting.
    reply.toolCalls.push(call("call-1", "Running: make"));
    reply.pendingToolNames.push("shell");
    flushPendingTools(reply);
    reply.toolOutcomes.set("call-1", "failed");
    reply.toolFailures.set("call-1", "exit code 2: no rule");
    reply.toolCalls.push(call("call-2", "Running: make test"));
    reply.pendingToolNames.push("shell");
    reply.toolOutcomes.set("call-2", "failed");
    reply.toolFailures.set("call-2", "exit code 1");
    flushPendingTools(reply);
    expect(steps(withReplyToolOutcomes(reply))).toEqual([
      {
        label: "Shell",
        count: 1,
        detail: "Running: make",
        error: "exit code 2: no rule",
        outcomes: { failed: 1 },
      },
      {
        label: "Shell",
        count: 1,
        detail: "Running: make test",
        error: "exit code 1",
        outcomes: { failed: 1 },
      },
    ]);
  });

  it("and leaves the calls beside it on their own rows, in call order", () => {
    const reply = replyState();
    for (const id of ["call-1", "call-2", "call-3"]) {
      reply.toolCalls.push(call(id, "Running: ls"));
      reply.pendingToolNames.push("shell");
      reply.toolOutcomes.set(id, id === "call-2" ? "failed" : "succeeded");
    }
    reply.toolFailures.set("call-2", "timed out");
    flushPendingTools(reply);
    expect(
      steps(withReplyToolOutcomes(reply)).map(({ count, error }) => ({ count, error })),
    ).toEqual([
      { count: 1, error: undefined },
      { count: 1, error: "timed out" },
      { count: 1, error: undefined },
    ]);
  });
});
