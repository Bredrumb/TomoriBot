import { type InteractionEditReplyOptions, type ModalSubmitInteraction, MessageFlags } from "discord.js";
import type { StandardEmbedOptions } from "@/types/discord/embed";
import { createStandardEmbed, prepareEmbedModalButtons } from "@/utils/discord/embedHelper";
import { logDiscordErrorNotice } from "@/utils/discord/ui/errorNotice";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { classifyDiscordDeliveryFailure } from "@/utils/discord/webhook/deliveryOutcome";
import { ColorCode, log } from "@/utils/misc/logger";

export async function uploadGeneratedMedia(
  interaction: ModalSubmitInteraction,
  locale: string,
  payload: InteractionEditReplyOptions,
  recoveryTips: (keys: string[]) => Promise<string[]>,
  recoveryOptions?: () => Pick<StandardEmbedOptions, "footerKey" | "files">,
) {
  try {
    return await interaction.editReply(payload);
  } catch (error) {
    const outcome = classifyDiscordDeliveryFailure(error);
    log.warn("Generated media upload failed", error, { metadata: { interactionId: interaction.id, outcome } });
    const options = {
      titleKey: "commands.generate.delivery_failed_title",
      descriptionKey:
        outcome === "unconfirmed" ? "commands.generate.delivery_unconfirmed" : "commands.generate.delivery_failed",
      color: ColorCode.ERROR,
      tipKeys: await recoveryTips(["genai.tips.check_media_delivery"]),
    };
    try {
      if (outcome === "unconfirmed") {
        const buttons = prepareEmbedModalButtons(locale, options, "Media delivery");
        const message = await interaction.followUp({
          embeds: [createStandardEmbed(locale, options)],
          components: buttons.components,
          flags: MessageFlags.Ephemeral,
        });
        logDiscordErrorNotice(locale, options, { interactionId: interaction.id });
        buttons.attach(message, async () => {
          if (buttons.disabledRow)
            await interaction.webhook.editMessage(message.id, { components: [buttons.disabledRow] });
        });
      } else {
        await replyInfoEmbed(interaction, locale, { ...options, ...recoveryOptions?.() });
      }
    } catch (noticeError) {
      log.warn("Could not report generated media delivery", noticeError, {
        metadata: { interactionId: interaction.id },
      });
    }
    return null;
  }
}
