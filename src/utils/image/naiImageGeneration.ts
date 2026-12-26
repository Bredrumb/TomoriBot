import JSZip from "jszip";
import type { EffectiveNaiImageParams } from "@/utils/image/naiImageParams";
import { readProviderErrorBody, redactProviderDetail } from "@/utils/provider/providerErrorMetrics";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { getDeclaredUncompressedSize } from "@/utils/zip/zipEntryGuards";

const NAI_IMAGE_BASE_URL = "https://image.novelai.net";

export const NAI_DEFAULT_NEGATIVE_PROMPT =
  "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, negative space, blank page";

export const naiReferencesEnabled = (process.env.NAI_ENABLE_CHAR_REFERENCES ?? "true").toLowerCase() === "true";

const REFERENCE_CAPTIONS = {
  character: "character",
  style: "style",
  character_style: "character&style",
  outfit: "costume",
};

export interface NaiImageReference {
  data: string;
  role: keyof typeof REFERENCE_CAPTIONS;
  identityName?: string;
}

const ORIENTATION_PRESETS: Record<string, { width: number; height: number }> = {
  portrait: { width: 832, height: 1216 },
  landscape: { width: 1216, height: 832 },
  square: { width: 1024, height: 1024 },
};
const PLAYFUL_ORIENTATION_PRESETS: typeof ORIENTATION_PRESETS = {
  landscape: { width: 768, height: 512 },
  square: { width: 640, height: 640 },
};
type NaiImageErrorKind = "auth" | "quota" | "rate_limit" | "invalid_request" | "other";

interface NaiCharacterPrompt {
  center: { x: number; y: number };
  prompt: string;
}

export function usesNaiStructuredPromptFormat(model: string): boolean {
  // V5 retains the V4 structured prompt schema (v4_prompt/v4_negative_prompt).
  return /nai-diffusion-[45]/.test(model);
}

export function supportsNaiPreciseReference(model: string, role?: NaiImageReference["role"]): boolean {
  return (
    /^nai-diffusion-5-(?:full|curated)$/.test(model) ||
    (role !== "outfit" && /^nai-diffusion-4-5-(?:full|curated)$/.test(model))
  );
}

export function supportsNaiCjkText(model: string): boolean {
  return /nai-diffusion-5/.test(model);
}

export function supportsNaiInpainting(model: string): boolean {
  return /^nai-diffusion-4(?:-5)?-(?:full|curated)$/.test(model);
}

export function classifyNaiImageError(error: unknown): NaiImageErrorKind {
  if (error instanceof Error && "status" in error && (error.status === 400 || error.status === 422))
    return "invalid_request";
  const errorMessage = error instanceof Error ? error.message : String(error);
  const normalizedErrorMessage = errorMessage.toLowerCase();

  if (
    /\b402\b/.test(errorMessage) ||
    normalizedErrorMessage.includes("payment required") ||
    normalizedErrorMessage.includes("anlas") ||
    normalizedErrorMessage.includes("credit") ||
    normalizedErrorMessage.includes("credits") ||
    normalizedErrorMessage.includes("generation quota")
  ) {
    return "quota";
  }

  if (
    /\b401\b/.test(errorMessage) ||
    /\b403\b/.test(errorMessage) ||
    normalizedErrorMessage.includes("unauthorized") ||
    normalizedErrorMessage.includes("forbidden") ||
    normalizedErrorMessage.includes("invalid api key") ||
    normalizedErrorMessage.includes("recaptcha") ||
    normalizedErrorMessage.includes("trial generation")
  ) {
    return "auth";
  }

  if (
    /\b429\b/.test(errorMessage) ||
    normalizedErrorMessage.includes("rate limit") ||
    normalizedErrorMessage.includes("too many requests")
  ) {
    return "rate_limit";
  }

  return "other";
}

// One generated PNG is a few megabytes and PNG data barely deflates, so a single cap bounds both
// the archive and its expanded entry with room to spare for the largest supported resolution.
const MAX_NAI_ZIP_BYTES = 32 * 1024 * 1024;
const MAX_NAI_ZIP_ENTRIES = 8;
// Generation queues for seconds, so trickle bodies abort here instead of holding sockets until the outer tool timeout.
const NAI_IMAGE_REQUEST_TIMEOUT_MS = 180_000;

export function naiImageRequestSignal(abortSignal?: AbortSignal): AbortSignal {
  const deadline = AbortSignal.timeout(NAI_IMAGE_REQUEST_TIMEOUT_MS);
  return abortSignal ? AbortSignal.any([abortSignal, deadline]) : deadline;
}

// NovelAI's ZIP reply is capped before and during inflation because a small compressed archive can declare and
// deliver gigabytes.
export async function extractPngFromZipResponse(response: Response): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readBoundedResponse(response, MAX_NAI_ZIP_BYTES));
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (entries.length > MAX_NAI_ZIP_ENTRIES) {
    throw new Error(`NovelAI response ZIP has ${entries.length} entries`);
  }
  const png = entries.find((entry) => entry.name.toLowerCase().endsWith(".png"));
  if (!png) {
    throw new Error("NovelAI response ZIP did not contain a PNG file");
  }
  // Without a declared size the expansion cannot be bounded before paying for it, so refuse.
  const declaredSize = getDeclaredUncompressedSize(png);
  if (declaredSize === null || declaredSize > MAX_NAI_ZIP_BYTES) {
    throw new Error("NovelAI response PNG declares no size or more than the expanded size limit");
  }
  const pngData = await png.async("nodebuffer");
  if (pngData.length > MAX_NAI_ZIP_BYTES) {
    throw new Error("NovelAI response PNG exceeds the expanded size limit");
  }
  return pngData;
}

export async function generateNovelAiImage(options: {
  apiKey: string;
  model: string;
  prompt: string;
  negativePrompt: string;
  orientation: string;
  playfulInteraction?: boolean;
  imageParams: EffectiveNaiImageParams;
  characters?: readonly NaiCharacterPrompt[];
  references?: readonly NaiImageReference[];
  inpaint?: { image: string; mask: string; width: number; height: number };
  abortSignal?: AbortSignal;
}): Promise<Buffer> {
  const {
    apiKey,
    model,
    prompt,
    negativePrompt,
    orientation,
    imageParams,
    characters = [],
    references = [],
    inpaint,
    abortSignal,
  } = options;
  if (references.some(({ role }) => !supportsNaiPreciseReference(model, role))) {
    throw new Error(`Unsupported NovelAI reference for ${model}`);
  }
  if (inpaint && (!supportsNaiInpainting(model) || references.length || characters.length)) {
    throw new Error(`Unsupported NovelAI inpaint request for ${model}`);
  }
  if (characters.length && !usesNaiStructuredPromptFormat(model)) {
    throw new Error(`Unsupported NovelAI character prompts for ${model}`);
  }

  const presets =
    options.playfulInteraction && /^nai-diffusion-(?:4-5|5)-(?:full|curated)$/.test(model)
      ? PLAYFUL_ORIENTATION_PRESETS
      : ORIENTATION_PRESETS;
  const dimensions = inpaint ?? presets[orientation] ?? ORIENTATION_PRESETS.portrait;
  const parameters: Record<string, unknown> = {
    width: dimensions.width,
    height: dimensions.height,
    steps: imageParams.steps,
    scale: imageParams.scale,
    sampler: imageParams.sampler,
    noise_schedule: imageParams.noiseSchedule,
    n_samples: 1,
    seed: Math.floor(Math.random() * 2147483647),
    negative_prompt: negativePrompt,
  };
  if (usesNaiStructuredPromptFormat(model)) {
    const useCoords = characters.some(({ center }) => center.x !== 0.5 || center.y !== 0.5);
    Object.assign(parameters, {
      prompt,
      uncond_scale: 0.0,
      cfg_rescale: imageParams.cfgRescale,
      legacy_v3_extend: false,
      characterPrompts: characters.length
        ? characters.map(({ center, prompt }) => ({ center, prompt, enabled: true, uc: "" }))
        : undefined,
      use_coords: useCoords,
      legacy_uc: false,
      v4_prompt: {
        caption: {
          base_caption: prompt,
          char_captions: characters.map(({ center, prompt }) => ({ char_caption: prompt, centers: [center] })),
        },
        use_coords: useCoords,
        use_order: true,
        legacy_uc: false,
      },
      v4_negative_prompt: {
        caption: {
          base_caption: negativePrompt,
          char_captions: characters.map(({ center }) => ({ char_caption: "", centers: [center] })),
        },
        legacy_uc: false,
        ...(inpaint ? { use_coords: false, use_order: false } : {}),
      },
      controlnet_strength: 1.0,
      controlnet_model: null,
      dynamic_thresholding: false,
      dynamic_thresholding_percentile: 0.999,
      dynamic_thresholding_mimic_scale: 10.0,
      sm: false,
      sm_dyn: false,
      skip_cfg_above_sigma: null,
      skip_cfg_below_sigma: 0.0,
      lora_unet_weights: null,
      lora_clip_weights: null,
      deliberate_euler_ancestral_bug: false,
      prefer_brownian: true,
      cfg_sched_eligibility: "enable_for_post_summer_samplers",
      explike_fine_detail: false,
      minimize_sigma_inf: false,
      uncond_per_vibe: true,
      wonky_vibe_correlation: true,
      version: 1,
      request_type: "PromptGenerateRequest",
    });
  }

  if (references.length) {
    const strength = model.startsWith("nai-diffusion-5-") ? 1 : 0.6;
    Object.assign(parameters, {
      normalize_reference_strength_multiple: true,
      director_reference_descriptions: references.map(({ role }) => ({
        caption: { base_caption: REFERENCE_CAPTIONS[role], char_captions: [] },
        legacy_uc: false,
      })),
      director_reference_information_extracted: references.map(() => 1),
      director_reference_strength_values: references.map(() => strength),
      director_reference_secondary_strength_values: references.map(() => 0),
      director_reference_images: references.map(({ data }) => data),
    });
  }
  if (inpaint) {
    Object.assign(parameters, {
      image: inpaint.image,
      mask: inpaint.mask,
      add_original_image: true,
      strength: 1,
      reference_information_extracted_multiple: [],
      reference_strength_multiple: [],
      uc: negativePrompt,
    });
  }

  const response = await fetch(`${NAI_IMAGE_BASE_URL}/ai/generate-image`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: inpaint ? "infill" : "generate",
      input: prompt,
      model: inpaint ? `${model}-inpainting` : model,
      parameters,
    }),
    signal: naiImageRequestSignal(abortSignal),
  });

  if (!response.ok) {
    const correlationId = response.headers.get("x-correlation-id");
    const detail = await readProviderErrorBody(response, apiKey);
    const message = redactProviderDetail(
      `NovelAI image generation failed (${response.status} ${response.statusText})${correlationId ? ` [correlation-id: ${correlationId}]` : ""}: ${detail}`,
      apiKey,
    );
    throw Object.assign(new Error(message.slice(0, 750)), { status: response.status });
  }

  return await extractPngFromZipResponse(response);
}
