import type { SpeechClip, VoiceProvider, VoiceSynthesizeRequest } from "@rakazo/adapter-kit";
import { VoiceAccountError } from "@rakazo/adapter-kit";
import { toolRequiresApproval, toolResultTaintsRun } from "@rakazo/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadVoiceConnection = vi.fn();
const createVoiceProvider = vi.fn();
vi.mock("../../voice/voice-connection.js", async (original) => ({
  ...(await original<typeof import("../../voice/voice-connection.js")>()),
  loadVoiceConnection: (...args: unknown[]) => loadVoiceConnection(...args),
}));
vi.mock("../../voice/voice-factory.js", async (original) => ({
  ...(await original<typeof import("../../voice/voice-factory.js")>()),
  createVoiceProvider: (...args: unknown[]) => createVoiceProvider(...args),
}));
vi.mock("./run-tools-computer.js", () => ({ recordComputerAction: vi.fn(async () => {}) }));

const { speechTools } = await import("./run-tools-speech.js");
const { selectBuiltinToolsForRun } = await import("./run-tool-selection.js");

const CLIP: SpeechClip = { bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/mpeg" };

function fakeProvider(capabilities: { emotion?: boolean; design?: boolean } = {}) {
  const provider = {
    describe: () => ({
      id: "fake",
      contractVersion: "1",
      adapterVersion: "0",
      capabilities: { catalog: true, synthesize: true, transcribe: false, ...capabilities },
    }),
    verify: vi.fn(),
    listVoices: vi.fn(),
    synthesize: vi.fn(async (_request: VoiceSynthesizeRequest) => CLIP),
    ...(capabilities.design
      ? {
          designVoice: vi.fn(async () => ({
            voice: { id: "voice-new", label: "大牙" },
            sample: CLIP,
          })),
        }
      : {}),
  };
  createVoiceProvider.mockReturnValue(provider as unknown as VoiceProvider);
  return provider;
}

function connect(voiceId = "voice-default") {
  loadVoiceConnection.mockResolvedValue({
    cred: { provider: "anyvoice", voiceId, speechModel: "" },
    apiKey: "fake-voice-key",
    linked: false,
  });
}

function fakeRun(botVoiceId: string | null = null) {
  const written: Array<{ path: string; content: Uint8Array }> = [];
  const ctx = {
    deps: {
      prisma: {},
      secretStore: {},
      sandbox: {
        writeFile: async (_computer: unknown, file: { path: string; content: Uint8Array }) => {
          written.push(file);
        },
      },
    },
    run: { userId: "user-1", spaceId: "space-1" },
    bot: { id: "bot-1", voiceId: botVoiceId },
    computer: {
      mode: "dedicated",
      get: async () => ({ id: "computer-1" }),
      checkpoint: { markDirty: () => {} },
    },
    context: { signal: new AbortController().signal },
    secrets: [] as string[],
  };
  const call = (name: "generate_speech" | "design_voice", args: Record<string, unknown>) =>
    speechTools[name]!(
      ctx as never,
      { name, args, executionId: "call-1", finish: async (result: unknown) => result } as never,
    );
  return { ctx, written, call };
}

beforeEach(() => {
  loadVoiceConnection.mockReset();
  createVoiceProvider.mockReset();
});

describe("generate_speech", () => {
  it("speaks a line with its emotion and saves it in the working folder", async () => {
    const provider = fakeProvider({ emotion: true });
    connect();
    const { ctx, written, call } = fakeRun("voice-bot");

    const result = await call("generate_speech", {
      text: " 救……救命！ ",
      path: "voice/s07_daya.mp3",
      voice_id: "voice-daya",
      emotion: { afraid: 0.8, angry: 4, nonsense: 1 },
      speed: 0.9,
    });

    expect(result).toEqual({
      ok: true,
      path: "voice/s07_daya.mp3",
      bytes: 3,
      voice_id: "voice-daya",
    });
    expect(provider.synthesize).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "救……救命！",
        voiceId: "voice-daya",
        apiKey: "fake-voice-key",
        emotion: { afraid: 0.8 },
        speed: 0.9,
      }),
      ctx.context,
    );
    expect(written).toEqual([{ path: "voice/s07_daya.mp3", content: CLIP.bytes }]);
    expect(ctx.secrets).toContain("fake-voice-key");
  });

  it("uses the bot's voice, then the connection's, when no voice is named", async () => {
    const provider = fakeProvider();
    connect("voice-connection");

    await fakeRun("voice-bot").call("generate_speech", { text: "你好", path: "a.mp3" });
    await fakeRun(null).call("generate_speech", { text: "你好", path: "b.mp3" });

    expect(provider.synthesize.mock.calls.map(([request]) => request.voiceId)).toEqual([
      "voice-bot",
      "voice-connection",
    ]);
  });

  it("says when the provider ignores emotion", async () => {
    fakeProvider({ emotion: false });
    connect();

    await expect(
      fakeRun().call("generate_speech", { text: "你好", path: "a.mp3", emotion: { happy: 0.5 } }),
    ).resolves.toMatchObject({ ok: true, note: "This voice provider ignores emotion and speed." });
  });

  it("asks for a voice connection when there is none", async () => {
    fakeProvider();
    loadVoiceConnection.mockResolvedValue(null);

    await expect(
      fakeRun().call("generate_speech", { text: "你好", path: "a.mp3" }),
    ).resolves.toEqual({
      error: "No voice provider is connected. Ask the user to connect one in Voice settings.",
    });
  });

  it.each([{ text: "", path: "a.mp3" }, { text: "你好", path: "notes.txt" }, { text: "你好" }])(
    "refuses bad input without calling the provider: %o",
    async (args) => {
      const provider = fakeProvider();
      connect();

      await expect(fakeRun().call("generate_speech", args)).resolves.toHaveProperty("error");
      expect(provider.synthesize).not.toHaveBeenCalled();
    },
  );

  it("points account problems at Voice settings", async () => {
    const provider = fakeProvider();
    provider.synthesize.mockRejectedValue(
      new VoiceAccountError("VOICE_OUT_OF_CREDIT", "AnyVoice: 积分余额不足"),
    );
    connect();

    await expect(
      fakeRun().call("generate_speech", { text: "你好", path: "a.mp3" }),
    ).resolves.toEqual({
      error: "AnyVoice: 积分余额不足 Ask the user to check the voice provider in Voice settings.",
    });
  });
});

describe("design_voice", () => {
  it("makes a voice and saves its sample", async () => {
    const provider = fakeProvider({ design: true });
    connect();
    const { written, call } = fakeRun();

    await expect(
      call("design_voice", {
        description: "低沉粗粝的霸王龙",
        sample_text: "谁敢闯进我的峡谷！",
        name: "大牙",
        path: "voice/daya-sample.mp3",
      }),
    ).resolves.toEqual({
      ok: true,
      voice_id: "voice-new",
      name: "大牙",
      sample_path: "voice/daya-sample.mp3",
    });
    expect(provider.designVoice).toHaveBeenCalledWith(
      expect.objectContaining({ description: "低沉粗粝的霸王龙", name: "大牙" }),
      expect.anything(),
    );
    expect(written.map((file) => file.path)).toEqual(["voice/daya-sample.mp3"]);
  });

  it("says when the provider can't design voices", async () => {
    fakeProvider();
    connect();

    await expect(
      fakeRun().call("design_voice", { description: "温柔", sample_text: "你好", name: "旁白" }),
    ).resolves.toEqual({
      error: "The connected voice provider can't make voices from a description.",
    });
  });
});

describe("speechToolOptions", () => {
  it("leaves the speech tools off when the voice lookup fails, so the run still starts", async () => {
    const { speechToolOptions } = await import("./run-tools-speech.js");
    const prisma = {
      voicePreference: {
        findFirst: async () => {
          throw new TypeError("not available here");
        },
      },
    };

    await expect(
      speechToolOptions(prisma as never, { userId: "user-1", spaceId: "space-1" }),
    ).resolves.toEqual({ speechEnabled: false, voiceDesignEnabled: false });
  });
});

describe("speech tool policy", () => {
  it("runs without an approval card and keeps outside text out of the run", () => {
    for (const name of ["generate_speech", "design_voice"]) {
      expect(toolRequiresApproval(name, false)).toBe(false);
      expect(toolResultTaintsRun(name)).toBe(false);
    }
  });

  it("is offered only with a voice connection, design only where the provider has it", () => {
    const offered = (options: { speechEnabled?: boolean; voiceDesignEnabled?: boolean }) =>
      selectBuiltinToolsForRun({
        graphicalToolsAllowed: false,
        groupId: null,
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
        ...options,
      })
        .map((tool) => tool.name)
        .filter((name) => name === "generate_speech" || name === "design_voice");

    expect(offered({})).toEqual([]);
    expect(offered({ speechEnabled: true })).toEqual(["generate_speech"]);
    expect(offered({ speechEnabled: true, voiceDesignEnabled: true })).toEqual([
      "generate_speech",
      "design_voice",
    ]);
  });
});
