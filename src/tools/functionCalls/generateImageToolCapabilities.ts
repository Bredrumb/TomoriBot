import { llmProviderRepo } from "@/utils/db/repositories";
import type { GenerationModelSelection } from "@/types/provider/generationModels";
import { loadUsableImageModels, type ImageModelOption } from "@/utils/provider/usableImageModels";
import {
  naiReferencesEnabled,
  supportsNaiPreciseReference,
  supportsNaiInpainting,
} from "@/utils/image/naiImageGeneration";
import type { CustomEndpointRow } from "@/types/db/schema";

import {
  readImageEndpointSupports,
  readImageRequestFormat,
  IMAGE_EDIT_MAX_REFERENCES,
} from "@/utils/provider/customImageEndpointSupport";
import { resolveCustomEndpointForProvider } from "@/utils/provider/customEndpointService";
import { isCustomProvider } from "@/utils/provider/customProviderUtils";

interface ImageToolCapabilities {
  textToImage: boolean;
  imageToImage: boolean;
  inpaint: boolean;
  outpaint: boolean;
  negativePrompt: boolean;
  referenceLimit?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readBooleanField(record: Record<string, unknown>, fieldName: string, fallback: boolean): boolean {
  const value = record[fieldName];
  return typeof value === "boolean" ? value : fallback;
}

function readEndpointImageModeConfig(endpoint: CustomEndpointRow): Record<string, unknown> | null {
  const imageModes = endpoint.extra_config.image_modes;
  if (isRecord(imageModes)) {
    return imageModes;
  }

  const workflowSupports = endpoint.extra_config.workflow_supports;
  return isRecord(workflowSupports) ? workflowSupports : null;
}

export function resolveCustomEndpointImageCapabilities(endpoint: CustomEndpointRow): ImageToolCapabilities {
  const imageModeConfig = readEndpointImageModeConfig(endpoint);
  const supports = readImageEndpointSupports(endpoint);

  if (endpoint.api_style === "comfyui") {
    return {
      textToImage: supports.txt2img,
      imageToImage: supports.img2img,
      inpaint: supports.inpaint,
      outpaint: supports.inpaint && (!imageModeConfig || readBooleanField(imageModeConfig, "outpaint", true)),
      negativePrompt: supports.negative_prompt,
    };
  }

  return {
    textToImage: imageModeConfig ? supports.txt2img : true,
    imageToImage: imageModeConfig ? supports.img2img : false,
    referenceLimit: readImageRequestFormat(endpoint) === "images" ? IMAGE_EDIT_MAX_REFERENCES : undefined,
    inpaint: false,
    outpaint: false,
    negativePrompt: supports.negative_prompt,
  };
}

export interface ImageToolModel extends ImageModelOption, ImageToolCapabilities {}

export async function resolveImageToolModels(
  serverId: number,
  userId: number | null,
  pinned?: GenerationModelSelection,
  hasImages = true,
): Promise<ImageToolModel[]> {
  const choices = await loadUsableImageModels(serverId, userId, pinned);
  const hasSegmentationKey =
    hasImages &&
    choices.some(
      (choice) => choice.source === "server" && choice.kind === "image-nai" && supportsNaiInpainting(choice.name),
    ) &&
    Boolean((await llmProviderRepo.loadSavedProviderConfig(serverId, "google"))?.api_key);
  const models = await Promise.all(
    choices.map(async (choice): Promise<ImageToolModel | null> => {
      if (choice.kind === "image-nai")
        return {
          ...choice,
          textToImage: true,
          negativePrompt: true,
          outpaint: false,
          inpaint: choice.source === "server" && hasSegmentationKey && supportsNaiInpainting(choice.name),
          imageToImage: naiReferencesEnabled && supportsNaiPreciseReference(choice.name),
        };
      if (isCustomProvider(choice.provider)) {
        const endpoint = await resolveCustomEndpointForProvider(choice.provider, "image", choice.modelId);
        if (!endpoint || endpoint.model_ref_id !== choice.modelId) return null;
        const caps = resolveCustomEndpointImageCapabilities(endpoint);
        return { ...choice, ...caps, inpaint: hasImages && caps.inpaint, outpaint: hasImages && caps.outpaint };
      }
      const supports = choice.imageSupports;
      if (!supports) return null;
      return {
        ...choice,
        textToImage: supports.txt2img,
        imageToImage: supports.img2img && !["zai", "zaicoding", "nvidia"].includes(choice.provider),
        inpaint: false,
        outpaint: false,
        negativePrompt: false,
      };
    }),
  );
  return models.filter(
    (model): model is ImageToolModel =>
      !!model && (model.textToImage || model.imageToImage || model.inpaint || model.outpaint),
  );
}
