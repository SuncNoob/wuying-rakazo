import type { SpeechClip, VoiceEmotion, VoiceProvider } from "@rakazo/adapter-kit";
import { VOICE_EMOTIONS, VoiceAccountError } from "@rakazo/adapter-kit";
import { deadlineSignal } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { findDefaultVoiceCredential, isDatabaseUnavailable } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { resolveBotWorkspacePath } from "../../computers/screens/computer-support.js";
import { OPENAI_COMPATIBLE_VOICE_PROVIDER_ID } from "../../providers/voice/openai-compatible/openai-compatible-voice.js";
import { loadVoiceConnection, withVoiceConnection } from "../../voice/voice-connection.js";
import { createVoiceProvider } from "../../voice/voice-factory.js";
import { MAX_SPEAK_CHARS } from "../../voice/voice-http.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { recordComputerAction } from "./run-tools-computer.js";

/** One high-fidelity line can wait minutes in the provider's queue. */
const SPEECH_DEADLINE_MS = 10 * 60_000;
const AUDIO_PATH = /^[^\0]{1,300}\.(mp3|wav)$/i;

/** Which speech tools this run gets, from its person's default voice connection, without its key. */
export async function speechToolOptions(
  prisma: PrismaClient,
  run: { userId: string; spaceId: string },
) {
  const off = { speechEnabled: false, voiceDesignEnabled: false };
  try {
    const cred = await findDefaultVoiceCredential(prisma, run);
    if (!cred) return off;
    const { capabilities } = createVoiceProvider(cred.provider).describe();
    return {
      speechEnabled: capabilities.synthesize,
      voiceDesignEnabled: Boolean(capabilities.design),
    };
  } catch (error) {
    // An outage retries the whole run setup; anything else only costs this run its speech tools.
    if (isDatabaseUnavailable(error)) throw error;
    getLogger().warn("speech tools unavailable for run", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return off;
  }
}

/** The run owner's default voice connection and its adapter, or a message saying what is missing. */
async function connectedVoice(ctx: RunContext) {
  const { deps, run } = ctx;
  const loaded = await loadVoiceConnection(
    { prisma: deps.prisma, secrets: deps.secretStore },
    { userId: run.userId, spaceId: run.spaceId },
    undefined,
    undefined,
    ctx.context.signal,
  );
  if (!loaded) {
    return {
      error: "No voice provider is connected. Ask the user to connect one in Voice settings.",
    };
  }
  // Keep the key out of anything this run shows or stores.
  ctx.secrets.push(loaded.apiKey);
  const provider = createVoiceProvider(loaded.cred.provider, {
    allowPrivateEndpoint:
      loaded.cred.provider === OPENAI_COMPATIBLE_VOICE_PROVIDER_ID &&
      deps.mcpAllowPrivateEndpoint === true,
  });
  return { ...loaded, provider };
}

function voiceFailure(error: unknown) {
  if (error instanceof VoiceAccountError) {
    return {
      error: `${error.message} Ask the user to check the voice provider in Voice settings.`,
    };
  }
  return { error: error instanceof Error ? error.message : "The voice provider failed." };
}

/** The emotion weights the model passed, keeping only known names with a number from 0 to 1. */
function emotionArg(value: unknown) {
  if (!value || typeof value !== "object") return undefined;
  const emotion: Partial<Record<VoiceEmotion, number>> = {};
  for (const name of VOICE_EMOTIONS) {
    const weight = (value as Record<string, unknown>)[name];
    if (typeof weight === "number" && weight >= 0 && weight <= 1) emotion[name] = weight;
  }
  return Object.keys(emotion).length > 0 ? emotion : undefined;
}

/** Save audio in the bot's working folder, under the extension that matches what came back. */
async function saveAudio(ctx: RunContext, call: ToolCall, path: string, clip: SpeechClip) {
  const extension = clip.mimeType === "audio/wav" ? "wav" : "mp3";
  const filePath = path.replace(/\.(mp3|wav)$/i, `.${extension}`);
  ctx.computer.checkpoint.markDirty();
  await ctx.deps.sandbox.writeFile(
    await ctx.computer.get("tool", call.name),
    {
      path: resolveBotWorkspacePath(ctx.computer.mode, ctx.bot.id, filePath),
      content: clip.bytes,
    },
    ctx.context,
  );
  await recordComputerAction(ctx, call, "write_file", filePath, { bytes: clip.bytes.byteLength });
  return filePath;
}

function audioPathArg(value: unknown) {
  const path = typeof value === "string" ? value.trim() : "";
  return AUDIO_PATH.test(path) ? path : undefined;
}

/** Speech the bot makes as files with the voice provider its owner connected. */
export const speechTools: ToolHandlers = {
  async generate_speech(ctx, call) {
    const { args } = call;
    const text = typeof args.text === "string" ? args.text.trim() : "";
    if (!text || text.length > MAX_SPEAK_CHARS) {
      return call.finish({ error: `Give text of 1 to ${MAX_SPEAK_CHARS} characters.` });
    }
    const path = audioPathArg(args.path);
    if (!path) return call.finish({ error: "Give a path in your working folder ending in .mp3." });
    const voice = await connectedVoice(ctx);
    if ("error" in voice) return call.finish(voice);
    const voiceId =
      (typeof args.voice_id === "string" && args.voice_id.trim()) ||
      ctx.bot.voiceId ||
      voice.cred.voiceId;
    if (!voiceId) {
      return call.finish({
        error: "No voice chosen. Pass voice_id, or ask the user to pick a voice in Voice settings.",
      });
    }
    const emotion = emotionArg(args.emotion);
    const speed = typeof args.speed === "number" ? args.speed : undefined;
    const honorsEmotion = Boolean(voice.provider.describe().capabilities.emotion);
    try {
      const clip = await withVoiceConnection(voice.cred.provider, voice.linked, () =>
        voice.provider.synthesize(
          {
            text,
            voiceId,
            apiKey: voice.apiKey,
            model: voice.cred.speechModel || undefined,
            emotion,
            speed,
            signal: deadlineSignal(SPEECH_DEADLINE_MS, ctx.context.signal),
          },
          ctx.context,
        ),
      );
      const saved = await saveAudio(ctx, call, path, clip);
      return call.finish({
        ok: true,
        path: saved,
        bytes: clip.bytes.byteLength,
        voice_id: clip.voiceId ?? voiceId,
        ...((emotion || speed !== undefined) && !honorsEmotion
          ? { note: "This voice provider ignores emotion and speed." }
          : {}),
      });
    } catch (error) {
      return call.finish(voiceFailure(error));
    }
  },

  async design_voice(ctx, call) {
    const { args } = call;
    const description = typeof args.description === "string" ? args.description.trim() : "";
    const sampleText = typeof args.sample_text === "string" ? args.sample_text.trim() : "";
    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (!description || !sampleText || !name) {
      return call.finish({ error: "Give description, sample_text and name." });
    }
    const path = args.path === undefined ? undefined : audioPathArg(args.path);
    if (args.path !== undefined && !path) {
      return call.finish({ error: "Give a path in your working folder ending in .mp3." });
    }
    const voice = await connectedVoice(ctx);
    if ("error" in voice) return call.finish(voice);
    const designer: VoiceProvider = voice.provider;
    if (!designer.designVoice) {
      return call.finish({
        error: "The connected voice provider can't make voices from a description.",
      });
    }
    try {
      const made = await withVoiceConnection(voice.cred.provider, voice.linked, () =>
        designer.designVoice!(
          {
            description,
            sampleText,
            name,
            apiKey: voice.apiKey,
            signal: deadlineSignal(SPEECH_DEADLINE_MS, ctx.context.signal),
          },
          ctx.context,
        ),
      );
      const saved = path ? await saveAudio(ctx, call, path, made.sample) : undefined;
      return call.finish({
        ok: true,
        voice_id: made.voice.id,
        name: made.voice.label,
        ...(saved ? { sample_path: saved } : {}),
      });
    } catch (error) {
      return call.finish(voiceFailure(error));
    }
  },
};
