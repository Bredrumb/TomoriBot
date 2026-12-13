import { AttachmentBuilder } from "discord.js";
import { z } from "zod";
import type { ImageRequest } from "@/tools/functionCalls/imageToolSchema";
import type { ImageStyleSnippet } from "@/types/imageStyleSnippet";
import type { GenerationModelSelection } from "@/types/provider/generationModels";
import type { ToolContext, ToolResult } from "@/types/tool/interfaces";
import { storedCredentialUsageContext } from "@/utils/security/apiKeyRetention";
import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { GenerationModelUnavailableError } from "@/utils/provider/generationModels";
import { CredentialUnavailableError } from "@/utils/provider/credentialResolver";
import { imagePromptWithStyleName, prepareGeneratedImage } from "@/utils/image/generatedImageMetadata";
import { log, ColorCode } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import { sendGeneratedImage } from "@/utils/discord/generatedImageMessage";
import { mediaDeliveryFailure } from "@/utils/discord/webhook/toolMediaDelivery";
import { DiscordDeliveryError } from "@/utils/discord/webhook/deliveryOutcome";
import {
  buildImageReferenceNoticeLines,
  buildImageToolNoticeDescription,
  sendToolProgressNotice,
  type ImageReferenceNoticeEntry,
} from "@/utils/discord/toolProgressNotice";
import { decryptApiKey } from "@/utils/security/crypto";
import { releaseImageQuota, reserveImageQuota, type ImageQuotaClaim } from "@/utils/quota/imageQuotaManager";
import { QuotaUnavailableError } from "@/utils/quota/quotaErrors";
import { llmProviderRepo, statRepository } from "@/utils/db/repositories";
import { extractImagesFromMessage } from "@/utils/image/imageExtractor";
import { segmentImage } from "@/utils/image/segmentationService";
import { resolveNaiImageParams } from "@/utils/image/naiImageParams";
import { imageQuotaFailure } from "@/utils/image/imageQuotaFailure";
import { resolveCredentialsWithMediaQuota } from "@/utils/quota/mediaQuotaGate";
import { resolveNaiDiffusionModel } from "@/utils/image/naiDiffusionModels";
import {
  NAI_DEFAULT_NEGATIVE_PROMPT,
  classifyNaiImageError,
  generateNovelAiImage,
  naiReferencesEnabled,
  supportsNaiCjkText,
  supportsNaiPreciseReference,
  supportsNaiInpainting,
  usesNaiStructuredPromptFormat,
  type NaiImageReference,
} from "@/utils/image/naiImageGeneration";
import { reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { classifySendFailure } from "@/utils/discord/stream/sendFailureCache";

const NAI_IMAGE_ENABLE_TAG_RESOLUTION =
  (process.env.NAI_IMAGE_ENABLE_TAG_RESOLUTION || "false").toLowerCase() === "true";

const NAI_IMAGE_BASE_URL = "https://image.novelai.net";

const JAPANESE_CHAR_PATTERN = /[\u3000-\u9FFF\uF900-\uFAFF]/;
const POSITION_TO_COORD = {
  "far-left": 0.1,
  left: 0.3,
  center: 0.5,
  right: 0.7,
  "far-right": 0.9,
  top: 0.1,
  upper: 0.3,
  middle: 0.5,
  lower: 0.7,
  bottom: 0.9,
} as const;

const POSITION_LABEL_KEYS = {
  "far-left": "tools.image.position_far_left",
  left: "tools.image.position_left",
  center: "tools.image.position_center",
  right: "tools.image.position_right",
  "far-right": "tools.image.position_far_right",
  top: "tools.image.position_top",
  upper: "tools.image.position_upper",
  middle: "tools.image.position_middle",
  lower: "tools.image.position_lower",
  bottom: "tools.image.position_bottom",
} as const satisfies Record<keyof typeof POSITION_TO_COORD, string>;

function buildCharacterNoticeLines(locale: string, characters: NonNullable<ImageRequest["characters"]>): string[] {
  return characters.map(({ tags, x, y }, index) => {
    const variables = { index: (index + 1).toString(), prompt: `\`${tags}\`` };
    return characters.length > 1
      ? localizer(locale, "tools.image.notice_character_prompt_positioned_line", {
          ...variables,
          x: localizer(locale, POSITION_LABEL_KEYS[x]),
          y: localizer(locale, POSITION_LABEL_KEYS[y]),
        })
      : localizer(locale, "tools.image.notice_character_prompt_line", variables);
  });
}

const suggestedTagsSchema = z.object({
  tags: z.array(z.object({ tag: z.string().trim().min(1), confidence: z.number() })),
});

async function suggestTag(tag: string, model: string, apiKey: string): Promise<string> {
  try {
    const lang = JAPANESE_CHAR_PATTERN.test(tag) ? "jp" : "en";

    const response = await fetch(`${NAI_IMAGE_BASE_URL}/ai/generate-image/suggest-tags`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        prompt: tag,
        lang,
      }),
    });

    if (!response.ok) {
      log.warn(`NAI suggest-tags failed with HTTP ${response.status}`);
      return tag;
    }

    const data = suggestedTagsSchema.parse(await response.json());

    if (data.tags.length > 0) {
      const bestMatch = data.tags.reduce((best, current) => (current.confidence > best.confidence ? current : best));
      return bestMatch.tag;
    }

    return tag;
  } catch (error) {
    log.warn("NAI suggest-tags failed", error, undefined, { redactValues: [apiKey] });
    return tag;
  }
}

async function normalizeTags(tags: string[], model: string, apiKey: string): Promise<string[]> {
  return Promise.all(tags.map((tag) => suggestTag(tag, model, apiKey)));
}

async function resolveGoogleApiKey(context: ToolContext) {
  const savedGoogleConfig = await llmProviderRepo.loadSavedProviderConfig(context.tomoriState.server_id, "google");
  if (savedGoogleConfig?.api_key) {
    const apiKey = await decryptApiKey(savedGoogleConfig.api_key, savedGoogleConfig.key_version || 1);
    return { apiKey, usageContext: await storedCredentialUsageContext(savedGoogleConfig.api_key, apiKey) };
  }

  return null;
}

export async function executeNaiImage(
  args: ImageRequest,
  context: ToolContext,
  references: readonly (NaiImageReference & ImageReferenceNoticeEntry)[],
  selected: GenerationModelSelection,
  style?: ImageStyleSnippet,
): Promise<ToolResult> {
  const startedAtMs = Date.now();
  const userDiscId = context.userId || context.message?.author.id;
  if (!userDiscId)
    return { success: false, error: localizer(context.locale, "tools.generate_image_nai.model_not_configured") };
  const { prompt, aspect_ratio = "2:3", characters = [], artist: artistRaw, location: locationRaw, edit } = args;
  const [width, height] = aspect_ratio.split(":").map(Number);
  const orientation = width === height ? "square" : width > height ? "landscape" : "portrait";
  const messageId = edit?.media_id;
  const editTarget = edit?.target;
  const isInpaintMode = Boolean(edit);
  if (
    edit &&
    (edit.mode !== "inpaint" || !editTarget || characters.length || references.length || selected.source !== "server")
  ) {
    return { success: false, error: localizer(context.locale, "tools.generate_image_nai.invalid_edit") };
  }
  const { server_id: serverId, config } = context.tomoriState;
  let quotaCheck: ImageQuotaClaim = { allowed: true, reservation: null };
  let providerRequested = false;
  let quotaSpent = false;
  let failureProvider = "novelai";
  const redactValues: string[] = [];
  try {
    const { credentials: creds, quotaCheck: claim } = await resolveCredentialsWithMediaQuota(
      serverId,
      "image-nai",
      context.internalUserId ?? null,
      reserveImageQuota,
      userDiscId,
      quotaCheck,
      undefined,
      selected,
    );
    quotaCheck = claim;
    if (!quotaCheck.allowed) return imageQuotaFailure(context.locale, quotaCheck);
    if (creds.modelId !== selected.modelId || creds.provider !== "novelai" || creds.source !== selected.source) {
      throw new GenerationModelUnavailableError();
    }
    redactValues.push(creds.apiKey);
    const resolvedModel = await resolveNaiDiffusionModel({ ...config, nai_diffusion_model_id: creds.modelId });
    if (resolvedModel?.diffusionModelId !== selected.modelId) throw new GenerationModelUnavailableError();
    const baseModelCodename = resolvedModel.codename;
    if (isInpaintMode && !supportsNaiInpainting(baseModelCodename)) {
      return { success: false, error: localizer(context.locale, "tools.generate_image_nai.invalid_edit") };
    }
    if (characters.length && !usesNaiStructuredPromptFormat(baseModelCodename)) {
      return { success: false, error: localizer(context.locale, "tools.generate_image_nai.characters_require_v4") };
    }
    if (
      references.length &&
      (!naiReferencesEnabled || references.some(({ role }) => !supportsNaiPreciseReference(baseModelCodename, role)))
    ) {
      return { success: false, error: localizer(context.locale, "tools.generate_image_nai.unsupported_reference") };
    }
    const google = isInpaintMode ? await resolveGoogleApiKey(context) : null;
    if (isInpaintMode && !google) {
      return { success: false, error: localizer(context.locale, "tools.generate_image_nai.no_google_api_key") };
    }

    const generationSource = {
      provider: "novelai",
      model: isInpaintMode ? `${baseModelCodename}-inpainting` : baseModelCodename,
    };
    const apiKey = creds.apiKey;

    const baseNoticeDescription = isInpaintMode
      ? localizer(context.locale, "tools.image.editing_description", { edit_target: editTarget ?? "" })
      : localizer(
          context.locale,
          references.length
            ? "tools.image.generating_with_references_description"
            : "tools.image.generating_description",
        );
    const noticeReferences: readonly ImageReferenceNoticeEntry[] = messageId
      ? [{ role: "edit_source", messageId, imageIndex: edit?.index ?? 1 }]
      : references;
    const extraNoticeLines = [
      ...buildImageReferenceNoticeLines(context, noticeReferences),
      "",
      ...buildCharacterNoticeLines(context.locale, characters),
      "",
      localizer(context.locale, "tools.image.notice_image_tags_tip_line"),
    ];
    const displayPrompt = style ? imagePromptWithStyleName(context.locale, prompt, style.name) : prompt;
    await sendToolProgressNotice(
      context,
      isInpaintMode ? "image_editing" : "image_generation",
      {
        titleKey: isInpaintMode ? "tools.image.editing_title" : "tools.image.generating_title",
        description: buildImageToolNoticeDescription(
          context.locale,
          baseNoticeDescription,
          baseModelCodename,
          displayPrompt,
          localizer(context.locale, "tools.image.generating_footer"),
          extraNoticeLines,
        ),
        color: ColorCode.INFO,
      },
      "GenerateImageTool",
    );

    const styleTags = config.image_default_positive_tags ?? [];
    const configuredNegativeTags = config.image_default_negative_tags ?? [];
    const effectiveNegativePrompt = [
      configuredNegativeTags.length ? configuredNegativeTags.join(", ") : NAI_DEFAULT_NEGATIVE_PROMPT,
      args.negative_prompt,
    ]
      .filter(Boolean)
      .join(", ");

    const textBlockIndex = prompt.indexOf("Text:");
    const scenePrompt = textBlockIndex === -1 ? prompt : prompt.slice(0, textBlockIndex);
    const manualTextBlock = textBlockIndex === -1 ? null : prompt.slice(textBlockIndex + "Text:".length).trim();
    const modelTags = scenePrompt
      .split(/[,\u3001]/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const resolvedModelTags = NAI_IMAGE_ENABLE_TAG_RESOLUTION
      ? await withProviderUsageContext(creds.usageContext, () => normalizeTags(modelTags, baseModelCodename, apiKey))
      : modelTags;

    const prefixTags = (prefix: string, input?: string) =>
      (input ?? "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean)
        .map((tag) => `${prefix}:${tag}`);
    const normalizedTags = [
      ...prefixTags("artist", artistRaw),
      ...prefixTags("location", locationRaw),
      ...styleTags,
      ...(style ? [style.prompt] : []),
      ...resolvedModelTags,
    ];

    const spokenEntries: { index: number; text: string }[] = [];
    for (const [index, character] of characters.entries()) {
      if (character.spoken_text) spokenEntries.push({ index, text: character.spoken_text });
    }

    if (spokenEntries.length > 0 || manualTextBlock !== null) {
      normalizedTags.push("text");
      const requestedText = [manualTextBlock ?? "", ...spokenEntries.map(({ text }) => text)].join(" ");
      const containsCjkText = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(requestedText);
      if (!supportsNaiCjkText(baseModelCodename) || !containsCjkText) {
        normalizedTags.push("english text");
      }
    }

    let normalizedPrompt = normalizedTags.join(", ");

    if (spokenEntries.length > 0) {
      const ordinals = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
      const attributions = spokenEntries.map(({ index, text }) => {
        const label = characters.length === 1 ? "The character" : `The ${ordinals[index] ?? `#${index + 1}`} character`;
        return `${label} is saying "${text}"`;
      });
      normalizedPrompt += `. ${attributions.join(", and ")}.`;
    }

    const renderedText = [manualTextBlock, ...spokenEntries.map(({ text }) => text)].filter(
      (text): text is string => text !== null && text.length > 0,
    );
    // NovelAI expects rendered dialogue in a trailing Text: block.
    if (renderedText.length > 0) {
      normalizedPrompt += ` Text: ${renderedText.join("\n\n")}`;
    }

    let inpaint: Parameters<typeof generateNovelAiImage>[0]["inpaint"];
    if (edit && messageId && editTarget && google) {
      const [sourceImage] = await extractImagesFromMessage(messageId, context, edit.index ?? 1);
      context.abortSignal?.throwIfAborted();
      failureProvider = "google";
      redactValues.push(google.apiKey);
      const segResult = await withProviderUsageContext(google.usageContext, () =>
        segmentImage(sourceImage.data, editTarget, google.apiKey, context.abortSignal),
      );
      failureProvider = "novelai";
      context.abortSignal?.throwIfAborted();
      if ((segResult.debugMaskBuffer || segResult.debugOverlayBuffer) && context.userId) {
        try {
          const debugUser = await context.client.users.fetch(context.userId);
          const debugFiles: AttachmentBuilder[] = [];
          const ts = Date.now();

          if (segResult.debugOverlayBuffer) {
            debugFiles.push(
              new AttachmentBuilder(segResult.debugOverlayBuffer, {
                name: `inpaint_bbox_debug_${ts}.png`,
              }),
            );
          }

          if (segResult.debugMaskBuffer) {
            debugFiles.push(
              new AttachmentBuilder(segResult.debugMaskBuffer, {
                name: `inpaint_mask_debug_${ts}.png`,
              }),
            );
          }

          await debugUser.send({
            content: localizer(context.locale, "tools.generate_image_nai.debug_mask", {
              target: editTarget,
              count: String(segResult.segmentCount),
            }),
            files: debugFiles,
          });
          log.info("[NAI] Sent debug segmentation images to user via DM");
        } catch (dmErr) {
          log.warn("[NAI] Failed to send debug DM (user may have DMs disabled)", dmErr as Error);
        }
      }

      inpaint = {
        image: segResult.sourceBase64,
        mask: segResult.maskBase64,
        width: segResult.imageWidth,
        height: segResult.imageHeight,
      };
    }

    context.abortSignal?.throwIfAborted();
    providerRequested = true;
    const imageBuffer = await withProviderUsageContext(creds.usageContext, () =>
      generateNovelAiImage({
        apiKey,
        model: baseModelCodename,
        prompt: normalizedPrompt,
        negativePrompt: effectiveNegativePrompt,
        orientation,
        imageParams: resolveNaiImageParams(config),
        references,
        characters: characters.map(({ tags, x, y }) => ({
          center: { x: POSITION_TO_COORD[x], y: POSITION_TO_COORD[y] },
          prompt: tags,
        })),
        inpaint,
        abortSignal: context.abortSignal,
      }),
    );
    quotaSpent = true;
    context.abortSignal?.throwIfAborted();
    const filePrefix = isInpaintMode ? "nai_inpainted" : "nai_generated";
    const recordedPrompt = style ? displayPrompt : normalizedPrompt;
    const preparedImage = await prepareGeneratedImage(
      imageBuffer,
      recordedPrompt,
      context.locale,
      effectiveNegativePrompt,
    );
    const attachmentFilename = `${args.nsfw === true ? "SPOILER_" : ""}${filePrefix}_${Date.now()}.${preparedImage.extension}`;
    const attachment = new AttachmentBuilder(preparedImage.buffer, {
      name: attachmentFilename,
    });

    const sentMessage = await sendGeneratedImage(
      context,
      attachment,
      attachmentFilename,
      Date.now() - startedAtMs,
      generationSource,
      recordedPrompt,
      references.flatMap(({ identityName }) => (identityName ? [identityName] : [])),
      preparedImage.promptAttachment,
    );

    if (context.internalUserId) {
      statRepository.recordStat({
        serverId: context.tomoriState.server_id,
        userId: context.internalUserId,
        lineageId: context.tomoriState.persona_lineage_id ?? 0,
        metric: "image_generated",
        metricKey: baseModelCodename,
      });
    }

    let successMessage = localizer(context.locale, "tools.generate_image_nai.sent", { id: sentMessage.id });
    if (quotaCheck.userRemaining !== undefined) {
      const remainingText = localizer(context.locale, "tools.generate_image.quota_remaining", {
        remaining: quotaCheck.userRemaining.toString(),
      });
      successMessage += ` ${remainingText}`;
    }

    return {
      success: true,
      message: successMessage,
      data: generationSource,
      endTurn: context.streamContext?.endTurnAfterTools?.includes("generate_image") ?? false,
    };
  } catch (error) {
    if (error instanceof QuotaUnavailableError) {
      return { success: false, error: localizer(context.locale, "tools.generate_image.quota_unavailable") };
    }
    if (error instanceof GenerationModelUnavailableError || error instanceof CredentialUnavailableError) {
      return { success: false, error: localizer(context.locale, "tools.generate_image_nai.model_not_configured") };
    }
    if (error instanceof DiscordDeliveryError) return mediaDeliveryFailure(context, error.outcome);
    const cancelled = context.abortSignal?.aborted;
    if (cancelled && providerRequested) quotaSpent = true;
    const errorKind = classifyNaiImageError(error);
    await reportProviderFailure({
      summary: isInpaintMode ? "NovelAI inpainting failed" : "NovelAI image generation failed",
      errorType: "NaiImageGenerationFailed",
      error,
      expected: cancelled || errorKind !== "other" || classifySendFailure(error) !== null,
      serverId,
      userId: context.internalUserId ?? null,
      dimensions: {
        operation: isInpaintMode ? "image-inpaint" : "image-generation",
        provider: failureProvider,
        errorKind,
      },
      redactValues,
    });
    return createProviderToolFailure(error, {
      locale: context.locale,
      provider: failureProvider,
      credentialScope: failureProvider === "google" ? "server" : selected.source,
      kind: cancelled
        ? "cancelled"
        : errorKind === "auth"
          ? "authentication"
          : errorKind === "other"
            ? undefined
            : errorKind,
    });
  } finally {
    if (quotaCheck.reservation && !quotaSpent) await releaseImageQuota(serverId, userDiscId, quotaCheck.reservation);
  }
}
