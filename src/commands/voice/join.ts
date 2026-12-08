import {
  ChannelType,
  MessageFlags,
  Events,
  type ChatInputCommandInteraction,
  type Client,
  type SlashCommandSubcommandBuilder,
  type VoiceState,
} from "discord.js";
import { elevenLabsVoiceErrorKey, isElevenLabsVoiceFailure } from "@/utils/audio/elevenLabsVoiceClone";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { botSendBlockNotice, resolveBotSendBlock, type BotSendBlock } from "@/utils/discord/botSendBlock";
import { getCachedMainPersona } from "@/utils/cache/tomoriStateCache";
import { ColorCode, log } from "@/utils/misc/logger";
import type { UserRow } from "@/types/db/schema";
import { localizer } from "@/utils/text/localizer";
import {
  canControlVoiceSession,
  canOperateVoice,
  discloseVoiceRoom,
  finishVoiceJoinAttempt,
  getVoiceOwnerSignal,
  getVoiceSession,
  isVoiceRoomReady,
  moveVoiceSession,
  startVoiceJoinAttempt,
  startVoiceSession,
} from "@/utils/voice/voiceSession";
import { applyVoiceTranscriptionProbe, attachVoiceTurnRunner } from "@/utils/voice/voiceTurnRunner";
import { checkVoiceJoin, voiceJoinSelection, warmVoiceJoin } from "@/utils/voice/voiceJoinReadiness";
import { getVoiceRoomIssues } from "@/utils/voice/voiceRoom";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("join")
    .setDescription(localizer("en-US", "commands.voice.join.description"))
    .addChannelOption((option) =>
      option
        .setName("channel")
        .setDescription(localizer("en-US", "commands.voice.join.channel_description"))
        .addChannelTypes(ChannelType.GuildVoice),
    )
    .addBooleanOption((option) =>
      option.setName("diagnostics").setDescription(localizer("en-US", "commands.voice.join.diagnostics_description")),
    );

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  const startedAt = performance.now();
  const guild = interaction.guild;
  const requestedChannelId = guild?.voiceStates.cache.get(interaction.user.id)?.channelId;
  const active = guild ? getVoiceSession(guild.id) : undefined;
  const origin = active?.room;
  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  const issueText = (issue: string) =>
    localizer(
      locale,
      isElevenLabsVoiceFailure(issue) ? elevenLabsVoiceErrorKey(issue) : `commands.voice.join.${issue}`,
    );
  const warn = async (...issues: string[]) => {
    await interaction.editReply({
      embeds: [
        createStandardEmbed(locale, {
          color: ColorCode.WARN,
          titleKey: "commands.voice.join.unavailable_title",
          description: issues.map((issue) => `- ${issueText(issue)}`).join("\n"),
        }),
      ],
    });
  };
  const warnNoticeBlocked = async (block: BotSendBlock) => {
    await interaction.editReply({
      embeds: [createStandardEmbed(locale, { ...botSendBlockNotice(block), color: ColorCode.WARN })],
    });
  };
  if (!guild) return warn("guild_only_description");
  if (!canOperateVoice(guild.id)) return warn("failed_description");
  if (active !== getVoiceSession(guild.id) || origin !== active?.room) return warn("setup_changed");
  const selectedChannelId = interaction.options.getChannel("channel")?.id;
  const diagnostics = interaction.options.getBoolean("diagnostics") ?? origin?.diagnosticsEnabled ?? false;
  const attempt = startVoiceJoinAttempt(guild.id, interaction.user.id, selectedChannelId ?? requestedChannelId);
  if (!attempt) return warn("already_starting");

  const { controller } = attempt;
  const ownerSignal = getVoiceOwnerSignal();
  const attemptSignal = ownerSignal ? AbortSignal.any([controller.signal, ownerSignal]) : controller.signal;
  const preflightSignal = origin ? AbortSignal.any([attemptSignal, origin.controller.signal]) : attemptSignal;
  try {
    const member = await guild.members.fetch(interaction.user.id);
    if (attemptSignal.aborted || (requestedChannelId && member.voice.channelId !== requestedChannelId)) {
      return await warn("room_changed");
    }
    const callerRoomId = member.voice.channelId;
    const room = selectedChannelId ? guild.channels.cache.get(selectedChannelId) : member.voice.channel;
    if (!room) return await warn("not_in_voice_description");
    if (room.type !== ChannelType.GuildVoice) return await warn("unsupported_room");
    if (!active && callerRoomId !== room.id) return await warn("join_selected_room");
    if (active) {
      if (!isVoiceRoomReady(active)) return await warn("already_starting");
      if (active.channelId === room.id) return await warn("already_listening");
      if (!canControlVoiceSession(active, member)) return await warn("move_forbidden");
    }

    const client = interaction.client;
    const onVoiceState = (_previous: VoiceState, next: VoiceState) => {
      if (next.guild.id === guild.id && next.id === member.id && next.channelId !== callerRoomId) controller.abort();
    };
    const onShardDisconnect = (_event: unknown, shardId: number) => {
      if (shardId === guild.shardId) controller.abort();
    };
    client.on(Events.VoiceStateUpdate, onVoiceState);
    client.on(Events.ShardDisconnect, onShardDisconnect);
    try {
      const stillInRoom = () => !attemptSignal.aborted && member.voice.channelId === callerRoomId;
      const canStart = () =>
        stillInRoom() &&
        !preflightSignal.aborted &&
        canOperateVoice(guild.id) &&
        getVoiceSession(guild.id) === active &&
        (!active || (isVoiceRoomReady(active) && canControlVoiceSession(active, member)));
      const check = () => checkVoiceJoin(room, member, userData, interaction.id, diagnostics, preflightSignal);
      const initial = await check();
      if (!stillInRoom()) return await warn("room_changed");
      if (initial.noticeBlock) return await warnNoticeBlocked(initial.noticeBlock);
      if (!initial.ready) return await warn(...initial.issues);
      if (!canStart()) return await warn("setup_changed");

      const { ready } = initial;
      const selection = voiceJoinSelection(ready);
      try {
        await interaction.editReply({
          embeds: [
            createStandardEmbed(locale, {
              titleKey: "commands.voice.join.warming_title",
              descriptionKey: active
                ? "commands.voice.join.move_warming_description"
                : "commands.voice.join.warming_description",
              color: ColorCode.INFO,
            }),
          ],
        });
      } catch (error) {
        log.warn("Voice join progress acknowledgement failed", error, { metadata: { guildId: guild.id } });
        return;
      }
      const noticeBlock = () => resolveBotSendBlock(room, guild.members.me);
      const canWarmRoom = () =>
        canStart() && getVoiceRoomIssues(room, member, ready.transcripts, diagnostics).length === 0 && !noticeBlock();
      const voiceEnabled = async () => (await getCachedMainPersona(guild.id))?.config.voice_message_enabled === true;
      const canWarm = async () => canWarmRoom() && (await voiceEnabled()) && canWarmRoom();
      const warmupStartedAt = performance.now();
      const transcriptionProbe = { batchOnlyRoutes: new Set<string>(), socketOpenMs: 0 };
      const warmupIssue = await warmVoiceJoin(ready, room, member, preflightSignal, canWarm, transcriptionProbe);
      const warmupMs = performance.now() - warmupStartedAt;
      if (!stillInRoom()) return await warn("room_changed");
      const block = noticeBlock();
      if (block) return await warnNoticeBlocked(block);
      if (!(await voiceEnabled())) return await warn("permission_disabled");
      if (!canWarmRoom()) return await warn("setup_changed");
      if (warmupIssue) return await warn(warmupIssue);
      const latest = await check();
      if (!stillInRoom()) return await warn("room_changed");
      if (latest.noticeBlock) return await warnNoticeBlocked(latest.noticeBlock);
      if (!latest.ready) return await warn(...latest.issues);
      if (!Bun.deepEquals(selection, voiceJoinSelection(latest.ready)) || !canWarmRoom()) {
        return await warn("setup_changed");
      }

      const connectingAt = performance.now();
      const { transcripts } = latest.ready;
      const disclosure = {
        attemptSignal,
        canListen: () => stillInRoom() && getVoiceRoomIssues(room, member, transcripts, diagnostics).length === 0,
        joinTiming: diagnostics
          ? { startedAt, warmupMs, connectingAt, sttSocketOpenMs: transcriptionProbe.socketOpenMs }
          : undefined,
      };
      if (active) {
        const moved = await moveVoiceSession(active, room, transcripts, locale, diagnostics, disclosure);
        if (moved === "restored") return await warn("move_restored");
        if (moved === "failed")
          return await warn(member.voice.channelId === callerRoomId ? "move_failed" : "room_changed");
        applyVoiceTranscriptionProbe(active, transcriptionProbe);
      } else {
        const session = startVoiceSession({ client, voiceChannel: room, signal: attemptSignal, diagnostics });
        attachVoiceTurnRunner(session);
        applyVoiceTranscriptionProbe(session, transcriptionProbe);
        if (!(await discloseVoiceRoom(session, room, transcripts, locale, disclosure))) {
          return await warn(member.voice.channelId === callerRoomId ? "notice_failed" : "room_changed");
        }
      }

      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.voice.join.success_title",
        descriptionKey: "commands.voice.join.success_description",
        descriptionVars: { room: `<#${room.id}>` },
        color: ColorCode.SUCCESS,
      });
    } finally {
      client.off(Events.VoiceStateUpdate, onVoiceState);
      client.off(Events.ShardDisconnect, onShardDisconnect);
    }
  } catch (error) {
    log.warn("Voice join failed", error, { metadata: { guildId: guild.id } });
    await warn(attemptSignal.aborted ? "room_changed" : "failed_description");
  } finally {
    finishVoiceJoinAttempt(guild.id, attempt);
  }
}
