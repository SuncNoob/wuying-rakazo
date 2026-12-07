import type { MediaGenerationProvider } from "@rakazo/adapter-kit";
import { uploadSizeFromEnv } from "@rakazo/core";
import { DashScopeMediaGenerationProvider } from "../providers/media/dashscope/dashscope-media-generation.js";
import { OpenAIMediaGenerationProvider } from "../providers/media/openai/openai-media.js";
import { OpenRouterMediaGenerationProvider } from "../providers/media/openrouter/openrouter-media.js";
import {
  FakeMediaGenerationProvider,
  FalMediaGenerationProvider,
} from "./media-generation-provider.js";

export function createMediaGenerationProvider(
  env: NodeJS.ProcessEnv = process.env,
): MediaGenerationProvider | undefined {
  const kind = env.MEDIA_GENERATION_PROVIDER?.trim().toLowerCase();
  if (!kind || kind === "disabled") return undefined;
  if (kind === "fake") return new FakeMediaGenerationProvider();
  if (kind !== "fal" && kind !== "openai" && kind !== "openrouter" && kind !== "dashscope")
    throw new Error("Unknown media generation provider");
  const apiKey = env.MEDIA_GENERATION_API_KEY?.trim();
  const imageModel = env.MEDIA_GENERATION_IMAGE_MODEL?.trim();
  // Model Studio takes a comma-separated list a bot chooses from, the default first.
  const videoModels = (env.MEDIA_GENERATION_VIDEO_MODEL ?? "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
  const videoModel = videoModels[0];
  // Blank means the provider's own default, so one provider's URL never reaches another.
  const baseUrl = env.MEDIA_GENERATION_BASE_URL?.trim() || undefined;
  if (!apiKey || (!imageModel && !videoModel))
    throw new Error("Media generation requires credentials and at least one model");
  if (kind === "dashscope") {
    return new DashScopeMediaGenerationProvider({
      apiKey,
      videoModels,
      imageModel,
      maxBytes: uploadSizeFromEnv(env),
      baseUrl,
    });
  }
  if (videoModels.length > 1)
    throw new Error("This media generation provider takes one video model");
  if (kind === "openai") {
    if (videoModel || !imageModel)
      throw new Error("This media generation provider makes images only; set an image model");
    return new OpenAIMediaGenerationProvider({ apiKey, imageModel, baseUrl });
  }
  if (kind === "openrouter")
    return new OpenRouterMediaGenerationProvider({ apiKey, imageModel, videoModel, baseUrl });
  return new FalMediaGenerationProvider({
    apiKey,
    imageModel,
    videoModel,
    maxBytes: uploadSizeFromEnv(env),
    baseUrl,
  });
}
