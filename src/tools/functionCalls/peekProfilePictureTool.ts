import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import {
  findProviderRequestDeniedError,
  notifyProviderToolFailure,
  type ProviderUsageContext,
} from "@/utils/provider/providerUsage";

import { GoogleGenAI } from "@google/genai";
import type { Part } from "@google/genai";
import { escapeMarkdown } from "discord.js";
import { log } from "../../utils/misc/logger";
import type { EnhancedImageContent } from "@/types/tool/enhancedContextTypes";
import { stashEnhancedContextItem } from "@/utils/chat/pendingEnhancedContext";
import { resolveAvatarByIdentity } from "@/utils/discord/avatarResolver";
import { sendToolProgressNotice } from "@/utils/discord/toolProgressNotice";
import { BaseTool, type ToolContext, type ToolResult, type ToolParameterSchema } from "../../types/tool/interfaces";
import { ContextItemTag, type StructuredContextItem } from "../../types/misc/context";
import { ColorCode } from "@/utils/misc/logger";
import { llmModelRepo } from "@/utils/db/repositories";
import { getResolvedCapabilityModelId, resolveCapabilityCredentials } from "@/utils/provider/credentialResolver";
import { callOpenAiCompatibleVision, resolveVisionApiModelName } from "@/utils/provider/visionCaption";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { MEDIA_LIMITS } from "@/utils/security/rateLimiter";
import { safeDownload } from "@/utils/security/safeDownload";
import { reportProviderFailure } from "@/utils/provider/providerErrorMetrics";

const DEFAULT_AVATAR_ANALYSIS_PROMPT =
  "Describe this user's profile picture in detail. Include their appearance, style, and any notable elements visible in the avatar. If a profile banner is also provided, incorporate any useful supporting visual details from it.";

type PreparedProfileImage = {
  kind: "avatar" | "banner";
  label: string;
  base64Data: string;
};

export class PeekProfilePictureTool extends BaseTool {
  name = "peek_profile_picture";
  description = "Analyze an avatar only when asked. Includes the Discord banner when available.";
  category = "utility" as const;
  requiresFollowUp = true;

  parameters: ToolParameterSchema = {
    type: "object",
    properties: {
      target_identity: {
        type: "string",
        description:
          "Use self for the active persona, an exact persona nickname, or a user name in context. Raw IDs also work.",
      },
    },
    required: [],
  };

  isAvailableFor(_provider: string): boolean {
    return true;
  }

  isAvailableForContext(provider: string, context?: ToolContext): boolean {
    if (!this.isAvailableFor(provider)) {
      return false;
    }

    if (!context?.tomoriState) {
      log.warn("PeekProfilePictureTool: No tomoriState in context, defaulting to unavailable");
      return false;
    }

    // A non-vision primary model with a vision_llm set will redirect analysis to
    // the vision model instead of using an enhanced context restart.
    const hasVision = context.tomoriState.llm.sees_images;
    const hasVisionModel = !!context.tomoriState.vision_llm || !!context.tomoriState.config.vision_llm_id;

    if (!hasVision && !hasVisionModel) {
      log.info(
        `PeekProfilePictureTool: Model ${context.tomoriState.llm.llm_codename} does not support vision and no vision model is configured. Tool disabled.`,
      );
      return false;
    }

    if (context?.streamContext?.disableProfilePictureProcessing) {
      log.info("PeekProfilePictureTool: Temporarily disabled during enhanced context restart");
      return false;
    }

    return true;
  }

  async execute(args: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    if (context.streamContext?.disableProfilePictureProcessing) {
      log.info(
        "PeekProfilePictureTool: Execution blocked - Profile picture processing temporarily disabled during enhanced context restart",
      );
      return {
        success: false,
        error: "Profile picture processing is temporarily disabled",
        message: "Profile picture processing is temporarily disabled while analyzing another image.",
        data: {
          status: "temporarily_disabled",
          reason: "Enhanced context restart in progress",
        },
      };
    }

    const validation = this.validateParameters(args);
    if (!validation.isValid) {
      return {
        success: false,
        error: `Invalid parameters: ${validation.errors?.join(", ") || `Missing required parameters: ${validation.missingParams?.join(", ")}`}`,
        message: "The target_identity argument was missing or invalid.",
      };
    }

    const targetIdentity = (
      (args.target_identity as string | undefined) ?? (args.user_id as string | undefined)
    )?.trim();

    if (!targetIdentity) {
      return {
        success: false,
        error: "Missing target identity",
        message: "Please provide target_identity with a user or persona name.",
        data: {
          status: "invalid_target_identity",
          reason: "The target_identity argument was missing or empty.",
        },
      };
    }

    const requestScope: [context?: ProviderUsageContext] = [];
    log.info(`Processing profile picture for identity: ${targetIdentity}`);

    try {
      const avatarData = await resolveAvatarByIdentity(targetIdentity, context, {
        forceStatic: true,
      });

      const preparedImages: PreparedProfileImage[] = [];
      if (avatarData.bannerUrl) {
        preparedImages.push({
          kind: "banner",
          label: "Profile banner",
          base64Data: await this.fetchAndConvertImageToBase64(avatarData.bannerUrl),
        });
      }

      preparedImages.push({
        kind: "avatar",
        label: "Profile picture",
        base64Data: await this.fetchAndConvertImageToBase64(avatarData.avatarUrl),
      });

      log.success(`Profile picture fetched for ${targetIdentity} (Username: ${avatarData.username})`);

      let userDisplayText = avatarData.username;
      if (avatarData.serverNickname) {
        userDisplayText += ` (Nickname: ${avatarData.serverNickname})`;
      }
      const targetTypeLabel =
        avatarData.sourceType === "persona" ? "persona" : avatarData.sourceType === "webhook" ? "webhook" : "user";

      // Non-vision primary models cannot consume injected images, so redirect to vision_llm for a text description.
      if (!context.tomoriState.llm.sees_images && context.tomoriState.vision_llm) {
        return await this.redirectToVisionModel(
          preparedImages,
          targetTypeLabel,
          userDisplayText,
          context,
          requestScope,
        );
      }

      const isBotSelf =
        targetIdentity.toLowerCase() === "self" ||
        (avatarData.sourceType === "user" &&
          context.client.user &&
          avatarData.username.toLowerCase() === context.client.user.username.toLowerCase());
      const hasBanner = preparedImages.some((image) => image.kind === "banner");
      const contextText = isBotSelf
        ? hasBanner
          ? "[System: This message contains profile picture and profile banner content from a previous avatar analysis request you made for yourself]"
          : "[System: This message contains profile picture content from a previous avatar analysis request you made for yourself]"
        : hasBanner
          ? `[System: This message contains profile picture and profile banner content from a previous avatar analysis request you made for ${targetTypeLabel}: ${userDisplayText}]`
          : `[System: This message contains profile picture content from a previous avatar analysis request you made for ${targetTypeLabel}: ${userDisplayText}]`;

      // Special marker 'enhancedContext: true' indicates this should be processed by provider
      const imageContextItem: StructuredContextItem = {
        role: "user",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        parts: [
          {
            type: "text",
            text: contextText,
          },
          ...preparedImages.flatMap((image) => [
            {
              type: "text" as const,
              text: `${image.label}:`,
            },
            {
              type: "image" as const,
              uri: `data:image/png;base64,${image.base64Data}`,
              mimeType: "image/png",
              inlineData: {
                mimeType: "image/png",
                data: image.base64Data,
              },
              isProfilePicture: image.kind === "avatar",
              isProfileBanner: image.kind === "banner",
              enhancedContext: true,
            } as EnhancedImageContent,
          ]),
        ],
      };

      // The base64 payload rides the stash rather than `data` so it is not retained in
      // ToolRegistry's execution history; the tool loop swaps it back in on restart.
      const pendingContextKey = stashEnhancedContextItem(imageContextItem);

      return {
        success: true,
        message: `Profile picture analyzed for ${targetTypeLabel}: ${avatarData.username}. Image processing completed and ready for enhanced context restart.`,
        data: {
          type: "context_restart_with_image",
          pending_context_key: pendingContextKey,
          target_identity: targetIdentity,
          username: avatarData.username,
          avatar_url: avatarData.avatarUrl,
          banner_url: avatarData.bannerUrl ?? null,
          avatar_source: avatarData.sourceType,
          image_processed: true,
          banner_included: hasBanner,
          status: "completed",
          has_pending_context: true,
        },
      };
    } catch (error) {
      const denied = findProviderRequestDeniedError(error, ...requestScope);
      if (denied) return notifyProviderToolFailure(context, denied);

      let errorMessage = "Failed to process the user's profile picture.";
      let errorStatus = "profile_processing_failed";

      if (error instanceof Error) {
        if (
          error.message.includes("No Discord user or webhook found") ||
          error.message.includes("No user found matching")
        ) {
          errorMessage = `No user or persona avatar matching "${targetIdentity}" was found. Please check the name and try again.`;
          errorStatus = "avatar_target_not_found";
        } else if (error.message.includes("Avatar image processing failed")) {
          errorMessage =
            "Failed to download and process the user's avatar image. The image may be corrupted or inaccessible.";
          errorStatus = "image_processing_failed";
        } else if (error.message.includes("Failed to fetch avatar image")) {
          errorMessage = "Could not download the avatar image from Discord's servers. Please try again later.";
          errorStatus = "image_fetch_failed";
        } else if (error.message.includes("Ambiguous avatar target")) {
          errorMessage = error.message;
          errorStatus = "ambiguous_target_identity";
        } else if (error.message.includes("bridge user")) {
          errorMessage = error.message;
          errorStatus = "unsupported_target_identity";
        }
      }

      await reportProviderFailure({
        summary: "Profile picture processing failed",
        errorType: "ProfilePictureProcessingFailed",
        error,
        expected: ["avatar_target_not_found", "ambiguous_target_identity", "unsupported_target_identity"].includes(
          errorStatus,
        ),
        serverId: context.tomoriState.server_id,
        userId: context.internalUserId,
        dimensions: { operation: "profile-picture", reason: errorStatus },
        metadata: { targetIdentity },
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error occurred during profile picture processing",
        message: errorMessage,
        data: {
          status: errorStatus,
          target_identity: targetIdentity,
          reason: error instanceof Error ? error.message : "Unknown error",
        },
      };
    }
  }

  private async redirectToVisionModel(
    images: PreparedProfileImage[],
    targetTypeLabel: string,
    userDisplayText: string,
    context: ToolContext,
    requestScope: [context?: ProviderUsageContext],
  ): Promise<ToolResult> {
    const creds = await resolveCapabilityCredentials(context.tomoriState.server_id, "vision", {
      userId: context.internalUserId ?? null,
    });
    requestScope[0] = creds.usageContext;
    const visionLlmId = getResolvedCapabilityModelId(creds, "vision") ?? context.tomoriState.config.vision_llm_id;
    const visionLlm =
      visionLlmId === context.tomoriState.vision_llm?.llm_id
        ? context.tomoriState.vision_llm
        : visionLlmId
          ? await llmModelRepo.loadById(visionLlmId)
          : null;
    if (!visionLlm) {
      return {
        success: false,
        error: "No vision model configured. Use /model vision to set one.",
      };
    }

    await sendToolProgressNotice(
      context,
      "image_analysis",
      {
        titleKey: "tools.vision.analyzing_title",
        descriptionKey: "tools.vision.analyzing_description",
        descriptionVars: {
          model: escapeMarkdown(visionLlm.llm_codename),
        },
        footerKey: "tools.vision.analyzing_footer",
        color: ColorCode.INFO,
      },
      "PeekProfilePictureTool",
    );

    const apiKey = creds.apiKey;

    const provider = visionLlm.llm_provider.toLowerCase();
    const apiModelName = resolveVisionApiModelName(provider, visionLlm.llm_codename, creds.customEndpoint?.model_name);

    const prompt = `${DEFAULT_AVATAR_ANALYSIS_PROMPT} This is the profile picture of ${targetTypeLabel}: ${userDisplayText}.`;

    log.info(
      `PeekProfilePictureTool: Redirecting avatar analysis to vision model ${provider}/${apiModelName} (primary model is non-vision)`,
    );

    let analysisResult: string;

    if (provider === "google") {
      analysisResult = await this.callGoogleVisionWithBase64(apiKey, apiModelName, images, prompt);
    } else {
      try {
        analysisResult = await withProviderUsageContext(creds.usageContext, () =>
          callOpenAiCompatibleVision({
            creds,
            model: apiModelName,
            images: images.map(({ label, base64Data }) => ({ label, mimeType: "image/png", data: base64Data })),
            prompt,
            signal: context.abortSignal,
            maxTokens: 1024,
          }),
        );
        if (!analysisResult) throw new Error("Empty vision model response");
      } catch (error) {
        const denied = findProviderRequestDeniedError(error, creds.usageContext);
        if (denied) return notifyProviderToolFailure(context, denied);
        const result = createProviderToolFailure(error, {
          locale: context.locale,
          provider,
          credentialScope: creds.source,
        });
        await reportProviderFailure({
          summary: "Profile picture analysis failed",
          errorType: "ProfilePictureAnalysisFailed",
          error,
          expected:
            context.abortSignal?.aborted ||
            ["401", "402", "403", "429", "content_blocked"].includes(result.failure?.code ?? ""),
          serverId: context.tomoriState.server_id,
          userId: context.internalUserId,
          dimensions: {
            operation: "profile-picture",
            provider,
            model: apiModelName,
            code: result.failure?.code ?? "unknown",
          },
          redactValues: [apiKey],
        });
        return result;
      }
    }

    log.success(`PeekProfilePictureTool: Vision model analysis completed for ${targetTypeLabel}: ${userDisplayText}`);

    return {
      success: true,
      message: analysisResult,
      data: {
        type: "vision_model_redirect",
        target_type: targetTypeLabel,
        username: userDisplayText,
        vision_model: visionLlm.llm_codename,
        vision_provider: provider,
      },
    };
  }

  private async callGoogleVisionWithBase64(
    apiKey: string,
    model: string,
    images: PreparedProfileImage[],
    prompt: string,
  ): Promise<string> {
    const genAI = new GoogleGenAI({ apiKey });

    const parts: Part[] = [{ text: prompt }];

    for (const image of images) {
      parts.push({ text: `${image.label}:` });
      parts.push({
        inlineData: {
          data: image.base64Data,
          mimeType: "image/png",
        },
      });
    }

    const result = await genAI.models.generateContent({
      model,
      contents: [{ role: "user", parts }],
    });

    const text = result.text;
    if (!text) {
      throw new Error("Google Vision API returned an empty response.");
    }

    return text;
  }

  private async fetchAndConvertImageToBase64(avatarUrl: string): Promise<string> {
    try {
      // Data URIs (e.g. local preset avatars) are already base64-encoded, so decode directly.
      if (avatarUrl.startsWith("data:")) {
        const markerIndex = avatarUrl.indexOf("base64,");
        if (markerIndex === -1) {
          throw new Error("Avatar image processing failed: unsupported data URI format (no base64 payload)");
        }
        return avatarUrl.slice(markerIndex + "base64,".length).trim();
      }

      const response = await safeDownload(avatarUrl, {
        maxSizeMB: MEDIA_LIMITS.MAX_MEDIA_SIZE_MB,
        timeoutMs: 15_000,
      });

      if (!response.success || !response.buffer) {
        throw new Error(`Failed to fetch avatar image: ${response.details ?? response.error ?? "unknown error"}`);
      }

      const base64String = response.buffer.toString("base64");

      return base64String;
    } catch (error) {
      log.error(`Failed to fetch and convert avatar image: ${avatarUrl}`, error as Error);

      if (error instanceof Error) {
        throw new Error(`Avatar image processing failed: ${error.message}`);
      }
      throw new Error("Unknown error occurred while processing avatar image");
    }
  }
}
