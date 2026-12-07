import { RPCHandler } from "@orpc/server/fetch";
import type * as Adapters from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { beforeEach, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import type * as Config from "./computer-provider-config.js";

const mocks = vi.hoisted(() => ({
  checkpointAndStopComputer: vi.fn(),
  computerStartsElsewhere: vi.fn(),
  saveCloudComputer: vi.fn(),
}));

vi.mock("@rakazo/adapters", async (original) => ({
  ...(await original<typeof Adapters>()),
  checkpointAndStopComputer: mocks.checkpointAndStopComputer,
  computerStartsElsewhere: mocks.computerStartsElsewhere,
}));
vi.mock("./computer-provider-config.js", async (original) => ({
  ...(await original<typeof Config>()),
  saveCloudComputer: mocks.saveCloudComputer,
}));

const actor = {
  spaceId: "workspace-1",
  userId: "user-1",
  email: "user@example.test",
  isDeploymentOwner: false,
} satisfies Actor;

/** A Team Computer started on the deployment's desktop before its account saved one of its own. */
const running = {
  id: "computer-1",
  spaceId: "workspace-1",
  scope: "team",
  state: "running",
  providerRef: "ecd-default",
  kind: "wuying",
  homeKey: "team-home",
  controlLeaseId: null,
};

function setUp() {
  const prisma = {
    spaceMember: { count: vi.fn(async () => 1) },
    bot: {
      findFirst: vi.fn().mockResolvedValue({
        id: "bot-1",
        thread: { id: "thread-1" },
        computer: running,
      }),
    },
    computer: {
      findMany: vi.fn().mockResolvedValue([{ ...running, bots: [{ id: "bot-1" }] }]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    run: { findFirst: vi.fn().mockResolvedValue(null) },
    computerExecutionLease: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    computerRun: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  } as unknown as PrismaClient;
  const publishSpaceChange = vi.fn();
  const deps = {
    prisma,
    sandbox: {},
    jobs: { enqueue: vi.fn(), cancel: vi.fn() },
    events: { publishSpaceChange },
    env: {
      defaultProvider: "fake",
      defaultModel: "fake-model",
      webOrigin: "https://web.example.test",
      screenProxySecret: "fake-test-secret",
      sandboxProvider: "fake",
    },
    dataDir: "/tmp/rakazo-router-test",
  } as unknown as RouterDeps;
  return { prisma, deps, publishSpaceChange };
}

async function save(deps: RouterDeps) {
  const { response } = await new RPCHandler(createRouter(deps)).handle(
    new Request("https://api.example.test/rpc/computerProvider/cloud/save", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: { name: "Mine", provider: "wuying", values: {} } }),
    }),
    { prefix: "/rpc", context: { actor } },
  );
  return response;
}

beforeEach(() => {
  mocks.checkpointAndStopComputer.mockReset().mockResolvedValue(undefined);
  mocks.computerStartsElsewhere.mockReset();
  mocks.saveCloudComputer.mockReset().mockResolvedValue({
    computers: [],
    defaultId: null,
    providers: [],
    canShare: false,
    available: true,
  });
});

it("stops a Team Computer still running on the desktop it started on, so it starts on the saved one", async () => {
  mocks.computerStartsElsewhere.mockResolvedValue(true);
  const { prisma, deps, publishSpaceChange } = setUp();

  expect((await save(deps))?.status).toBe(200);

  expect(prisma.computer.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { userId: "user-1", scope: "team", state: "running", providerRef: { not: null } },
    }),
  );
  expect(mocks.checkpointAndStopComputer).toHaveBeenCalledOnce();
  expect(prisma.computer.updateMany).toHaveBeenCalledWith({
    where: { id: "computer-1", state: "suspending", providerRef: "ecd-default", kind: "wuying" },
    data: expect.objectContaining({ state: "stopped" }),
  });
  expect(publishSpaceChange).toHaveBeenCalledWith("workspace-1", "computerUpdates");
});

it("leaves a computer that is where it belongs running", async () => {
  mocks.computerStartsElsewhere.mockResolvedValue(false);
  const { prisma, deps } = setUp();

  expect((await save(deps))?.status).toBe(200);

  expect(mocks.checkpointAndStopComputer).not.toHaveBeenCalled();
  expect(prisma.computer.updateMany).not.toHaveBeenCalled();
});

it("still saves when a computer in use cannot be stopped", async () => {
  mocks.computerStartsElsewhere.mockResolvedValue(true);
  const { prisma, deps } = setUp();
  // Another bot's run holds the computer: the stop's claim finds nothing to take.
  vi.mocked(prisma.computer.updateMany).mockResolvedValue({ count: 0 });

  expect((await save(deps))?.status).toBe(200);

  expect(mocks.checkpointAndStopComputer).not.toHaveBeenCalled();
});
