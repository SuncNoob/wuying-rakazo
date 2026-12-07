import type { SecretStore } from "@rakazo/adapter-kit";
import { VoiceAccountError } from "@rakazo/adapter-kit";
import type { SettingsScope } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { findDefaultVoiceCredential, findVoiceCredential } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { voiceCatalogEntry } from "./voice-factory.js";
import { isModelConnectionVoiceSecret, resolveVoiceKey } from "./voice-model-connection.js";

/** Keep refresh failures and linked-connection refusals safe for display. */
export async function withVoiceConnection<T>(
  provider: string,
  linked: boolean,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!linked) throw error;
    const name = voiceCatalogEntry(provider)?.name ?? provider;
    if (error instanceof VoiceAccountError) {
      if (error.code === "VOICE_KEY_REJECTED") {
        throw new VoiceAccountError(
          error.code,
          `${name} didn't accept the Models connection for voice. Disconnect and paste an API key.`,
        );
      }
      throw error;
    }
    getLogger().warn("voice could not use the model connection", {
      provider,
      reason: error instanceof Error ? error.name : "unknown",
    });
    throw new VoiceAccountError(
      undefined,
      `Couldn't use the ${name} connection from Models. Try again.`,
    );
  }
}

/**
 * A voice connection and the bearer its provider takes, read from a model connection if linked.
 * Without `provider`, the connection marked default for the scope.
 */
export async function loadVoiceConnection(
  deps: { prisma: PrismaClient; secrets: SecretStore },
  actor: { userId: string; spaceId: string },
  provider?: string,
  scope?: SettingsScope,
  signal?: AbortSignal,
) {
  const cred = provider
    ? await findVoiceCredential(deps.prisma, actor, provider, scope)
    : await findDefaultVoiceCredential(deps.prisma, actor, scope);
  if (!cred) return null;
  const secret = await deps.prisma.secret.findFirst({
    where: { id: cred.secretId, userId: actor.userId, spaceId: null },
  });
  if (!secret) return null;
  const plaintext = await deps.secrets.load(secret.ciphertext, secret.id);
  const linked =
    isModelConnectionVoiceSecret(plaintext) &&
    Boolean(voiceCatalogEntry(cred.provider)?.modelConnection);
  const apiKey = await withVoiceConnection(cred.provider, linked, () =>
    resolveVoiceKey(
      { prisma: deps.prisma, secretStore: deps.secrets },
      { userId: actor.userId, spaceId: actor.spaceId },
      cred.provider,
      plaintext,
      signal,
    ),
  );
  return { cred, apiKey, linked };
}
