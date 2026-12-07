import { createRouterClient } from "@orpc/server";
import { computerProviderRegistry } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router-test-support.js";

// Whichever provider issues tokens for a gateway of its own; the rules are the same for any.
const provider = computerProviderRegistry.find((entry) => entry.mcpGateway)!;
const GATEWAY = provider.mcpGateway!.endpoint;
const desktop = {
  provider: provider.id,
  values: Object.fromEntries(
    provider.fields.filter((field) => field.required).map((field) => [field.key, "test-value"]),
  ),
};

type SecretRow = { id: string; kind: string; userId: string | null; ciphertext: string };

/**
 * The MCP routes over an in-memory server row and secret table. The table already holds the
 * member's own cloud computer, another account's, and one an admin shared.
 */
function harness() {
  const values = new Map<string, string>();
  const rows = new Map<string, SecretRow>();
  for (const [id, kind, userId] of [
    ["mine", "computer-provider", "member-1"],
    ["theirs", "computer-provider", "member-2"],
    ["shared", "shared-computer-provider", "admin-1"],
  ] as const) {
    rows.set(id, { id, kind, userId, ciphertext: `cipher-${id}` });
    values.set(`cipher-${id}`, JSON.stringify({ ...desktop, name: id }));
  }
  let server: Record<string, unknown> | undefined;
  let puts = 0;
  const prisma = {
    space: { findUnique: async () => null },
    mcpServer: {
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => (server ? { ...server } : null)),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const { revision: _revision, ...rest } = data;
        server = { ...server, ...rest, revision: Number(server?.revision) + 1 };
        return server;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        server = {
          ...data,
          id: "server-1",
          revision: 1,
          createdAt: new Date(0),
          updatedAt: new Date(0),
        };
        return server;
      }),
    },
    mcpServerSpace: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    mcpOAuthSession: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    secret: {
      create: vi.fn(async ({ data }: { data: SecretRow }) => {
        rows.set(data.id, data);
        return data;
      }),
      // A cloud computer is read with the owner filter the database applies.
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { id: string; OR?: Array<{ kind: string; userId?: string }> };
        }) => {
          const row = rows.get(where.id);
          if (!row) return null;
          const visible =
            row.kind === "mcp" ||
            where.OR?.some(
              (allowed) =>
                allowed.kind === row.kind &&
                (allowed.userId === undefined || allowed.userId === row.userId),
            );
          return visible ? { ...row, createdAt: new Date(0) } : null;
        },
      ),
      deleteMany: vi.fn(async ({ where }: { where: { id: string } }) => {
        rows.delete(where.id);
        return { count: 1 };
      }),
    },
    user: {
      findUnique: vi.fn(async () => ({ email: "member@rakazo.test", emailVerified: true })),
    },
    deploymentSettings: { findUnique: vi.fn(async () => ({ ownerUserId: "admin-1" })) },
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(prisma)),
  } as unknown as PrismaClient;
  const secrets = {
    put: vi.fn(async (plaintext: string) => {
      puts += 1;
      values.set(`cipher-token-${puts}`, plaintext);
      return { id: `token-${puts}`, ciphertext: `cipher-token-${puts}` };
    }),
    load: vi.fn(async (ciphertext: string) => values.get(ciphertext)!),
  };
  const env = {
    defaultProvider: "fake",
    defaultModel: "fake-model",
    webOrigin: "http://127.0.0.1:5173",
    screenProxySecret: "fake-test-secret",
    sandboxProvider: "fake",
    adminEmails: [] as string[],
  };
  const deps = {
    prisma,
    secrets,
    remoteConnectors: { resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }] },
    env,
    dataDir: "/tmp/rakazo-router-test",
  } as unknown as RouterDeps;
  const actor = {
    spaceId: "workspace-1",
    userId: "member-1",
    email: "member@rakazo.test",
    isDeploymentOwner: false,
  } satisfies Actor;
  return {
    client: createRouterClient(createRouter(deps), { context: { actor } as never }),
    server: () => server,
    rows,
    secrets,
    env,
  };
}

const remote = {
  transport: "streamable_http" as const,
  slug: "desktop",
  name: "Desktop",
  endpoint: GATEWAY,
  headers: {},
};

describe("an MCP server that signs in with a cloud computer", () => {
  it("is saved with the computer and no token, even one typed beside it", async () => {
    const { client, server, secrets } = harness();

    const created = await client.mcp.servers.create({
      ...remote,
      credentialComputerId: "mine",
      secret: "typed-token",
    });

    expect(created).toMatchObject({ credentialComputerId: "mine", hasSecret: false });
    expect(server()).toMatchObject({ credentialComputerId: "mine", secretId: undefined });
    expect(secrets.put).not.toHaveBeenCalled();
  });

  it("refuses a computer the member may not attach, and any server but its gateway", async () => {
    const { client, server, env } = harness();
    const create = (credentialComputerId: string, endpoint = GATEWAY) =>
      client.mcp.servers.create({ ...remote, endpoint, credentialComputerId });

    await expect(create("theirs")).rejects.toThrow("Cloud computer not found");
    await expect(create("shared")).rejects.toThrow("Admins only");
    await expect(create("mine", "https://mcp.example.test/mcp")).rejects.toThrow(
      "This cloud computer cannot sign in to this server",
    );
    expect(server()).toBeUndefined();

    env.adminEmails = ["member@rakazo.test"];
    await expect(create("shared")).resolves.toMatchObject({ credentialComputerId: "shared" });
  });

  it("drops the stored token when a computer takes its place", async () => {
    const { client, server, rows } = harness();
    await client.mcp.servers.create({ ...remote, secret: "typed-token" });
    expect(rows.has("token-1")).toBe(true);

    const updated = await client.mcp.servers.update({
      id: "server-1",
      config: { ...remote, credentialComputerId: "mine" },
    });

    expect(updated).toMatchObject({ credentialComputerId: "mine", hasSecret: false });
    expect(server()?.secretId).toBeNull();
    expect(rows.has("token-1")).toBe(false);
  });

  it("keeps the computer on an edit that leaves it out", async () => {
    const { client } = harness();
    await client.mcp.servers.create({ ...remote, credentialComputerId: "mine" });

    const renamed = await client.mcp.servers.update({
      id: "server-1",
      config: { ...remote, name: "Renamed" },
    });

    expect(renamed).toMatchObject({ name: "Renamed", credentialComputerId: "mine" });
  });

  it.each([
    ["a new address", { ...remote, endpoint: "https://mcp.example.test/mcp" }, false],
    ["a typed token", { ...remote, secret: "typed-token" }, true],
    ["a cleared credential", { ...remote, clearCredential: true }, false],
    ["no computer", { ...remote, credentialComputerId: null }, false],
  ])("lets go of the computer on %s", async (_change, config, hasSecret) => {
    const { client } = harness();
    await client.mcp.servers.create({ ...remote, credentialComputerId: "mine" });

    const updated = await client.mcp.servers.update({ id: "server-1", config });

    expect(updated).toMatchObject({ credentialComputerId: null, hasSecret });
  });

  it("lets go of the computer when only a token is sent", async () => {
    const { client } = harness();
    await client.mcp.servers.create({ ...remote, credentialComputerId: "mine" });

    const updated = await client.mcp.servers.update({ id: "server-1", secret: "typed-token" });

    expect(updated).toMatchObject({ credentialComputerId: null, hasSecret: true });
  });

  it("does not check again a computer that an edit names unchanged", async () => {
    const { client, env } = harness();
    env.adminEmails = ["member@rakazo.test"];
    await client.mcp.servers.create({ ...remote, credentialComputerId: "shared" });
    // No longer an admin: the server keeps signing in, and its other settings still save.
    env.adminEmails = [];

    const renamed = await client.mcp.servers.update({
      id: "server-1",
      config: { ...remote, name: "Renamed", credentialComputerId: "shared" },
    });
    expect(renamed).toMatchObject({ name: "Renamed", credentialComputerId: "shared" });
    await expect(
      client.mcp.servers.update({
        id: "server-1",
        config: { ...remote, credentialComputerId: "mine" },
      }),
    ).resolves.toMatchObject({ credentialComputerId: "mine" });
    await expect(
      client.mcp.servers.update({
        id: "server-1",
        config: { ...remote, credentialComputerId: "shared" },
      }),
    ).rejects.toThrow("Admins only");
  });
});
