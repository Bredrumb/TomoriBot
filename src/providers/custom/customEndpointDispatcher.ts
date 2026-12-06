import type {
  ProviderNativeImageGenerationResult,
  ProviderNativeVideoGenerationResult,
} from "@/types/provider/featureInterfaces";
import {
  generateComfyUiImageViaEndpoint,
  generateComfyUiVideoViaEndpoint,
} from "@/providers/custom/customComfyUiEndpoint";
import { buildCustomHeaders } from "@/providers/custom/customOpenAICompatibleUtils";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import {
  CustomImageChatCompletionsRequiredError,
  readImageRequestFormat,
} from "@/utils/provider/customImageEndpointSupport";
import {
  buildChatImageRequest,
  readChatImageResponse,
  IMAGE_GENERATION_RESPONSE_MAX_BYTES,
} from "@/utils/provider/chatImageGeneration";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { readProviderErrorBody } from "@/utils/provider/providerErrorMetrics";
import { z } from "zod";

type GenerateCustomImageEndpointParams = Parameters<typeof generateComfyUiImageViaEndpoint>[0];
type GenerateCustomVideoEndpointParams = Parameters<typeof generateComfyUiVideoViaEndpoint>[0];

const IMAGE_SHORT_EDGE_PIXELS = 1024;
const IMAGE_MAX_EDGE_PIXELS = 2048;
const IMAGE_SIZE_ALIGNMENT = 16;
// Capped because OpenAI documents at most 16 images per /images/edits request, while IMAGE_REFERENCE_MAX_COUNT is unbounded.
const IMAGE_EDIT_MAX_REFERENCES = 16;

function formatImageSize(aspectRatio: string): string {
  const ratio = /^(\d+):(\d+)$/.exec(aspectRatio.trim());
  if (!ratio) return "auto";
  const width = Number(ratio[1]);
  const height = Number(ratio[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return "auto";
  const scale = Math.min(
    IMAGE_SHORT_EDGE_PIXELS / Math.min(width, height),
    IMAGE_MAX_EDGE_PIXELS / Math.max(width, height),
  );
  const align = (edge: number) => Math.max(1, Math.round((edge * scale) / IMAGE_SIZE_ALIGNMENT)) * IMAGE_SIZE_ALIGNMENT;
  return `${align(width)}x${align(height)}`;
}

export async function generateCustomImageViaEndpoint(
  params: GenerateCustomImageEndpointParams,
): Promise<ProviderNativeImageGenerationResult> {
  const { endpoint, apiKey, prompt, negativePrompt, aspectRatio, referenceImages, abortSignal } = params;

  if (endpoint.api_style === "comfyui") {
    return generateComfyUiImageViaEndpoint(params);
  }

  const viaChat = readImageRequestFormat(endpoint) === "chat-completions";
  const editImages = viaChat ? [] : (referenceImages ?? []).slice(0, IMAGE_EDIT_MAX_REFERENCES);
  const path = viaChat ? "chat/completions" : editImages.length ? "images/edits" : "images/generations";
  const response = await fetchUserRemoteUrl(
    `${endpoint.endpoint_url.replace(/\/+$/, "")}/${path}`,
    {
      method: "POST",
      headers: buildCustomHeaders(apiKey),
      body: JSON.stringify({
        ...(viaChat
          ? buildChatImageRequest({ model: endpoint.model_name, prompt, aspectRatio, referenceImages })
          : {
              model: endpoint.model_name,
              prompt,
              size: formatImageSize(aspectRatio),
              // Servers that accept only the older multipart image[] upload reject this JSON body, so add multipart
              // once a server a user registers needs it.
              ...(editImages.length
                ? { images: editImages.map((image) => ({ image_url: `data:${image.mimeType};base64,${image.data}` })) }
                : {}),
            }),
        ...(negativePrompt ? { negative_prompt: negativePrompt, negativePrompt } : {}),
      }),
      signal: abortSignal,
    },
    getEndpointRemotePolicy(),
  );

  if (!response.ok) {
    const detail = await readProviderErrorBody(response, apiKey);
    if (!viaChat && response.status === 400 && /\buse\s+\/?(?:v\d+\/)?chat\/completions\b/i.test(detail)) {
      throw new CustomImageChatCompletionsRequiredError(response.status, detail);
    }
    throw Object.assign(
      new Error(`Custom image generation failed: ${response.status} ${response.statusText}: ${detail}`),
      {
        status: response.status,
      },
    );
  }

  if (viaChat) return readChatImageResponse(response, abortSignal, getEndpointRemotePolicy());

  const payload = z
    .object({ data: z.array(z.object({ b64_json: z.string().optional() })).optional() })
    .parse(
      JSON.parse(
        (await readBoundedResponse(response, IMAGE_GENERATION_RESPONSE_MAX_BYTES, abortSignal)).toString("utf8"),
      ),
    );

  return {
    imageData: payload.data?.[0]?.b64_json ?? null,
    mimeType: "image/png",
  };
}

export async function generateCustomVideoViaEndpoint(
  params: GenerateCustomVideoEndpointParams,
): Promise<ProviderNativeVideoGenerationResult> {
  const {
    endpoint,
    apiKey,
    prompt,
    aspectRatio,
    durationSeconds,
    fps,
    resolution,
    generateAudio,
    audioPrompt,
    loop,
    abortSignal,
  } = params;

  if (endpoint.api_style === "comfyui") {
    return generateComfyUiVideoViaEndpoint(params);
  }

  const response = await fetchUserRemoteUrl(
    `${endpoint.endpoint_url.replace(/\/+$/, "")}/videos/generations`,
    {
      method: "POST",
      headers: buildCustomHeaders(apiKey),
      body: JSON.stringify({
        model: endpoint.model_name,
        prompt,
        aspect_ratio: aspectRatio,
        duration: durationSeconds,
        // Only include fps when explicitly provided so endpoints that don't accept it are unaffected.
        ...(fps !== undefined ? { fps } : {}),
        resolution,
        generate_audio: generateAudio,
        audio_prompt: audioPrompt,
        loop: loop === true,
      }),
      signal: abortSignal,
    },
    getEndpointRemotePolicy(),
  );

  if (!response.ok) {
    throw Object.assign(new Error(`Custom video generation failed: ${response.status} ${response.statusText}`), {
      status: response.status,
    });
  }

  const payload = (await response.json()) as {
    data?: Array<{ b64_json?: string }>;
  };
  const base64Data = payload.data?.[0]?.b64_json ?? null;

  return {
    videoData: base64Data ? Buffer.from(base64Data, "base64") : null,
    mimeType: "video/mp4",
  };
}
