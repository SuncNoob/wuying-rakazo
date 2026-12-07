import type {
  AdapterContext,
  GeneratedMedia,
  MediaGenerationInput,
  MediaGenerationProvider,
  MediaImageInput,
  MediaVideoJob,
  MediaVideoModel,
} from "@rakazo/adapter-kit";
import { MediaGenerationError } from "@rakazo/adapter-kit";
import { ATTACHMENT_MAX_BYTES } from "@rakazo/contracts";
import { deadlineSignal } from "@rakazo/core";
import { z } from "zod";
import {
  boundedBytes,
  mediaPromptSchema,
  validateGeneratedMedia,
} from "../../../media/media-generation-provider.js";
import type { ResolveHostname } from "../../../web/web-ssrf.js";
import { fetchSafeWebBytes } from "../../../web/web-ssrf.js";

const submitted = z.object({
  output: z.object({ task_id: z.string().regex(/^[A-Za-z0-9-]{1,128}$/) }),
});
const task = z.object({
  output: z.object({
    task_status: z.string(),
    video_url: z.string().url().optional(),
  }),
});

/** The synchronous image reply: the generated images are URLs in the first choice's content. */
const imageReply = z.object({
  output: z.object({
    choices: z
      .array(
        z.object({
          message: z.object({
            content: z.array(z.object({ image: z.string().url().optional() }).passthrough()),
          }),
        }),
      )
      .min(1),
  }),
});

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

/**
 * Clip lengths each Wan text-to-video family accepts, from Model Studio's API references. A model
 * this does not know keeps the 5 seconds every family accepts.
 */
export function dashScopeVideoSeconds(model: string): number[] {
  if (/^wan3\.\d+-video/.test(model)) return range(2, 30);
  if (/^wan2\.[67]-t2v/.test(model)) return range(2, 15);
  if (/^wan2\.5-t2v/.test(model)) return [5, 10];
  return [5];
}

/** Wan 3 takes up to 10 reference images, or a first and a last frame; older text-to-video none. */
function dashScopeVideoInputs(model: string): { references?: number; frames?: boolean } {
  return /^wan3\.\d+-video/.test(model) ? { references: 10, frames: true } : {};
}

/**
 * How many input images each supported image family takes, from Model Studio's API references.
 * Only these share the multimodal-generation request this adapter sends.
 */
export function dashScopeImageReferences(model: string): number | undefined {
  if (/^wan2\.7-image/.test(model)) return 9;
  if (/^qwen-image-edit/.test(model)) return 3;
  return undefined;
}

/** The data URI Model Studio takes in place of a public image URL. */
function dataUri(image: MediaImageInput) {
  return `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString("base64")}`;
}

/**
 * Wan 2.7 image sizes per shape, as width*height within its 768*768 to 2048*2048 pixel range.
 * A clip started from the image keeps its shape.
 */
const WAN_IMAGE_SIZES: Record<NonNullable<MediaGenerationInput["aspect"]>, string> = {
  "16:9": "2048*1152",
  "9:16": "1152*2048",
  "1:1": "2048*2048",
  "4:3": "2048*1536",
  "3:4": "1536*2048",
};

/** Image generation answers synchronously once the image is drawn; the pro model takes longest. */
const IMAGE_DEADLINE_MS = 180_000;

/**
 * Alibaba Cloud Model Studio's async video API (Wan models), directly or through a gateway that
 * serves the same paths. An OpenAI-compatible base URL such as `…/compatible-mode/v1` is accepted
 * and trimmed to its host.
 */
export class DashScopeMediaGenerationProvider implements MediaGenerationProvider {
  readonly id = "dashscope";
  readonly capabilities;
  readonly videoModels: readonly MediaVideoModel[];
  readonly imageReferences: number;
  /** Billed to the account behind the key, so nothing is metered or charged here. */
  readonly prices = { imageMicros: 0, videoMicros: 0 };
  private readonly baseUrl: string;
  constructor(
    private readonly options: {
      apiKey: string;
      baseUrl?: string;
      /** Models a bot may choose, the default first. */
      videoModels?: readonly string[];
      /** One image model from a family `dashScopeImageReferences` knows. */
      imageModel?: string;
      /** Largest file the deployment accepts; defaults to the standard attachment limit. */
      maxBytes?: number;
      fetch?: typeof fetch;
      resolveHostname?: ResolveHostname;
    },
  ) {
    const url = new URL(options.baseUrl ?? "https://dashscope.aliyuncs.com");
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error("Invalid media generation base URL");
    this.baseUrl = url.href
      .replace(/\/$/, "")
      .replace(/\/(compatible-mode\/)?v1$/, "")
      .replace(/\/api$/, "");
    const models = options.videoModels ?? [];
    const imageModel = options.imageModel;
    if (
      [...models, ...(imageModel ? [imageModel] : [])].some(
        (model) => !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(model),
      )
    )
      throw new Error("Invalid media model");
    const imageReferences = imageModel ? dashScopeImageReferences(imageModel) : 0;
    if (imageReferences === undefined)
      throw new Error(
        "Model Studio image generation supports wan2.7-image and qwen-image-edit models",
      );
    this.imageReferences = imageReferences;
    this.videoModels = models.map((id) => ({
      id,
      seconds: dashScopeVideoSeconds(id),
      ...dashScopeVideoInputs(id),
    }));
    this.capabilities = { images: Boolean(imageModel), video: models.length > 0, offline: false };
  }
  private async request(
    path: string,
    context: AdapterContext,
    body?: unknown,
    options: { sync?: boolean; timeoutMs?: number } = {},
  ): Promise<unknown> {
    context.signal.throwIfAborted();
    try {
      const response = await (this.options.fetch ?? fetch)(`${this.baseUrl}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(body && !options.sync ? { "X-DashScope-Async": "enable" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: deadlineSignal(options.timeoutMs ?? 30_000, context.signal),
        redirect: "error",
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new MediaGenerationError(
          response.status === 429
            ? "rate_limit"
            : [401, 403].includes(response.status)
              ? "authentication"
              : "provider_failure",
        );
      }
      return JSON.parse(new TextDecoder().decode(await boundedBytes(response, 100_000)));
    } catch (error) {
      context.signal.throwIfAborted();
      if (error instanceof MediaGenerationError) throw error;
      throw new MediaGenerationError("provider_failure");
    }
  }
  async generateImage(
    input: MediaGenerationInput,
    context: AdapterContext,
  ): Promise<GeneratedMedia> {
    const model = this.options.imageModel;
    if (!model) throw new MediaGenerationError("unsupported");
    const parsed = mediaPromptSchema.safeParse(input);
    const images = input.images ?? [];
    if (
      !parsed.success ||
      images.length > this.imageReferences ||
      images.some((image) => image.role !== "reference")
    )
      throw new MediaGenerationError("invalid_input");
    const reply = imageReply.safeParse(
      await this.request(
        "/api/v1/services/aigc/multimodal-generation/generation",
        context,
        {
          model,
          input: {
            messages: [
              {
                role: "user",
                content: [
                  ...images.map((image) => ({ image: dataUri(image) })),
                  { text: parsed.data.prompt },
                ],
              },
            ],
          },
          parameters: {
            n: 1,
            watermark: false,
            // Only Wan takes a size; qwen-image-edit follows its last input image.
            ...(input.aspect && /^wan/.test(model) ? { size: WAN_IMAGE_SIZES[input.aspect] } : {}),
          },
        },
        { sync: true, timeoutMs: IMAGE_DEADLINE_MS },
      ),
    );
    const url = reply.success
      ? reply.data.output.choices[0]?.message.content.find((item) => item.image)?.image
      : undefined;
    if (!url) throw new MediaGenerationError("provider_failure");
    return this.download(url, context, "image/png");
  }
  async generateVideo(
    input: MediaGenerationInput,
    context: AdapterContext,
  ): Promise<MediaVideoJob> {
    const [fallback] = this.videoModels;
    if (!fallback) throw new MediaGenerationError("unsupported");
    const parsed = mediaPromptSchema.safeParse(input);
    if (!parsed.success) throw new MediaGenerationError("invalid_input");
    const model = input.model
      ? this.videoModels.find((entry) => entry.id === input.model)
      : fallback;
    const seconds = input.seconds ?? 5;
    if (!model?.seconds.includes(seconds)) throw new MediaGenerationError("invalid_input");
    const media = videoMedia(model, input.images ?? []);
    const job = submitted.safeParse(
      await this.request("/api/v1/services/aigc/video-generation/video-synthesis", context, {
        model: model.id,
        input: { prompt: parsed.data.prompt, ...(media.length ? { media } : {}) },
        parameters: { resolution: "720P", duration: seconds },
      }),
    );
    if (!job.success) throw new MediaGenerationError("provider_failure");
    return { id: job.data.output.task_id, status: "queued" };
  }
  async pollVideo(id: string, context: AdapterContext): Promise<MediaVideoJob> {
    if (!/^[A-Za-z0-9-]{1,128}$/.test(id)) throw new MediaGenerationError("invalid_input");
    const parsed = task.safeParse(await this.request(`/api/v1/tasks/${id}`, context));
    if (!parsed.success) throw new MediaGenerationError("provider_failure");
    const { task_status: status, video_url: url } = parsed.data.output;
    if (status === "PENDING") return { id, status: "queued" };
    if (status === "RUNNING") return { id, status: "running" };
    if (status !== "SUCCEEDED" || !url) return { id, status: "failed" };
    return { id, status: "completed", output: await this.download(url, context, "video/mp4") };
  }
  private async download(
    url: string,
    context: AdapterContext,
    mimeType: GeneratedMedia["mimeType"],
  ): Promise<GeneratedMedia> {
    try {
      // The output URL is untrusted: public DNS only, no redirects, and no API key sent to it.
      const result = await fetchSafeWebBytes(url, {
        fetch: this.options.fetch,
        resolveHostname: this.options.resolveHostname,
        signal: context.signal,
        maxBytes: this.options.maxBytes ?? ATTACHMENT_MAX_BYTES,
        maxRedirects: 0,
        timeoutMs: 60_000,
      });
      const type = result.contentType?.split(";")[0];
      if (type !== mimeType && type !== "application/octet-stream")
        throw new MediaGenerationError("provider_failure");
      const output: GeneratedMedia = { bytes: result.body, mimeType };
      validateGeneratedMedia(
        output,
        mimeType === "video/mp4" ? "video" : "image",
        this.options.maxBytes,
      );
      return output;
    } catch (error) {
      context.signal.throwIfAborted();
      if (error instanceof MediaGenerationError) throw error;
      throw new MediaGenerationError(
        error instanceof Error && error.message.includes("too large")
          ? "output_limit"
          : "provider_failure",
      );
    }
  }
}

/**
 * The `media` list a Wan 3 clip is built from: references, or a first and an optional last frame.
 * Model Studio refuses frames mixed with references, so the request is refused here first.
 */
function videoMedia(model: MediaVideoModel, images: readonly MediaImageInput[]) {
  const references = images.filter((image) => image.role === "reference");
  const frames = images.filter((image) => image.role !== "reference");
  const first = frames.filter((image) => image.role === "first_frame");
  if (
    references.length > (model.references ?? 0) ||
    (frames.length > 0 && (!model.frames || references.length > 0)) ||
    first.length > 1 ||
    frames.length - first.length > 1 ||
    (frames.length > 0 && first.length === 0)
  )
    throw new MediaGenerationError("invalid_input");
  return [...first, ...frames.filter((image) => image.role === "last_frame"), ...references].map(
    (image) => ({
      type: image.role === "reference" ? "reference_image" : image.role,
      url: dataUri(image),
    }),
  );
}
