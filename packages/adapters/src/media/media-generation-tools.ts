import type {
  AdapterContext,
  ConnectorTool,
  GeneratedMedia,
  MediaGenerationInput,
  MediaGenerationProvider,
  MediaImageInput,
  MediaVideoJob,
  MediaVideoModel,
} from "@rakazo/adapter-kit";
import { MEDIA_IMAGE_ASPECTS, MediaGenerationError } from "@rakazo/adapter-kit";
import type { MessageBlock } from "@rakazo/contracts";
import { messageBlockForArtifact } from "@rakazo/core";
import type { ExternalEffect, Prisma, PrismaClient } from "@rakazo/db";
import { isUniqueViolation, readJsonColumn } from "@rakazo/db";
import { z } from "zod";
import { mediaPromptSchema, validateGeneratedMedia } from "./media-generation-provider.js";
import type { MediaSourceRecord } from "./media-sources.js";
import type { OwnKeyMediaSpend } from "./media-spend.js";
import type { MediaCharge } from "./media-usage.js";

export const MEDIA_JOB_KIND = "media_generation_job";
export const MEDIA_UNAVAILABLE = "Media generation is unavailable.";
export const VIDEO_JOB_UNAVAILABLE = "Video job is unavailable.";
const FILE_EXTENSIONS: Record<GeneratedMedia["mimeType"], string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
};
const savedJob = z.object({
  provider: z.string(),
  jobId: z.string().optional(),
  artifactId: z.string().optional(),
});
const imagePath = z.string().trim().min(1).max(300);
const videoInput = mediaPromptSchema.extend({
  model: z.string().min(1).max(128).optional(),
  seconds: z.number().int().positive().optional(),
  reference_images: z.array(imagePath).max(10).optional(),
  first_frame: imagePath.optional(),
  last_frame: imagePath.optional(),
});
const imageInput = mediaPromptSchema.extend({
  reference_images: z.array(imagePath).max(9).optional(),
  path: imagePath.optional(),
  aspect: z.enum(MEDIA_IMAGE_ASPECTS).optional(),
});
/** Images are cheap next to video, and a character or scene library takes several. */
const IMAGES_PER_RUN = 6;
const VIDEOS_PER_RUN = 2;

/** Where each image input comes from on the bot's computer, in the order the tool sends them. */
export type MediaImagePath = { role: MediaImageInput["role"]; path: string };

/** The computer files a media tool call asks to send, or why the call cannot take them. */
export function mediaImagePaths(
  name: "generate_image" | "generate_video",
  provider: MediaGenerationProvider,
  args: Record<string, unknown>,
): { paths: MediaImagePath[] } | { error: string } {
  if (name === "generate_image") {
    const parsed = imageInput.safeParse(args);
    if (!parsed.success)
      return {
        error: `Give a prompt, at most 9 reference image paths, and an aspect of ${MEDIA_IMAGE_ASPECTS.join(", ")}.`,
      };
    const references = parsed.data.reference_images ?? [];
    const allowed = provider.imageReferences ?? 0;
    if (references.length > allowed)
      return {
        error: allowed
          ? `This image model takes at most ${allowed} reference images.`
          : "This image model takes no reference images.",
      };
    return { paths: references.map((path) => ({ role: "reference", path })) };
  }
  const parsed = videoInput.safeParse(args);
  if (!parsed.success) return { error: "Give a prompt, and at most 10 reference image paths." };
  const { reference_images: references = [], first_frame, last_frame } = parsed.data;
  const offered = provider.videoModels ?? [];
  const model = parsed.data.model
    ? offered.find((entry) => entry.id === parsed.data.model)
    : offered[0];
  if (!references.length && !first_frame && !last_frame) return { paths: [] };
  if (!model) return { error: "This deployment's video model takes no images." };
  if ((first_frame || last_frame) && references.length)
    return { error: "Use reference_images, or first_frame with an optional last_frame, not both." };
  if (last_frame && !first_frame) return { error: "A last_frame needs a first_frame." };
  if ((first_frame && !model.frames) || references.length > (model.references ?? 0))
    return {
      error: `${model.id} ${
        model.references || model.frames
          ? `takes up to ${model.references ?? 0} reference images${model.frames ? " or a first and last frame" : ""}`
          : "takes no images"
      }.`,
    };
  return {
    paths: [
      ...(first_frame ? [{ role: "first_frame" as const, path: first_frame }] : []),
      ...(last_frame ? [{ role: "last_frame" as const, path: last_frame }] : []),
      ...references.map((path) => ({ role: "reference" as const, path })),
    ],
  };
}

/** "2–30 seconds", "5 or 10 seconds" or "5 seconds". */
export function describeVideoSeconds(seconds: readonly number[]): string {
  const first = seconds[0];
  const last = seconds.at(-1);
  if (first === undefined || last === undefined) return "no length";
  if (seconds.length === 1) return `${first} seconds`;
  if (seconds.length === 2) return `${first} or ${last} seconds`;
  return last - first + 1 === seconds.length
    ? `${first}–${last} seconds`
    : `${seconds.join(", ")} seconds`;
}

/** The video request to submit, with the model and length resolved, or why it cannot run. */
function videoRequest(
  provider: MediaGenerationProvider,
  args: Record<string, unknown>,
): { input: MediaGenerationInput } | { error: string } {
  const parsed = videoInput.safeParse(args);
  if (!parsed.success)
    return {
      error:
        "A prompt of 1–4000 characters is required; seconds is a whole number; images are paths.",
    };
  const { prompt, model, seconds } = parsed.data;
  const offered = provider.videoModels ?? [];
  const fallback = offered[0];
  if (!fallback)
    return model === undefined && seconds === undefined
      ? { input: { prompt } }
      : { error: "This deployment has one video model of a fixed length. Send only a prompt." };
  const chosen = model === undefined ? fallback : offered.find((entry) => entry.id === model);
  if (!chosen)
    return {
      error: `Unknown video model. Choose one of: ${offered.map((entry) => entry.id).join(", ")}.`,
    };
  const length = seconds ?? (chosen.seconds.includes(5) ? 5 : chosen.seconds[0]);
  if (length === undefined || !chosen.seconds.includes(length))
    return { error: `${chosen.id} makes clips of ${describeVideoSeconds(chosen.seconds)}.` };
  return { input: { prompt, model: chosen.id, seconds: length } };
}

/** generate_video as this deployment offers it: the models a bot may choose and their lengths. */
export function videoToolForModels(
  tool: ConnectorTool,
  models: readonly MediaVideoModel[] | undefined,
): ConnectorTool {
  if (tool.name !== "generate_video" || !models?.length) return tool;
  const lengths = models.flatMap((entry) => entry.seconds);
  const withImages = models.filter((entry) => entry.references || entry.frames);
  const mostReferences = Math.max(0, ...models.map((entry) => entry.references ?? 0));
  return {
    ...tool,
    description: `${tool.description} Models, the default first: ${models
      .map((entry) => `${entry.id} (${describeVideoSeconds(entry.seconds)})`)
      .join(
        "; ",
      )}. Pass model and seconds to choose; without seconds a clip is 5 seconds where the model allows it. A longer clip costs more.${
      withImages.length
        ? ` ${withImages.map((entry) => entry.id).join(", ")} also take images from your working folder: reference_images keep a character or place (the prompt calls them 图1, 图2, … in order), or first_frame with an optional last_frame fixes how the clip starts and ends. Not both.`
        : ""
    }`,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...(tool.inputSchema.properties as Record<string, unknown>),
        model: { type: "string", enum: models.map((entry) => entry.id) },
        seconds: {
          type: "integer",
          minimum: Math.min(...lengths),
          maximum: Math.max(...lengths),
        },
        ...(withImages.length
          ? {
              ...(mostReferences
                ? {
                    reference_images: {
                      type: "array",
                      items: { type: "string" },
                      maxItems: mostReferences,
                      description: "PNG, JPEG or WebP paths in your working folder.",
                    },
                  }
                : {}),
              ...(withImages.some((entry) => entry.frames)
                ? {
                    first_frame: {
                      type: "string",
                      description: "Image path; the clip starts on it.",
                    },
                    last_frame: { type: "string", description: "Image path; the clip ends on it." },
                  }
                : {}),
            }
          : {}),
      },
    },
  };
}

/** generate_image as this deployment offers it: with references where the image model takes them. */
export function imageToolForReferences(
  tool: ConnectorTool,
  references: number | undefined,
): ConnectorTool {
  if (tool.name !== "generate_image" || !references) return tool;
  return {
    ...tool,
    description: `${tool.description} Pass up to ${references} reference_images from your working folder to keep a character or place; the prompt calls them 图1, 图2, … in order.`,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...(tool.inputSchema.properties as Record<string, unknown>),
        reference_images: {
          type: "array",
          items: { type: "string" },
          maxItems: references,
          description: "PNG, JPEG or WebP paths in your working folder.",
        },
      },
    },
  };
}

const savedCharge = z.object({
  charge: z.object({ organizationId: z.string(), micros: z.number().int().positive() }).optional(),
});

/** A finished hosted generation's charge, committed with its stored output. */
export type StoredMediaCharge = { organizationId: string; kind: string; amountMicros: number };

/** The price a generation saved when it was submitted; none where nothing is metered. */
export function savedMediaCharge(effect: Pick<ExternalEffect, "id" | "request">) {
  return readJsonColumn(
    savedCharge,
    effect.request,
    { table: "external_effects", column: "request", id: effect.id },
    "reject",
  ).charge;
}

export async function generateMediaFromTool(options: {
  name: "generate_image" | "generate_video";
  args: Record<string, unknown>;
  executionId: string;
  /** Recover only persisted state; never submit a new billed generation. */
  recoverOnly?: boolean;
  provider: MediaGenerationProvider;
  /** Saved with a new job, so later checks rebuild its provider and metering knows who paid. */
  source: MediaSourceRecord;
  prisma: PrismaClient;
  context: AdapterContext;
  run: { id: string; threadId: string; botId: string; userId: string; spaceId: string };
  /** Saved with a new job so background delivery skips a chat that was cleared since. */
  threadGeneration?: number;
  attach: (
    output: GeneratedMedia,
    name: string,
    job: {
      id: string;
      result: { provider: string; jobId?: string };
      charge?: StoredMediaCharge;
      spend?: OwnKeyMediaSpend;
    },
  ) => Promise<{ artifactId: string; block: MessageBlock }>;
  publish: (block: MessageBlock, jobId: string, artifactId: string) => Promise<unknown>;
  /** Largest file the deployment accepts. */
  maxBytes?: number;
  /** Commits with a video's provider failure, so whatever follows it cannot be lost. */
  onSettled?: (tx: Prisma.TransactionClient, status: "failed") => Promise<void>;
  /** The images the call sends, read from the bot's computer, and where each came from. */
  images?: { inputs: readonly MediaImageInput[]; paths: readonly MediaImagePath[] };
  /** Saves a finished image where the call asked as well; returns the path it saved. */
  saveImage?: (output: GeneratedMedia) => Promise<string | undefined>;
  /** Prices a new submission, or refuses it; without one nothing is charged. */
  price?: (kind: "image" | "video") => Promise<{ charge: MediaCharge | null } | { error: string }>;
}) {
  const { provider, prisma, context, run, args } = options;
  const video = options.name === "generate_video";
  if (!(video ? provider.capabilities.video : provider.capabilities.images))
    return { error: MEDIA_UNAVAILABLE };
  try {
    if (
      args.jobId !== undefined &&
      (!video ||
        typeof args.jobId !== "string" ||
        !args.jobId ||
        args.jobId.length > 200 ||
        args.prompt !== undefined ||
        args.model !== undefined ||
        args.seconds !== undefined ||
        args.reference_images !== undefined ||
        args.first_frame !== undefined ||
        args.last_frame !== undefined)
    ) {
      return { error: "Use a prompt to submit or jobId alone to poll a video." };
    }
    let submission: MediaGenerationInput | undefined;
    if (video && args.jobId === undefined) {
      const request = videoRequest(provider, args);
      if ("error" in request) return { error: request.error };
      submission = {
        ...request.input,
        ...(options.images?.inputs.length ? { images: options.images.inputs } : {}),
      };
    }
    let reservation: ExternalEffect | null = null;
    let polling = false;
    if (video && typeof args.jobId === "string") {
      reservation = await prisma.externalEffect.findFirst({
        where: {
          id: args.jobId,
          kind: MEDIA_JOB_KIND,
          spaceId: run.spaceId,
          run: { userId: run.userId, botId: run.botId, threadId: run.threadId },
        },
      });
      if (!reservation) return { error: VIDEO_JOB_UNAVAILABLE };
      const saved = savedJob.safeParse(reservation.result);
      if (!saved.success || saved.data.provider !== provider.id)
        return {
          error:
            "Video job provider changed or submission is uncertain. Do not resubmit automatically.",
        };
      if (saved.data.artifactId && reservation.status === "media_completed")
        return { status: "completed", artifactId: saved.data.artifactId };
      if (reservation.status === "media_failed") return { status: "failed" };
      if (!saved.data.jobId && !saved.data.artifactId)
        return { error: "Submission is uncertain. Do not resubmit automatically." };
    } else {
      const prior = await prisma.externalEffect.findFirst({
        where: {
          runId: run.id,
          kind: MEDIA_JOB_KIND,
          request: { path: ["executionId"], equals: options.executionId },
        },
      });
      if (prior) {
        const saved = savedJob.safeParse(prior.result);
        if (saved.success && saved.data.artifactId) {
          if (prior.status === "media_completed")
            return { status: "completed", artifactId: saved.data.artifactId };
          reservation = prior;
        } else {
          if (video && saved.success && saved.data.jobId)
            return {
              jobId: prior.id,
              status: prior.status === "media_failed" ? "failed" : "queued",
            };
          if (options.recoverOnly) return undefined;
          return {
            jobId: prior.id,
            error: "Submission already attempted. Poll a video job; do not resubmit automatically.",
          };
        }
      }
      if (!reservation) {
        if (options.recoverOnly) return undefined;
        const input = mediaPromptSchema.safeParse(args);
        if (!input.success) return { error: "A prompt of 1–4000 characters is required." };
        const priced = options.price
          ? await options.price(video ? "video" : "image")
          : { charge: null };
        if ("error" in priced) return { error: priced.error };
        // A unique slot makes the per-run cap durable even across concurrent calls/restarts.
        const slots = video ? VIDEOS_PER_RUN : IMAGES_PER_RUN;
        for (let slot = 0; slot < slots; slot++) {
          try {
            reservation = await prisma.externalEffect.create({
              data: {
                spaceId: run.spaceId,
                runId: run.id,
                kind: MEDIA_JOB_KIND,
                idempotencyKey: `${video ? "media" : "media-image"}:${run.id}:${slot}`,
                status: "media_submitting",
                request: {
                  tool: options.name,
                  prompt: input.data.prompt,
                  ...(submission?.model ? { model: submission.model } : {}),
                  ...(submission?.seconds ? { seconds: submission.seconds } : {}),
                  ...(options.images?.paths.length ? { images: [...options.images.paths] } : {}),
                  ...(!video && typeof args.aspect === "string" ? { aspect: args.aspect } : {}),
                  executionId: options.executionId,
                  ...(priced.charge ? { charge: priced.charge } : {}),
                  mediaSource: options.source,
                  ...(options.threadGeneration === undefined
                    ? {}
                    : { threadGeneration: options.threadGeneration }),
                },
                result: { provider: provider.id },
              },
            });
            break;
          } catch (error) {
            if (!isUniqueViolation(error)) throw error;
          }
        }
        if (!reservation)
          return {
            error: video
              ? `Video limit reached (${VIDEOS_PER_RUN} submissions per run).`
              : `Image limit reached (${IMAGES_PER_RUN} per run).`,
          };
      }
    }
    const saved = savedJob.parse(reservation.result);
    if (saved.artifactId) {
      const artifact = await prisma.artifact.findFirst({
        where: { id: saved.artifactId, spaceId: run.spaceId, userId: run.userId, botId: run.botId },
      });
      if (!artifact) return { error: "Generated attachment is unavailable." };
      await options.publish(messageBlockForArtifact(artifact), reservation.id, artifact.id);
      return { status: "completed", artifactId: artifact.id };
    }
    // Read before the provider is asked, so a request that cannot be read discards no output.
    const charge = savedMediaCharge(reservation);
    if (video && typeof args.jobId === "string") {
      const claim = await prisma.externalEffect.updateMany({
        where: {
          id: reservation.id,
          OR: [
            { status: "media_pending" },
            { status: "media_polling", updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } },
          ],
        },
        data: { status: "media_polling" },
      });
      if (!claim.count)
        return options.recoverOnly
          ? { jobId: reservation.id, status: "running" }
          : {
              error:
                "Video job is already being checked or needs recovery. Do not resubmit automatically.",
            };
      polling = true;
    }
    const aspect = video ? undefined : imageInput.safeParse(args).data?.aspect;
    let output: MediaVideoJob | { status: "completed"; output: GeneratedMedia };
    try {
      output = video
        ? saved.jobId
          ? await provider.pollVideo(saved.jobId, context)
          : await provider.generateVideo(submission ?? mediaPromptSchema.parse(args), context)
        : {
            status: "completed" as const,
            output: await provider.generateImage(
              {
                ...mediaPromptSchema.parse(args),
                ...(aspect ? { aspect } : {}),
                ...(options.images?.inputs.length ? { images: options.images.inputs } : {}),
              },
              context,
            ),
          };
    } catch (error) {
      // Release only this check's claim; a finished or failed job stays settled.
      if (polling)
        await prisma.externalEffect.updateMany({
          where: { id: reservation.id, status: "media_polling" },
          data: { status: "media_pending" },
        });
      throw error;
    }
    if (video && "id" in output) {
      const settle = async (tx: Prisma.TransactionClient) => {
        const updated = await tx.externalEffect.updateMany({
          where: {
            id: reservation.id,
            status: polling ? "media_polling" : "media_submitting",
            result: { equals: saved },
          },
          data: {
            status:
              output.status === "failed"
                ? "media_failed"
                : output.status === "completed"
                  ? "media_polling"
                  : "media_pending",
            result: { provider: provider.id, jobId: output.id },
          },
        });
        if (updated.count && output.status === "failed") await options.onSettled?.(tx, "failed");
      };
      if (output.status === "failed" && options.onSettled) await prisma.$transaction(settle);
      else await settle(prisma);
    }
    if (output.status !== "completed")
      return {
        jobId: reservation.id,
        status: output.status,
        ...("progress" in output ? { progress: output.progress } : {}),
      };
    const fetched = {
      provider: provider.id,
      ...("id" in output ? { jobId: output.id } : {}),
    };
    let attached: { artifactId: string; block: MessageBlock };
    try {
      validateGeneratedMedia(output.output, video ? "video" : "image", options.maxBytes);
      context.signal.throwIfAborted();
      attached = await options.attach(
        output.output,
        `generated-${reservation.id}.${FILE_EXTENSIONS[output.output.mimeType]}`,
        {
          id: reservation.id,
          result: fetched,
          // Charged with the stored output: what the provider reported it cost, else the saved price.
          ...(charge
            ? {
                charge: {
                  organizationId: charge.organizationId,
                  kind: video ? "video" : "image",
                  amountMicros: output.output.costMicros ?? charge.micros,
                },
              }
            : {}),
          // compat-shim(after v0.15.0): a job the previous release saved names no model to record.
          ...(options.source.kind === "connection" && options.source.model
            ? {
                spend: {
                  role: video ? "video" : "image",
                  provider: provider.id,
                  model: options.source.model,
                  costMicros:
                    output.output.costMicros ??
                    (provider.pricesListed?.[video ? "video" : "image"]
                      ? provider.prices[video ? "videoMicros" : "imageMicros"]
                      : undefined),
                  estimated: output.output.costMicros === undefined,
                },
              }
            : {}),
        },
      );
    } catch (error) {
      // A finished video that could not be stored releases its claim, so a later check retries
      // it and the deadline can still report it failed.
      if (video && "id" in output)
        await prisma.externalEffect.updateMany({
          where: { id: reservation.id, status: "media_polling", result: { equals: fetched } },
          data: { status: "media_pending" },
        });
      throw error;
    }
    await options.publish(attached.block, reservation.id, attached.artifactId);
    const savedPath =
      !video && options.saveImage ? await options.saveImage(output.output) : undefined;
    return {
      status: "completed",
      artifactId: attached.artifactId,
      ...(savedPath ? { path: savedPath } : {}),
    };
  } catch (error) {
    context.signal.throwIfAborted();
    return {
      error:
        error instanceof MediaGenerationError
          ? error.message
          : "Media generation failed. Submission may have been accepted; do not retry automatically.",
    };
  }
}
