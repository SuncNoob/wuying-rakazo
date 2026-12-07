import type { AdapterContext } from "@rakazo/adapter-kit";
import { VoiceAccountError } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { AnyVoiceVoiceProvider } from "./anyvoice-voice.js";

const context: AdapterContext = {
  operationId: "test-operation",
  traceId: "test-trace",
  spaceId: "test-space",
  userId: "test-user",
  signal: new AbortController().signal,
};
const AUDIO = new Uint8Array([0xff, 0xfb, 0x90, 0x44]);
const audioUrl = "https://audio.example/clip.mp3";

type Route = (url: URL, init: RequestInit) => Response | undefined;

function fakeAnyVoice(route: Route) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.href === audioUrl) {
      return new Response(AUDIO, { headers: { "content-type": "audio/mpeg" } });
    }
    return route(url, init) ?? Response.json({ code: 7, msg: "unexpected request" });
  });
  const provider = new AnyVoiceVoiceProvider({
    fetch: fetch as typeof globalThis.fetch,
    resolveHostname: async () => [{ address: "93.184.216.34", family: 4 }],
    pollIntervalMs: 1,
  });
  return { provider, calls };
}

const ok = (data: unknown) => Response.json({ code: 0, msg: "ok", data });
const body = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, unknown>;

describe("AnyVoice voice provider", () => {
  it("sends the key as the sign header and accepts a working key", async () => {
    const { provider, calls } = fakeAnyVoice(() => ok({ list: [], total: 0 }));

    expect(await provider.verify("fake-anyvoice-key", context)).toEqual({ ok: true });
    expect(calls[0]?.url.pathname).toBe("/api/third/reference/list");
    expect(new Headers(calls[0]?.init.headers).get("sign")).toBe("fake-anyvoice-key");
  });

  it("reports a refused key as a key problem", async () => {
    const { provider } = fakeAnyVoice(() => Response.json({ code: 7, msg: "sign 无效" }));

    expect(await provider.verify("fake-anyvoice-key", context)).toMatchObject({
      ok: false,
      code: "VOICE_KEY_REJECTED",
    });
  });

  it("lists saved voices across pages", async () => {
    const { provider } = fakeAnyVoice((url) => {
      const page = Number(url.searchParams.get("page"));
      const list = Array.from({ length: page === 1 ? 100 : 1 }, (_, i) => ({
        audioId: `voice-${page}-${i}`,
        name: `Voice ${page}-${i}`,
        describe: i === 0 ? "warm narrator" : "",
      }));
      return ok({ list, total: 101 });
    });

    const voices = await provider.listVoices("fake-anyvoice-key", context);

    expect(voices).toHaveLength(101);
    expect(voices[0]).toEqual({
      id: "voice-1-0",
      label: "Voice 1-0",
      description: "warm narrator",
    });
    expect(voices[1]).toEqual({ id: "voice-1-1", label: "Voice 1-1" });
  });

  it("speaks with emotion weights and speed, polling until the audio is ready", async () => {
    let polls = 0;
    const { provider, calls } = fakeAnyVoice((url) => {
      if (url.pathname === "/api/third/tts/create") return ok({ taskId: "task-1", status: 1 });
      if (url.pathname === "/api/third/tts/result") {
        polls++;
        return ok(polls < 2 ? { status: 1 } : { status: 2, voiceUrl: audioUrl });
      }
      return undefined;
    });

    const clip = await provider.synthesize(
      {
        text: "救……救命！",
        voiceId: "voice-dragon",
        apiKey: "fake-anyvoice-key",
        emotion: { afraid: 0.8, calm: 0, happy: 1.4 },
        speed: 0.73,
      },
      context,
    );

    expect(clip).toEqual({ bytes: AUDIO, mimeType: "audio/mpeg" });
    expect(body(calls[0]!.init)).toEqual({
      content: "救……救命！",
      audioId: "voice-dragon",
      style: "2",
      speed: 0.7,
      genre: 1,
      ext: { happy: 1, afraid: 0.8 },
    });
    expect(calls.find((call) => call.url.href === audioUrl)?.init.headers).not.toMatchObject({
      sign: expect.anything(),
    });
  });

  it("follows the voice's own feeling when no emotion is given", async () => {
    const { provider, calls } = fakeAnyVoice((url) =>
      url.pathname === "/api/third/tts/create"
        ? ok({ taskId: "task-2", status: 2, voiceUrl: audioUrl })
        : undefined,
    );

    await provider.synthesize(
      { text: "你好", voiceId: "voice-1", apiKey: "fake-anyvoice-key" },
      context,
    );

    expect(body(calls[0]!.init)).toMatchObject({ speed: 1, genre: 0 });
    expect(body(calls[0]!.init)).not.toHaveProperty("ext");
  });

  it("answers a waiting listener with the fast multilingual model in the text's language", async () => {
    const { provider, calls } = fakeAnyVoice((url) =>
      url.pathname === "/api/third/tts/create"
        ? ok({ taskId: "task-fast", status: 2, voiceUrl: audioUrl })
        : undefined,
    );
    const speak = (text: string, extra: Record<string, unknown> = {}) =>
      provider.synthesize(
        { text, voiceId: "voice-1", apiKey: "fake-anyvoice-key", interactive: true, ...extra },
        context,
      );

    await speak("你好，这是朗读测试。");
    await speak("Hello, this is a read-aloud test.");
    await speak("你好", { emotion: { happy: 0.6 } });

    const created = calls
      .filter((call) => call.url.pathname === "/api/third/tts/create")
      .map((call) => body(call.init));
    expect(created[0]).toEqual({
      content: "你好，这是朗读测试。",
      audioId: "voice-1",
      speed: 1,
      style: "3",
      targetSpeech: "mandarin",
    });
    expect(created[1]).toMatchObject({ style: "3", targetSpeech: "english" });
    // Only 2.5 honors emotion, so an emotional line keeps it even when someone is waiting.
    expect(created[2]).toMatchObject({ style: "2", genre: 1, ext: { happy: 0.6 } });
  });

  it("fails clearly when AnyVoice gives up on a line", async () => {
    const { provider } = fakeAnyVoice((url) =>
      url.pathname === "/api/third/tts/create" ? ok({ taskId: "task-3", status: 3 }) : undefined,
    );

    await expect(
      provider.synthesize(
        { text: "你好", voiceId: "voice-1", apiKey: "fake-anyvoice-key" },
        context,
      ),
    ).rejects.toThrow("AnyVoice failed while speaking");
  });

  it("reports running out of credit as an account problem", async () => {
    const { provider } = fakeAnyVoice(() => Response.json({ code: 7, msg: "积分余额不足" }));

    const error = await provider
      .synthesize({ text: "你好", voiceId: "voice-1", apiKey: "fake-anyvoice-key" }, context)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(VoiceAccountError);
    expect(error).toMatchObject({ code: "VOICE_OUT_OF_CREDIT" });
  });

  it("designs a voice from a description and saves it for reuse", async () => {
    const { provider, calls } = fakeAnyVoice((url) => {
      if (url.pathname === "/api/third/dubbing/create") return ok({ dubbId: "dubb-1" });
      if (url.pathname === "/api/third/dubbing/result")
        return ok({ status: 2, voiceUrl: audioUrl });
      if (url.pathname === "/api/third/reference/upload") {
        return ok({ audioId: "voice-new", name: "大牙" });
      }
      return undefined;
    });

    const result = await provider.designVoice(
      {
        description: "低沉粗粝的霸王龙",
        sampleText: "谁敢闯进我的峡谷！",
        name: "大牙",
        apiKey: "fake-anyvoice-key",
      },
      context,
    );

    expect(result).toEqual({
      voice: { id: "voice-new", label: "大牙", description: "低沉粗粝的霸王龙" },
      sample: { bytes: AUDIO, mimeType: "audio/mpeg" },
    });
    const create = calls.find((call) => call.url.pathname === "/api/third/dubbing/create");
    expect(body(create!.init)).toEqual({
      content: "谁敢闯进我的峡谷！",
      engine: 1,
      description: "低沉粗粝的霸王龙",
    });
    const upload = calls.find((call) => call.url.pathname === "/api/third/reference/upload");
    expect(body(upload!.init)).toEqual({
      file: audioUrl,
      name: "大牙",
      describe: "低沉粗粝的霸王龙",
    });
  });
});
