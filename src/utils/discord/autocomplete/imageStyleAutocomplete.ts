import {
  MessageFlags,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import type { StandardEmbedOptions } from "@/types/discord/embed";
import { imageStyleNameKey, type ImageStyleSnippet } from "@/types/imageStyleSnippet";
import { getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { configRepository } from "@/utils/db/repositories";
import { replyInfoEmbed, safeSelectOptionText } from "@/utils/discord/ui/interactionCore";
import { resolveImageStyleSnippet } from "@/utils/image/imageStyle";
import { ColorCode } from "@/utils/misc/logger";

export async function respondWithImageStyleChoices(interaction: AutocompleteInteraction): Promise<void> {
  const state = await getCachedTomoriState(interaction.guildId ?? interaction.user.id);
  const styles = state ? await configRepository.loadImageStyleSnippets(state.server_id) : [];
  const query = imageStyleNameKey(interaction.options.getFocused().trim());
  await interaction.respond(
    styles
      .filter(
        ({ name, purpose }) => imageStyleNameKey(name).includes(query) || imageStyleNameKey(purpose).includes(query),
      )
      .map(({ name, purpose }) => ({ name: safeSelectOptionText(`${name} (${purpose})`), value: name })),
  );
}

export async function resolveImageStyleOption(
  interaction: ChatInputCommandInteraction,
  serverId: number,
  locale: string,
  submission?: ModalSubmitInteraction,
  recoveryOptions?: () => Pick<StandardEmbedOptions, "footerKey" | "files">,
): Promise<ImageStyleSnippet | undefined | false> {
  const name = interaction.options.getString("style_snippet");
  if (name === null) return undefined;
  const style = await resolveImageStyleSnippet(serverId, name);
  if (!("errorKey" in style)) return style;
  await replyInfoEmbed(submission ?? interaction, locale, {
    titleKey: "commands.generate.image.style_unavailable_title",
    descriptionKey: style.errorKey,
    color: ColorCode.WARN,
    flags: MessageFlags.Ephemeral,
    ...recoveryOptions?.(),
  });
  return false;
}
