import { ORPCError } from "@orpc/server";
import type { SandboxProvider, SecretStore } from "@rakazo/adapter-kit";
import { SecretStoreUnavailableError } from "@rakazo/adapter-kit";
import type {
  ComputerGrant,
  ComputerSignInClient,
  ResolveHostname,
  SecretCleanup,
  SecretCleanupDeps,
  StoredCloudComputer,
  StoredComputerSettings,
} from "@rakazo/adapters";
import {
  assertSafeWebUrl,
  COMPUTER_PROVIDER_SECRET_KIND,
  cleanUpUnsavedSecret,
  cloudComputerChoiceHidden,
  computerProviderDescriptor,
  computerProviderDescriptors,
  computerSettingsForProvider,
  computerSignInUrl,
  DEPLOYMENT_COMPUTER_PROVIDER_RECORD,
  exchangeComputerSignInCode,
  finishSecretCleanup,
  grantUsable,
  isComputerMcpEndpoint,
  listCloudComputers,
  loadCloudComputer,
  loadComputerProviderSelection,
  loadAccountComputerSettings as loadSavedAccountComputerSettings,
  parseStoredComputerSettings,
  readComputerSignInState,
  recordSecretCleanup,
  refreshComputerProvider,
  revokeComputerGrant,
  SHARED_COMPUTER_PROVIDER_SECRET_KIND,
  savedSecretIn,
  serializeCloudComputer,
} from "@rakazo/adapters";
import type {
  Actor,
  CloudComputer,
  CloudComputerChoices,
  CloudComputerList,
  CloudComputerSave,
  ComputerProviderSettings,
  ComputerProviderUpdate,
} from "@rakazo/contracts";
import { COMPUTER_SIGN_IN_CALLBACK_PATH, DEPLOYMENT_CLOUD_COMPUTER_ID } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  ComputerLimitError,
  ensureComputerRecord,
  Prisma,
  runAsSystem,
  teamComputerUserId,
  withTransactionRetry,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { isAdmin, requireAdmin } from "../auth/admins.js";
import type { RouterDeps } from "../router.js";

export interface ComputerProviderConfigDeps {
  prisma: PrismaClient;
  secrets: Pick<SecretStore, "put" | "load" | "delete" | "isRemote">;
  jobs: SecretCleanupDeps["jobs"];
  /** The computers this process runs, told when a connection changes; a CLI runs none. */
  sandbox?: SandboxProvider;
  env: Pick<
    RouterDeps["env"],
    | "sandboxProvider"
    | "adminEmails"
    | "computerSettingsEnabled"
    | "computerSignInClients"
    | "computerSignInKey"
    | "webOrigin"
  >;
  resolveHostname?: ResolveHostname;
  /** Test seam: confirm the desktop answers before saving. */
  verifyConnection?: (settings: StoredComputerSettings, signal: AbortSignal) => Promise<void>;
}

// A gateway that has every call confirmed answers each of a provider's questions in seconds.
const VERIFY_TIMEOUT_MS = 45_000;

function view(
  provider: string,
  saved: StoredComputerSettings | null,
  defaultProvider: string,
  account = false,
  enabled = true,
  signIn: (id: string) => boolean = () => false,
): ComputerProviderSettings {
  if (!enabled) provider = "default";
  const values: Record<string, string> = {};
  const savedSecrets: Record<string, boolean> = {};
  const grant = saved?.provider === provider ? saved.grant : undefined;
  if (saved && saved.provider === provider && !grant) {
    for (const field of computerProviderDescriptor(provider).fields) {
      if (field.kind === "secret") savedSecrets[field.key] = Boolean(saved.values[field.key]);
      else values[field.key] = saved.values[field.key] ?? "";
    }
  }
  return {
    provider,
    defaultProvider,
    values,
    savedSecrets,
    signedIn: grant ? (grantUsable(grant) ? "active" : "expired") : null,
    providers: enabled ? computerProviderDescriptors(account, signIn) : [],
  };
}

function signInClient(deps: ComputerProviderConfigDeps, provider: string) {
  return deps.env.computerSignInClients?.find((client) => client.provider === provider);
}

async function checkedSettings(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  input: ComputerProviderUpdate,
  previous: StoredComputerSettings | null,
  account = false,
): Promise<StoredComputerSettings> {
  if (!computerProviderDescriptors().some((provider) => provider.id === input.provider))
    throw new ClientError("BAD_REQUEST", "Unknown computer provider");
  try {
    const descriptor = computerProviderDescriptor(input.provider);
    if (account && !descriptor.capabilities.perAccount)
      throw new Error("Provider does not support account settings");
    const values = { ...input.values };
    // A setting Settings no longer offers is only ever read back from an earlier save.
    if (Object.keys(values).some((key) => !descriptor.fields.some((field) => field.key === key)))
      throw new Error("Unknown computer setting");
    const saved = computerSettingsForProvider(previous, input.provider)?.values ?? {};
    const destinationChanged = descriptor.fields.some(
      (field) => field.kind === "url" && (values[field.key] ?? "") !== (saved[field.key] ?? ""),
    );
    for (const field of descriptor.fields) {
      if (
        field.kind === "secret" &&
        !values[field.key] &&
        !destinationChanged &&
        (!field.destination || values[field.destination] === saved[field.destination])
      )
        values[field.key] = saved[field.key] ?? "";
    }
    descriptor.verify(values);
    const signal = AbortSignal.timeout(VERIFY_TIMEOUT_MS);
    for (const field of descriptor.fields) {
      if (field.kind === "url" && values[field.key])
        await assertSafeWebUrl(values[field.key]!, deps.resolveHostname, signal);
    }
    // Only the connection being left stays, for computers still on it; older ones are dropped.
    const connections: Record<string, Record<string, string>> | undefined =
      !account && previous ? { [previous.provider]: previous.values } : undefined;
    if (connections) delete connections[input.provider];
    const settings = {
      provider: input.provider,
      values,
      ...(connections && Object.keys(connections).length ? { connections } : {}),
    };
    if (deps.verifyConnection) await deps.verifyConnection(settings, signal);
    else await descriptor.verifyConnection?.(values, signal);
    return settings;
  } catch (error) {
    // Provider failures and schema errors can contain credentials: log only the error's class.
    getLogger().warn("computer_provider.verify_failed", {
      provider: input.provider,
      scope: account ? "account" : "deployment",
      "user.id": actor.userId,
      "error.name": error instanceof Error ? error.name : typeof error,
    });
    throw new ORPCError("BAD_REQUEST", { message: "Could not verify computer settings" });
  }
}

function encrypt(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  settings: StoredComputerSettings,
  recordId?: string,
) {
  return deps.secrets.put(
    JSON.stringify(settings),
    {
      operationId: "computer-provider-config",
      traceId: "computer-provider-config",
      spaceId: actor.spaceId,
      userId: actor.userId,
      signal: new AbortController().signal,
    },
    recordId ? { recordId } : undefined,
  );
}

export async function getComputerProviderSettings(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
): Promise<ComputerProviderSettings> {
  await requireAdmin(deps, actor.userId);
  const selection = await loadComputerProviderSelection(deps.prisma, deps.secrets);
  return view(
    selection.provider,
    selection.settings,
    deps.env.sandboxProvider,
    false,
    deploymentCanChoose(deps),
  );
}

export async function updateComputerProviderSettings(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  input: ComputerProviderUpdate,
): Promise<ComputerProviderSettings> {
  await requireAdmin(deps, actor.userId);
  if (input.provider !== "default" && !deploymentCanChoose(deps))
    throw new ORPCError("BAD_REQUEST", { message: "This deployment cannot use computer settings" });
  const existing = await loadComputerProviderSelection(deps.prisma, deps.secrets);
  if (input.provider === "default") {
    // Going back removes the saved keys; computers still on them restart on the default.
    const removed = await runAsSystem("an admin keeps computers on the deployment provider", () =>
      deps.prisma.$transaction(async (tx) => {
        const current = await tx.deploymentSettings.findUnique({
          where: { id: "default" },
          select: { computerProviderCipher: true },
        });
        await tx.deploymentSettings.upsert({
          where: { id: "default" },
          create: { id: "default", computerProvider: null, computerProviderCipher: null },
          update: { computerProvider: null, computerProviderCipher: null },
        });
        const dropped = current?.computerProviderCipher;
        if (!dropped) return undefined;
        const cleanup = deploymentSecret(dropped);
        await recordSecretCleanup(deps, tx, cleanup);
        return cleanup;
      }),
    );
    if (removed) await finishSecretCleanup(deps, removed);
    if (deps.sandbox) await refreshComputerProvider(deps.sandbox);
    return view("default", null, deps.env.sandboxProvider, false, deploymentCanChoose(deps));
  }
  // Blank secrets keep the saved ones, so an admin never has to see them again.
  const settings = await checkedSettings(deps, actor, input, existing.settings);
  // Owned by the deployment row, not a user or space, so no account deletion removes it.
  const stored = await encrypt(deps, actor, settings, DEPLOYMENT_COMPUTER_PROVIDER_RECORD);
  let replaced: SecretCleanup | undefined;
  try {
    // Read what this save replaces in the same transaction, so concurrent saves each remove theirs.
    replaced = await withTransactionRetry(() =>
      runAsSystem("an admin configures computers", () =>
        deps.prisma.$transaction(
          async (tx) => {
            const current = await tx.deploymentSettings.findUnique({
              where: { id: "default" },
              select: { computerProviderCipher: true },
            });
            await tx.deploymentSettings.upsert({
              where: { id: "default" },
              create: {
                id: "default",
                computerProvider: input.provider,
                computerProviderCipher: stored.ciphertext,
              },
              update: {
                computerProvider: input.provider,
                computerProviderCipher: stored.ciphertext,
              },
            });
            await savedSecretIn(deps, tx, stored.ciphertext);
            const previous = current?.computerProviderCipher;
            if (!previous || previous === stored.ciphertext) return undefined;
            const cleanup = deploymentSecret(previous);
            await recordSecretCleanup(deps, tx, cleanup);
            return cleanup;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      ),
    );
  } catch (error) {
    await cleanUpUnsavedSecret(deps, deploymentSecret(stored.ciphertext));
    throw error;
  }
  if (replaced) await finishSecretCleanup(deps, replaced);
  if (deps.sandbox) await refreshComputerProvider(deps.sandbox);
  return view(input.provider, settings, deps.env.sandboxProvider);
}

/** Where computers run while an account keeps the deployment default. */
async function deploymentProvider(deps: ComputerProviderConfigDeps) {
  // Only a saved connection that still reads counts; otherwise computers use the environment's.
  const selection = await loadComputerProviderSelection(deps.prisma, deps.secrets);
  if (!routesBySettings(deps.env.sandboxProvider) || selection.provider === "default")
    return deps.env.sandboxProvider;
  return selection.provider;
}

/** Account computer settings. */
export async function getAccountComputerSettings(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
): Promise<ComputerProviderSettings> {
  const [saved, defaultProvider] = await Promise.all([
    loadSavedAccountComputerSettings(deps.prisma, deps.secrets, actor.userId),
    deploymentProvider(deps),
  ]);
  return view(
    saved?.provider ?? "default",
    saved,
    defaultProvider,
    true,
    // An account with saved keys still sees the form, so it can go back to the default.
    Boolean(deps.env.computerSettingsEnabled) &&
      (accountCanChoose(defaultProvider) || Boolean(saved)),
    (id) => Boolean(signInClient(deps, id)),
  );
}

async function assertAccountCanChoose(deps: ComputerProviderConfigDeps) {
  if (!deps.env.computerSettingsEnabled || !accountCanChoose(await deploymentProvider(deps)))
    throw new ClientError("BAD_REQUEST", "This deployment cannot use account computer settings");
}

function signInRedirectUri(deps: ComputerProviderConfigDeps) {
  return new URL(COMPUTER_SIGN_IN_CALLBACK_PATH, deps.env.webOrigin).href;
}

/** Where to send the browser so the account signs in to the provider. */
export async function beginAccountComputerSignIn(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  provider: string,
): Promise<{ url: string }> {
  await assertAccountCanChoose(deps);
  const client = signInClient(deps, provider);
  if (!client || !deps.env.computerSignInKey)
    throw new ClientError("BAD_REQUEST", "This provider cannot be connected by signing in");
  return {
    url: computerSignInUrl(client, {
      userId: actor.userId,
      redirectUri: signInRedirectUri(deps),
      key: deps.env.computerSignInKey,
    }),
  };
}

/** Saves the sign-in the provider sent back as the account's connection. */
export async function completeAccountComputerSignIn(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  input: { state: string; code: string },
): Promise<ComputerProviderSettings> {
  await assertAccountCanChoose(deps);
  if (!deps.env.computerSignInKey)
    throw new ClientError("BAD_REQUEST", "This provider cannot be connected by signing in");
  const { provider, verifier } = readComputerSignInState(input.state, {
    userId: actor.userId,
    key: deps.env.computerSignInKey,
  });
  const client = signInClient(deps, provider);
  if (!client)
    throw new ClientError("BAD_REQUEST", "This provider cannot be connected by signing in");
  const grant = await exchangeComputerSignInCode(client, {
    code: input.code,
    verifier,
    redirectUri: signInRedirectUri(deps),
    signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
  });
  return saveAccountConnection(deps, actor, () => ({ provider, values: {}, grant }));
}

export async function updateAccountComputerSettings(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  input: ComputerProviderUpdate,
): Promise<ComputerProviderSettings> {
  // Those deployments run every computer on their own provider, never one chosen in Settings,
  // and one without computers has none for an account's private computers to fall back on.
  // Going back to the default stays open, so an account can always remove its saved keys.
  if (
    input.provider !== "default" &&
    (!deps.env.computerSettingsEnabled || !accountCanChoose(await deploymentProvider(deps)))
  )
    throw new ORPCError("BAD_REQUEST", {
      message: "This deployment cannot use account computer settings",
    });
  // An account can now save several; this older form edits the first, which bots use by default.
  const first =
    (await listCloudComputers(deps.prisma, deps.secrets, actor.userId)).find(
      (computer) => !computer.shared,
    ) ?? null;
  if (input.provider === "default") {
    if (first) await removeCloudComputer(deps, actor, first.id);
    return view(
      "default",
      null,
      await deploymentProvider(deps),
      true,
      Boolean(deps.env.computerSettingsEnabled),
    );
  }
  const saved = await storeCloudComputer(deps, actor, {
    existing: first,
    shared: false,
    name: first?.name,
    provider: input.provider,
    values: input.values,
  });
  if (deps.sandbox) await refreshComputerProvider(deps.sandbox);
  return view(
    saved.provider,
    saved,
    await deploymentProvider(deps),
    true,
    Boolean(deps.env.computerSettingsEnabled),
    (id) => Boolean(signInClient(deps, id)),
  );
}

/** Replaces the account's connection with what `next` builds from it, or removes it on `null`. */
async function saveAccountConnection(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  next: (
    previous: StoredComputerSettings | null,
  ) => StoredComputerSettings | null | Promise<StoredComputerSettings | null>,
): Promise<ComputerProviderSettings> {
  const mine = { userId: actor.userId, spaceId: null, kind: COMPUTER_PROVIDER_SECRET_KIND };
  const previous = await loadSavedAccountComputerSettings(deps.prisma, deps.secrets, actor.userId);
  // An account may keep several cloud computers; this replaces only its first, which bots use by
  // default, and leaves the others it saved.
  const firstId = previous?.secretId;
  const saved = await next(previous);
  // Serializable, so a token refresh committed meanwhile makes this read again, never act on a
  // copy the refresh replaced.
  const replace = (label: string, create?: (tx: Prisma.TransactionClient) => Promise<string>) =>
    withTransactionRetry(() =>
      runAsSystem(label, () =>
        deps.prisma.$transaction(
          async (tx) => {
            const kept = await create?.(tx);
            const rows =
              firstId && firstId !== kept
                ? await tx.secret.findMany({
                    where: { ...mine, id: firstId },
                    select: { id: true, ciphertext: true },
                  })
                : [];
            // Read before the rows go: once deleted, their sign-ins could never be ended.
            const ended = await endedSignIns(deps, rows, saved);
            await tx.secret.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
            await recordRowCleanups(deps, tx, rows);
            return { rows, ended };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      ),
    );
  let replaced: Awaited<ReturnType<typeof replace>>;
  if (!saved) {
    // The account's computers move to the deployment's desktop the next time they start.
    replaced = await replace("an account goes back to the deployment's computers");
  } else {
    let stored: Awaited<ReturnType<typeof encrypt>> | undefined;
    try {
      stored = await encrypt(deps, actor, saved);
      const { id, ciphertext } = stored;
      replaced = await replace("an account saves computer settings", async (tx) => {
        // Account-level, so it outlives any one space and only its owner can read it.
        return (await tx.secret.create({ data: { ...mine, id, ciphertext } })).id;
      });
    } catch (error) {
      if (stored) await cleanUpUnsavedSecret(deps, rowSecret(stored));
      // A sign-in that was never saved could not be disconnected later, so it ends now.
      const client =
        saved.grant && saved.grant !== previous?.grant && signInClient(deps, saved.provider);
      if (client && saved.grant)
        await bestEffort(
          "revoke an unsaved computer sign-in",
          revokeComputerGrant(client, saved.grant, AbortSignal.timeout(VERIFY_TIMEOUT_MS)),
        );
      throw error;
    }
  }
  const { rows, ended } = replaced;
  // A remote secret store keeps every saved value until it is deleted there too.
  await Promise.all(rows.map((row) => finishSecretCleanup(deps, rowSecret(row))));
  await Promise.all(
    ended.map(({ client, grant }) =>
      bestEffort(
        "revoke a replaced computer sign-in",
        revokeComputerGrant(client, grant, AbortSignal.timeout(VERIFY_TIMEOUT_MS)),
      ),
    ),
  );
  if (deps.sandbox) await refreshComputerProvider(deps.sandbox);
  return view(
    saved?.provider ?? "default",
    saved,
    await deploymentProvider(deps),
    true,
    Boolean(deps.env.computerSettingsEnabled),
    (id) => Boolean(signInClient(deps, id)),
  );
}

/** Cloud computers one account, or the admins together, may save. */
const CLOUD_COMPUTER_LIMIT = 20;

/** A cloud computer as Settings shows it; only an account that may edit it sees its fields. */
function cloudView(computer: StoredCloudComputer, editable: boolean): CloudComputer {
  const values: Record<string, string> = {};
  const savedSecrets: Record<string, boolean> = {};
  if (editable && computer.settings) {
    for (const field of computerProviderDescriptor(computer.settings.provider).fields) {
      if (field.kind === "secret")
        savedSecrets[field.key] = Boolean(computer.settings.values[field.key]);
      else values[field.key] = computer.settings.values[field.key] ?? "";
    }
  }
  return {
    id: computer.id,
    name: computer.name,
    provider: computer.settings?.provider ?? "",
    shared: computer.shared,
    editable,
    values,
    savedSecrets,
  };
}

/** The cloud computers the signed-in account's bots can choose, and where the rest run. */
export async function listAccountCloudComputers(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
): Promise<CloudComputerList> {
  const [stored, admin, defaultProvider] = await Promise.all([
    listCloudComputers(deps.prisma, deps.secrets, actor.userId),
    isAdmin(deps, actor.userId),
    deploymentProvider(deps),
  ]);
  const available = Boolean(deps.env.computerSettingsEnabled) && accountCanChoose(defaultProvider);
  // Bots that chose none run on the first cloud computer their account saved, as before
  // accounts could save several; without one they follow the deployment.
  const first = stored.find((computer) => !computer.shared && computer.settings);
  return {
    computers: [
      // The deployment's own computers come first: every account's bots can run there.
      ...(available
        ? [
            {
              id: DEPLOYMENT_CLOUD_COMPUTER_ID,
              name: deploymentComputerName(defaultProvider),
              provider: defaultProvider,
              shared: true,
              editable: false,
              values: {},
              savedSecrets: {},
            },
          ]
        : []),
      ...stored.map((computer) => cloudView(computer, computer.shared ? admin : true)),
    ],
    defaultId: available ? (first?.id ?? DEPLOYMENT_CLOUD_COMPUTER_ID) : null,
    providers: available ? computerProviderDescriptors(true) : [],
    canShare: admin,
    available,
  };
}

async function requireCloudComputers(deps: ComputerProviderConfigDeps) {
  if (!deps.env.computerSettingsEnabled || !accountCanChoose(await deploymentProvider(deps)))
    throw new ORPCError("BAD_REQUEST", {
      message: "This deployment cannot use account computer settings",
    });
}

/** The name shown for the deployment's own computers; providers set only by the environment have none. */
function deploymentComputerName(provider: string) {
  return computerProviderDescriptors().find((entry) => entry.id === provider)?.displayName ?? "";
}

/**
 * What a Team Computer kept for `teamUserId` can run on: its default, then every other choice.
 * The default is the first cloud computer that person saved, else the deployment's own, which
 * then becomes a choice. Null on deployments that run every computer on their own provider.
 */
async function cloudComputerChoices(deps: ComputerProviderConfigDeps, teamUserId: string) {
  const defaultProvider = await deploymentProvider(deps);
  if (!deps.env.computerSettingsEnabled || !accountCanChoose(defaultProvider)) return null;
  const usable = (await listCloudComputers(deps.prisma, deps.secrets, teamUserId)).filter(
    (computer) => computer.settings,
  );
  const first = usable.find((computer) => !computer.shared);
  const deployment = {
    id: DEPLOYMENT_CLOUD_COMPUTER_ID,
    name: deploymentComputerName(defaultProvider),
  };
  return {
    default: first ?? deployment,
    others: [...(first ? [deployment] : []), ...usable.filter((computer) => computer !== first)],
  };
}

/**
 * What a bot in the signed-in person's current space can run on. A shared Space has one Team
 * Computer, its owner's, so these are the owner's cloud computers and the shared ones.
 */
export async function listCloudComputerChoices(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
): Promise<CloudComputerChoices> {
  const choices = await cloudComputerChoices(deps, await teamComputerUserId(deps.prisma, actor));
  return {
    defaultName: choices?.default.name ?? "",
    // With none to choose from, the apps show no choice at all.
    computers: cloudComputerChoiceHidden()
      ? []
      : (choices?.others ?? []).map(({ id, name }) => ({ id, name })),
  };
}

/**
 * The cloud computer to save for a bot that asks for `id`: null for its default, which is never
 * a Team Computer of its own. Refuses one the bot's Team Computer cannot run on.
 */
export async function resolveCloudComputerChoice(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  botUserId: string,
  id: string,
): Promise<string | null> {
  const choices = await cloudComputerChoices(
    deps,
    await teamComputerUserId(deps.prisma, { spaceId: actor.spaceId, userId: botUserId }),
  );
  if (!choices)
    throw new ORPCError("BAD_REQUEST", {
      message: "This deployment cannot use account computer settings",
    });
  if (id === choices.default.id) return null;
  if (!choices.others.some((computer) => computer.id === id))
    throw new ORPCError("NOT_FOUND", { message: "Cloud computer not found" });
  return id;
}

/** The cloud computer to change, when the account may change it. */
async function editableCloudComputer(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  id: string,
): Promise<StoredCloudComputer> {
  const existing = await loadCloudComputer(deps.prisma, deps.secrets, id, actor.userId);
  if (!existing) throw new ORPCError("NOT_FOUND", { message: "Cloud computer not found" });
  if (existing.shared) await requireAdmin(deps, actor.userId);
  return existing;
}

/**
 * The cloud computer a connected MCP server at `endpoint` may sign in with: one the account may
 * change, so its own or, for admins, a shared one, whose provider issues tokens for that address.
 * An organization's server reaches every member's bots, so it takes a shared one only.
 */
export async function mcpCredentialComputer(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  input: { id: string; endpoint: string; organization: boolean },
): Promise<string> {
  const computer = await editableCloudComputer(deps, actor, input.id);
  if (
    !computer.settings ||
    (input.organization && !computer.shared) ||
    !isComputerMcpEndpoint(computer.settings.provider, input.endpoint)
  )
    throw new ORPCError("BAD_REQUEST", {
      message: "This cloud computer cannot sign in to this server",
    });
  return computer.id;
}

/**
 * Checks a connection against its computer and saves it: a new cloud computer, or `existing`
 * changed in place, so the bots that chose it stay on it.
 */
async function storeCloudComputer(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  input: {
    existing: StoredCloudComputer | null;
    shared: boolean;
    /** Named after its provider when missing. */
    name?: string;
    provider: string;
    values: Record<string, string>;
  },
): Promise<StoredComputerSettings> {
  const { existing } = input;
  const kind = input.shared ? SHARED_COMPUTER_PROVIDER_SECRET_KIND : COMPUTER_PROVIDER_SECRET_KIND;
  if (!existing) {
    const saved = await runAsSystem("count saved cloud computers", () =>
      deps.prisma.secret.count({
        where: input.shared ? { kind } : { kind, userId: actor.userId, spaceId: null },
      }),
    );
    if (saved >= CLOUD_COMPUTER_LIMIT)
      throw new ORPCError("BAD_REQUEST", { message: "Too many cloud computers" });
  }
  // Blank secrets keep the saved ones, so no one has to see them again.
  const settings = await checkedSettings(
    deps,
    actor,
    { provider: input.provider, values: input.values },
    existing?.settings ?? null,
    true,
  );
  const name = input.name?.trim() || computerProviderDescriptor(settings.provider).displayName;
  const stored = await deps.secrets.put(
    serializeCloudComputer(name, settings),
    {
      operationId: "computer-provider-config",
      traceId: "computer-provider-config",
      spaceId: actor.spaceId,
      userId: actor.userId,
      signal: new AbortController().signal,
    },
    existing ? { recordId: existing.id } : undefined,
  );
  // A remote secret store keeps the replaced value until it is deleted there too.
  const replaced =
    existing?.settings?.ciphertext && existing.settings.ciphertext !== stored.ciphertext
      ? rowSecret({ id: existing.id, ciphertext: existing.settings.ciphertext })
      : undefined;
  try {
    await runAsSystem("an account saves a cloud computer", () =>
      deps.prisma.$transaction(async (tx) => {
        if (existing) {
          await tx.secret.update({
            where: { id: existing.id },
            data: { ciphertext: stored.ciphertext },
          });
          if (replaced) await recordSecretCleanup(deps, tx, replaced);
          return;
        }
        // Account-level, so it outlives any one space.
        await tx.secret.create({
          data: {
            id: stored.id,
            userId: actor.userId,
            spaceId: null,
            kind,
            ciphertext: stored.ciphertext,
          },
        });
      }),
    );
  } catch (error) {
    await cleanUpUnsavedSecret(deps, rowSecret(stored));
    throw error;
  }
  if (replaced) await finishSecretCleanup(deps, replaced);
  return settings;
}

/** Adds a cloud computer, or changes one of the account's (or, for admins, a shared one). */
export async function saveCloudComputer(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  input: CloudComputerSave,
): Promise<CloudComputerList> {
  await requireCloudComputers(deps);
  const existing = input.id ? await editableCloudComputer(deps, actor, input.id) : null;
  const shared = existing ? existing.shared : input.shared === true;
  if (!existing && shared) await requireAdmin(deps, actor.userId);
  await storeCloudComputer(deps, actor, {
    existing,
    shared,
    name: input.name,
    provider: input.provider,
    values: input.values,
  });
  if (deps.sandbox) await refreshComputerProvider(deps.sandbox);
  return listAccountCloudComputers(deps, actor);
}

/**
 * Adds a cloud computer every account's bots can choose, or changes the shared one already
 * saved under that name, so an operator can save it again when its connection changes.
 */
export async function saveSharedCloudComputer(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  input: Omit<CloudComputerSave, "id" | "shared">,
): Promise<CloudComputerList> {
  const existing = (await listCloudComputers(deps.prisma, deps.secrets, actor.userId)).find(
    (computer) => computer.shared && computer.name === input.name,
  );
  return saveCloudComputer(
    deps,
    actor,
    existing ? { ...input, id: existing.id } : { ...input, shared: true },
  );
}

/** Removes a cloud computer. Bots that chose it go back to the default computers. */
export async function removeCloudComputer(
  deps: ComputerProviderConfigDeps,
  actor: Actor,
  id: string,
): Promise<CloudComputerList> {
  await editableCloudComputer(deps, actor, id);
  // One connected by signing in ends its sign-in at the provider too. Read before the row goes:
  // once deleted, the sign-in could never be ended.
  const stored = await runAsSystem("read a cloud computer before removing it", () =>
    deps.prisma.secret.findUnique({ where: { id }, select: { id: true, ciphertext: true } }),
  );
  const ended = stored ? await endedSignIns(deps, [stored], null) : [];
  const removed = await withTransactionRetry(() =>
    runAsSystem("an account removes a cloud computer", () =>
      deps.prisma.$transaction(
        async (tx) => {
          // A computer running there would be left with a desktop nothing can reach.
          const running = await tx.computer.count({
            where: { cloudComputerId: id, state: { in: ["running", "booting"] } },
          });
          if (running > 0)
            throw new ORPCError("CONFLICT", { message: "Stop the computers running on it first" });
          // Its bots go back to the Team Computer the rest of their space uses, so they share
          // its files again instead of keeping one of their own on the default computers.
          const bots = await tx.bot.findMany({
            where: { cloudComputerId: id },
            select: {
              id: true,
              spaceId: true,
              computer: { select: { scope: true, userId: true, kind: true } },
            },
          });
          for (const bot of bots) {
            const team =
              bot.computer?.scope === "team"
                ? await ensureComputerRecord(tx, {
                    mode: "team",
                    spaceId: bot.spaceId,
                    userId: bot.computer.userId,
                    botId: bot.id,
                    kind: bot.computer.kind,
                  }).catch((error: unknown) => {
                    // At its account's computer limit it keeps the one it has, now on the default.
                    if (error instanceof ComputerLimitError) return null;
                    throw error;
                  })
                : null;
            await tx.bot.update({
              where: { id: bot.id },
              data: { cloudComputerId: null, ...(team ? { computerId: team.id } : {}) },
            });
          }
          await tx.computer.updateMany({
            where: { cloudComputerId: id },
            data: { cloudComputerId: null },
          });
          // A connected server that signed in with it has no token left, and says so when checked.
          await tx.mcpServer.updateMany({
            where: { credentialComputerId: id },
            data: {
              credentialComputerId: null,
              revision: { increment: 1 },
              healthStatus: "unknown",
              healthMessage: null,
              healthToolCount: null,
              healthCheckedAt: null,
            },
          });
          const row = await tx.secret.findUnique({
            where: { id },
            select: { id: true, ciphertext: true },
          });
          await tx.secret.deleteMany({ where: { id } });
          if (!row) return undefined;
          await recordRowCleanups(deps, tx, [row]);
          return rowSecret(row);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    ),
  );
  if (removed) await finishSecretCleanup(deps, removed);
  await Promise.all(
    ended.map(({ client, grant }) =>
      bestEffort(
        "revoke a removed computer sign-in",
        revokeComputerGrant(client, grant, AbortSignal.timeout(VERIFY_TIMEOUT_MS)),
      ),
    ),
  );
  if (deps.sandbox) await refreshComputerProvider(deps.sandbox);
  return listAccountCloudComputers(deps, actor);
}

function deploymentSecret(ref: string): SecretCleanup {
  return {
    kind: "deployment_computer_provider",
    recordId: DEPLOYMENT_COMPUTER_PROVIDER_RECORD,
    ref,
  };
}

/**
 * Leaving a signed-in provider ends the sign-in there too. Signing in to it again does not: the
 * provider may treat both sign-ins as one grant and end the new one with the old.
 */
async function endedSignIns(
  deps: ComputerProviderConfigDeps,
  rows: { id: string; ciphertext: string }[],
  saved: StoredComputerSettings | null,
) {
  const ended: { client: ComputerSignInClient; grant: ComputerGrant }[] = [];
  for (const row of rows) {
    let plaintext: string | undefined;
    try {
      plaintext = await deps.secrets.load(row.ciphertext, row.id);
    } catch (error) {
      // A store that is down may still hold a sign-in, so the save waits for it rather than drop
      // it unrevoked. A copy that can never be read has nothing left to end.
      if (error instanceof SecretStoreUnavailableError) throw error;
      getLogger().warn("computer_provider.replaced_copy_unreadable", { error });
    }
    const removed = plaintext === undefined ? null : parseStoredComputerSettings(plaintext);
    const client = removed?.grant && signInClient(deps, removed.provider);
    if (removed?.grant && client && removed.provider !== saved?.provider)
      ended.push({ client, grant: removed.grant });
  }
  return ended;
}

function rowSecret(row: { id: string; ciphertext: string }): SecretCleanup {
  return { kind: "secret_row", recordId: row.id, ref: row.ciphertext };
}

/** In the transaction that deletes the rows, so their store entries are removed even after a crash. */
async function recordRowCleanups(
  deps: ComputerProviderConfigDeps,
  tx: Prisma.TransactionClient,
  rows: { id: string; ciphertext: string }[],
): Promise<void> {
  for (const row of rows) await recordSecretCleanup(deps, tx, rowSecret(row));
}

function deploymentCanChoose(deps: ComputerProviderConfigDeps) {
  return Boolean(deps.env.computerSettingsEnabled) && routesBySettings(deps.env.sandboxProvider);
}

/** Whether computers on this deployment can run where Settings says. */
function routesBySettings(envProvider: string) {
  return envProvider !== "desktop" && envProvider !== "fake";
}

function accountCanChoose(deploymentProvider: string) {
  return (
    routesBySettings(deploymentProvider) && deploymentProvider !== "none" && !!deploymentProvider
  );
}

/** Where the deployment's computers run once an admin's choice in Settings applies. */
export function effectiveSandboxProvider(
  settings: { computerProvider?: string | null; computerProviderCipher?: string | null } | null,
  envProvider: string,
) {
  if (!routesBySettings(envProvider)) return envProvider;
  return (settings?.computerProviderCipher && settings.computerProvider) || envProvider;
}
