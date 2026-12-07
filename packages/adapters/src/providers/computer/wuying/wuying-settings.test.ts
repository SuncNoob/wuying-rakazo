import type { MockInstance } from "vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpSession } from "../../../mcp/mcp-transport.js";
import { wuyingComputer } from "./wuying-computer.js";

const control = vi.hoisted(() => ({ status: "Running" as string | null, tokens: 0 }));
vi.mock("./wuying-openapi.js", () => ({
  WuyingOpenApi: class {
    desktopStatus = async () => control.status;
    authCode = async () => "one-time-code";
    gatewayToken = async () => {
      control.tokens += 1;
      return { token: "issued-token", renewAt: Number.MAX_SAFE_INTEGER };
    };
  },
}));

const wuyingComputerSettings = {
  verifyConnection: wuyingComputer.settings!.verifyConnection!,
};
const signal = new AbortController().signal;
const values = {
  desktopId: "ecd-fake",
  endUserId: "fake-user",
  accessKeyId: "fake-key",
  accessKeySecret: "fake-secret",
};

let connect: MockInstance<McpSession["connectRemote"]>;

/** Wuying's gateway, whose desktop reports these environment variables and no others. */
function gateway(variables: Record<string, string>) {
  connect = vi.spyOn(McpSession.prototype, "connectRemote").mockResolvedValue({
    transport: "streamable-http",
    usedFallback: false,
  });
  const issued = new Set<string>();
  let asked = 0;
  return vi.spyOn(McpSession.prototype, "callTool").mockImplementation(async (_tool, call) => {
    const { args, confirm_token } = call as { args: { name: string }; confirm_token?: string };
    // It runs nothing until the call comes back with the token it answered first, which works once.
    if (!confirm_token || !issued.delete(confirm_token)) {
      const token = `confirm-${++asked}`;
      issued.add(token);
      const structuredContent = { confirmation_required: true, confirm_token: token };
      return { content: [], structuredContent };
    }
    const data = { name: args.name, value: variables[args.name] ?? "" };
    return { content: [], structuredContent: { data } };
  });
}

/** The desktop tools that ran, as the gateway was asked for them. */
const ran = (call: ReturnType<typeof gateway>) =>
  call.mock.calls.flatMap(([tool, sent]) => {
    const { resource_id, tool: name, args, confirm_token } = sent as Record<string, unknown>;
    return tool === "call_resource_tool" && resource_id === "ecd-fake" && confirm_token
      ? [[name, args]]
      : [];
  });

afterEach(() => {
  control.status = "Running";
  control.tokens = 0;
  vi.restoreAllMocks();
});

describe("Wuying connection check", () => {
  it("accepts a running Linux desktop by its home folder", async () => {
    const call = gateway({ HOME: "/home/rakazo", SHELL: "/bin/bash" });
    await wuyingComputerSettings.verifyConnection(values, signal);
    expect(ran(call)).toEqual([
      ["wuying-system-tool__env_get", { name: "USERPROFILE" }],
      ["wuying-system-tool__env_get", { name: "HOME" }],
      ["wuying-system-tool__env_get", { name: "SHELL" }],
    ]);
    // Each one was asked for first, then sent again with the gateway's token.
    expect(call).toHaveBeenCalledTimes(6);
  });

  it("accepts a running Windows desktop with the one question it always asked", async () => {
    const call = gateway({ USERPROFILE: "C:\\Users\\rakazo" });
    await wuyingComputerSettings.verifyConnection(values, signal);
    expect(ran(call)).toHaveLength(1);
  });

  it("refuses a running desktop that reports no home folder", async () => {
    gateway({});
    await expect(wuyingComputerSettings.verifyConnection(values, signal)).rejects.toThrow(
      "The computer has no home folder",
    );
  });

  it("reaches the desktop through Wuying's gateway with a token issued for the end user", async () => {
    gateway({ HOME: "/home/rakazo" });
    await wuyingComputerSettings.verifyConnection(values, signal);
    expect(connect.mock.calls[0]?.[0]).toMatchObject({
      url: "https://mcp.wuying.aliyun.com/mcp",
      headerPolicy: { headers: { Authorization: "Bearer issued-token" } },
    });
  });

  it("leaves the gateway of a stopped desktop alone, and still checks its token", async () => {
    control.status = "Stopped";
    const call = gateway({});
    await wuyingComputerSettings.verifyConnection(values, signal);
    expect(call).not.toHaveBeenCalled();
    expect(control.tokens).toBe(1);
  });
});
