import { describe, expect, it } from "vitest";
import {
  endToolFailureTracking,
  MAX_REPEATED_TOOL_FAILURES,
  RepeatedToolFailureError,
  trackToolFailure,
} from "./tool-failure-streak.js";

/** Records `count` failures of `tool` and returns what the last one answered. */
function fail(runId: string, tool: string, failure: string, count: number) {
  let stop: RepeatedToolFailureError | undefined;
  for (let call = 0; call < count; call += 1) stop = trackToolFailure(runId, tool, failure);
  return stop;
}

describe("repeated tool failures", () => {
  it("fails the run once one tool has failed the same way the limit of times in a row", () => {
    expect(fail("run-limit", "shell", "Computer is busy", MAX_REPEATED_TOOL_FAILURES - 1)).toBe(
      undefined,
    );
    const stop = trackToolFailure("run-limit", "shell", "Computer is busy");
    expect(stop).toBeInstanceOf(RepeatedToolFailureError);
    expect(stop?.message).toBe(
      `Shell failed ${MAX_REPEATED_TOOL_FAILURES} times in a row: Computer is busy`,
    );
  });

  it("starts over when the tool works or fails another way", () => {
    fail("run-reset", "shell", "Computer is busy", MAX_REPEATED_TOOL_FAILURES - 1);
    trackToolFailure("run-reset", "shell", undefined);
    expect(fail("run-reset", "shell", "Computer is busy", MAX_REPEATED_TOOL_FAILURES - 1)).toBe(
      undefined,
    );
    trackToolFailure("run-reset", "shell", "No such file");
    expect(fail("run-reset", "shell", "Computer is busy", MAX_REPEATED_TOOL_FAILURES - 1)).toBe(
      undefined,
    );
  });

  it("counts each tool by itself, so taking turns between failing tools still ends", () => {
    let stop: RepeatedToolFailureError | undefined;
    for (let round = 0; round < MAX_REPEATED_TOOL_FAILURES && !stop; round += 1) {
      for (const tool of ["shell", "list_files", "write_file"]) {
        stop ??= trackToolFailure("run-turns", tool, "Computer is busy");
      }
    }
    expect(stop?.message).toMatch(/^Shell failed/);
  });

  it("keeps runs apart and forgets one that ended", () => {
    fail("run-a", "shell", "Computer is busy", MAX_REPEATED_TOOL_FAILURES - 1);
    expect(trackToolFailure("run-b", "shell", "Computer is busy")).toBe(undefined);
    endToolFailureTracking("run-a");
    expect(trackToolFailure("run-a", "shell", "Computer is busy")).toBe(undefined);
  });
});
