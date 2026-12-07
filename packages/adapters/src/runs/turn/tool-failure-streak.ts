import { humanizeToolName } from "@rakazo/core";

/**
 * Calls of one tool that failed the same way, with none of its calls succeeding in between,
 * after which the run fails. A model retries a failing tool for as long as it is allowed to,
 * and a computer that refuses every call the same way is not fixed by one more call. The limit
 * leaves room for a wait that does end, such as another bot starting the shared computer.
 */
export const MAX_REPEATED_TOOL_FAILURES = 30;

/** Runs remembered at once; past it the run heard from longest ago starts over. */
const MAX_TRACKED_RUNS = 10_000;

/** One of a run's tools kept failing the same way, so the run ended instead of calling it again. */
export class RepeatedToolFailureError extends Error {
  constructor(tool: string, failure: string, count: number) {
    super(`${humanizeToolName(tool)} failed ${count} times in a row: ${failure}`);
    this.name = "RepeatedToolFailureError";
  }
}

/**
 * Each run's failure in a row per tool. Kept by run, not by attempt: a failed computer start ends
 * the attempt, and the next attempt's first call fails again. Process-local like the tool-call
 * budget, so a run that moves to another worker starts over there.
 */
const streaksByRun = new Map<string, Map<string, { failure: string; count: number }>>();

/**
 * Records how a call of `tool` ended; `failure` is what it failed with, or undefined when it
 * worked. Returns the error to fail the run with once the tool has failed that way
 * MAX_REPEATED_TOOL_FAILURES times in a row.
 */
export function trackToolFailure(
  runId: string,
  tool: string,
  failure: string | undefined,
): RepeatedToolFailureError | undefined {
  const streaks = streaksByRun.get(runId) ?? new Map<string, { failure: string; count: number }>();
  if (failure === undefined) {
    streaks.delete(tool);
    return undefined;
  }
  const last = streaks.get(tool);
  const count = last?.failure === failure ? last.count + 1 : 1;
  streaks.set(tool, { failure, count });
  // Re-inserted so the map's first key is always the run heard from longest ago.
  streaksByRun.delete(runId);
  streaksByRun.set(runId, streaks);
  if (streaksByRun.size > MAX_TRACKED_RUNS) {
    streaksByRun.delete(streaksByRun.keys().next().value as string);
  }
  return count >= MAX_REPEATED_TOOL_FAILURES
    ? new RepeatedToolFailureError(tool, failure, count)
    : undefined;
}

/** Forgets a run that ended. */
export function endToolFailureTracking(runId: string): void {
  streaksByRun.delete(runId);
}
