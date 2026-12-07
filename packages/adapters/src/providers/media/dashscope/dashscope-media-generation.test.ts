import type { AdapterContext } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { createMediaGenerationProvider } from "../../../media/media-generation-factory.js";
import {
  DashScopeMediaGenerationProvider,
  dashScopeVideoSeconds,
} from "./dashscope-media-generation.js";

const context: AdapterContext = {
  spaceId: "space",
  userId: "owner",
  operationId: "op",
  traceId: "trace",
  signal: new AbortController().signal,
};
const json = (value: unknown) => new Response(JSON.stringify(value));

function setup(baseUrl: string | undefined, ...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  const provider = new DashScopeMediaGenerationProvider({
    apiKey: "fake-key",
    baseUrl,
    videoModels: ["wan3.0-video"],
    fetch,
    resolveHostname: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  return { fetch, provider };
}

describe("Model Studio video generation", () => {
  it("is chosen by the shared media settings and needs a model", () => {
    const env = {
      MEDIA_GENERATION_PROVIDER: "dashscope",
      MEDIA_GENERATION_API_KEY: "fake-key",
      MEDIA_GENERATION_VIDEO_MODEL: "wan3.0-video",
    };
    expect(createMediaGenerationProvider(env)?.capabilities).toEqual({
      images: false,
      video: true,
      offline: false,
    });
    expect(() =>
      createMediaGenerationProvider({ ...env, MEDIA_GENERATION_VIDEO_MODEL: "" }),
    ).toThrow();
    expect(
      createMediaGenerationProvider({
        ...env,
        MEDIA_GENERATION_VIDEO_MODEL: "",
        MEDIA_GENERATION_IMAGE_MODEL: "wan2.7-image",
      })?.capabilities,
    ).toEqual({ images: true, video: false, offline: false });
    expect(() =>
      createMediaGenerationProvider({ ...env, MEDIA_GENERATION_IMAGE_MODEL: "qwen-image-3.0" }),
    ).toThrow("wan2.7-image");
  });

  it("accepts videos up to the deployment's upload limit", async () => {
    const big = new Uint8Array(12 * 1024 * 1024);
    const responses = () => [
      json({ output: { task_status: "SUCCEEDED", video_url: "https://cdn.example.test/v.mp4" } }),
      new Response(big, { headers: { "content-type": "video/mp4" } }),
    ];
    const { provider } = setup(undefined, ...responses());
    await expect(provider.pollVideo("task-1", context)).rejects.toMatchObject({
      code: "output_limit",
    });
    const fetch = vi.fn<typeof globalThis.fetch>();
    for (const response of responses()) fetch.mockResolvedValueOnce(response);
    const larger = new DashScopeMediaGenerationProvider({
      apiKey: "fake-key",
      videoModels: ["wan3.0-video"],
      maxBytes: 50 * 1024 * 1024,
      fetch,
      resolveHostname: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    expect(await larger.pollVideo("task-1", context)).toMatchObject({ status: "completed" });
  });

  it("submits an async task, polls it, and downloads the video without the key", async () => {
    const { fetch, provider } = setup(
      "https://gateway.example.test/compatible-mode/v1",
      json({ output: { task_id: "task-1", task_status: "PENDING" } }),
      json({ output: { task_status: "RUNNING" } }),
      json({
        output: { task_status: "SUCCEEDED", video_url: "https://cdn.example.test/v.mp4" },
      }),
      new Response("video", { headers: { "content-type": "video/mp4" } }),
    );
    expect(await provider.generateVideo({ prompt: "a cat" }, context)).toEqual({
      id: "task-1",
      status: "queued",
    });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(
      "https://gateway.example.test/api/v1/services/aigc/video-generation/video-synthesis",
    );
    expect(new Headers(init?.headers).get("x-dashscope-async")).toBe("enable");
    expect(JSON.parse(init!.body as string)).toMatchObject({
      model: "wan3.0-video",
      input: { prompt: "a cat" },
    });
    expect(await provider.pollVideo("task-1", context)).toEqual({
      id: "task-1",
      status: "running",
    });
    expect(fetch.mock.calls[1]![0]).toBe("https://gateway.example.test/api/v1/tasks/task-1");
    expect(await provider.pollVideo("task-1", context)).toMatchObject({
      status: "completed",
      output: { mimeType: "video/mp4" },
    });
    expect(new Headers(fetch.mock.calls[3]![1]?.headers).has("authorization")).toBe(false);
  });

  it("offers each configured model with the lengths its family accepts", async () => {
    const env = {
      MEDIA_GENERATION_PROVIDER: "dashscope",
      MEDIA_GENERATION_API_KEY: "fake-key",
      MEDIA_GENERATION_VIDEO_MODEL: " wan2.7-t2v , wan3.0-video-prime,wan2.5-t2v-preview ",
    };
    expect(
      createMediaGenerationProvider(env)?.videoModels?.map((entry) => [
        entry.id,
        entry.seconds.length,
        entry.seconds[0],
        entry.seconds.at(-1),
      ]),
    ).toEqual([
      ["wan2.7-t2v", 14, 2, 15],
      ["wan3.0-video-prime", 29, 2, 30],
      ["wan2.5-t2v-preview", 2, 5, 10],
    ]);
    expect(dashScopeVideoSeconds("wan2.6-t2v")).toHaveLength(14);
    expect(dashScopeVideoSeconds("wan2.2-t2v-plus")).toEqual([5]);
    expect(dashScopeVideoSeconds("happyhorse-1.1-t2v")).toEqual([5]);
    expect(() =>
      createMediaGenerationProvider({
        ...env,
        MEDIA_GENERATION_PROVIDER: "fal",
        MEDIA_GENERATION_VIDEO_MODEL: "fal-ai/a/b,fal-ai/c/d",
      }),
    ).toThrow();
    const fetch = vi.fn<typeof globalThis.fetch>();
    fetch.mockImplementation(async () => json({ output: { task_id: "task-2" } }));
    const provider = new DashScopeMediaGenerationProvider({
      apiKey: "fake-key",
      videoModels: ["wan2.7-t2v", "wan3.0-video-prime"],
      fetch,
    });
    await provider.generateVideo(
      { prompt: "a fox", model: "wan3.0-video-prime", seconds: 20 },
      context,
    );
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({
      model: "wan3.0-video-prime",
      input: { prompt: "a fox" },
      parameters: { resolution: "720P", duration: 20 },
    });
    await provider.generateVideo({ prompt: "a fox" }, context);
    expect(JSON.parse(fetch.mock.calls[1]![1]!.body as string)).toMatchObject({
      model: "wan2.7-t2v",
      parameters: { duration: 5 },
    });
    for (const input of [
      { prompt: "a fox", model: "wan2.7-t2v", seconds: 20 },
      { prompt: "a fox", model: "other" },
    ])
      await expect(provider.generateVideo(input, context)).rejects.toMatchObject({
        code: "invalid_input",
      });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("reports failed tasks and rejects unsafe task ids before HTTP", async () => {
    const { fetch, provider } = setup(undefined, json({ output: { task_status: "FAILED" } }));
    expect(await provider.pollVideo("task-1", context)).toEqual({ id: "task-1", status: "failed" });
    expect(fetch.mock.calls[0]![0]).toBe("https://dashscope.aliyuncs.com/api/v1/tasks/task-1");
    await expect(provider.pollVideo("../x", context)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(provider.generateImage({ prompt: "a fox" }, context)).rejects.toMatchObject({
      code: "unsupported",
    });
  });
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const pngInput = (role: "reference" | "first_frame" | "last_frame") =>
  ({ role, bytes: PNG, mimeType: "image/png" }) as const;
const pngDataUri = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;
const sent = (fetch: ReturnType<typeof vi.fn>, call = 0) =>
  JSON.parse(String((fetch.mock.calls[call]![1] as RequestInit).body)) as Record<string, unknown>;

function imageSetup(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  const provider = new DashScopeMediaGenerationProvider({
    apiKey: "fake-key",
    imageModel: "wan2.7-image",
    videoModels: ["wan3.0-video", "wan2.7-t2v"],
    fetch,
    resolveHostname: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  return { fetch, provider };
}

describe("Model Studio images and image inputs", () => {
  it("draws an image from references in one synchronous call", async () => {
    const { fetch, provider } = imageSetup(
      json({
        output: {
          choices: [
            {
              message: {
                content: [{ type: "image", image: "https://cdn.example.test/out.png" }],
              },
            },
          ],
        },
      }),
      new Response(PNG, { headers: { "content-type": "image/png" } }),
    );

    const image = await provider.generateImage(
      { prompt: "图1的狐狸站在图2的湖边", images: [pngInput("reference"), pngInput("reference")] },
      context,
    );

    expect(image).toEqual({ bytes: PNG, mimeType: "image/png" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(
      "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
    );
    expect(new Headers((init as RequestInit).headers).has("X-DashScope-Async")).toBe(false);
    expect(sent(fetch)).toEqual({
      model: "wan2.7-image",
      input: {
        messages: [
          {
            role: "user",
            content: [
              { image: pngDataUri },
              { image: pngDataUri },
              { text: "图1的狐狸站在图2的湖边" },
            ],
          },
        ],
      },
      parameters: { n: 1, watermark: false },
    });
    expect(provider.imageReferences).toBe(9);
  });

  it("refuses more references than the image model takes, and frames for an image", async () => {
    const { fetch, provider } = imageSetup();
    const ten = Array.from({ length: 10 }, () => pngInput("reference"));
    await expect(
      provider.generateImage({ prompt: "x", images: ten }, context),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      provider.generateImage({ prompt: "x", images: [pngInput("first_frame")] }, context),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("builds a Wan 3 clip from references, or from a first and last frame", async () => {
    const { fetch, provider } = imageSetup(
      json({ output: { task_id: "task-r", task_status: "PENDING" } }),
      json({ output: { task_id: "task-f", task_status: "PENDING" } }),
    );

    await provider.generateVideo(
      { prompt: "图1在图2里奔跑", images: [pngInput("reference"), pngInput("reference")] },
      context,
    );
    await provider.generateVideo(
      { prompt: "她转身", images: [pngInput("last_frame"), pngInput("first_frame")] },
      context,
    );

    expect(sent(fetch, 0).input).toEqual({
      prompt: "图1在图2里奔跑",
      media: [
        { type: "reference_image", url: pngDataUri },
        { type: "reference_image", url: pngDataUri },
      ],
    });
    expect(
      (sent(fetch, 1).input as { media: { type: string }[] }).media.map((m) => m.type),
    ).toEqual(["first_frame", "last_frame"]);
    expect(
      provider.videoModels.map(({ id, references, frames }) => ({ id, references, frames })),
    ).toEqual([
      { id: "wan3.0-video", references: 10, frames: true },
      { id: "wan2.7-t2v", references: undefined, frames: undefined },
    ]);
  });

  it.each([
    ["frames mixed with references", [pngInput("first_frame"), pngInput("reference")], undefined],
    ["a last frame alone", [pngInput("last_frame")], undefined],
    ["two first frames", [pngInput("first_frame"), pngInput("first_frame")], undefined],
    ["images for a text-only model", [pngInput("reference")], "wan2.7-t2v"],
  ])("refuses %s before calling Model Studio", async (_name, images, model) => {
    const { fetch, provider } = imageSetup();
    await expect(
      provider.generateVideo({ prompt: "x", images, model, seconds: 5 }, context),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("draws in the shape asked for with Wan, and leaves qwen-image-edit to its input", async () => {
    const reply = () =>
      json({
        output: {
          choices: [{ message: { content: [{ image: "https://cdn.example.test/out.png" }] } }],
        },
      });
    const png = () => new Response(PNG, { headers: { "content-type": "image/png" } });
    const { fetch, provider } = imageSetup(reply(), png());
    await provider.generateImage({ prompt: "湖边清晨", aspect: "16:9" }, context);
    expect(sent(fetch).parameters).toEqual({ n: 1, watermark: false, size: "2048*1152" });

    const qwenFetch = vi.fn<typeof globalThis.fetch>();
    qwenFetch.mockResolvedValueOnce(reply()).mockResolvedValueOnce(png());
    const qwen = new DashScopeMediaGenerationProvider({
      apiKey: "fake-key",
      imageModel: "qwen-image-edit-plus",
      fetch: qwenFetch,
      resolveHostname: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    await qwen.generateImage({ prompt: "湖边清晨", aspect: "16:9" }, context);
    expect(sent(qwenFetch).parameters).toEqual({ n: 1, watermark: false });
    expect(qwen.imageReferences).toBe(3);
  });
});
