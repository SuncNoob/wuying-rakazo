import type { AdapterContext } from "./types.js";

/**
 * An image a request is built from. A reference shows a character or place to keep, and the
 * prompt calls references 图1, 图2, … in order; a frame is the exact first or last frame of a clip.
 */
export type MediaImageInput = {
  role: "reference" | "first_frame" | "last_frame";
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
};
/** The shapes an image can be drawn in, width to height. */
export const MEDIA_IMAGE_ASPECTS = ["16:9", "9:16", "1:1", "4:3", "3:4"] as const;
export type MediaImageAspect = (typeof MEDIA_IMAGE_ASPECTS)[number];
/** A video request may name one of the provider's `videoModels` and a length it accepts. */
export type MediaGenerationInput = {
  prompt: string;
  model?: string;
  seconds?: number;
  /** For images: the shape to draw in. Without it the provider picks, often square. */
  aspect?: MediaImageAspect;
  /** Only within what `imageReferences` or the chosen video model accepts. */
  images?: readonly MediaImageInput[];
};
/**
 * A video model a bot may choose, with every clip length in whole seconds it accepts, how many
 * reference images it takes, and whether it can start and end on given frames.
 */
export type MediaVideoModel = {
  id: string;
  seconds: readonly number[];
  references?: number;
  frames?: boolean;
};
export type GeneratedMedia = {
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "video/mp4";
  /** What the provider reported this generation cost, in micro-dollars, when it reports one. */
  costMicros?: number;
};
export type MediaVideoJob =
  | { id: string; status: "queued" | "running"; progress?: number }
  | { id: string; status: "completed"; output: GeneratedMedia }
  | { id: string; status: "failed" };
export interface MediaGenerationProvider {
  readonly id: string;
  readonly capabilities: { images: boolean; video: boolean; offline: boolean };
  /** The video models a bot may choose, the default first. Absent: one model of fixed length. */
  readonly videoModels?: readonly MediaVideoModel[];
  /** How many reference images image generation takes; absent or 0 when it takes none. */
  readonly imageReferences?: number;
  /**
   * The most one image and one video clip, as this provider requests them, cost in micro-dollars.
   * Checked against the organization's media balance before submitting, and charged when the
   * provider does not report the actual cost.
   */
  readonly prices: { imageMicros: number; videoMicros: number };
  /** Which of `prices` are the model's published price; the others stand in for a model it does not list. */
  readonly pricesListed?: { image: boolean; video: boolean };
  generateImage(input: MediaGenerationInput, context: AdapterContext): Promise<GeneratedMedia>;
  generateVideo(input: MediaGenerationInput, context: AdapterContext): Promise<MediaVideoJob>;
  pollVideo(id: string, context: AdapterContext): Promise<MediaVideoJob>;
}
export type MediaGenerationErrorCode =
  | "invalid_input"
  | "unsupported"
  | "authentication"
  | "rate_limit"
  | "provider_failure"
  | "output_limit";
export class MediaGenerationError extends Error {
  constructor(public readonly code: MediaGenerationErrorCode) {
    super(`Media generation: ${code}`);
    this.name = "MediaGenerationError";
  }
}
