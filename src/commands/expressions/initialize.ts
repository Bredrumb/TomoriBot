import { readTextRequestFormat } from "@/utils/provider/customTextEndpointSupport";
import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import {
  findProviderRequestDeniedError,
  createProviderUsageRecorder,
  getProviderRequestFailureCopy,
} from "@/utils/provider/providerUsage";

import type { ChatInputCommandInteraction, Client, SlashCommandSubcommandBuilder } from "discord.js";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import { personaRepository, serverRepository } from "@/utils/db/repositories";
import { localizer } from "@/utils/text/localizer";
import { log, ColorCode } from "@/utils/misc/logger";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { logDiscordErrorNotice } from "@/utils/discord/ui/errorNotice";
import type { UserRow, ErrorContext } from "@/types/db/schema";
import { getAllEmotionKeys } from "@/types/misc/emotions";
import { type ExpressionBatchResult, ExpressionBatchResultSchema } from "@/providers/utils/structuredOutput";
import type { StructuredOutputResult } from "@/types/provider/featureInterfaces";
import { getCapabilityCredentialFailureCopy, resolveCapabilityCredentials } from "@/utils/provider/credentialResolver";
import { resolveTextCredentialState } from "@/utils/provider/textModelSelection";
import { invalidateEmojiStickerCache } from "@/utils/cache/emojiStickerCache";
import { lazySyncGuildEmojis } from "@/utils/cache/emojiLazySync";
import { stickerImage } from "@/utils/discord/stickerImage";
import { lazySyncGuildStickers } from "@/utils/cache/stickerLazySync";
import { callExpressionInitializationForProvider } from "@/providers/utils/providerFeatureExecutors";
import { providerSupportsFeature } from "@/utils/provider/providerInfoRegistry";
import { applyPersonalProviderSelectionsToTomoriState } from "@/utils/provider/personalProviderRuntime";
import { resolveStructuredOutputCapability } from "@/utils/provider/providerCapabilityResolver";
import { getEffectiveLlmModelName } from "@/utils/provider/modelDisplay";

// Consecutive no-progress cap so an erroring or non-matching model never loops forever.
const EXPRESSION_INIT_MAX_CHUNK_RETRIES = 3;

// Batch delay so consecutive requests stay within provider rate limits.
const EXPRESSION_INIT_BATCH_DELAY_MS = 1000;

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("initialize")
    .setDescription(localizer("en-US", "commands.expressions.initialize.description"))
    .addBooleanOption((option) =>
      option
        .setName("overwrite")
        .setDescription(localizer("en-US", "commands.expressions.initialize.overwrite_description"))
        .setRequired(false),
    );

function hexToNumber(hexColor: string): number {
  return Number.parseInt(hexColor.replace("#", ""), 16);
}

// PNG URLs work even for animated emojis because Discord CDN returns their first frame as a static image.
function buildEmojiCDNUrl(emojiId: string): string {
  return `https://cdn.discordapp.com/emojis/${emojiId}.png`;
}

function buildSystemPrompt(): string {
  return `You are an expert visual analyzer specializing in classifying emojis and stickers based on their emotional expression.

Your task is to analyze custom Discord emojis and stickers and classify each one into exactly one of these 28 emotion categories:

${getAllEmotionKeys().join(", ")}

Guidelines:
- Focus on the PRIMARY emotion conveyed by the visual design
- "neutral" is for emotionally ambiguous or abstract designs
- Descriptions should be ONE concise sentence (10-200 characters) describing what you see
- Match emoji/sticker names case-insensitively`;
}

function buildUserPrompt(items: Array<{ name: string; type: "emoji" | "sticker" }>): string {
  const itemList = items.map((item, idx) => `${idx + 1}. ${item.name} (${item.type})`).join("\n");

  return `Analyze the following ${items.length} Discord expressions and classify each one:

${itemList}

For each expression, determine:
1. The primary emotion category (from the 28 emotion list)
2. A concise visual description (one sentence)

Return results in the specified JSON format.`;
}

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  if (!interaction.guild) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.guild_only_title",
      descriptionKey: "general.errors.guild_only_description",
      color: hexToNumber(ColorCode.ERROR),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.permission_denied_title",
      descriptionKey: "general.errors.permission_denied_description",
      color: hexToNumber(ColorCode.ERROR),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const baseTomoriState = await personaRepository.loadState(interaction.guild.id);
  if (!baseTomoriState) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.tomori_not_setup_title",
      descriptionKey: "general.errors.tomori_not_setup_description",
      color: hexToNumber(ColorCode.ERROR),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const editError = async (titleKey: string, description: string): Promise<void> => {
    const color = hexToNumber(ColorCode.ERROR);
    await interaction.editReply({ embeds: [{ title: localizer(locale, titleKey), description, color }] });
    logDiscordErrorNotice(locale, { titleKey, color }, { interactionId: interaction.id });
  };

  // BYOK overlay runs after deferReply because its DB reads could otherwise miss Discord's 3s ack window.
  let { tomoriState } = await applyPersonalProviderSelectionsToTomoriState(baseTomoriState, userData.user_id ?? null);

  const overwrite = interaction.options.getBoolean("overwrite") ?? false;

  try {
    let credentials: Awaited<ReturnType<typeof resolveCapabilityCredentials>>;
    try {
      credentials = await resolveCapabilityCredentials(baseTomoriState.server_id, "text", {
        userId: userData.user_id,
        textModel: baseTomoriState.llm,
      });
      tomoriState = await resolveTextCredentialState(tomoriState, credentials);
    } catch (error) {
      const failure = getCapabilityCredentialFailureCopy(error, locale);
      if (!failure) throw error;
      await replyInfoEmbed(interaction, locale, { ...failure, color: ColorCode.ERROR });
      return;
    }
    log.info(`[Initialize Expressions] Force syncing emojis/stickers for guild ${interaction.guild.name}`);

    await lazySyncGuildEmojis(interaction.guild, tomoriState.server_id, true);
    await lazySyncGuildStickers(interaction.guild, tomoriState.server_id, true);

    log.info(`[Initialize Expressions] Sync complete for guild ${interaction.guild.name}`);

    const llm = tomoriState.llm;
    let effectiveLlm = llm;

    if (!llm.sees_images || !llm.supports_structoutput) {
      let visionLlm = tomoriState.vision_llm;
      if (visionLlm) {
        try {
          const visionCredentials = await resolveCapabilityCredentials(tomoriState.server_id, "vision", {
            userId: userData.user_id,
          });
          const visionState = await resolveTextCredentialState(tomoriState, visionCredentials, "vision");
          visionLlm = visionState.llm;
          if (visionLlm.sees_images && visionLlm.supports_structoutput) {
            tomoriState = visionState;
            credentials = visionCredentials;
          }
        } catch (error) {
          const failure = getCapabilityCredentialFailureCopy(error, locale);
          if (!failure) throw error;
          await replyInfoEmbed(interaction, locale, { ...failure, color: ColorCode.ERROR });
          return;
        }
      }

      if (visionLlm?.sees_images && visionLlm.supports_structoutput) {
        log.info(
          `[Initialize Expressions] Primary model lacks capabilities (sees_images=${llm.sees_images}, supports_structoutput=${llm.supports_structoutput}), falling back to vision model ${visionLlm.llm_codename}`,
        );
        effectiveLlm = visionLlm;
      } else {
        const effectiveModelName = getEffectiveLlmModelName(llm, tomoriState.config.custom_model_name);
        const missingCapability = !llm.sees_images ? "IMAGE VISION" : "STRUCTURED OUTPUT";

        if (!visionLlm) {
          log.warn(
            `[Initialize Expressions] Model "${effectiveModelName}" is missing capability: ${missingCapability} (no vision fallback configured)`,
            undefined,
            {
              userId: userData.user_id,
              serverId: tomoriState.server_id,
              personaId: tomoriState.persona_id,
              metadata: {
                command: "server expressions initialize",
                guildId: interaction.guild.id,
                model: effectiveModelName,
                missingCapability,
              },
            },
          );

          await editError(
            "commands.expressions.initialize.model_incompatible_title",
            localizer(locale, "commands.expressions.initialize.model_incompatible_description", {
              model_name: effectiveModelName,
              missing_capability: missingCapability,
            }),
          );
        } else {
          log.warn(
            `[Initialize Expressions] Model "${effectiveModelName}" is missing capability (${missingCapability}) and fallback vision model "${visionLlm.llm_codename}" lacks required capabilities`,
            undefined,
            {
              userId: userData.user_id,
              serverId: tomoriState.server_id,
              personaId: tomoriState.persona_id,
              metadata: {
                command: "server expressions initialize",
                guildId: interaction.guild.id,
                model: effectiveModelName,
                visionModel: visionLlm.llm_codename,
                missingCapability,
              },
            },
          );

          await editError(
            "commands.expressions.initialize.vision_fallback_title",
            localizer(locale, "commands.expressions.initialize.vision_fallback_description", {
              chat_model: effectiveModelName,
              vision_model: visionLlm.llm_codename,
            }),
          );
        }
        return;
      }
    }

    const effectiveModelName = getEffectiveLlmModelName(effectiveLlm, tomoriState.config.custom_model_name);

    if (!providerSupportsFeature(effectiveLlm.llm_provider, "expressionInitialization")) {
      log.warn(
        `[Initialize Expressions] Provider "${effectiveLlm.llm_provider}" does not support expression initialization`,
        undefined,
        {
          userId: userData.user_id,
          serverId: tomoriState.server_id,
          personaId: tomoriState.persona_id,
          metadata: {
            command: "server expressions initialize",
            guildId: interaction.guild.id,
            provider: effectiveLlm.llm_provider,
            model: effectiveModelName,
          },
        },
      );

      await editError(
        "general.errors.provider_not_supported_title",
        localizer(locale, "general.errors.provider_not_supported_description"),
      );
      return;
    }

    const provider = effectiveLlm.llm_provider.toLowerCase();
    const structuredOutputCapability = await resolveStructuredOutputCapability(provider);
    const expressionBatchSize = structuredOutputCapability?.getExpressionInitializationBatchSize?.() ?? null;

    const { apiKey: decryptedApiKey, usageContext } = credentials;

    // Overwrite never clears up front: a provider outage mid-run must leave the old
    // classifications intact, so rows are replaced only as each batch succeeds.
    const classifiedEmojiIds = new Set<string>();
    const classifiedStickerIds = new Set<string>();
    const loadPending = async () => {
      const [emojis, stickers] = await Promise.all([
        serverRepository.loadEmojisForClassification(tomoriState.server_id, overwrite),
        serverRepository.loadStickersForClassification(tomoriState.server_id, overwrite),
      ]);
      return {
        pendingEmojis: emojis.filter((emoji) => !classifiedEmojiIds.has(emoji.emoji_disc_id)),
        // A sticker with no raster image stays out of every batch, because skipped-image indices map onto batch positions.
        pendingStickers: stickers.flatMap((sticker) => {
          const image = stickerImage(interaction.client.rest, {
            id: sticker.sticker_disc_id,
            name: sticker.sticker_name,
            format: sticker.sticker_format,
          });
          return image && !classifiedStickerIds.has(sticker.sticker_disc_id)
            ? [{ ...sticker, imageUrl: image.url }]
            : [];
        }),
      };
    };

    const initialBacklog = await loadPending();
    const grandTotalUninitialized = initialBacklog.pendingEmojis.length + initialBacklog.pendingStickers.length;

    if (grandTotalUninitialized === 0) {
      await interaction.editReply({
        embeds: [
          {
            title: localizer(locale, "commands.expressions.initialize.already_initialized_title"),
            description: localizer(locale, "commands.expressions.initialize.already_initialized_description"),
            color: hexToNumber(ColorCode.INFO),
          },
        ],
      });
      return;
    }

    const systemPrompt = buildSystemPrompt();
    const temperature = 1.0;

    let batchNumber = 0;
    let chunkRetries = 0;
    let previousRemaining = -1;
    let lastBatchOverloaded = false;

    while (true) {
      const { pendingEmojis, pendingStickers } = await loadPending();
      const remaining = pendingEmojis.length + pendingStickers.length;

      if (remaining === 0) {
        break;
      }

      if (remaining === previousRemaining) {
        chunkRetries++;
        log.warn(
          `[Initialize Expressions] No progress on chunk (${remaining} remaining), retry ${chunkRetries}/${EXPRESSION_INIT_MAX_CHUNK_RETRIES}`,
        );
        if (chunkRetries >= EXPRESSION_INIT_MAX_CHUNK_RETRIES) {
          log.warn(
            `[Initialize Expressions] Aborting after ${EXPRESSION_INIT_MAX_CHUNK_RETRIES} consecutive no-progress attempts; ${remaining} expressions left unprocessed`,
          );
          break;
        }
      } else {
        chunkRetries = 0;
      }
      previousRemaining = remaining;
      batchNumber++;

      const images: Array<{ url: string; name: string }> = [];
      const items: Array<{ name: string; type: "emoji" | "sticker" }> = [];
      const batchTargets: Array<{ type: "emoji" | "sticker"; discId: string }> = [];

      for (const emoji of pendingEmojis) {
        images.push({
          url: buildEmojiCDNUrl(emoji.emoji_disc_id),
          name: emoji.emoji_name,
        });
        items.push({ name: emoji.emoji_name, type: "emoji" });
        batchTargets.push({ type: "emoji", discId: emoji.emoji_disc_id });
      }

      for (const sticker of pendingStickers) {
        images.push({ url: sticker.imageUrl, name: sticker.sticker_name });
        items.push({ name: sticker.sticker_name, type: "sticker" });
        batchTargets.push({ type: "sticker", discId: sticker.sticker_disc_id });
      }

      if (expressionBatchSize && items.length > expressionBatchSize) {
        images.splice(expressionBatchSize);
        items.splice(expressionBatchSize);
        batchTargets.splice(expressionBatchSize);
        log.info(
          `[Initialize Expressions] Batch ${batchNumber}: limited to ${expressionBatchSize} of ${remaining} remaining items for ${provider} provider`,
        );
      }

      await interaction.editReply({
        embeds: [
          {
            description: localizer(locale, "commands.expressions.initialize.progress_analyzing_batch", {
              batch_number: batchNumber,
              batch_size: items.length,
              remaining,
              processed: classifiedEmojiIds.size + classifiedStickerIds.size,
              grand_total: grandTotalUninitialized,
            }),
            color: hexToNumber(ColorCode.INFO),
          },
        ],
      });

      const userPrompt = buildUserPrompt(items);

      log.info(
        `LLM structured output request (batch ${batchNumber}): ${JSON.stringify(
          {
            model: effectiveModelName,
            temperature,
            systemPrompt,
            userPrompt,
            images,
          },
          null,
          2,
        )}`,
      );

      const result: StructuredOutputResult<ExpressionBatchResult> = await withProviderUsageContext(
        usageContext,
        async () =>
          callExpressionInitializationForProvider({
            providerName: provider,
            apiKey: decryptedApiKey,
            model: effectiveModelName,
            textRequestFormat: credentials.customEndpoint && readTextRequestFormat(credentials.customEndpoint),
            endpointUrl: tomoriState.config.custom_endpoint_url ?? undefined,
            systemPrompt,
            userPrompt,
            images,
            temperature,
            onUsage: createProviderUsageRecorder(usageContext, effectiveModelName),
          }),
      );

      log.info(`LLM structured output response (batch ${batchNumber}): ${JSON.stringify(result, null, 2)}`);

      const denied = result.success ? null : findProviderRequestDeniedError(result.cause, usageContext);
      if (denied) {
        const copy = getProviderRequestFailureCopy(denied, locale);
        await editError(copy.titleKey, copy.description);
        return;
      }

      const providerStatus =
        !result.success && !(result.diagnostics && "failureStage" in result.diagnostics)
          ? result.httpStatus
          : undefined;
      lastBatchOverloaded = providerStatus === 503;
      if (!result.success) {
        if (providerStatus === 429) {
          await editError(
            "genai.stream.rate_limit_title",
            localizer(locale, "commands.expressions.initialize.rate_limited_description", {
              processed: classifiedEmojiIds.size + classifiedStickerIds.size,
              total: grandTotalUninitialized,
            }),
          );
          return;
        }
        if (providerStatus !== undefined) continue;
        log.error("LLM structured output failed", new Error(result.error), {
          errorType: "LLMStructuredOutputError",
          metadata: {
            model: effectiveModelName,
            batchNumber,
            imageCount: images.length,
            diagnostics: result.diagnostics,
          },
        });
        continue;
      }

      const validationResult = ExpressionBatchResultSchema.safeParse(result.data);

      if (!validationResult.success) {
        log.error("LLM returned invalid structured output", validationResult.error, {
          errorType: "ValidationError",
          metadata: {
            model: effectiveLlm.llm_codename,
            batchNumber,
            rawData: result.data,
          },
        });
        continue;
      }

      const skippedImageIndices = new Set(result.skippedImages?.map((image) => image.imageIndex));
      const availableBatchTargets = batchTargets.filter((_target, index) => !skippedImageIndices.has(index));
      const { emojiDiscIds, stickerDiscIds } = await serverRepository.initializeExpressions(
        tomoriState.server_id,
        validationResult.data.expressions,
        {
          overwrite,
          emojiDiscIds: availableBatchTargets
            .filter((target) => target.type === "emoji")
            .map((target) => target.discId),
          stickerDiscIds: availableBatchTargets
            .filter((target) => target.type === "sticker")
            .map((target) => target.discId),
        },
      );
      invalidateEmojiStickerCache(tomoriState.server_id);
      for (const id of emojiDiscIds) classifiedEmojiIds.add(id);
      for (const id of stickerDiscIds) classifiedStickerIds.add(id);

      if (EXPRESSION_INIT_BATCH_DELAY_MS > 0 && remaining - (emojiDiscIds.length + stickerDiscIds.length) > 0) {
        await new Promise((resolve) => setTimeout(resolve, EXPRESSION_INIT_BATCH_DELAY_MS));
      }
    }

    const totalProcessed = classifiedEmojiIds.size + classifiedStickerIds.size;

    if (totalProcessed === 0) {
      if (lastBatchOverloaded) {
        await editError(
          "genai.stream.provider_overloaded_title",
          localizer(locale, "genai.stream.provider_overloaded_description"),
        );
        return;
      }
      await interaction.editReply({
        embeds: [
          {
            title: localizer(locale, "commands.expressions.initialize.no_matches_title"),
            description: localizer(locale, "commands.expressions.initialize.no_matches_description"),
            color: hexToNumber(ColorCode.WARN),
          },
        ],
      });
    } else if (totalProcessed < grandTotalUninitialized) {
      const failed = grandTotalUninitialized - totalProcessed;
      await interaction.editReply({
        embeds: [
          {
            title: localizer(locale, "commands.expressions.initialize.partial_success_title"),
            description: localizer(locale, "commands.expressions.initialize.partial_success_description", {
              successful: totalProcessed,
              total: grandTotalUninitialized,
              failed,
            }),
            color: hexToNumber(ColorCode.WARN),
          },
        ],
      });
    } else {
      await interaction.editReply({
        embeds: [
          {
            title: localizer(locale, "commands.expressions.initialize.success_title"),
            description: localizer(locale, "commands.expressions.initialize.success_description", {
              emoji_count: classifiedEmojiIds.size,
              sticker_count: classifiedStickerIds.size,
              total: totalProcessed,
            }),
            color: hexToNumber(ColorCode.SUCCESS),
          },
        ],
      });
    }
  } catch (error) {
    const denied = findProviderRequestDeniedError(error);
    if (denied) {
      await replyInfoEmbed(interaction, locale, {
        ...getProviderRequestFailureCopy(denied, locale),
        color: ColorCode.ERROR,
      });
      return;
    }
    const context: ErrorContext = {
      userId: userData.user_id,
      serverId: tomoriState?.server_id ?? null,
      personaId: tomoriState?.persona_id ?? null,
      errorType: "CommandExecutionError",
      metadata: {
        command: "server expressions initialize",
        guildId: interaction.guild.id,
      },
    };

    await log.error("Error executing /expressions initialize command", error as Error, context);

    await editError(
      "general.errors.unknown_error_title",
      localizer(locale, "general.errors.unknown_error_description"),
    );
  }
}
