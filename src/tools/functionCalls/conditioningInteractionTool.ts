import { MessageFlags, PermissionFlagsBits, escapeMarkdown } from "discord.js";
import { z } from "zod";
import { BaseTool, type ToolContext, type ToolParameterSchema, type ToolResult } from "@/types/tool/interfaces";
import { allowsInteractionImage } from "@/tools/availability";
import { illustrateInteraction, type InteractionIllustration } from "@/utils/conditioning/conditioningImage";
import { imageRequest } from "@/tools/functionCalls/imageToolSchema";
import { tomoriChat, suppressNextSelfReply } from "@/events/messageCreate/tomoriChat";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import {
  CONDITIONING_ACTION_TYPES,
  CONDITIONING_FOOTER_LOCALE_KEYS,
  CONDITIONING_REASON_MAX_LENGTH,
  normalizeConditioningReason,
  type ConditioningActionKey,
} from "@/utils/conditioning/conditioning";
import {
  buildConditioningInteractionPost,
  rememberInteractionImageError,
} from "@/utils/conditioning/conditioningEmbed";
import { conditioningMemoryRepository } from "@/utils/db/repositories/ConditioningMemoryRepository";
import { recordGeneratedImage } from "@/utils/discord/generatedImageMessage";
import { resolveIdentityTarget, resolveTriggererDiscordId } from "@/utils/discord/targetResolver";
import { isPersonaAllowedForTrigger, canPersonaSpeak } from "@/utils/persona/personaAccess";
import { buildConditioningInteractionEvent } from "@/utils/conditioning/conditioningInteractionContext";
import { log } from "@/utils/misc/logger";
import { buildToolPersonaPostContext } from "@/utils/discord/webhook/toolPersonaDelivery";
import { sendPersonaPost } from "@/utils/discord/webhook/personaPost";
import { resolveToolSpriteSelection } from "@/tools/spriteSelection";

const actionKeys = Object.keys(CONDITIONING_ACTION_TYPES) as [ConditioningActionKey, ...ConditioningActionKey[]];
const interactionArgs = z
  .object({
    target: z.string().trim().min(1).max(100),
    action: z.enum(actionKeys),
    reason: z
      .string()
      .transform(normalizeConditioningReason)
      .pipe(z.string().max(CONDITIONING_REASON_MAX_LENGTH))
      .optional()
      .default(""),
    food: z.string().trim().min(1).max(CONDITIONING_REASON_MAX_LENGTH).optional(),
    generation_model: imageRequest.shape.model.optional(),
    style_snippet: imageRequest.shape.style_snippet,
  })
  .superRefine((value, ctx) => {
    if (value.style_snippet && !value.generation_model) {
      ctx.addIssue({ code: "custom", path: ["style_snippet"], message: "style_snippet requires generation_model" });
    }
    if (value.action === "feed" && !value.food) {
      ctx.addIssue({ code: "custom", path: ["food"], message: "food is required when action is feed" });
    }
  });

export class ConditioningInteractionTool extends BaseTool {
  name = "interact_with_target";
  description =
    "Use once per turn for a deliberate gesture toward a user or persona that deserves its own moment. Keep incidental gestures in roleplay text.";
  category = "discord" as const;
  supportsSpriteSelection = true;
  requiresFeatureFlag = "conditioning_interactions";
  parameters: ToolParameterSchema = {
    type: "object",
    properties: {
      target: {
        type: "string",
        description:
          "Exact persona nickname or user name in this server. Use persona: or user: when the identity type is known. Ask if ambiguous.",
      },
      action: {
        type: "string",
        enum: actionKeys,
        description:
          "Gesture to perform. Jail and pardon are pretend gestures here. Only server managers can change who can speak.",
      },
      reason: {
        type: "string",
        description: `What prompted the gesture, phrased after 'because'. Including this saves conditioning for a persona target. Maximum ${CONDITIONING_REASON_MAX_LENGTH} characters.`,
      },
      food: {
        type: "string",
        description: `Item offered. Required for feed. Maximum ${CONDITIONING_REASON_MAX_LENGTH} characters.`,
      },
    },
    required: ["target", "action"],
  };

  isAvailableFor(_provider: string): boolean {
    return true;
  }

  isAvailableForContext(_provider: string, context: ToolContext): boolean {
    return !context.isUserImpersonation && !context.streamContext?.disableConditioningInteraction;
  }

  async execute(args: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const parsed = interactionArgs.safeParse(args);
    if (!parsed.success) return { success: false, error: z.prettifyError(parsed.error) };
    if (
      !context.tomoriState.config.conditioning_interactions_enabled ||
      !this.isAvailableForContext(context.provider, context)
    ) {
      return { success: false, error: "This interaction is unavailable for this turn." };
    }
    if (!context.guildId || !("guild" in context.channel) || !("send" in context.channel)) {
      return { success: false, error: "This interaction requires a server channel." };
    }
    const { target, action, reason, food, generation_model: model, style_snippet } = parsed.data;
    if (model && !allowsInteractionImage(context)) {
      return {
        success: false,
        error: "Image generation is unavailable this turn. Omit generation_model and style_snippet.",
      };
    }
    let conditioningSaved = false;
    let responseDelivered = false;
    const cancelled = () => context.abortSignal?.aborted || context.isExecutionCancelled?.() === true;
    try {
      const personas = await getCachedAllPersonas(context.guildId);
      const actor = personas.find(
        (persona) => persona.persona_id === (context.activePersonaId ?? context.tomoriState.persona_id),
      );
      if (!actor?.persona_id || actor.server_id !== context.tomoriState.server_id || !canPersonaSpeak(actor)) {
        return { success: false, error: "This interaction is unavailable for you right now." };
      }
      const spriteSelection = await resolveToolSpriteSelection(args, context, actor.persona_id);
      if (!spriteSelection.success) return spriteSelection;
      const resolution = await resolveIdentityTarget(target, context, personas);
      if (resolution.status !== "resolved") {
        return {
          success: false,
          error:
            resolution.status === "ambiguous"
              ? "The target is ambiguous. Ask which person or persona is intended."
              : "No matching target exists in this server.",
          data: resolution,
        };
      }
      const botMember = context.channel.guild.members.me;
      const permissions = botMember ? context.channel.permissionsFor(botMember) : null;
      if (
        !permissions?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.EmbedLinks,
          context.channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages,
        ])
      ) {
        return { success: false, error: "Missing permission to post an embed in this channel." };
      }
      const invokerId = resolveTriggererDiscordId(context);
      const invoker = invokerId ? await context.channel.guild.members.fetch(invokerId).catch(() => null) : null;
      if (resolution.targetType === "persona") {
        if (resolution.persona.persona_id === actor.persona_id) {
          return { success: false, error: "Choose another persona or a user." };
        }
        if (!permissions.has(PermissionFlagsBits.ReadMessageHistory)) {
          return { success: false, error: "Missing permission to read this channel's history." };
        }
        const parentId = context.channel.isThread() ? (context.channel.parentId ?? undefined) : undefined;
        const whitelist = await getCachedWhitelistStatus(
          context.guildId,
          context.channel.id,
          invoker?.roles.cache.map((role) => role.id),
          parentId,
        );
        const userId = context.internalUserId ?? context.streamContext?.triggererUserId;
        const spotlight = userId
          ? await getCachedPersonalSpotlightStatus(actor.server_id, userId, parentId ?? context.channel.id)
          : null;
        if (
          !whitelist.isTriggerAllowed ||
          !isPersonaAllowedForTrigger(whitelist, spotlight, resolution.persona.persona_id)
        ) {
          return { success: false, error: "The target persona is unavailable under this channel's access rules." };
        }
      }
      if (cancelled()) return { success: false, error: "Interaction cancelled." };
      context.streamContext ??= { disableYouTubeProcessing: false };
      context.streamContext.disableConditioningInteraction = true;
      const type = CONDITIONING_ACTION_TYPES[action];
      if (resolution.targetType === "persona" && reason) {
        const recorded = await conditioningMemoryRepository.recordEvent({
          serverId: actor.server_id,
          personaLineageId: resolution.persona.persona_lineage_id,
          actorPersonaId: actor.persona_id,
          conditioningType: type,
          actionKey: action,
          reason,
          actionText: action === "feed" ? food : null,
        });
        if (!recorded) return { success: false, error: "The interaction could not be saved." };
        conditioningSaved = true;
      }
      if (cancelled())
        return {
          success: conditioningSaved,
          message: "Interaction cancelled before delivery.",
          data: { conditioningSaved },
        };
      const targetMention =
        resolution.targetType === "user" && /^\d{17,20}$/u.test(resolution.targetId)
          ? `<@${resolution.targetId}>`
          : undefined;
      let illustration: InteractionIllustration | undefined;
      if (model) {
        illustration = permissions.has(PermissionFlagsBits.AttachFiles)
          ? await illustrateInteraction(context, {
              actor,
              target: resolution.targetType === "persona" ? resolution.persona : resolution.targetId,
              action,
              food,
              model,
              styleSnippet: style_snippet,
            })
          : { error: { descriptionKey: "commands.conditioning.shared.image_attach_permission" } };
      }
      if (cancelled())
        return {
          success: conditioningSaved,
          message: "Interaction cancelled before delivery.",
          data: { conditioningSaved },
        };
      const post = buildConditioningInteractionPost(
        {
          locale: context.locale,
          type,
          actionKey: action,
          actorLabel: escapeMarkdown(actor.persona_nickname),
          targetName: resolution.displayLabel,
          targetMention,
          reasonText: reason,
          extraContext: { food_text: action === "feed" ? ` \`${food}\`` : "" },
          footerKey:
            resolution.targetType === "persona"
              ? CONDITIONING_FOOTER_LOCALE_KEYS[type]
              : "commands.conditioning.shared.user_footer",
        },
        illustration,
      );
      suppressNextSelfReply(context.channel.id);
      const outcome = await sendPersonaPost(
        { ...buildToolPersonaPostContext(context, actor), appearance: spriteSelection.appearance },
        { ...post, flags: MessageFlags.SuppressNotifications },
      );
      if (outcome.status !== "sent") {
        log.warn("Conditioning interaction was not delivered", outcome.error, {
          errorType: "conditioning_interaction_delivery_failed",
          metadata: {
            outcome: outcome.status,
            guildId: context.guildId,
            action,
            channelId: context.channel.id,
          },
        });
        if (cancelled())
          return {
            success: conditioningSaved,
            message: "Interaction cancelled before delivery.",
            data: { conditioningSaved },
          };
        return conditioningSaved
          ? {
              success: true,
              responseDelivered: false,
              message: "The interaction was saved but could not be posted; do not repeat it.",
              data: { conditioningSaved, responseDelivered: false },
            }
          : { success: false, error: "The interaction could not be posted." };
      }
      const message = outcome.message;
      responseDelivered = true;
      if (illustration?.image) await recordGeneratedImage(context, message.id, illustration.image, reason);
      else if (illustration) rememberInteractionImageError(message.id, illustration.error);
      if (resolution.targetType === "persona" && canPersonaSpeak(resolution.persona) && !cancelled()) {
        await tomoriChat({
          client: context.client,
          message,
          isFromQueue: false,
          isManuallyTriggered: true,
          selectedPersonaId: resolution.persona.persona_id,
          conditioningInteraction: { actorType: "persona", type, action },
          isPersonaJob: true,
          textQuotaSource: "system",
          manualTriggerInvoker:
            invoker && !invoker.user.bot
              ? { userDiscId: invoker.id, username: invoker.user.username, locale: context.locale, member: invoker }
              : undefined,
          borrowsTriggerMessage: !invoker || invoker.user.bot,
          injectedContextItems: [
            buildConditioningInteractionEvent({
              actorName: actor.persona_nickname,
              targetName: resolution.displayLabel,
              action,
              reason,
              food,
              messageId: message.id,
            }),
          ],
        });
      }
      return {
        success: true,
        responseDelivered: true,
        message: `The ${action} interaction was delivered to ${resolution.displayLabel}. Continue without repeating the gesture.`,
        data: {
          action,
          target: resolution.displayLabel,
          message_id: message.id,
          ...(model ? { image_attached: !!illustration?.image, ...illustration?.image?.source } : {}),
        },
      };
    } catch (error) {
      await log.error("Failed to perform a conditioning interaction", error, {
        errorType: "conditioning_interaction_failed",
        metadata: { guildId: context.guildId, action },
      });
      return conditioningSaved || responseDelivered
        ? {
            success: true,
            responseDelivered,
            message: "The interaction was partially completed; do not repeat it.",
            data: { conditioningSaved, responseDelivered },
          }
        : { success: false, error: "The interaction could not be completed." };
    }
  }
}
