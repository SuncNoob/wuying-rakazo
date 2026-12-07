import type {
  AdapterContext,
  AdapterDescriptor,
  SpeechClip,
  VoiceCapabilities,
  VoiceDesignRequest,
  VoiceInfo,
  VoiceProvider,
  VoiceSynthesizeRequest,
  VoiceVerifyResult,
} from "@rakazo/adapter-kit";
import { VOICE_EMOTIONS, VoiceAccountError } from "@rakazo/adapter-kit";
import { deadlineSignal, MAX_VOICE_AUDIO_BYTES } from "@rakazo/core";
import { z } from "zod";
import { readVoiceJson, voiceRequestError, voiceUnreachable } from "../../../voice/voice-http.js";
import type { VoiceProviderDefinition } from "../../../voice/voice-provider-descriptor.js";
import type { ResolveHostname } from "../../../web/web-ssrf.js";
import { fetchSafeWebBytes } from "../../../web/web-ssrf.js";

export const ANYVOICE_VOICE_PROVIDER_ID = "anyvoice";
const API = "https://openapi.aivoiceapi.cn";
const PROVIDER = "AnyVoice";
/** IndexTTS 2.5 waits in AnyVoice's queue; one line took four minutes on 2026-11-19. */
const SYNTHESIZE_DEADLINE_MS = 10 * 60_000;
const DESIGN_DEADLINE_MS = 5 * 60_000;
const LIST_PAGE_SIZE = 100;
const LIST_PAGES = 5;
/** IndexTTS 2.5: the highest fidelity, and the only AnyVoice model that honors an emotion vector. */
const EMOTION_STYLE = "2";
/**
 * The multilingual model: no emotion control, but it answered in about 3 seconds where 2.5 took
 * minutes, so it serves a person waiting to hear a reply.
 */
const FAST_STYLE = "3";
const CJK = /[㐀-鿿]/;

const envelope = z.object({ code: z.number(), msg: z.string().optional() });
const task = z.object({
  status: z.number().optional(),
  voiceUrl: z.string().optional(),
});

export interface AnyVoiceOptions {
  fetch?: typeof globalThis.fetch;
  resolveHostname?: ResolveHostname;
  pollIntervalMs?: number;
}

/** AnyVoice (IndexTTS 2.5): saved voices, emotion-weighted speech, and voices made from a description. */
export class AnyVoiceVoiceProvider implements VoiceProvider {
  private readonly pollIntervalMs: number;

  constructor(private readonly options: AnyVoiceOptions = {}) {
    this.pollIntervalMs = options.pollIntervalMs ?? 1_500;
  }

  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: ANYVOICE_VOICE_PROVIDER_ID,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        catalog: true,
        synthesize: true,
        transcribe: false,
        emotion: true,
        design: true,
      },
    };
  }

  async verify(apiKey: string, context: AdapterContext): Promise<VoiceVerifyResult> {
    try {
      await this.call(apiKey, "GET", "/api/third/reference/list?page=1&pageSize=1", context.signal);
      return { ok: true };
    } catch (error) {
      if (error instanceof VoiceAccountError) {
        return { ok: false, message: error.message, code: error.code };
      }
      return {
        ok: false,
        message: error instanceof AnyVoiceRefusal ? error.message : voiceUnreachable(PROVIDER),
      };
    }
  }

  async listVoices(apiKey: string, context: AdapterContext): Promise<VoiceInfo[]> {
    const signal = deadlineSignal(20_000, context.signal);
    const voices: VoiceInfo[] = [];
    for (let page = 1; page <= LIST_PAGES; page++) {
      const data = z
        .object({
          list: z
            .array(
              z.object({
                audioId: z.string(),
                name: z.string().optional(),
                describe: z.string().nullish(),
              }),
            )
            .default([]),
          total: z.number().optional(),
        })
        .parse(
          await this.call(
            apiKey,
            "GET",
            `/api/third/reference/list?page=${page}&pageSize=${LIST_PAGE_SIZE}`,
            signal,
          ),
        );
      for (const item of data.list) {
        voices.push({
          id: item.audioId,
          label: item.name || item.audioId,
          ...(item.describe ? { description: item.describe } : {}),
        });
      }
      if (data.list.length < LIST_PAGE_SIZE || voices.length >= (data.total ?? 0)) break;
    }
    return voices;
  }

  async synthesize(request: VoiceSynthesizeRequest, context: AdapterContext): Promise<SpeechClip> {
    const signal = deadlineSignal(SYNTHESIZE_DEADLINE_MS, request.signal ?? context.signal);
    const ext = emotionVector(request.emotion);
    const fast = request.interactive && !ext;
    const created = task.extend({ taskId: z.string() }).parse(
      await this.call(request.apiKey, "POST", "/api/third/tts/create", signal, {
        content: request.text,
        audioId: request.voiceId,
        speed: speedValue(request.speed),
        ...(fast
          ? {
              style: FAST_STYLE,
              // Named rather than guessed: AnyVoice misreads short or mixed text otherwise.
              targetSpeech: CJK.test(request.text) ? "mandarin" : "english",
            }
          : { style: EMOTION_STYLE, ...(ext ? { genre: 1, ext } : { genre: 0 }) }),
      }),
    );
    const voiceUrl = await this.waitFor(
      created,
      () =>
        this.call(
          request.apiKey,
          "GET",
          `/api/third/tts/result?taskId=${encodeURIComponent(created.taskId)}`,
          signal,
        ),
      signal,
      "speaking",
    );
    return this.download(voiceUrl, signal);
  }

  /** Make a voice from a description, then save its sample as a reusable voice. */
  async designVoice(
    request: VoiceDesignRequest,
    context: AdapterContext,
  ): Promise<{ voice: VoiceInfo; sample: SpeechClip }> {
    const signal = deadlineSignal(DESIGN_DEADLINE_MS, request.signal ?? context.signal);
    const { dubbId } = z.object({ dubbId: z.string() }).parse(
      await this.call(request.apiKey, "POST", "/api/third/dubbing/create", signal, {
        content: request.sampleText,
        engine: 1,
        description: request.description,
      }),
    );
    const voiceUrl = await this.waitFor(
      {},
      () =>
        this.call(
          request.apiKey,
          "GET",
          `/api/third/dubbing/result?dubbId=${encodeURIComponent(dubbId)}`,
          signal,
        ),
      signal,
      "designing the voice",
    );
    const sample = await this.download(voiceUrl, signal);
    const saved = z.object({ audioId: z.string(), name: z.string().optional() }).parse(
      await this.call(request.apiKey, "POST", "/api/third/reference/upload", signal, {
        file: voiceUrl,
        name: request.name,
        describe: request.description,
      }),
    );
    return {
      voice: {
        id: saved.audioId,
        label: saved.name || request.name,
        description: request.description,
      },
      sample,
    };
  }

  /** Poll a task until it has audio. Status 1 is running, 2 done, 3 failed. */
  private async waitFor(
    first: z.infer<typeof task>,
    poll: () => Promise<unknown>,
    signal: AbortSignal,
    what: string,
  ): Promise<string> {
    let current = first;
    for (;;) {
      if (current.status === 2 && current.voiceUrl) return current.voiceUrl;
      if (current.status === 3) throw new Error(`${PROVIDER} failed while ${what}. Try again.`);
      await sleep(this.pollIntervalMs, signal);
      current = task.parse(await poll());
    }
  }

  private async download(url: string, signal: AbortSignal): Promise<SpeechClip> {
    // The audio comes from AnyVoice's storage host: public addresses only, and no key sent to it.
    const result = await fetchSafeWebBytes(url, {
      fetch: this.options.fetch,
      resolveHostname: this.options.resolveHostname,
      signal,
      maxBytes: MAX_VOICE_AUDIO_BYTES,
      timeoutMs: 60_000,
    });
    const type = result.contentType?.split(";")[0]?.trim();
    return { bytes: result.body, mimeType: type === "audio/wav" ? "audio/wav" : "audio/mpeg" };
  }

  /** One AnyVoice call; its `data` on success. AnyVoice reports refusals as `code` in a 200. */
  private async call(
    apiKey: string,
    method: "GET" | "POST",
    path: string,
    signal: AbortSignal,
    body?: Record<string, unknown>,
  ): Promise<unknown> {
    const res = await (this.options.fetch ?? fetch)(`${API}${path}`, {
      method,
      headers: {
        sign: apiKey,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal,
    });
    const json = await readVoiceJson(res);
    if (!res.ok) throw voiceRequestError(res.status, PROVIDER, "calling AnyVoice", json);
    const parsed = envelope.safeParse(json);
    if (!parsed.success) throw new Error(`${PROVIDER} sent an unexpected reply.`);
    if (parsed.data.code !== 0) {
      const detail = parsed.data.msg?.slice(0, 200) || `code ${parsed.data.code}`;
      if (/sign|密钥|鉴权|未授权|unauthori[sz]ed|api ?key/i.test(detail)) {
        throw new VoiceAccountError("VOICE_KEY_REJECTED", `${PROVIDER} didn't accept that key.`);
      }
      if (/余额|额度|积分|会员|credit|quota|balance/i.test(detail)) {
        throw new VoiceAccountError("VOICE_OUT_OF_CREDIT", `${PROVIDER}: ${detail}`);
      }
      throw new AnyVoiceRefusal(`${PROVIDER}: ${detail}`);
    }
    return (json as { data?: unknown }).data ?? {};
  }
}

class AnyVoiceRefusal extends Error {
  override name = "AnyVoiceRefusal";
}

/** The emotion weights AnyVoice accepts, or undefined when none were asked for. */
function emotionVector(emotion: VoiceSynthesizeRequest["emotion"]) {
  if (!emotion) return undefined;
  const ext: Record<string, number> = {};
  for (const name of VOICE_EMOTIONS) {
    const weight = emotion[name];
    if (typeof weight === "number" && Number.isFinite(weight) && weight > 0) {
      ext[name] = Math.round(Math.min(1, weight) * 100) / 100;
    }
  }
  return Object.keys(ext).length > 0 ? ext : undefined;
}

/** AnyVoice takes 0.5 to 2.0 with one decimal place. */
function speedValue(speed: number | undefined) {
  if (typeof speed !== "number" || !Number.isFinite(speed)) return 1;
  return Math.round(Math.min(2, Math.max(0.5, speed)) * 10) / 10;
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export const anyvoiceVoice: VoiceProviderDefinition = {
  catalog: {
    name: "AnyVoice",
    description: "Chinese voices made from a description, with emotion control for dubbing.",
    transcribe: false,
  },
  create: () => new AnyVoiceVoiceProvider(),
};
