import type { ChatInputCommandInteraction, Client, SlashCommandSubcommandBuilder } from "discord.js";
import type { UserRow } from "@/types/db/schema";
import { deleteChannelShortTermMemory } from "@/utils/cache/shortTermMemoryCache";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { ColorCode } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import {
  cancelVoiceStmWrites,
  getVoiceSession,
  isVoiceRoomReady,
  refreshVoiceConversation,
} from "@/utils/voice/voiceSession";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand.setName("refresh").setDescription(localizer("en-US", "commands.voice.refresh.description"));

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  const guild = interaction.guild;
  const session = guild && getVoiceSession(guild.id);
  const unavailable = () =>
    replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.say.unavailable_title",
      descriptionKey: "commands.voice.say.unavailable_description",
      color: ColorCode.WARN,
    });
  if (!guild || !session) return unavailable();
  const room = session.room;
  const inCall = () =>
    session.room === room &&
    isVoiceRoomReady(session) &&
    guild.voiceStates.cache.get(interaction.user.id)?.channelId === room.channelId &&
    guild.members.me?.voice.channelId === room.channelId &&
    (!session.live || session.live.speakerId === interaction.user.id);
  if (!inCall()) return unavailable();
  await interaction.deferReply();
  if (!inCall()) return unavailable();

  if (session.live) {
    if (!(await session.live.refresh())) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.voice.refresh.failed_title",
        descriptionKey: "commands.voice.refresh.live_failed",
        color: ColorCode.WARN,
      });
      return;
    }
  } else {
    refreshVoiceConversation(session);
  }
  cancelVoiceStmWrites(guild, room.channelId);
  if (!(await deleteChannelShortTermMemory(room.channelId))) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.refresh.failed_title",
      descriptionKey: "commands.voice.refresh.stm_failed",
      color: ColorCode.WARN,
    });
    return;
  }
  await replyInfoEmbed(interaction, locale, {
    titleKey: "commands.voice.refresh.title",
    descriptionKey: "commands.voice.refresh.response",
    descriptionVars: { room: `<#${room.channelId}>` },
    footerKey: "commands.voice.refresh.footer",
    color: ColorCode.SECTION,
  });
}
