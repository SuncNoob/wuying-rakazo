import type { PrismaClient } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ComputerMcpCredentialError,
  isComputerMcpEndpoint,
  loadComputerMcpToken,
} from "./computer-mcp-credential.js";
import { computerProviderDescriptors } from "./computer-provider-registry.js";
import {
  COMPUTER_PROVIDER_SECRET_KIND,
  SHARED_COMPUTER_PROVIDER_SECRET_KIND,
  serializeCloudComputer,
} from "./sandbox/configured-sandbox.js";

const control = vi.hoisted(() => ({ asked: [] as unknown[][] }));
vi.mock("../providers/computer/wuying/wuying-openapi.js", () => ({
  WuyingOpenApi: class {
    constructor(private readonly config: unknown) {}
    gatewayToken = async (desktopId: string, endUserId: string) => {
      control.asked.push([this.config, desktopId, endUserId]);
      return { token: "issued-token", renewAt: 42 };
    };
  },
}));

const GATEWAY = "https://mcp.wuying.aliyun.com/mcp";
const values = {
  desktopId: "ecd-fake",
  endUserId: "fake-user",
  regionId: "cn-shanghai",
  accessKeyId: "fake-key",
  accessKeySecret: "fake-secret",
};
const signal = new AbortController().signal;

type Row = { id: string; kind: string; userId: string; provider: string };
const ROWS: Row[] = [
  { id: "own", kind: COMPUTER_PROVIDER_SECRET_KIND, userId: "u1", provider: "wuying" },
  { id: "shared", kind: SHARED_COMPUTER_PROVIDER_SECRET_KIND, userId: "admin", provider: "wuying" },
  { id: "elsewhere", kind: COMPUTER_PROVIDER_SECRET_KIND, userId: "u1", provider: "e2b" },
];

/** Saved cloud computers, read with the same owner filter the database applies. */
const prisma = {
  secret: {
    findFirst: async ({
      where,
    }: {
      where: { id: string; OR: Array<{ kind: string; userId?: string }> };
    }) => {
      const row = ROWS.find(
        (entry) =>
          entry.id === where.id &&
          where.OR.some(
            (allowed) =>
              allowed.kind === entry.kind &&
              (allowed.userId === undefined || allowed.userId === entry.userId),
          ),
      );
      return row ? { ...row, createdAt: new Date(0), ciphertext: row.id } : null;
    },
  },
} as unknown as PrismaClient;
const secrets = {
  load: async (ciphertext: string) =>
    serializeCloudComputer(ciphertext, {
      provider: ROWS.find((row) => row.id === ciphertext)!.provider,
      values,
    }),
};

const token = (computerId: string, userId: string | null, endpoint = GATEWAY) =>
  loadComputerMcpToken(prisma, secrets, { computerId, userId, endpoint }, signal);

afterEach(() => {
  control.asked = [];
});

describe("a cloud computer's MCP gateway token", () => {
  it("is asked of the computer's provider with its saved connection", async () => {
    expect(await token("own", "u1")).toMatchObject({ token: "issued-token", renewAt: 42 });
    expect(control.asked).toEqual([
      [
        { accessKeyId: "fake-key", accessKeySecret: "fake-secret", regionId: "cn-shanghai" },
        "ecd-fake",
        "fake-user",
      ],
    ]);
  });

  it("comes with the computer's own tools when its gateway only reaches the computer", async () => {
    const { tools } = await token("own", "u1");
    const sent: unknown[][] = [];
    const gateway = async (tool: string, args: Record<string, unknown>) => {
      sent.push([tool, args]);
      return { content: [], structuredContent: { tools: [] } };
    };
    expect(await tools?.list(gateway)).toEqual([]);
    // The desktop is the saved computer's, never one the bot names.
    expect(sent).toEqual([["list_resource_tools", { resource_id: "ecd-fake" }]]);
    await tools?.call(gateway, "wuying-system-tool__env_get", { name: "HOME" });
    expect(sent[1]).toEqual([
      "call_resource_tool",
      { resource_id: "ecd-fake", tool: "wuying-system-tool__env_get", args: { name: "HOME" } },
    ]);
  });

  it("is never asked for a server at any other address", async () => {
    for (const endpoint of [
      "https://mcp.example.test/mcp",
      "https://mcp.wuying.aliyun.com/mcp?to=elsewhere",
      "https://mcp.wuying.aliyun.com.example.test/mcp",
      "http://mcp.wuying.aliyun.com/mcp",
    ])
      await expect(token("own", "u1", endpoint)).rejects.toThrow(ComputerMcpCredentialError);
    expect(control.asked).toEqual([]);
  });

  it("is not issued by a provider without a gateway", async () => {
    await expect(token("elsewhere", "u1")).rejects.toThrow(ComputerMcpCredentialError);
    expect(isComputerMcpEndpoint("e2b", GATEWAY)).toBe(false);
    expect(isComputerMcpEndpoint("wuying", GATEWAY)).toBe(true);
  });

  it("is refused once the computer is gone or belongs to someone else", async () => {
    await expect(token("removed", "u1")).rejects.toThrow(ComputerMcpCredentialError);
    await expect(token("own", "u2")).rejects.toThrow(ComputerMcpCredentialError);
    expect(control.asked).toEqual([]);
  });

  it("reaches an organization's server from a shared computer only", async () => {
    await expect(token("own", null)).rejects.toThrow(ComputerMcpCredentialError);
    expect(await token("shared", null)).toMatchObject({ token: "issued-token" });
    expect(await token("shared", "u2")).toMatchObject({ token: "issued-token" });
  });

  it("tells Settings which providers have a gateway", () => {
    const gateways = computerProviderDescriptors(true).flatMap((provider) =>
      provider.mcpEndpoint ? [[provider.id, provider.mcpEndpoint]] : [],
    );
    expect(gateways).toEqual([["wuying", GATEWAY]]);
  });
});
