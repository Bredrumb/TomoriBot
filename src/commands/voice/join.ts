import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type SlashCommandSubcommandBuilder,
  type TextChannel,
} from "discord.js";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { localizedStatusTitle } from "@/utils/discord/ui/statusTitle";
import { ColorCode, log } from "@/utils/misc/logger";
import type { UserRow } from "@/types/db/schema";
import { localizer } from "@/utils/text/localizer";
import { startVoiceSession } from "@/utils/voice/voiceSession";
import { attachVoiceTurnRunner } from "@/utils/voice/voiceTurnRunner";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand.setName("join").setDescription(localizer("en-US", "commands.voice.join.description"));

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!interaction.guild) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.join.guild_only_title",
      descriptionKey: "commands.voice.join.guild_only_description",
      color: ColorCode.WARN,
    });
    return;
  }

  const member = (await interaction.guild.members.fetch(interaction.user.id)) as GuildMember;
  const voiceChannel = member.voice.channel;
  if (!voiceChannel) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.join.not_in_voice_title",
      descriptionKey: "commands.voice.join.not_in_voice_description",
      color: ColorCode.WARN,
    });
    return;
  }

  const connectedText = interaction.guild.channels.cache.find(
    (channel): channel is TextChannel => channel.type === ChannelType.GuildText && channel.parentId === voiceChannel.id,
  );
  // Resolve the attached chat by id because discord.js types VoiceChannel.parent as category-only.
  const parentChannel = interaction.guild.channels.cache.get(voiceChannel.parentId ?? "");
  const parentText = parentChannel?.type === ChannelType.GuildText ? parentChannel : null;
  const commandChannel = interaction.channel;
  const textChannel =
    (commandChannel?.isVoiceBased() ? commandChannel : null) ?? connectedText ?? parentText ?? commandChannel;
  if (
    !textChannel ||
    (textChannel.type !== ChannelType.GuildVoice &&
      textChannel.type !== ChannelType.GuildStageVoice &&
      textChannel.type !== ChannelType.GuildText &&
      textChannel.type !== ChannelType.PublicThread &&
      textChannel.type !== ChannelType.PrivateThread)
  ) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.join.needs_text_channel_title",
      descriptionKey: "commands.voice.join.needs_text_channel_description",
      color: ColorCode.WARN,
    });
    return;
  }
  log.info(
    `Voice join in guild ${interaction.guildId}: voice #${voiceChannel.name}, transcripts -> #${textChannel.name} (${textChannel.isVoiceBased() ? "voice channel text chat" : connectedText ? "nested voice text chat" : parentText ? "parent text channel" : "command channel"})`,
  );

  try {
    const session = await startVoiceSession({
      client: interaction.client,
      voiceChannel,
      pairedChannel: textChannel,
    });
    attachVoiceTurnRunner(session);

    const embed = new EmbedBuilder()
      .setColor(ColorCode.SUCCESS)
      .setTitle(localizedStatusTitle(locale, "commands.voice.join.success_title", ColorCode.SUCCESS))
      .setDescription(localizer(locale, "commands.voice.join.success_description"))
      .addFields(
        { name: localizer(locale, "commands.voice.join.field_channel"), value: `#${voiceChannel.name}`, inline: true },
        {
          name: localizer(locale, "commands.voice.join.field_answers_in"),
          value: `#${textChannel.name}`,
          inline: true,
        },
      );
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.join.failed_title",
      descriptionKey: "commands.voice.join.failed_description",
      color: ColorCode.ERROR,
    });
    throw error;
  }
}
