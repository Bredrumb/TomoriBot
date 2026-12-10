import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { ColorCode } from "@/utils/misc/logger";
import type { UserRow } from "@/types/db/schema";
import { localizer } from "@/utils/text/localizer";
import {
  cancelVoiceJoinAttempt,
  canControlVoiceSession,
  getVoiceJoinAttempt,
  getVoiceSession,
  stopVoiceSession,
} from "@/utils/voice/voiceSession";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand.setName("leave").setDescription(localizer("en-US", "commands.voice.leave.description"));

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  const { guild } = interaction;
  const requestedSession = guild && getVoiceSession(guild.id);
  const pending = guild && getVoiceJoinAttempt(guild.id);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!guild) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.join.guild_only_title",
      descriptionKey: "commands.voice.join.guild_only_description",
      color: ColorCode.WARN,
    });
    return;
  }

  const member = await guild.members.fetch(interaction.user.id);
  const session =
    requestedSession ?? (pending && getVoiceJoinAttempt(guild.id) === pending ? getVoiceSession(guild.id) : undefined);
  const outcome = session
    ? canControlVoiceSession(session, member)
      ? stopVoiceSession(guild.id, session)
        ? "left"
        : "missing"
      : "forbidden"
    : cancelVoiceJoinAttempt(member, pending ?? undefined);
  await replyInfoEmbed(
    interaction,
    locale,
    outcome === "left"
      ? {
          titleKey: "commands.voice.leave.success_title",
          descriptionKey: "commands.voice.leave.success_description",
          color: ColorCode.SUCCESS,
        }
      : outcome === "cancelled"
        ? {
            titleKey: "commands.voice.leave.cancelled_title",
            color: ColorCode.SUCCESS,
          }
        : {
            titleKey:
              outcome === "forbidden"
                ? "commands.voice.leave.forbidden_title"
                : "commands.voice.leave.not_connected_title",
            descriptionKey:
              outcome === "forbidden"
                ? "commands.voice.leave.forbidden_description"
                : "commands.voice.leave.not_connected_description",
            color: ColorCode.WARN,
          },
  );
}
