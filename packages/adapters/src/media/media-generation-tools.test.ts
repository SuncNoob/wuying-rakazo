import type { AdapterContext } from "@rakazo/adapter-kit";
import { ATTACHMENT_MAX_BYTES } from "@rakazo/contracts";
import { toolRequiresApproval } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { selectBuiltinToolsForRun } from "../runs/tools/run-tool-selection.js";
import { builtinAgentTools } from "../tools/builtin.tool-definition.js";
import { FakeMediaGenerationProvider } from "./media-generation-provider.js";
import {
  generateMediaFromTool,
  imageToolForReferences,
  mediaImagePaths,
  videoToolForModels,
} from "./media-generation-tools.js";

const run = { id: "run", threadId: "thread", botId: "bot", spaceId: "space", userId: "owner" };
const context: AdapterContext = {
  ...run,
  operationId: "op",
  traceId: "trace",
  signal: new AbortController().signal,
};
function setup() {
  const provider = new FakeMediaGenerationProvider();
  const row = {
    id: "local-job",
    status: "media_pending",
    request: {},
    result: { provider: "fake", jobId: "remote-job" },
  };
  const externalEffect = {
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi
      .fn()
      .mockResolvedValue({ ...row, status: "media_submitting", result: { provider: "fake" } }),
    update: vi.fn().mockResolvedValue(row),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const attach = vi.fn().mockResolvedValue({
    artifactId: "artifact",
    block: { kind: "image", artifactId: "artifact", name: "generated.png" },
  });
  const publish = vi.fn();
  const options = {
    name: "generate_image" as const,
    args: { prompt: "draw" } as Record<string, unknown>,
    executionId: "execution",
    provider,
    source: { kind: "hosted" as const },
    prisma: {
      externalEffect,
      artifact: { findFirst: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaClient,
    context,
    run,
    attach,
    publish,
  };
  return { options, externalEffect, provider, attach, publish, row };
}

describe("bot media tools", () => {
  it("uses existing approval and per-bot disable controls, hidden by default", () => {
    for (const name of ["generate_image", "generate_video"])
      expect(toolRequiresApproval(name, false)).toBe(true);
    const base = {
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "message",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
    };
    const names = (extra = {}) =>
      selectBuiltinToolsForRun({ ...base, ...extra }).map((tool) => tool.name);
    expect(names()).not.toContain("generate_image");
    expect(names()).not.toContain("generate_video");
    expect(names({ mediaImagesEnabled: true })).toContain("generate_image");
    expect(names({ mediaImagesEnabled: true })).not.toContain("generate_video");
    expect(names({ mediaVideoEnabled: true })).toContain("generate_video");
    expect(
      names({ trigger: "tickets", mediaImagesEnabled: true, mediaVideoEnabled: true }),
    ).not.toContain("generate_image");
    expect(
      names({ trigger: "tickets", mediaImagesEnabled: true, mediaVideoEnabled: true }),
    ).not.toContain("generate_video");
    expect(
      names({ mediaVideoEnabled: true, disabledBuiltinTools: ["generate_video"] }),
    ).not.toContain("generate_video");
  });
  it("reserves before generation and posts stored attachments", async () => {
    const { options, provider, attach, publish, externalEffect } = setup();
    const generate = vi.spyOn(provider, "generateImage");
    expect(await generateMediaFromTool(options)).toEqual({
      status: "completed",
      artifactId: "artifact",
    });
    expect(externalEffect.create.mock.invocationCallOrder[0]).toBeLessThan(
      generate.mock.invocationCallOrder[0]!,
    );
    expect(attach).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: "image/png" }),
      "generated-local-job.png",
      expect.objectContaining({ id: "local-job" }),
    );
    expect(publish).toHaveBeenCalledTimes(1);
  });
  it("saves the submission's price and charges it with the stored image", async () => {
    const { options, externalEffect, attach } = setup();
    const charge = { organizationId: "org", micros: 40_000 };
    externalEffect.create.mockImplementation(async ({ data }) => ({
      id: "local-job",
      status: "media_submitting",
      request: data.request,
      result: data.result,
    }));
    const result = await generateMediaFromTool({ ...options, price: async () => ({ charge }) });
    expect(result).toMatchObject({ status: "completed" });
    expect(externalEffect.create.mock.calls[0]?.[0].data.request).toMatchObject({ charge });
    expect(attach.mock.calls[0]?.[2].charge).toEqual({
      organizationId: "org",
      kind: "image",
      amountMicros: 40_000,
    });
  });
  it("charges what the provider reported instead of the saved price", async () => {
    const { options, externalEffect, attach, provider } = setup();
    vi.spyOn(provider, "generateImage").mockResolvedValue({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mimeType: "image/png",
      costMicros: 12_000,
    });
    externalEffect.create.mockImplementation(async ({ data }) => ({
      id: "local-job",
      status: "media_submitting",
      request: data.request,
      result: data.result,
    }));
    const charge = { organizationId: "org", micros: 40_000 };
    await generateMediaFromTool({ ...options, price: async () => ({ charge }) });
    expect(attach.mock.calls[0]?.[2].charge.amountMicros).toBe(12_000);
  });
  it("submits nothing when the media balance cannot cover the price", async () => {
    const { options, externalEffect, provider } = setup();
    const generate = vi.spyOn(provider, "generateImage");
    const error = "Not enough media balance left this month for this image.";
    expect(await generateMediaFromTool({ ...options, price: async () => ({ error }) })).toEqual({
      error,
    });
    expect(externalEffect.create).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });
  it("hands an own-key image's model and cost to be recorded, and none for a hosted one", async () => {
    const { options, provider, attach } = setup();
    vi.spyOn(provider, "generateImage").mockResolvedValue({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mimeType: "image/png",
      costMicros: 40_000,
    });
    await generateMediaFromTool({
      ...options,
      source: { kind: "connection", connectionId: "connection", model: "lab/draw" },
    });
    expect(attach.mock.calls[0]![2].spend).toEqual({
      role: "image",
      provider: "fake",
      model: "lab/draw",
      costMicros: 40_000,
      estimated: false,
    });
    await generateMediaFromTool({ ...options, executionId: "hosted" });
    expect(attach.mock.calls[1]![2].spend).toBeUndefined();
  });
  it("counts an own-key image whose response names no cost at the model's listed price", async () => {
    const { options, provider, attach } = setup();
    Object.assign(provider, {
      prices: { imageMicros: 52_000, videoMicros: 0 },
      pricesListed: { image: true, video: false },
    });
    await generateMediaFromTool({
      ...options,
      source: { kind: "connection", connectionId: "connection", model: "lab/draw" },
    });
    expect(attach.mock.calls[0]![2].spend).toMatchObject({ costMicros: 52_000, estimated: true });
  });
  it("leaves an own-key image's cost unknown when neither the response nor a listed price says", async () => {
    const { options, provider, attach } = setup();
    Object.assign(provider, { prices: { imageMicros: 200_000, videoMicros: 0 } });
    await generateMediaFromTool({
      ...options,
      source: { kind: "connection", connectionId: "connection", model: "lab/draw" },
    });
    expect(attach.mock.calls[0]![2].spend.costMicros).toBeUndefined();
  });
  it("names an attached image after the format the provider returned", async () => {
    const { options, provider, attach } = setup();
    vi.spyOn(provider, "generateImage").mockResolvedValue({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      mimeType: "image/jpeg",
    });
    expect(await generateMediaFromTool(options)).toMatchObject({ status: "completed" });
    expect(attach).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: "image/jpeg" }),
      "generated-local-job.jpg",
      expect.anything(),
    );
  });
  it("refuses an image in a format generated media does not support", async () => {
    const { options, provider, attach } = setup();
    vi.spyOn(provider, "generateImage").mockResolvedValue({
      bytes: new Uint8Array([0x47, 0x49, 0x46]),
      mimeType: "image/gif",
    } as never);
    expect(await generateMediaFromTool(options)).toHaveProperty("error");
    expect(attach).not.toHaveBeenCalled();
  });
  it("rejects invalid inputs before reserving or billing", async () => {
    const { options, externalEffect } = setup();
    for (const args of [{ prompt: " " }, { prompt: "draw", jobId: "job" }, { jobId: 42 }]) {
      expect(await generateMediaFromTool({ ...options, args })).toHaveProperty("error");
    }
    expect(externalEffect.create).not.toHaveBeenCalled();
  });
  it("enforces durable per-run limits: six images, two videos", async () => {
    const { options, externalEffect, provider } = setup();
    externalEffect.create.mockRejectedValue({ code: "P2002" });
    const generate = vi.spyOn(provider, "generateImage");
    expect(await generateMediaFromTool(options)).toMatchObject({
      error: "Image limit reached (6 per run).",
    });
    expect(externalEffect.create).toHaveBeenCalledTimes(6);
    expect(externalEffect.create.mock.calls.map(([call]) => call.data.idempotencyKey)).toContain(
      "media-image:run:5",
    );
    externalEffect.create.mockClear();
    expect(await generateMediaFromTool({ ...options, name: "generate_video" })).toMatchObject({
      error: "Video limit reached (2 submissions per run).",
    });
    expect(externalEffect.create).toHaveBeenCalledTimes(2);
    expect(generate).not.toHaveBeenCalled();
  });
  it("does not rebill a replayed execution", async () => {
    const { options, externalEffect, row, provider } = setup();
    externalEffect.findFirst.mockResolvedValue(row);
    const generate = vi.spyOn(provider, "generateImage");
    expect(await generateMediaFromTool(options)).toHaveProperty("error");
    expect(generate).not.toHaveBeenCalled();
    expect(externalEffect.create).not.toHaveBeenCalled();
  });
  it("submits and persists async jobs without posting a pending result as a message", async () => {
    const { options, externalEffect, publish } = setup();
    expect(await generateMediaFromTool({ ...options, name: "generate_video" })).toMatchObject({
      status: "queued",
      jobId: "local-job",
    });
    expect(externalEffect.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: "media_pending", result: { provider: "fake", jobId: "fake-video" } },
      }),
    );
    expect(publish).not.toHaveBeenCalled();
  });
  it("lets a bot choose a video model and length the deployment offers, and saves them", async () => {
    const { options, externalEffect, provider } = setup();
    Object.assign(provider, {
      videoModels: [
        { id: "short-model", seconds: [5] },
        { id: "long-model", seconds: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
      ],
    });
    const generate = vi.spyOn(provider, "generateVideo");
    const video = (args: Record<string, unknown>) =>
      generateMediaFromTool({ ...options, name: "generate_video", args });
    expect(await video({ prompt: "fox", model: "long-model", seconds: 12 })).toMatchObject({
      status: "queued",
    });
    expect(generate).toHaveBeenLastCalledWith(
      { prompt: "fox", model: "long-model", seconds: 12 },
      expect.anything(),
    );
    expect(externalEffect.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          request: expect.objectContaining({ model: "long-model", seconds: 12 }),
        }),
      }),
    );
    // The default model and length when the bot names neither.
    await video({ prompt: "fox" });
    expect(generate).toHaveBeenLastCalledWith(
      { prompt: "fox", model: "short-model", seconds: 5 },
      expect.anything(),
    );
    generate.mockClear();
    externalEffect.create.mockClear();
    expect(await video({ prompt: "fox", model: "other" })).toEqual({
      error: "Unknown video model. Choose one of: short-model, long-model.",
    });
    expect(await video({ prompt: "fox", model: "short-model", seconds: 10 })).toEqual({
      error: "short-model makes clips of 5 seconds.",
    });
    expect(await video({ prompt: "fox", model: "long-model", seconds: 1.5 })).toHaveProperty(
      "error",
    );
    expect(await video({ jobId: "local-job", seconds: 10 })).toHaveProperty("error");
    expect(generate).not.toHaveBeenCalled();
    expect(externalEffect.create).not.toHaveBeenCalled();
  });
  it("refuses a model or length when the deployment offers no choice", async () => {
    const { options, externalEffect } = setup();
    expect(
      await generateMediaFromTool({
        ...options,
        name: "generate_video",
        args: { prompt: "fox", seconds: 10 },
      }),
    ).toEqual({
      error: "This deployment has one video model of a fixed length. Send only a prompt.",
    });
    expect(externalEffect.create).not.toHaveBeenCalled();
  });
  it("describes the offered models and lengths to the bot", () => {
    const tool = builtinAgentTools.find((entry) => entry.name === "generate_video")!;
    expect(videoToolForModels(tool, undefined)).toBe(tool);
    const offered = videoToolForModels(tool, [
      { id: "wan3.0-video-prime", seconds: Array.from({ length: 29 }, (_, i) => i + 2) },
      { id: "wan2.5-t2v-preview", seconds: [5, 10] },
    ]);
    expect(offered.description).toContain(
      "Models, the default first: wan3.0-video-prime (2–30 seconds); wan2.5-t2v-preview (5 or 10 seconds).",
    );
    expect(offered.inputSchema.properties).toMatchObject({
      prompt: { type: "string" },
      jobId: { type: "string" },
      model: { enum: ["wan3.0-video-prime", "wan2.5-t2v-preview"] },
      seconds: { type: "integer", minimum: 2, maximum: 30 },
    });
  });
  it("scopes polling to the owner, bot and thread and never accepts arbitrary provider IDs", async () => {
    const { options, externalEffect, provider } = setup();
    const poll = vi.spyOn(provider, "pollVideo");
    expect(
      await generateMediaFromTool({
        ...options,
        name: "generate_video",
        args: { jobId: "foreign" },
      }),
    ).toHaveProperty("error");
    expect(externalEffect.findFirst).toHaveBeenCalledWith({
      where: {
        id: "foreign",
        kind: "media_generation_job",
        spaceId: "space",
        run: { userId: "owner", botId: "bot", threadId: "thread" },
      },
    });
    expect(poll).not.toHaveBeenCalled();
  });
  it("resumes a saved job and posts completed video once", async () => {
    const { options, externalEffect, row, provider, publish, attach } = setup();
    externalEffect.findFirst.mockResolvedValue(row);
    const poll = vi.spyOn(provider, "pollVideo");
    expect(
      await generateMediaFromTool({ ...options, name: "generate_video", args: { jobId: row.id } }),
    ).toMatchObject({ status: "completed", artifactId: "artifact" });
    expect(poll).toHaveBeenCalledWith("remote-job", context);
    expect(attach).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: "video/mp4" }),
      "generated-local-job.mp4",
      expect.objectContaining({ id: "local-job" }),
    );
    expect(publish).toHaveBeenCalledTimes(1);
    externalEffect.findFirst.mockResolvedValue({
      ...row,
      result: { provider: "fake", artifactId: "artifact" },
    });
    await generateMediaFromTool({ ...options, name: "generate_video", args: { jobId: row.id } });
    expect(poll).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
  });
  it.each(["generate_image", "generate_video"] as const)(
    "recovers %s after storage succeeds and publication fails without generating again",
    async (name) => {
      const { options, externalEffect, row, provider, attach, publish } = setup();
      externalEffect.findFirst.mockResolvedValue({
        ...row,
        result: { ...row.result, artifactId: "artifact" },
      });
      const artifact = {
        id: "artifact",
        name: "generated.png",
        mimeType: "image/png",
        size: 4,
      };
      vi.mocked(options.prisma.artifact.findFirst).mockResolvedValue(artifact as never);
      const image = vi.spyOn(provider, "generateImage");
      const poll = vi.spyOn(provider, "pollVideo");
      publish.mockRejectedValueOnce(new Error("publication failed"));
      expect(
        await generateMediaFromTool({
          ...options,
          name,
          args: name === "generate_video" ? { jobId: row.id } : { prompt: "draw" },
        }),
      ).toHaveProperty("error");
      expect(
        await generateMediaFromTool({
          ...options,
          name,
          args: name === "generate_video" ? { jobId: row.id } : { prompt: "draw" },
        }),
      ).toEqual({ status: "completed", artifactId: artifact.id });
      expect(image).not.toHaveBeenCalled();
      expect(poll).not.toHaveBeenCalled();
      expect(attach).not.toHaveBeenCalled();
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({ artifactId: artifact.id }),
        row.id,
        artifact.id,
      );
    },
  );
  it("never submits or reserves new work in recovery-only mode", async () => {
    const { options, externalEffect, provider } = setup();
    const submit = vi.spyOn(provider, "generateImage");
    expect(await generateMediaFromTool({ ...options, recoverOnly: true })).toBeUndefined();
    expect(submit).not.toHaveBeenCalled();
    expect(externalEffect.create).not.toHaveBeenCalled();
  });
  it("returns the existing running job when an interrupted poll is still claimed", async () => {
    const { options, externalEffect, row, provider } = setup();
    externalEffect.findFirst.mockResolvedValue(row);
    externalEffect.updateMany.mockResolvedValue({ count: 0 });
    const poll = vi.spyOn(provider, "pollVideo");
    expect(
      await generateMediaFromTool({
        ...options,
        name: "generate_video",
        args: { jobId: row.id },
        recoverOnly: true,
      }),
    ).toEqual({ jobId: row.id, status: "running" });
    expect(poll).not.toHaveBeenCalled();
  });
  it("does not concurrently poll a claimed job", async () => {
    const { options, externalEffect, row, provider } = setup();
    externalEffect.findFirst.mockResolvedValue(row);
    externalEffect.updateMany.mockResolvedValue({ count: 0 });
    const poll = vi.spyOn(provider, "pollVideo");
    expect(
      await generateMediaFromTool({ ...options, name: "generate_video", args: { jobId: row.id } }),
    ).toHaveProperty("error");
    expect(poll).not.toHaveBeenCalled();
  });
  it("releases failed polling claims without resubmitting", async () => {
    const { options, externalEffect, row, provider } = setup();
    externalEffect.findFirst.mockResolvedValue(row);
    vi.spyOn(provider, "pollVideo").mockRejectedValue(new Error("private provider failure"));
    expect(
      await generateMediaFromTool({ ...options, name: "generate_video", args: { jobId: row.id } }),
    ).toMatchObject({ error: expect.not.stringContaining("private") });
    expect(externalEffect.updateMany).toHaveBeenCalledWith({
      where: { id: row.id, status: "media_polling" },
      data: { status: "media_pending" },
    });
  });
  it("rejects oversized or wrong-MIME adapter output before storage", async () => {
    const { options, provider, attach } = setup();
    vi.spyOn(provider, "generateImage")
      .mockResolvedValueOnce({
        bytes: new Uint8Array(ATTACHMENT_MAX_BYTES + 1),
        mimeType: "image/png",
      })
      .mockResolvedValueOnce({ bytes: new Uint8Array([1]), mimeType: "video/mp4" });
    expect(await generateMediaFromTool(options)).toHaveProperty("error");
    expect(await generateMediaFromTool(options)).toHaveProperty("error");
    expect(attach).not.toHaveBeenCalled();
  });

  it("sends the images it was given, records where they came from, and saves the image", async () => {
    const { options, externalEffect, provider } = setup();
    const generate = vi.spyOn(provider, "generateImage");
    const reference = {
      role: "reference" as const,
      bytes: new Uint8Array([1]),
      mimeType: "image/png" as const,
    };
    const saveImage = vi.fn().mockResolvedValue("library/characters/fox/sheet.png");

    expect(
      await generateMediaFromTool({
        ...options,
        images: { inputs: [reference], paths: [{ role: "reference", path: "refs/fox.png" }] },
        saveImage,
      }),
    ).toEqual({
      status: "completed",
      artifactId: "artifact",
      path: "library/characters/fox/sheet.png",
    });
    expect(generate).toHaveBeenCalledWith({ prompt: "draw", images: [reference] }, context);
    expect(externalEffect.create.mock.calls[0]![0].data.request).toMatchObject({
      images: [{ role: "reference", path: "refs/fox.png" }],
    });
    expect(saveImage).toHaveBeenCalledOnce();
  });
  it("draws in the shape asked for and records it", async () => {
    const { options, externalEffect, provider } = setup();
    const generate = vi.spyOn(provider, "generateImage");
    await generateMediaFromTool({ ...options, args: { prompt: "draw", aspect: "16:9" } });
    expect(generate).toHaveBeenCalledWith({ prompt: "draw", aspect: "16:9" }, context);
    expect(externalEffect.create.mock.calls[0]![0].data.request).toMatchObject({ aspect: "16:9" });
    expect(mediaImagePaths("generate_image", provider, { prompt: "draw", aspect: "2:1" })).toEqual({
      error: expect.stringContaining("16:9, 9:16, 1:1, 4:3, 3:4"),
    });
  });
});

describe("media image inputs", () => {
  const provider = {
    imageReferences: 9,
    videoModels: [
      { id: "wan3.0-video", seconds: [5], references: 10, frames: true },
      { id: "wan2.7-t2v", seconds: [5] },
    ],
  } as unknown as Parameters<typeof mediaImagePaths>[1];

  it("orders frames before references and keeps each path's role", () => {
    expect(
      mediaImagePaths("generate_video", provider, {
        prompt: "x",
        first_frame: "shots/1-start.png",
        last_frame: "shots/1-end.png",
      }),
    ).toEqual({
      paths: [
        { role: "first_frame", path: "shots/1-start.png" },
        { role: "last_frame", path: "shots/1-end.png" },
      ],
    });
    expect(
      mediaImagePaths("generate_image", provider, {
        prompt: "x",
        reference_images: ["a.png", "b.png"],
      }),
    ).toEqual({
      paths: [
        { role: "reference", path: "a.png" },
        { role: "reference", path: "b.png" },
      ],
    });
  });

  it.each([
    [{ reference_images: ["a.png"], first_frame: "f.png" }, "not both"],
    [{ last_frame: "l.png" }, "needs a first_frame"],
    [{ model: "wan2.7-t2v", reference_images: ["a.png"] }, "wan2.7-t2v takes no images"],
    [{ reference_images: Array.from({ length: 11 }, () => "a.png") }, "at most 10"],
  ])("refuses video images that cannot work: %o", (extra, message) => {
    expect(mediaImagePaths("generate_video", provider, { prompt: "x", ...extra })).toEqual({
      error: expect.stringContaining(message),
    });
  });

  it("refuses references the image model cannot take", () => {
    expect(
      mediaImagePaths("generate_image", { imageReferences: 0 } as never, {
        prompt: "x",
        reference_images: ["a.png"],
      }),
    ).toEqual({ error: "This image model takes no reference images." });
  });

  it("offers image inputs only where a model takes them", () => {
    const video = builtinAgentTools.find((tool) => tool.name === "generate_video")!;
    const image = builtinAgentTools.find((tool) => tool.name === "generate_image")!;
    const offered = videoToolForModels(video, provider.videoModels);
    const properties = offered.inputSchema.properties as Record<string, { maxItems?: number }>;
    expect(properties.reference_images?.maxItems).toBe(10);
    expect(properties).toHaveProperty("first_frame");
    expect(offered.description).toContain("wan3.0-video also take images");
    expect(
      videoToolForModels(video, [{ id: "wan2.7-t2v", seconds: [5] }]).inputSchema.properties,
    ).not.toHaveProperty("reference_images");
    expect(
      (
        imageToolForReferences(image, 9).inputSchema.properties as Record<
          string,
          { maxItems?: number }
        >
      ).reference_images?.maxItems,
    ).toBe(9);
    expect(imageToolForReferences(image, 0)).toBe(image);
  });
});
