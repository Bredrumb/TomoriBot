import type { NaiImageReference } from "@/utils/image/naiImageGeneration";
import type { ImageStyleSnippet } from "@/types/imageStyleSnippet";
import { buildStyledImagePrompt, resolveImageStyleSnippet } from "@/utils/image/imageStyle";
import { imageQuotaFailure } from "@/utils/image/imageQuotaFailure";
import {
  imageReferenceLimit,
  imageRequest,
  type ImageRequest,
  buildGenerateImageToolVariant,
  imageModelAliases,
  unsupportedImageRequest,
  standardImagePrompt,
} from "@/tools/functionCalls/imageToolSchema";
import { executeNaiImage } from "@/utils/image/executeNaiImage";
import { GenerationModelUnavailableError } from "@/utils/provider/generationModels";
import {
  getProviderContentRejectionCode,
  providerContentRejectionSchema,
} from "@/utils/provider/providerErrorClassification";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import {
  findProviderRequestDeniedError,
  notifyProviderToolFailure,
  reportProviderUsage,
  type ProviderUsageContext,
} from "@/utils/provider/providerUsage";
import { redactProviderDetail, reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import type { RestrictedDetailModal } from "@/types/discord/embed";
import { buildRestrictedErrorDetail } from "@/utils/discord/stream/errorUi";
import { classifySendFailure } from "@/utils/discord/stream/sendFailureCache";

import { AttachmentBuilder, type Channel } from "discord.js";
import { canMirrorToThoughtLog } from "@/utils/discord/thoughtLogAudience";
import { GoogleGenAI } from "@google/genai";
import sharp from "sharp";
import { log, ColorCode } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import { resolveAvatarByIdentity, type ResolvedAvatarData } from "@/utils/discord/avatarResolver";
import { sendGeneratedImage, type GeneratedToolImage } from "@/utils/discord/generatedImageMessage";
import { imagePromptWithStyleName, prepareGeneratedImage } from "@/utils/image/generatedImageMetadata";
import type { GeneratedMediaSource } from "@/utils/discord/generatedMediaMetadata";
import { mediaDeliveryFailure } from "@/utils/discord/webhook/toolMediaDelivery";
import { DiscordDeliveryError } from "@/utils/discord/webhook/deliveryOutcome";
import {
  buildImageReferenceNoticeLines,
  buildImageToolNoticeDescription,
  sendToolProgressNotice,
} from "@/utils/discord/toolProgressNotice";
import {
  BaseTool,
  type Tool,
  type ToolAssemblyContext,
  type ToolContext,
  type ToolParameterSchema,
  type ToolResult,
} from "@/types/tool/interfaces";

import {
  resolveCustomEndpointImageCapabilities,
  resolveImageToolModels,
  type ImageToolModel,
} from "@/tools/functionCalls/generateImageToolCapabilities";
import { releaseImageQuota, reserveImageQuota, type ImageQuotaClaim } from "@/utils/quota/imageQuotaManager";
import { QuotaUnavailableError } from "@/utils/quota/quotaErrors";
import type { QuotaReservation } from "@/utils/db/repositories/QuotaRepository";
import { configRepository } from "@/utils/db/repositories";
import { resolveProviderFeatureImplementation } from "@/utils/provider/providerInfoRegistry";
import { resolveNativeImageGenerationCapability } from "@/utils/provider/providerCapabilityResolver";
import { generateCustomImageViaEndpoint } from "@/providers/custom/customEndpointDispatcher";
import { CustomImageChatCompletionsRequiredError } from "@/utils/provider/customImageEndpointSupport";
import { generateOpenRouterImage } from "@/providers/openrouter/openrouterImageGeneration";
import { buildGeminiImageConfig, buildGeminiImagePromptParts } from "@/providers/utils/geminiImageParts";
import { ZAI_CODING_IMAGES_GENERATIONS_URL, ZAI_GENERAL_IMAGES_GENERATIONS_URL } from "@/providers/zai/zaiShared";
import { resolveCredentialsWithMediaQuota } from "@/utils/quota/mediaQuotaGate";
import { formatCustomModelDisplay } from "@/utils/provider/customProviderUtils";
import { MEDIA_LIMITS } from "@/utils/security/rateLimiter";
import { safeDownload } from "@/utils/security/safeDownload";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import type { ProviderNativeImageGenerationResult } from "@/types/provider/featureInterfaces";
import { normalizeNaiReferenceImage, optimizeImageBuffer } from "@/utils/image/imageProcessor";
import { extractImagesFromMessage } from "@/utils/image/imageExtractor";
import { beginTextModelHandoffBeforeComfyUi } from "@/utils/provider/textModelComfyUiHandoff";
import { PrivacyLevel, type TomoriState, type UserRow } from "@/types/db/schema";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { getCachedUserRow } from "@/utils/cache/userCache";
import { loadCharRefAsBase64 } from "@/utils/storage/charrefStorage";
import { loadStoredPersonaAvatarBuffer } from "@/utils/storage/avatarStorage";

const IMAGE_REFERENCE_MAX_TOTAL_BYTES = Number.parseInt(process.env.IMAGE_REFERENCE_MAX_TOTAL_BYTES ?? "6291456", 10);
const IMAGE_REFERENCE_TINY_MAX_BYTES = 950_000;
const IMAGE_REFERENCE_MAX_SINGLE_BYTES = Number.parseInt(process.env.IMAGE_REFERENCE_MAX_SINGLE_BYTES ?? "2097152", 10);

type ReferenceRequest = Omit<NonNullable<ImageRequest["references"]>[number], "role"> & {
  role?: NaiImageReference["role"];
};

interface GestureImageBuilder {
  build: (model: ImageToolModel, loadedTargets?: readonly string[]) => Omit<ImageRequest, "model">;
}

function imageReferences(request: ImageRequest, novelAi: boolean): ReferenceRequest[] {
  if (request.edit) return [{ target: request.edit.media_id, index: request.edit.index }];
  const distinct = new Map<string, ReferenceRequest>();
  for (const ref of request.references ?? []) {
    const role = ref.role ?? (novelAi ? "character" : undefined);
    const combine = role === "character" || role === "style";
    const key = JSON.stringify([
      ref.target.toLowerCase(),
      ref.source ?? "auto",
      ref.index ?? 1,
      combine ? "identity" : role,
    ]);
    const existing = distinct.get(key);
    if (!existing) distinct.set(key, { ...ref, role });
    else if (combine && existing.role !== role) existing.role = "character_style";
  }
  return [...distinct.values()];
}

// NovelAI merges every character reference into one subject instead of assigning each to a character prompt.
function referencesSeveralNaiIdentities(references: readonly ReferenceRequest[]): boolean {
  const targets = new Set(
    references.flatMap(({ target, role }) =>
      role === "character" || role === "character_style" ? [target.toLowerCase()] : [],
    ),
  );
  return targets.size > 1;
}

type ImageReference = {
  mimeType: string;
  data: string;
  messageId?: string;
  imageIndex?: number;
  identityName?: string;
  usedCharacterReference?: boolean;
  role?: NaiImageReference["role"];
};

type IdentityCharacterReferenceDependencies = {
  loadPersonas: (guildId: string) => Promise<Array<Pick<TomoriState, "persona_id" | "char_ref_url">>>;
  loadUser: (userDiscId: string) => Promise<Pick<UserRow, "char_ref_url" | "privacy_level"> | null>;
  loadReference: typeof loadCharRefAsBase64;
};

const DEFAULT_IDENTITY_CHARACTER_REFERENCE_DEPENDENCIES: IdentityCharacterReferenceDependencies = {
  loadPersonas: getCachedAllPersonas,
  loadUser: getCachedUserRow,
  loadReference: loadCharRefAsBase64,
};

// Full-privacy users return null so their uploaded reference never enters another user's generation, falling back to
// their public avatar instead.
export async function loadIdentityCharacterReference(
  avatar: ResolvedAvatarData,
  guildId: string | null | undefined,
  dependencies: IdentityCharacterReferenceDependencies = DEFAULT_IDENTITY_CHARACTER_REFERENCE_DEPENDENCIES,
): Promise<string | null> {
  if (avatar.personaId !== undefined) {
    if (!guildId) return null;
    const persona = (await dependencies.loadPersonas(guildId)).find((entry) => entry.persona_id === avatar.personaId);
    return persona?.char_ref_url
      ? await dependencies.loadReference(persona.char_ref_url, "personas", avatar.personaId)
      : null;
  }

  if (avatar.userDiscId !== undefined) {
    const user = await dependencies.loadUser(avatar.userDiscId);
    if (!user?.char_ref_url || user.privacy_level === PrivacyLevel.FULL) return null;
    return await dependencies.loadReference(user.char_ref_url, "users", avatar.userDiscId);
  }

  return null;
}

export class GenerateImageTool extends BaseTool {
  name = "generate_image";
  description = "Choose an image model, generate or edit an image and send it to Discord.";
  category = "utility" as const;
  requiresFeatureFlag = "image_gen";
  requiresFollowUp = true;

  parameters: ToolParameterSchema = {
    type: "object",
    properties: { model: { type: "string" }, prompt: { type: "string" } },
    required: ["model", "prompt"],
  };

  isAvailableFor(_provider: string): boolean {
    return true;
  }

  async assembleForContext({ state }: ToolAssemblyContext): Promise<Tool | null> {
    const models = await resolveImageToolModels(
      Number(state.server_id),
      state.imageToolState?.userId ?? null,
      state.imageToolState?.selection,
      state.imageToolState?.hasImages,
    );
    if (!models.length) return null;
    const styles = await configRepository.loadImageStyleSnippets(Number(state.server_id));
    return buildGenerateImageToolVariant(this, models, styles);
  }

  protected isEnabled(context: ToolContext): boolean {
    return context.tomoriState.config.imagegen_enabled;
  }

  private resolveOutpaintDirection(prompt: string): string | null {
    const normalizedPrompt = prompt.toLowerCase();
    const explicitlyZoomOut =
      /\b(?:zoom out|pull back|wider shot|wide shot|wide[-\s]?angle(?: shot)?|wide framing|wider view|wide view|more distant shot)\b/.test(
        normalizedPrompt,
      );
    const explicitlyAllDirections = /\b(?:all directions|all sides|every side|around the whole image)\b/.test(
      normalizedPrompt,
    );
    if (explicitlyZoomOut || explicitlyAllDirections) {
      return "all";
    }

    if (
      /\b(?:legs?|feet|foot|shoes?|boots?|knees?|calves|thighs?|lower body|lower half|full[-\s]?body|full outfit|whole outfit|entire outfit|entire silhouette|floor|ground|below|underneath)\b/.test(
        normalizedPrompt,
      )
    ) {
      return "down";
    }
    if (/\b(?:sky|clouds?|ceiling|headroom|top of (?:the )?head|above)\b/.test(normalizedPrompt)) {
      return "up";
    }
    return null;
  }

  private formatOutpaintDirection(direction: string | null): string {
    const normalized = direction?.trim().toLowerCase() || "down";
    if (normalized === "all") {
      return "all directions";
    }
    return normalized.replaceAll("_", " ");
  }

  private formatNoticeValue(value: string, maxLength = 120): string {
    const cleaned = value.replaceAll("`", "'").replace(/\s+/g, " ").trim();
    return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 3).trimEnd()}...` : cleaned;
  }

  private buildEffectiveNegativePrompt(tags: readonly string[] | null | undefined): string | undefined {
    const cleanedTags = tags?.map((tag) => tag.trim()).filter((tag) => tag.length > 0) ?? [];
    return cleanedTags.length > 0 ? cleanedTags.join(", ") : undefined;
  }

  private async resolveReferences(
    refs: ReferenceRequest[],
    context: ToolContext,
    mode: "standard" | "edit" | "novelai",
    gesture?: { limit: number; targets: string[] },
  ): Promise<ImageReference[] | ToolResult> {
    const images: ImageReference[] = [];
    let remaining = IMAGE_REFERENCE_MAX_TOTAL_BYTES;
    for (const [i, ref] of refs.entries()) {
      context.abortSignal?.throwIfAborted();
      if (gesture && images.length >= gesture.limit) break;
      try {
        const image =
          gesture && ref.source !== "sheet"
            ? await this.resolveGestureAvatar(ref, context)
            : await this.resolveReference(ref, context, mode === "edit");
        if (!image) continue;
        const slots = Math.min(refs.length - i, (gesture?.limit ?? Infinity) - images.length);
        const maxBytes = Math.min(IMAGE_REFERENCE_MAX_SINGLE_BYTES, Math.floor(remaining / slots));
        const raw = Buffer.from(image.data, "base64");
        if (mode === "novelai") {
          const png = await normalizeNaiReferenceImage(raw);
          const normalized =
            png.length <= maxBytes ? png : await sharp(png).png({ palette: true, effort: 2 }).toBuffer();
          image.mimeType = "image/png";
          image.data = normalized.toString("base64");
        } else {
          const optimized = await optimizeImageBuffer(raw, image.mimeType);
          const resized =
            Buffer.byteLength(optimized.data, "base64") > maxBytes
              ? await this.buildReferenceImageWithinByteLimit(optimized, maxBytes)
              : optimized;
          image.mimeType = resized.mimeType;
          image.data = resized.data;
        }
        const bytes = Buffer.byteLength(image.data, "base64");
        if (bytes > Math.min(remaining, IMAGE_REFERENCE_MAX_SINGLE_BYTES)) {
          if (gesture) continue;
          return { success: false, error: localizer(context.locale, "tools.generate_image.references_too_large") };
        }
        remaining -= bytes;
        images.push(image);
        gesture?.targets.push(ref.target);
      } catch {
        context.abortSignal?.throwIfAborted();
        if (gesture) continue;
        return { success: false, error: localizer(context.locale, "tools.generate_image.invalid_reference") };
      }
    }
    return images;
  }

  private async resolveGestureAvatar(ref: ReferenceRequest, context: ToolContext): Promise<ImageReference | null> {
    if (!("guild" in context.channel) || context.channel.guild.id !== context.guildId) return null;
    const options = { size: 1024, extension: "png", forceStatic: true } as const;
    if (ref.target.startsWith("persona:")) {
      const persona = (await getCachedAllPersonas(context.guildId)).find(
        (p) => `persona:${p.persona_id}` === ref.target,
      );
      if (!persona?.persona_id) return null;
      const sheet =
        ref.source === "auto" && persona.char_ref_url
          ? await loadCharRefAsBase64(persona.char_ref_url, "personas", persona.persona_id).catch(() => null)
          : null;
      const avatar = persona.is_alter
        ? persona.webhook_avatar_url
        : (context.channel.guild.members.me?.avatarURL(options) ?? context.client.user?.avatarURL(options));
      const data = sheet ?? (avatar && (await loadStoredPersonaAvatarBuffer(avatar))?.toString("base64"));
      if (!data) return null;
      return { data, mimeType: "image/png", identityName: persona.persona_nickname, usedCharacterReference: !!sheet };
    }
    if (ref.source === "auto") {
      const user = await getCachedUserRow(ref.target);
      if (!user || user.privacy_level === PrivacyLevel.FULL) return null;
      if (user.char_ref_url) {
        const sheet = await loadCharRefAsBase64(user.char_ref_url, "users", ref.target).catch(() => null);
        if (sheet)
          return {
            data: sheet,
            mimeType: "image/png",
            identityName: user.user_nickname ?? undefined,
            usedCharacterReference: true,
          };
      }
    }
    const member = await context.channel.guild.members.fetch(ref.target);
    const url = member.avatarURL(options) ?? member.user.avatarURL(options);
    if (!url) return null;
    return {
      data: await this.fetchAndConvertImageToBase64(url, context.abortSignal),
      mimeType: "image/png",
      identityName: member.user.username,
      usedCharacterReference: false,
    };
  }

  private async resolveReference(
    ref: ReferenceRequest,
    context: ToolContext,
    editing: boolean,
  ): Promise<ImageReference> {
    const { target, role } = ref;
    if (MessageIdMap.isOpaqueKey(target)) {
      const messageId = (context.messageIdMap ?? context.streamContext?.messageIdMap)?.resolve(target);
      if (!messageId || ref.source) throw new Error("Invalid media reference");
      const [image] = await extractImagesFromMessage(messageId, context, ref.index ?? 1);
      return { ...image, role, messageId, imageIndex: ref.index ?? 1 };
    }
    if (ref.index || editing) throw new Error("Expected a media ID");
    const avatar = await resolveAvatarByIdentity(target, context, { forceStatic: true });
    const sheet =
      ref.source === "avatar"
        ? null
        : await loadIdentityCharacterReference(avatar, context.guildId).catch((error) => {
            log.warn("Failed to load character sheet", error);
            return null;
          });
    if (!sheet && ref.source === "sheet") throw new Error("Character sheet unavailable");
    return {
      mimeType: "image/png",
      data: sheet ?? (await this.fetchAndConvertImageToBase64(avatar.avatarUrl, context.abortSignal)),
      identityName: avatar.username,
      usedCharacterReference: !!sheet,
      role,
    };
  }

  private async sendDiagnosticImagesToThoughtLog(
    context: ToolContext,
    diagnostics: ProviderNativeImageGenerationResult["diagnosticImages"],
    prompt: string,
  ): Promise<void> {
    if (!diagnostics?.length) {
      return;
    }

    const thoughtLogChannelId = context.tomoriState.config.thought_log_channel_disc_id;
    if (!thoughtLogChannelId) {
      return;
    }

    const thoughtLogChannel = await context.client.channels.fetch(thoughtLogChannelId).catch(() => null);
    if (
      !thoughtLogChannel ||
      !("send" in thoughtLogChannel) ||
      typeof thoughtLogChannel.send !== "function" ||
      ("isDMBased" in thoughtLogChannel &&
        typeof thoughtLogChannel.isDMBased === "function" &&
        thoughtLogChannel.isDMBased())
    ) {
      log.warn(`GenerateImageTool: Thought log channel ${thoughtLogChannelId} is missing. Skipping diagnostic image.`);
      return;
    }
    if (
      !canMirrorToThoughtLog(
        context.channel as Channel,
        thoughtLogChannel,
        context.tomoriState.config.private_channel_ids ?? [],
      )
    ) {
      return;
    }

    const promptPreview = prompt.length > 700 ? `${prompt.slice(0, 697).trimEnd()}...` : prompt;
    const sourceLine = context.message?.url ?? context.channel.toString();
    for (const [index, diagnostic] of diagnostics.entries()) {
      const extension = diagnostic.mimeType === "image/jpeg" ? "jpg" : "png";
      const attachment = new AttachmentBuilder(Buffer.from(diagnostic.imageData, "base64"), {
        name: diagnostic.filename ?? `inpaint_mask_${index + 1}.${extension}`,
      });
      await thoughtLogChannel.send({
        content: [
          `**Image generation diagnostic:** ${diagnostic.label}`,
          ...(diagnostic.details ? [`**Settings**\n${diagnostic.details}`] : []),
          `Source: ${sourceLine}`,
          `Prompt: ${promptPreview}`,
        ].join("\n"),
        files: [attachment],
      });
    }
  }

  async execute(args: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const parsed = imageRequest.safeParse(args);
    if (!parsed.success)
      return {
        success: false,
        error: localizer(context.locale, "tools.generate_image.invalid", {
          details: parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join(", "),
        }),
      };
    const startedAtMs = Date.now();
    const image = await this.generate(parsed.data, context);
    if (!("buffer" in image)) return image;
    if (context.abortSignal?.aborted) return { success: false, error: "Image generation was cancelled." };
    try {
      const sentMessage = await sendGeneratedImage(context, image, Date.now() - startedAtMs);
      let message =
        image.source.provider === "novelai"
          ? localizer(context.locale, "tools.generate_image_nai.sent", { id: sentMessage.id })
          : `Successfully generated and sent image to Discord (message ID: ${sentMessage.id}). The image has been created based on your prompt${
              parsed.data.references || parsed.data.edit ? " and the reference image(s)" : ""
            }.`;
      if (image.userRemaining !== undefined) {
        message += ` ${localizer(context.locale, "tools.generate_image.quota_remaining", {
          remaining: image.userRemaining.toString(),
        })}`;
      }
      return {
        success: true,
        message,
        data: image.source,
        endTurn: context.streamContext?.endTurnAfterTools?.includes(this.name) ?? false,
      };
    } catch (error) {
      if (error instanceof DiscordDeliveryError) return mediaDeliveryFailure(context, error.outcome);
      throw error;
    }
  }

  async generate(
    input: ImageRequest | GestureImageBuilder,
    context: ToolContext,
    onProviderError?: (detail: RestrictedDetailModal) => void,
  ): Promise<GeneratedToolImage | ToolResult> {
    if (!this.isEnabled(context))
      return { success: false, error: localizer(context.locale, "tools.generate_image.disabled") };
    const userDiscId = context.userId || context.message?.author.id;
    if (!userDiscId)
      return { success: false, error: localizer(context.locale, "tools.generate_image.missing_requester") };
    const playfulInteraction = "build" in input;
    const models = await resolveImageToolModels(
      context.tomoriState.server_id,
      context.internalUserId ?? null,
      playfulInteraction ? undefined : context.streamContext?.imageToolState?.selection,
      context.streamContext?.imageToolState?.hasImages,
    ).catch((error) => {
      log.error("Failed to load usable image models", error, { serverId: context.tomoriState.server_id });
      return [];
    });
    if (!models.length) return { success: false, error: localizer(context.locale, "tools.generate_image.unavailable") };
    const aliases = imageModelAliases(models);
    const model = playfulInteraction
      ? (models.find((choice) => choice.isDefault && choice.textToImage) ?? models.find((choice) => choice.textToImage))
      : models[aliases.indexOf(input.model)];
    if (!model && playfulInteraction)
      return { success: false, error: localizer(context.locale, "tools.generate_image.unavailable") };
    if (!model)
      return {
        success: false,
        error: localizer(context.locale, "tools.generate_image.select_model", { models: aliases.join(", ") }),
      };
    const request = playfulInteraction ? { model: model.name, ...input.build(model) } : input;
    if (context.abortSignal?.aborted || context.isExecutionCancelled?.()) return { success: false };
    const invalid = unsupportedImageRequest(request, model);
    if (invalid) {
      const alternatives = aliases.filter((_, index) => !unsupportedImageRequest(request, models[index]));
      return {
        success: false,
        error:
          localizer(context.locale, "tools.generate_image.incompatible", { parameter: invalid }) +
          (alternatives.length
            ? ` ${localizer(context.locale, "tools.generate_image.alternatives", { models: alternatives.join(", ") })}`
            : ""),
      };
    }
    let style: ImageStyleSnippet | undefined;
    if (request.style_snippet) {
      const resolved = await resolveImageStyleSnippet(context.tomoriState.server_id, request.style_snippet);
      if ("errorKey" in resolved) return { success: false, error: localizer(context.locale, resolved.errorKey) };
      style = resolved;
    } else if (playfulInteraction) {
      style = (await configRepository.loadImageStyleSnippets(context.tomoriState.server_id)).find(
        (entry) => entry.isDefault,
      );
    }
    if (request.edit) {
      const messageId = (context.messageIdMap ?? context.streamContext?.messageIdMap)?.resolve(request.edit.media_id);
      if (!messageId) return { success: false, error: localizer(context.locale, "tools.generate_image.missing_media") };
      if (model.kind === "image-nai") request.edit.media_id = messageId;
    }
    const references = imageReferences(request, model.kind === "image-nai");
    const limit = imageReferenceLimit(model);
    if (request.references && references.length > limit && !playfulInteraction)
      return {
        success: false,
        error: localizer(context.locale, "tools.generate_image.reference_limit", { count: limit }),
      };
    const showProviderError =
      onProviderError &&
      ((detail: string) =>
        onProviderError(
          buildRestrictedErrorDetail(detail, { textCredentialSource: model.source, triggererDiscId: context.userId }),
        ));
    if (model.kind === "image-nai") {
      if (referencesSeveralNaiIdentities(references))
        return { success: false, error: localizer(context.locale, "tools.generate_image.nai_identity_blend") };
      const refs = request.edit ? [] : await this.resolveReferences(references, context, "novelai");
      if (!Array.isArray(refs)) return refs;
      return executeNaiImage(
        request,
        context,
        refs.map((ref) => ({ ...ref, role: ref.role ?? "character" })),
        model,
        style,
        showProviderError,
        playfulInteraction,
      );
    }
    return this.executeStandard(
      request,
      context,
      model,
      userDiscId,
      references,
      style,
      playfulInteraction ? input : undefined,
      showProviderError,
    );
  }

  private async executeStandard(
    args: ImageRequest,
    context: ToolContext,
    model: ImageToolModel,
    userDiscId: string,
    references: ReferenceRequest[],
    style?: ImageStyleSnippet,
    gesture?: GestureImageBuilder,
    onProviderError?: (detail: string) => void,
  ): Promise<GeneratedToolImage | ToolResult> {
    const playfulInteraction = gesture !== undefined;
    const editMode = args.edit?.mode;
    const inpaint = !!args.edit;
    const outpaint = editMode === "outpaint";
    const maskPrompt = args.edit?.target ?? (outpaint ? "main foreground object" : null);
    const inpaintPreset = args.edit?.preset;
    const inpaintMode = editMode === "inpaint" ? "normal" : editMode;
    const outpaintAmount = args.edit?.amount;
    const appliedNegativePrompt = model.negativePrompt
      ? this.buildEffectiveNegativePrompt([
          ...(context.tomoriState.config.image_default_negative_tags ?? []),
          args.negative_prompt ?? "",
        ])
      : undefined;

    let quotaCheck: ImageQuotaClaim = { allowed: true, reservation: null };
    let usageContext: ProviderUsageContext | undefined;
    let quotaReservation: QuotaReservation | null = null;
    let providerRequested = false;
    let failedRequest: unknown;
    let apiKey = "";
    let quotaSpent = false;
    let generationRoute:
      | { provider: string; modelId: number; model: string; credentialSource: "server" | "personal" }
      | undefined;

    try {
      const { credentials: creds, quotaCheck: serverQuotaCheck } = await resolveCredentialsWithMediaQuota(
        context.tomoriState.server_id,
        "image-standard",
        context.internalUserId ?? null,
        reserveImageQuota,
        userDiscId,
        quotaCheck,
        undefined,
        model,
      );
      quotaCheck = serverQuotaCheck;
      quotaReservation = serverQuotaCheck.reservation;

      if (!quotaCheck.allowed) return imageQuotaFailure(context.locale, quotaCheck);

      if (creds.source !== model.source || creds.modelId !== model.modelId) throw new GenerationModelUnavailableError();
      if (creds.customEndpoint) {
        const unsupported = unsupportedImageRequest(args, {
          ...model,
          ...resolveCustomEndpointImageCapabilities(creds.customEndpoint),
        });
        if (unsupported)
          return {
            success: false,
            error: localizer(context.locale, "tools.generate_image.incompatible", { parameter: unsupported }),
          };
      } else if (editMode)
        return {
          success: false,
          error: localizer(context.locale, "tools.generate_image.incompatible", { parameter: "edit" }),
        };

      const diffusionModelId = model.modelId;
      const modelCodename = model.name;
      generationRoute = {
        provider: creds.provider,
        modelId: diffusionModelId,
        model: modelCodename,
        credentialSource: creds.source,
      };
      const displayModelName = creds.customEndpoint ? formatCustomModelDisplay(creds.customEndpoint) : modelCodename;
      const generationSource: GeneratedMediaSource = {
        provider: creds.provider,
        model: creds.customEndpoint?.model_name?.trim() || modelCodename,
      };

      log.info(`Using diffusion model: ${modelCodename} for image generation`);

      apiKey = creds.apiKey;
      usageContext = creds.usageContext;
      const executionProvider = creds.provider;
      const loadedTargets: string[] = [];
      const referenceImages = await this.resolveReferences(
        references,
        context,
        inpaint ? "edit" : "standard",
        gesture ? { targets: loadedTargets, limit: imageReferenceLimit(model) } : undefined,
      );
      if (!Array.isArray(referenceImages)) return referenceImages;
      const rebuilt =
        gesture && loadedTargets.length !== references.length ? gesture.build(model, loadedTargets) : undefined;
      const prompt = rebuilt?.prompt ?? standardImagePrompt(args, references);
      let aspectRatio: string = rebuilt?.aspect_ratio ?? args.aspect_ratio ?? "1:1";
      const extendDirection = outpaint ? (args.edit?.direction ?? this.resolveOutpaintDirection(prompt)) : null;
      const effectivePrompt = buildStyledImagePrompt(
        prompt,
        context.tomoriState.config.image_default_positive_tags ?? [],
        inpaint,
        style?.prompt,
      );
      const displayPrompt = style ? imagePromptWithStyleName(context.locale, prompt, style.name) : effectivePrompt;
      if (inpaint && !args.aspect_ratio && referenceImages.length > 0) {
        const referenceAspectRatio = await this.inferReferenceImageAspectRatio(referenceImages[0]);
        if (referenceAspectRatio) {
          aspectRatio = referenceAspectRatio;
          log.info(`Inpaint aspect ratio inferred from reference image: ${aspectRatio}`);
        }
      }

      const referencedIdentityNames = referenceImages.flatMap((ref) => (ref.identityName ? [ref.identityName] : []));

      const actualUsesReferences = referenceImages.length > 0;
      const baseNoticeDescription = localizer(
        context.locale,
        actualUsesReferences
          ? "tools.image.generating_with_references_description"
          : "tools.image.generating_description",
      );
      const extraNoticeLines: string[] = [];
      const imageModeKey = outpaint
        ? "tools.image.mode_outpaint"
        : inpaint
          ? "tools.image.mode_inpaint"
          : actualUsesReferences
            ? "tools.image.mode_img2img"
            : "tools.image.mode_txt2img";
      const modeNoticeLine = localizer(context.locale, "tools.image.notice_mode_line", {
        mode: localizer(context.locale, imageModeKey),
      });
      if (outpaint) {
        extraNoticeLines.push(
          localizer(context.locale, "tools.image.notice_outpaint_direction_line", {
            direction: this.formatOutpaintDirection(extendDirection),
          }),
        );
      }
      if (inpaint && !outpaint && maskPrompt) {
        extraNoticeLines.push(
          localizer(context.locale, "tools.generate_image.notice_mask", { target: this.formatNoticeValue(maskPrompt) }),
        );
      }
      extraNoticeLines.push(
        "",
        ...buildImageReferenceNoticeLines(
          context,
          referenceImages.map((reference) => ({ ...reference, role: inpaint ? "edit_source" : reference.role })),
        ),
        "",
        localizer(context.locale, "tools.image.notice_image_tags_tip_line"),
      );
      await sendToolProgressNotice(
        context,
        "image_generation",
        {
          titleKey: "tools.image.generating_title",
          description: buildImageToolNoticeDescription(
            context.locale,
            baseNoticeDescription,
            displayModelName,
            style ? displayPrompt : prompt,
            localizer(context.locale, "tools.image.generating_footer"),
            extraNoticeLines,
            [modeNoticeLine],
          ),
          color: ColorCode.INFO,
        },
        "GenerateImageTool",
      );

      const providerReferenceImages = referenceImages.map(({ mimeType, data }) => ({ mimeType, data }));

      log.info(`Generating image with ${executionProvider} via ${displayModelName} (aspect ratio: ${aspectRatio})`);
      let generatedImageData: string | null = null;

      const imageGenerationImplementation = resolveProviderFeatureImplementation(executionProvider, "imageGeneration");
      const nativeImageProvider =
        executionProvider === "vertex" || executionProvider === "vertexexpress"
          ? await resolveNativeImageGenerationCapability(executionProvider)
          : null;

      const submitToProvider = <T>(request: () => Promise<T>): Promise<T> => {
        context.abortSignal?.throwIfAborted();
        providerRequested = true;
        return withProviderUsageContext(usageContext, request).catch((error) => {
          failedRequest = error;
          throw error;
        });
      };
      if (creds.customEndpoint) {
        const endpoint = creds.customEndpoint;
        const handoff =
          creds.customEndpoint.api_style === "comfyui"
            ? await beginTextModelHandoffBeforeComfyUi({
                tomoriState: context.tomoriState,
                comfyUi: { endpointUrl: creds.customEndpoint.endpoint_url, apiKey, usageContext },
              })
            : null;
        try {
          const generate = (referenceImages: typeof providerReferenceImages) =>
            submitToProvider(() =>
              generateCustomImageViaEndpoint({
                endpoint,
                apiKey,
                prompt: effectivePrompt,
                negativePrompt: appliedNegativePrompt,
                aspectRatio,
                playfulInteraction,
                referenceImages: referenceImages.length ? referenceImages : undefined,
                inpaint,
                maskPrompt,
                inpaintPreset,
                inpaintMode,
                outpaint,
                outpaintAmount,
                inpaintMaskMode: inpaintPreset === "background" ? "background" : undefined,
                inpaintExtendDirection: extendDirection,
                abortSignal: context.abortSignal,
              }),
            );
          const result = await generate(providerReferenceImages).catch(async (error) => {
            const message = error instanceof Error ? error.message : String(error);
            if (!/request entity too large|413|payload too large/i.test(message) || !providerReferenceImages.length)
              throw error;
            return generate(
              await Promise.all(providerReferenceImages.map((image) => this.buildTinyReferenceImage(image))),
            );
          });
          generatedImageData = result.imageData;
          await this.sendDiagnosticImagesToThoughtLog(context, result.diagnosticImages, displayPrompt);
        } finally {
          void handoff?.restore();
        }
      } else if (nativeImageProvider) {
        const result = await submitToProvider(() =>
          nativeImageProvider.generateNativeImage({
            apiKey,
            model: modelCodename,
            prompt: effectivePrompt,
            negativePrompt: appliedNegativePrompt,
            aspectRatio,
            playfulInteraction,
            ...(providerReferenceImages.length > 0 ? { referenceImages: providerReferenceImages } : {}),
          }),
        );
        generatedImageData = result.imageData;
      } else if (imageGenerationImplementation === "openrouter") {
        const result = await submitToProvider(async () =>
          generateOpenRouterImage({
            apiKey,
            modelCodename,
            prompt: effectivePrompt,
            aspectRatio,
            playfulInteraction,
            ...(providerReferenceImages.length > 0 ? { referenceImages: providerReferenceImages } : {}),
            ...(context.abortSignal ? { abortSignal: context.abortSignal } : {}),
          }),
        );
        reportProviderUsage(usageContext, { modelCodename, costUsd: result.costUsd });
        generatedImageData = result.imageData;
      } else if (imageGenerationImplementation === "google") {
        const ai = new GoogleGenAI({ apiKey });
        const chat = ai.chats.create({
          model: modelCodename,
        });

        const response = await submitToProvider(() =>
          chat.sendMessage({
            message: buildGeminiImagePromptParts(effectivePrompt, providerReferenceImages),
            config: {
              responseModalities: ["IMAGE"],
              imageConfig: buildGeminiImageConfig(modelCodename, aspectRatio, playfulInteraction),
              ...(context.abortSignal ? { abortSignal: context.abortSignal } : {}),
            },
          }),
        );

        const rejection = getProviderContentRejectionCode(response);
        if (rejection) throw Object.assign(new Error("Image request blocked by the provider"), { code: rejection });
        if (response?.candidates && response.candidates.length > 0 && response.candidates[0]?.content?.parts) {
          for (const part of response.candidates[0].content.parts) {
            if (part.inlineData) {
              generatedImageData = part.inlineData.data ?? null;
              break;
            }
          }
        }
      } else if (imageGenerationImplementation === "zai") {
        const { generateZaiNativeImage } = await import("@/providers/zai/zaiImageGeneration");
        const result = await submitToProvider(() =>
          generateZaiNativeImage({
            apiKey,
            model: modelCodename,
            prompt: effectivePrompt,
            negativePrompt: appliedNegativePrompt,
            aspectRatio,
            endpointUrl:
              executionProvider === "zaicoding"
                ? ZAI_CODING_IMAGES_GENERATIONS_URL
                : ZAI_GENERAL_IMAGES_GENERATIONS_URL,
          }),
        );
        generatedImageData = result.imageData;
      } else if (imageGenerationImplementation === "nvidia") {
        const { generateNvidiaNativeImage } = await import("@/providers/nvidia/nvidiaImageGeneration");
        const result = await submitToProvider(() =>
          generateNvidiaNativeImage({
            apiKey,
            model: modelCodename,
            prompt: effectivePrompt,
            negativePrompt: appliedNegativePrompt,
            aspectRatio,
            referenceImages: providerReferenceImages.length > 0 ? providerReferenceImages : undefined,
          }),
        );
        generatedImageData = result.imageData;
      } else {
        return {
          success: false,
          error: `Image generation is not implemented for provider ${executionProvider}`,
        };
      }

      if (!generatedImageData) {
        await reportProviderFailure({
          summary: "Image generation returned no data",
          errorType: "ImageGenerationFailed",
          error: new Error("Missing image data"),
          expected: false,
          dimensions: { operation: "image-generation", provider: executionProvider },
          metadata: generationRoute,
          serverId: context.tomoriState.server_id,
          userId: context.internalUserId,
        });
        return { success: false, error: localizer(context.locale, "commands.generate.image.error_no_image") };
      }
      quotaSpent = true;

      // A backend that ignores /kill's abort signal still finishes here, so check again before posting.
      if (context.abortSignal?.aborted) {
        return { success: false, error: "Image generation was cancelled." };
      }

      const preparedImage = await prepareGeneratedImage(
        Buffer.from(generatedImageData, "base64"),
        displayPrompt,
        context.locale,
        appliedNegativePrompt,
      );
      return {
        buffer: preparedImage.buffer,
        filename: `${args.nsfw === true ? "SPOILER_" : ""}generated_${Date.now()}.${preparedImage.extension}`,
        promptAttachment: preparedImage.promptAttachment,
        source: generationSource,
        prompt: displayPrompt,
        referencedIdentities: referencedIdentityNames,
        metricKey: modelCodename,
        credentialProvider: usageContext?.credentialProvider,
        userRemaining: quotaCheck.userRemaining,
      };
    } catch (error) {
      if (error instanceof GenerationModelUnavailableError)
        return { success: false, error: localizer(context.locale, "tools.generate_image.unavailable") };
      if (error instanceof QuotaUnavailableError) {
        return {
          success: false,
          error: "Quota check unavailable",
          message: localizer(context.locale, "tools.generate_image.quota_unavailable"),
        };
      }
      const denied = findProviderRequestDeniedError(error, usageContext);
      if (denied) return notifyProviderToolFailure(context, denied);
      if (context.abortSignal?.aborted) {
        quotaSpent ||= providerRequested;
        return { success: false, error: "Image generation was cancelled." };
      }
      const toolFailure = createProviderToolFailure(error, {
        locale: context.locale,
        provider: generationRoute?.provider ?? "unknown",
        credentialScope: generationRoute?.credentialSource,
      });
      const errorMessage = error instanceof Error ? error.message : String(error);

      const isBillingRefusal = /\b(?:billing|payment|quota|balance|credits?|402|PERMISSION_DENIED)\b/i.test(
        errorMessage,
      );
      const isSafetyRefusal =
        providerContentRejectionSchema.safeParse(toolFailure.failure?.code).success ||
        errorMessage.includes("safety") ||
        errorMessage.includes("blocked") ||
        errorMessage.includes("RECITATION");
      const isAuthenticationRefusal = ["401", "403", "authentication"].includes(toolFailure.failure?.code ?? "");

      await reportProviderFailure({
        summary: "Image generation failed",
        errorType: "ImageGenerationFailed",
        error,
        expected:
          error instanceof CustomImageChatCompletionsRequiredError ||
          isBillingRefusal ||
          isSafetyRefusal ||
          isAuthenticationRefusal ||
          classifySendFailure(error) !== null,
        serverId: context.tomoriState.server_id,
        userId: context.internalUserId ?? null,
        dimensions: {
          operation: "image-generation",
          provider: generationRoute?.provider ?? "unknown",
          refusal: isBillingRefusal
            ? "billing"
            : isSafetyRefusal
              ? "safety"
              : isAuthenticationRefusal
                ? "authentication"
                : "none",
        },
        metadata: generationRoute,
        redactValues: [apiKey],
      });

      if (providerRequested && error === failedRequest && !context.isExecutionCancelled?.())
        onProviderError?.(redactProviderDetail(errorMessage, apiKey));
      return toolFailure;
    } finally {
      if (quotaReservation && !quotaSpent) {
        await releaseImageQuota(context.tomoriState.server_id, userDiscId, quotaReservation);
      }
    }
  }
  private async fetchAndConvertImageToBase64(imageUrl: string, abortSignal?: AbortSignal): Promise<string> {
    const dataUrlMatches = imageUrl.match(/^data:image\/[^;]+;base64,(.+)$/);
    if (dataUrlMatches?.[1]) {
      return dataUrlMatches[1];
    }

    if (!imageUrl.startsWith("http://") && !imageUrl.startsWith("https://")) {
      throw new Error(`Profile picture URL is not fetchable: ${imageUrl.split(":")[0] || "unknown"} protocol`);
    }

    const response = await safeDownload(imageUrl, {
      maxSizeMB: MEDIA_LIMITS.MAX_MEDIA_SIZE_MB,
      timeoutMs: 15_000,
      externalSignal: abortSignal,
    });
    if (!response.success || !response.buffer) {
      throw new Error(`Failed to fetch image: ${response.details ?? response.error ?? "unknown error"}`);
    }

    return response.buffer.toString("base64");
  }

  private async buildReferenceImageWithinByteLimit(
    referenceImage: {
      mimeType: string;
      data: string;
    },
    maxBytes: number,
  ): Promise<{ mimeType: string; data: string }> {
    const input = Buffer.from(referenceImage.data, "base64");
    let quality = 82;
    for (const maxDim of [2048, 1792, 1536, 1280, 1024, 896, 768, 640]) {
      const encoded = await sharp(input)
        .rotate()
        .resize({
          width: maxDim,
          height: maxDim,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (encoded.byteLength <= maxBytes) {
        log.info(
          `Downscaled reference image to fit payload cap: max ${maxDim}px, ${encoded.byteLength} bytes <= ${maxBytes}`,
        );
        return {
          mimeType: "image/jpeg",
          data: encoded.toString("base64"),
        };
      }
      quality = Math.max(45, quality - 6);
    }

    const finalBuffer = await sharp(input)
      .rotate()
      .resize({
        width: 512,
        height: 512,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 42, mozjpeg: true })
      .toBuffer();
    log.warn(
      `Reference image still exceeds desired payload cap after downscale (${finalBuffer.byteLength} > ${maxBytes})`,
    );
    return {
      mimeType: "image/jpeg",
      data: finalBuffer.toString("base64"),
    };
  }

  private async buildTinyReferenceImage(referenceImage: {
    mimeType: string;
    data: string;
  }): Promise<{ mimeType: string; data: string }> {
    const input = Buffer.from(referenceImage.data, "base64");
    let quality = 72;
    for (const maxDim of [1024, 896, 768, 640, 512]) {
      const encoded = await sharp(input)
        .resize({
          width: maxDim,
          height: maxDim,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (encoded.byteLength <= IMAGE_REFERENCE_TINY_MAX_BYTES) {
        return {
          mimeType: "image/jpeg",
          data: encoded.toString("base64"),
        };
      }
      quality = Math.max(45, quality - 8);
    }

    const finalBuffer = await sharp(input)
      .resize({
        width: 512,
        height: 512,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 42, mozjpeg: true })
      .toBuffer();
    return {
      mimeType: "image/jpeg",
      data: finalBuffer.toString("base64"),
    };
  }

  private async inferReferenceImageAspectRatio(referenceImage: {
    mimeType: string;
    data: string;
  }): Promise<string | null> {
    try {
      const metadata = await sharp(Buffer.from(referenceImage.data, "base64")).metadata();
      if (!metadata.width || !metadata.height) {
        return null;
      }
      const divisor = this.greatestCommonDivisor(metadata.width, metadata.height);
      return `${Math.round(metadata.width / divisor)}:${Math.round(metadata.height / divisor)}`;
    } catch (err) {
      log.warn("Failed to infer reference image aspect ratio", err as Error);
      return null;
    }
  }

  private greatestCommonDivisor(a: number, b: number): number {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
      const next = x % y;
      x = y;
      y = next;
    }
    return x || 1;
  }
}
