import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { retry } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import type { McpServerToolCall } from "../../../mcp/mcp-transport.js";

/**
 * Wuying's MCP gateway. It serves no desktop tool itself: one tool of its own runs a tool on a
 * desktop the token covers, and another lists that desktop's tools.
 */
const WUYING_GATEWAY_CALL = "call_resource_tool";
const WUYING_GATEWAY_LIST = "list_resource_tools";
/**
 * Now and then the gateway cannot reach the desktop for a moment and says to try again shortly.
 * Seen in production, such a moment can outlast one second, so a safe call gets two more tries.
 */
const GATEWAY_REFUSAL_RETRY_MS = [1_000, 3_000];
/**
 * A desktop's MCP service runs inside MindCenter, which a new desktop only starts by itself
 * after its first run, and which can stop. The gateway then refuses every desktop tool, by name
 * on a desktop never used, and says to look to its own tools: one of them checks the service
 * and asks the desktop to start MindCenter when it is not running.
 */
const SERVICE_NOT_REGISTERED = "MCP_ENDPOINT_NOT_REGISTERED";
const WUYING_GATEWAY_RESOURCES = "list_authorised_resources";
const WUYING_GATEWAY_CONTROL = "call_control_tool";
const START_SERVICE_TOOL = "wuying-manage-tool__run_mcp_check_command";
/** Asked this way the service answered within 10 to 60 seconds; the waits add up to 90. */
const SERVICE_START_WAIT_MS = [5_000, 5_000, 10_000, 10_000, 15_000, 15_000, 30_000];
/** The tool namespace the desktop's MCP gateway serves its native system tools under. */
export const SYSTEM_TOOLS = "wuying-system-tool__";
// Only reads can be replayed after a lost response; commands and input may have already run.
export const RECONNECTABLE_TOOLS = new Set([
  "env_get",
  "fs_info",
  "fs_list",
  "fs_read",
  "screen_capture",
  "cursor_position",
  "window_active",
  "window_list",
]);

/** The gateway's own refusal of a call; a desktop tool's failure comes with structured content. */
function refusedByGateway(result: CallToolResult) {
  return result.isError === true && result.structuredContent == null;
}

/** The gateway refused by name: the desktop's MCP service was never registered. */
function serviceNotRunning(result: CallToolResult) {
  return (
    refusedByGateway(result) &&
    result.content.some(
      (block) => block.type === "text" && block.text.includes(SERVICE_NOT_REGISTERED),
    )
  );
}

/** Still waiting for a desktop's MCP service after asking for it to start. */
class ServiceNotRunning extends Error {}

/** Requests to start a desktop's MCP service that are under way, so calls made together share one. */
const startingService = new Map<string, Promise<boolean>>();

/** Asks the gateway to start the desktop's MCP service. False when it could not be asked. */
function startDesktopService(gateway: McpServerToolCall, desktopId: string, signal?: AbortSignal) {
  const underWay = startingService.get(desktopId);
  if (underWay) return underWay;
  const request = (async () => {
    // The start is asked for by region, which only the gateway's own list of desktops says.
    const listed = await gateway(WUYING_GATEWAY_RESOURCES, {}, signal);
    const resources = (listed.structuredContent as { resources?: unknown } | undefined)?.resources;
    const region = Array.isArray(resources)
      ? resources.find((resource) => resource?.resource_id === desktopId)?.region_id
      : undefined;
    if (typeof region !== "string") return false;
    const call = { tool: START_SERVICE_TOOL, args: { desktop_id: desktopId, region_id: region } };
    const asked = await gateway(WUYING_GATEWAY_CONTROL, call, signal);
    const confirm = asked.structuredContent as
      | { confirmation_required?: unknown; confirm_token?: unknown }
      | undefined;
    const answer =
      confirm?.confirmation_required === true && typeof confirm.confirm_token === "string"
        ? await gateway(
            WUYING_GATEWAY_CONTROL,
            { ...call, confirm_token: confirm.confirm_token },
            signal,
          )
        : asked;
    return answer.isError !== true;
  })().finally(() => startingService.delete(desktopId));
  startingService.set(desktopId, request);
  return request;
}

/**
 * Runs a call and, when the gateway keeps refusing it before anything ran on the desktop, has
 * the desktop's MCP service checked and started, then sends the call again until it answers.
 * `unstarted` says whether the last answer was such a refusal.
 */
async function onceItsServiceRuns(
  gateway: McpServerToolCall,
  desktopId: string,
  tool: string,
  call: () => Promise<CallToolResult>,
  unstarted: () => boolean,
  signal?: AbortSignal,
) {
  const first = await call();
  if (!unstarted()) return first;
  const requested = await startDesktopService(gateway, desktopId, signal);
  getLogger().warn("wuying.desktop_service_check", { tool, requested });
  if (!requested) return first;
  let last = first;
  return retry(
    async () => {
      last = await call();
      if (unstarted()) throw new ServiceNotRunning();
      return last;
    },
    {
      attempts: SERVICE_START_WAIT_MS.length + 1,
      delayMs: SERVICE_START_WAIT_MS,
      retryable: (error) => error instanceof ServiceNotRunning,
      signal,
    },
  ).catch((error: unknown) => {
    // A service that never came up leaves the gateway's refusal as the answer.
    if (error instanceof ServiceNotRunning) return last;
    throw error;
  });
}

/** A refusal by the gateway of a call that is safe to send again. */
class GatewayRefusal extends Error {
  constructor(readonly step: "list" | "ask" | "confirm") {
    super("The gateway refused the call");
  }
}

/** Sends a call the gateway may refuse for a moment again, and answers with what it said. */
async function askingAgain(
  tool: string,
  once: () => Promise<CallToolResult>,
  answer: () => CallToolResult | undefined,
  signal?: AbortSignal,
) {
  // Only what was refused and where: the gateway's own words can name the desktop's account.
  const refused = (error: GatewayRefusal, attempt: number, outcome: "retried" | "given up") =>
    getLogger().warn("wuying.gateway_refused", { tool, step: error.step, attempt, outcome });
  return retry(once, {
    attempts: GATEWAY_REFUSAL_RETRY_MS.length + 1,
    delayMs: GATEWAY_REFUSAL_RETRY_MS,
    retryable: (error) => error instanceof GatewayRefusal,
    onRetry: (error, attempt) => {
      if (error instanceof GatewayRefusal) refused(error, attempt + 1, "retried");
    },
    signal,
  }).catch((error: unknown) => {
    // A refusal that repeats is the answer.
    const last = answer();
    if (error instanceof GatewayRefusal && last) {
      refused(error, GATEWAY_REFUSAL_RETRY_MS.length + 1, "given up");
      return last;
    }
    throw error;
  });
}

/**
 * Runs one desktop tool, by the name the gateway lists it under. The gateway treats every
 * desktop tool as one to confirm: the first call runs nothing and answers with a token that
 * works once, and the same call sent with it runs the tool.
 */
export function callWuyingDesktopTool(
  gateway: McpServerToolCall,
  desktopId: string,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<CallToolResult> {
  const call = { resource_id: desktopId, tool: name, args };
  const read =
    name.startsWith(SYSTEM_TOOLS) && RECONNECTABLE_TOOLS.has(name.slice(SYSTEM_TOOLS.length));
  let answer: CallToolResult | undefined;
  let unstarted = false;
  const once = async () => {
    const asked = await gateway(WUYING_GATEWAY_CALL, call, signal);
    const confirm = asked.structuredContent as
      | { confirmation_required?: unknown; confirm_token?: unknown }
      | undefined;
    answer = asked;
    // Nothing has run before the confirmation, so any call the gateway refuses there may be
    // asked again. Once confirmed, only a read may: a command or input may have run.
    unstarted = refusedByGateway(asked);
    // A service the gateway says is not registered will not be in a second either.
    if (serviceNotRunning(asked)) return asked;
    if (unstarted) throw new GatewayRefusal("ask");
    if (confirm?.confirmation_required === true && typeof confirm.confirm_token === "string") {
      answer = await gateway(
        WUYING_GATEWAY_CALL,
        { ...call, confirm_token: confirm.confirm_token },
        signal,
      );
      if (refusedByGateway(answer) && read) throw new GatewayRefusal("confirm");
    }
    return answer;
  };
  return onceItsServiceRuns(
    gateway,
    desktopId,
    name,
    () => askingAgain(name, once, () => answer, signal),
    () => unstarted,
    signal,
  );
}

/** The desktop's own tools, as its gateway lists them. Listing runs nothing on the desktop. */
export async function listWuyingDesktopTools(
  gateway: McpServerToolCall,
  desktopId: string,
  signal?: AbortSignal,
): Promise<Tool[]> {
  let answer: CallToolResult | undefined;
  let unstarted = false;
  const listed = await onceItsServiceRuns(
    gateway,
    desktopId,
    WUYING_GATEWAY_LIST,
    () =>
      askingAgain(
        WUYING_GATEWAY_LIST,
        async () => {
          answer = await gateway(WUYING_GATEWAY_LIST, { resource_id: desktopId }, signal);
          unstarted = refusedByGateway(answer);
          if (unstarted && !serviceNotRunning(answer)) throw new GatewayRefusal("list");
          return answer;
        },
        () => answer,
        signal,
      ),
    () => unstarted,
    signal,
  );
  const tools = (listed.structuredContent as { tools?: unknown } | undefined)?.tools;
  // The gateway's own words can name the desktop and its account, so they are not passed on.
  if (listed.isError === true || !Array.isArray(tools))
    throw new Error("The cloud computer's gateway did not list its tools");
  return tools.filter(
    (tool): tool is Tool =>
      typeof tool?.name === "string" && typeof tool.inputSchema === "object" && tool.inputSchema,
  );
}
