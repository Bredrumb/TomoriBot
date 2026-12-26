import {
  type ActionRowBuilder,
  type AttachmentBuilder,
  type ButtonBuilder,
  EmbedBuilder,
  escapeMarkdown,
  LimitedCollection,
} from "discord.js";
import type { ConditioningType } from "@/types/db/schema";
import { CONDITIONING_ACTION_LOCALE_KEYS, type ConditioningActionKey } from "@/utils/conditioning/conditioning";
import type { InteractionIllustration, InteractionImageError } from "@/utils/conditioning/conditioningImage";
import { buildConditioningRouteId } from "@/utils/discord/conditioningPanelCatalog";
import { generatedImageFiles } from "@/utils/discord/generatedImageMessage";
import { buildTextDisplayModalRow } from "@/utils/discord/textDisplayModal";
import { localizedStatusTitle } from "@/utils/discord/ui/statusTitle";
import { ColorCode } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";

// Darker shades of the interaction colors, so an ignored attempt reads as the same action falling flat.
const IGNORED_COLORS: Record<ConditioningType, `#${string}`> = {
  reward: "#8C0A70",
  punish: "#7B241C",
};

export function buildConditioningIgnoredEmbed(params: {
  locale: string;
  type: ConditioningType;
  actionKey: ConditioningActionKey;
  targetName: string;
  expiresAt: Date;
}): EmbedBuilder {
  const vars = { bot: params.targetName };
  const until = localizer(params.locale, "commands.conditioning.shared.ignored_until", {
    ...vars,
    time: `<t:${Math.floor(params.expiresAt.getTime() / 1000)}:R>`,
  });
  return new EmbedBuilder()
    .setTitle(localizer(params.locale, "commands.conditioning.shared.ignored_title", vars))
    .setColor(IGNORED_COLORS[params.type])
    .setDescription(
      `${localizer(params.locale, CONDITIONING_ACTION_LOCALE_KEYS[params.actionKey].ignored_description, vars)}\n-# ${until}`,
    );
}

interface InteractionEmbedOptions {
  locale: string;
  type: ConditioningType;
  actionKey: ConditioningActionKey;
  actorLabel: string;
  targetName: string;
  targetMention?: string;
  reasonText: string;
  extraContext?: Record<string, string>;
  footerKey: string | null;
}

export function buildConditioningInteractionEmbed(
  params: InteractionEmbedOptions,
  imageFilename?: string,
): EmbedBuilder {
  const keys = CONDITIONING_ACTION_LOCALE_KEYS[params.actionKey];
  const titleKeys = keys.embed_titles;
  const titleKey = titleKeys[Math.floor(Math.random() * titleKeys.length)];
  const color = params.type === "reward" ? ColorCode.AFFECTION : ColorCode.ERROR;
  const embed = new EmbedBuilder()
    .setTitle(localizedStatusTitle(params.locale, titleKey, color))
    .setColor(color)
    .setDescription(
      localizer(
        params.locale,
        params.reasonText.length > 0 && !imageFilename ? keys.embed_description_with_reason : keys.embed_description,
        {
          user: params.actorLabel,
          bot: params.targetMention ?? params.targetName,
          reason: escapeMarkdown(params.reasonText),
          ...params.extraContext,
        },
      ),
    );

  if (imageFilename) embed.setImage(`attachment://${imageFilename}`);
  if (params.footerKey && (params.reasonText || params.extraContext?.duration)) {
    embed.setFooter({
      text: localizer(params.locale, params.footerKey, { bot: params.targetName, ...params.extraContext }),
    });
  }
  return embed;
}

export interface ConditioningPost {
  embeds: EmbedBuilder[];
  files?: AttachmentBuilder[];
  components?: ActionRowBuilder<ButtonBuilder>[];
  withComponents?: boolean;
}

const IMAGE_ERROR_TTL_MS = 15 * 60_000;
const imageErrors = new LimitedCollection<string, InteractionImageError>({ maxSize: 512 });

export function rememberInteractionImageError(messageId: string, error: InteractionImageError): void {
  imageErrors.set(messageId, error);
  setTimeout(() => imageErrors.delete(messageId), IMAGE_ERROR_TTL_MS).unref();
}

export function getInteractionImageError(messageId: string): InteractionImageError | undefined {
  return imageErrors.get(messageId);
}

export function buildConditioningInteractionPost(
  params: InteractionEmbedOptions,
  illustration?: InteractionIllustration,
): ConditioningPost {
  const embeds = [buildConditioningInteractionEmbed(params, illustration?.image?.filename)];
  if (!illustration) return { embeds };

  const { locale, reasonText } = params;
  if (!illustration.image) {
    const embed = embeds[0];
    embed.setDescription(
      `${embed.data.description}\n-# ${localizer(locale, "commands.conditioning.shared.image_unavailable")}`,
    );
    const button = {
      customId: buildConditioningRouteId({ action: "image-error", locale }),
      label: localizer(locale, "commands.conditioning.shared.image_error_button"),
    };
    return { embeds, components: [buildTextDisplayModalRow([button])], withComponents: true };
  }
  const buttons = [];
  if (reasonText) {
    buttons.push({
      customId: buildConditioningRouteId({ action: "reason", locale }),
      label: localizer(locale, "commands.conditioning.shared.reason_button"),
    });
  }
  if (illustration.standIn) {
    buttons.push({
      customId: buildConditioningRouteId({ action: "stand-in", locale, subject: illustration.standIn }),
      label: localizer(locale, "commands.conditioning.shared.stand_in_button"),
    });
  }
  return {
    embeds,
    files: generatedImageFiles(illustration.image),
    ...(buttons.length ? { components: [buildTextDisplayModalRow(buttons)], withComponents: true } : {}),
  };
}
