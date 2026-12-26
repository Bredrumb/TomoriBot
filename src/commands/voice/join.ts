import {
  ChannelType,
  MessageFlags,
  Events,
  escapeMarkdown,
  GatewayIntentBits,
  PermissionFlagsBits,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type SlashCommandSubcommandBuilder,
  type VoiceState,
} from "discord.js";
import { hasLiveCredential } from "@/providers/google/geminiLive";
import { resolveProviderErrorFooter, TOMORIBOT_ERROR_FOOTER_KEY } from "@/utils/discord/stream/errorUi";
import { voiceFailureEmbed } from "@/utils/speech/voiceMessageFailure";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { botSendBlockNotice, resolveBotSendBlock, type BotSendBlock } from "@/utils/discord/botSendBlock";
import { getCachedAllPersonas, getRecordedDbError } from "@/utils/cache/tomoriStateCache";
import { canPersonaSpeak } from "@/utils/persona/personaAccess";
import { getCachedUserRow } from "@/utils/cache/userCache";
import { rankedPersonaChoices } from "@/utils/discord/autocomplete/personaAutocomplete";
import { generationPersonaOptionValue, resolveGenerationPersona } from "@/utils/persona/personaOptionValue";
import { ColorCode, log } from "@/utils/misc/logger";
import { PrivacyLevel, type TomoriState, type UserRow } from "@/types/db/schema";
import { formatPresenceActivity } from "@/utils/text/context/history";
import { localizer, resolveSupportedLocale } from "@/utils/text/localizer";
import {
  canControlVoiceSession,
  canOperateVoice,
  finishVoiceJoinAttempt,
  getVoiceOwnerSignal,
  getVoiceSession,
  isVoiceRoomReady,
  moveVoiceSession,
  openVoiceRoom,
  startVoiceJoinAttempt,
  startVoiceSession,
  stopVoiceSession,
} from "@/utils/voice/voiceSession";
import { applyVoiceTranscriptionProbe, attachVoiceTurnRunner } from "@/utils/voice/voiceTurnRunner";
import {
  checkVoiceJoin,
  checkVoiceJoinPrivacy,
  type VoiceJoinIssue,
  voiceJoinSelection,
  warmVoiceJoin,
} from "@/utils/voice/voiceJoinReadiness";
import { joinGeminiLiveRoom } from "@/utils/voice/liveVoiceRoom";
import {
  evaluateVoiceTriggerAccess,
  getCachedVoicePersona,
  getVoiceRoomIssues,
  isSoloVoiceCaller,
  isVoicePersona,
  voiceRoomParticipantIds,
} from "@/utils/voice/voiceRoom";
import type { RecordVoiceModel, VoiceJoinTiming } from "@/utils/voice/voiceDiagnostics";

const VOICE_SETUP_ISSUES = new Set<VoiceJoinIssue>([
  "bot_caption_permissions",
  "text_model",
  "text_key",
  "text_endpoint",
  "stt_model",
  "stt_key",
  "stt_endpoint",
  "speech_model",
  "speech_key",
  "speech_voice",
  "speech_reference_transcript",
  "speech_endpoint",
]);

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("join")
    .setDescription(localizer("en-US", "commands.voice.join.description"))
    .addStringOption((option) =>
      option
        .setName("mode")
        .setDescription(localizer("en-US", "commands.voice.join.mode_description"))
        .setRequired(true)
        .addChoices(
          { name: localizer("en-US", "commands.voice.join.default_option"), value: "default" },
          { name: localizer("en-US", "commands.voice.join.minimal_option"), value: "minimal" },
          { name: localizer("en-US", "commands.voice.join.live_option"), value: "live" },
        ),
    )
    .addChannelOption((option) =>
      option
        .setName("channel")
        .setDescription(localizer("en-US", "commands.voice.join.channel_description"))
        .addChannelTypes(ChannelType.GuildVoice),
    )
    .addStringOption((option) =>
      option
        .setName("persona")
        .setDescription(localizer("en-US", "commands.voice.join.persona_description"))
        .setAutocomplete(true),
    )
    .addBooleanOption((option) =>
      option.setName("diagnostics").setDescription(localizer("en-US", "commands.voice.join.diagnostics_description")),
    )
    .addBooleanOption((option) =>
      option.setName("stay").setDescription(localizer("en-US", "commands.voice.join.stay_description")),
    )
    .addBooleanOption((option) =>
      option.setName("nudges").setDescription(localizer("en-US", "commands.voice.join.nudges_description")),
    )
    .addUserOption((option) =>
      option
        .setName("whitelist_bot")
        .setDescription(localizer("en-US", "commands.voice.join.whitelist_bot_description")),
    );

export async function autocomplete(_client: Client, interaction: AutocompleteInteraction): Promise<void> {
  const { guild, user } = interaction;
  const channelId = interaction.options.get("channel")?.value ?? guild?.voiceStates.cache.get(user.id)?.channelId;
  if (!guild || typeof channelId !== "string") return interaction.respond([]);
  const room = guild.channels.cache.get(channelId);
  if (room?.type !== ChannelType.GuildVoice) return interaction.respond([]);
  const caller = await guild.members.fetch(user.id);
  if (!room.permissionsFor(caller).has(PermissionFlagsBits.ViewChannel)) return interaction.respond([]);
  const active = getVoiceSession(guild.id);
  if (active && !canControlVoiceSession(active, caller)) return interaction.respond([]);
  const [personas, row] = await Promise.all([getCachedAllPersonas(guild.id), getCachedUserRow(user.id)]);
  if (!personas.length || getRecordedDbError(guild.id)) return interaction.respond([]);
  const access = await evaluateVoiceTriggerAccess(room, caller, row?.user_id ?? null, interaction.id, personas);
  if (access.rejectedByWhitelist) return interaction.respond([]);
  const eligible = personas.filter(
    (persona) =>
      !!persona.persona_id &&
      (active ? isVoicePersona(active, persona) : canPersonaSpeak(persona)) &&
      (!access.allowedPersonaIds || access.allowedPersonaIds.has(persona.persona_id)),
  );
  return interaction.respond(rankedPersonaChoices(interaction, eligible, generationPersonaOptionValue));
}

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

  const issueText = (issue: VoiceJoinIssue) => {
    if (typeof issue !== "string")
      return localizer(locale, `commands.voice.join.${issue.key}`, { seconds: issue.seconds });
    return localizer(locale, `commands.voice.join.${issue}`);
  };
  const issueList = (issues: VoiceJoinIssue[]) => issues.map((issue) => `- ${issueText(issue)}`).join("\n");
  const replyWarning = async (titleKey: string, description: string) => {
    await interaction.editReply({
      embeds: [
        createStandardEmbed(locale, {
          color: ColorCode.WARN,
          titleKey,
          description,
        }),
      ],
    });
  };
  const warn = (...issues: VoiceJoinIssue[]) =>
    replyWarning("commands.voice.join.unavailable_title", issueList(issues));
  const warnSendBlocked = async (block: BotSendBlock) => {
    await interaction.editReply({
      embeds: [createStandardEmbed(locale, { ...botSendBlockNotice(block), color: ColorCode.WARN })],
    });
  };
  if (!guild) return warn("guild_only_description");
  if (!canOperateVoice(guild.id)) return warn("failed_description");
  const selectedChannelId = interaction.options.getChannel("channel")?.id;
  const personaOption = interaction.options.getString("persona");
  let personaId = active?.personaId;
  if (personaOption !== null) {
    const personas = await getCachedAllPersonas(guild.id);
    if (getRecordedDbError(guild.id)) return warn("access_unavailable");
    personaId = resolveGenerationPersona(personas, personaOption)?.persona_id;
    if (!personaId) return warn("invalid_persona");
  }
  if (active !== getVoiceSession(guild.id) || origin !== active?.room) return warn("setup_changed");
  const diagnostics = interaction.options.getBoolean("diagnostics") ?? origin?.diagnosticsEnabled ?? false;
  const mode = interaction.options.getString("mode", true);
  const trackCallerRoom = !selectedChannelId || !!active || mode === "live";
  const minimal = mode === "minimal";
  const peer = interaction.options.getUser("whitelist_bot");
  const peerBotId = peer?.id ?? origin?.peerBotId;
  if (peer && (!peer.bot || peer.id === interaction.client.user.id)) return warn("invalid_peer");
  if (mode === "live" && peerBotId) return warn("live_turn_options");
  const requestedStay = interaction.options.getBoolean("stay");
  if (mode === "live" && requestedStay === true) return warn("live_stay");
  const stay = requestedStay ?? origin?.stay ?? false;
  const requestedNudges = interaction.options.getBoolean("nudges");
  if (mode === "live" && requestedNudges) return warn("live_nudges");
  const nudgesEnabled = requestedNudges ?? origin?.nudgesEnabled ?? true;
  const attempt = startVoiceJoinAttempt(guild.id, interaction.user.id, selectedChannelId ?? requestedChannelId);
  if (!attempt) return warn("already_starting");

  const { controller } = attempt;
  const ownerSignal = getVoiceOwnerSignal();
  const attemptSignal = ownerSignal ? AbortSignal.any([controller.signal, ownerSignal]) : controller.signal;
  const preflightSignal = origin ? AbortSignal.any([attemptSignal, origin.controller.signal]) : attemptSignal;
  try {
    const member = await guild.members.fetch(interaction.user.id);
    if (
      attemptSignal.aborted ||
      (trackCallerRoom && requestedChannelId && member.voice.channelId !== requestedChannelId)
    ) {
      return await warn("room_changed");
    }
    const callerRoomId = member.voice.channelId;
    const room = selectedChannelId ? guild.channels.cache.get(selectedChannelId) : member.voice.channel;
    if (!room) return await warn("not_in_voice_description");
    if (room.type !== ChannelType.GuildVoice) return await warn("unsupported_room");
    if (active) {
      if (!isVoiceRoomReady(active)) return await warn("already_starting");
      if (!canControlVoiceSession(active, member))
        return await warn(active.channelId === room.id ? "already_listening" : "move_forbidden");
      if (personaId !== active.personaId) return await warn("persona_change");
      if (active.channelId === room.id) return await warn("already_listening");
      if (active.live || mode === "live") return await warn("live_move");
    }

    const client = interaction.client;
    const onVoiceState = (_previous: VoiceState, next: VoiceState) => {
      if (next.guild.id === guild.id && next.id === member.id && next.channelId !== callerRoomId) controller.abort();
    };
    const onShardDisconnect = (_event: unknown, shardId: number) => {
      if (shardId === guild.shardId) controller.abort();
    };
    if (trackCallerRoom) client.on(Events.VoiceStateUpdate, onVoiceState);
    client.on(Events.ShardDisconnect, onShardDisconnect);
    try {
      const callerRoomValid = () => !trackCallerRoom || member.voice.channelId === callerRoomId;
      const joinPending = () => !attemptSignal.aborted && callerRoomValid();
      const canStart = () =>
        joinPending() &&
        !preflightSignal.aborted &&
        canOperateVoice(guild.id) &&
        getVoiceSession(guild.id) === active &&
        (!active || (isVoiceRoomReady(active) && canControlVoiceSession(active, member)));
      const check = () =>
        checkVoiceJoin(room, member, userData, interaction.id, personaId, diagnostics, preflightSignal);
      const warnSetup = async ({ issues, context }: Awaited<ReturnType<typeof checkVoiceJoin>>) => {
        const setupIssues = issues.filter((issue) => VOICE_SETUP_ISSUES.has(issue));
        if (!setupIssues.length) return warn(...issues);
        const otherIssues = issues.filter((issue) => !VOICE_SETUP_ISSUES.has(issue));
        const sections = [];
        if (otherIssues.length) sections.push(issueList(otherIssues));
        if (!active && context && !otherIssues.length) {
          const liveKey = await hasLiveCredential(context.persona.server_id, context.userId).catch(() => null);
          if (liveKey !== null) {
            const liveSteps = liveKey ? [] : ["live_key"];
            liveSteps.push(
              liveKey && isSoloVoiceCaller(room, member) ? "setup_live_try" : "setup_live_solo",
              "setup_live_voice",
            );
            sections.push(`**${issueText("setup_live_heading")}**\n${issueList(liveSteps)}`);
          }
        }
        sections.push(`**${issueText("setup_pipeline_heading")}**\n${issueList(setupIssues)}`);
        return replyWarning("commands.voice.join.setup_title", sections.join("\n\n"));
      };
      const privacy = await checkVoiceJoinPrivacy(room, member.id, peerBotId);
      if (privacy.issue) return await warn(privacy.issue);
      const joinedNotice = (persona: TomoriState) =>
        localizer(
          locale,
          persona.is_alter ? "commands.voice.join.alter_joined" : "commands.voice.join.success_description",
          {
            room: `<#${room.id}>`,
            persona: escapeMarkdown(persona.persona_nickname),
          },
        );
      const transcriptsNotice = (transcripts: boolean) =>
        localizer(locale, transcripts ? "commands.voice.join.transcripts_on" : "commands.voice.join.transcripts_off", {
          settings: [
            "/config",
            localizer(locale, "commands.config.panel.category_behavior"),
            localizer(locale, "commands.config.panel.page_behavior_notices"),
            localizer(locale, "commands.config.panel.speech_transcripts_title"),
          ].join(" > "),
        });
      if (mode === "live") {
        const result = await joinGeminiLiveRoom(
          room,
          member,
          userData,
          interaction.id,
          personaId,
          locale,
          attemptSignal,
          canStart,
          async (source, transcripts, persona) => {
            const joined = joinedNotice(persona);
            const leaveHint = localizer(locale, "commands.voice.join.leave_hint");
            const details = [
              transcriptsNotice(transcripts),
              localizer(
                locale,
                source === "server"
                  ? "commands.voice.join.live_notice_server"
                  : "commands.voice.join.live_notice_personal",
              ),
            ];
            if (diagnostics) details.push(localizer(locale, "commands.voice.diagnostics.join_notice"));
            await interaction.editReply({
              embeds: [
                createStandardEmbed(locale, {
                  titleKey: "commands.voice.join.success_title",
                  description: `${joined} ${leaveHint}\n\n${details.map((detail) => `- ${detail}`).join("\n")}`,
                  color: ColorCode.SUCCESS,
                }),
              ],
            });
          },
          diagnostics ? startedAt : undefined,
        );
        if (result.length) return await warn(...result);
        return;
      }
      const initial = await check();
      if (!joinPending()) return await warn("room_changed");
      if (
        active &&
        (initial.issues.includes("invalid_persona") ||
          (initial.context && !isVoicePersona(active, initial.context.persona)))
      ) {
        stopVoiceSession(guild.id, active);
        return await warn("setup_changed");
      }
      if (initial.sendBlock) return await warnSendBlocked(initial.sendBlock);
      if (!initial.ready) return await warnSetup(initial);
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
      const sendBlock = () => resolveBotSendBlock(room, guild.members.me);
      const canWarmRoom = () =>
        canStart() && getVoiceRoomIssues(room, member, ready.transcripts, diagnostics).length === 0 && !sendBlock();
      const warmupIssue = async () => {
        const persona = await getCachedVoicePersona(guild.id, selection);
        if (persona === null) return "access_unavailable";
        if (!persona) {
          if (active) stopVoiceSession(guild.id, active);
          return "setup_changed";
        }
        if (!persona.config.voice_message_enabled) return "permission_disabled";
      };
      const canWarm = async () => canWarmRoom() && !(await warmupIssue()) && canWarmRoom();
      const warmupStartedAt = performance.now();
      const transcriptionProbe = { batchOnlyRoutes: new Set<string>(), socketOpenMs: 0 };
      const models: VoiceJoinTiming["models"] = [];
      const recordModel: RecordVoiceModel | undefined = diagnostics ? (...model) => void models.push(model) : undefined;
      const presence =
        !active &&
        member.voice.channelId === room.id &&
        privacy.levels.get(member.id) === PrivacyLevel.MINIMAL &&
        client.options.intents.has(GatewayIntentBits.GuildPresences)
          ? member.presence
          : null;
      const inviterActivity =
        presence && presence.status !== "offline" && presence.status !== "invisible"
          ? presence.activities.map(formatPresenceActivity).filter(Boolean).join("; ").slice(0, 512)
          : undefined;
      const warmup = await warmVoiceJoin(
        ready,
        room,
        member,
        preflightSignal,
        canWarm,
        transcriptionProbe,
        !active && voiceRoomParticipantIds(room).length
          ? { locale: resolveSupportedLocale(locale), inviterActivity }
          : undefined,
        recordModel,
        async () => {
          try {
            await interaction.editReply({
              embeds: [
                createStandardEmbed(locale, {
                  titleKey: "commands.voice.join.warming_title",
                  descriptionKey: "commands.voice.join.preparing_reference",
                  color: ColorCode.INFO,
                }),
              ],
            });
          } catch (error) {
            log.warn("Voice reference preparation notice failed", error, { metadata: { guildId: guild.id } });
          }
        },
      );
      const warmupMs = performance.now() - warmupStartedAt;
      if (!joinPending()) return await warn("room_changed");
      const block = sendBlock();
      if (block) return await warnSendBlocked(block);
      const issue = await warmupIssue();
      if (issue) return await warn(issue);
      if (!canWarmRoom()) return await warn("setup_changed");
      if ("issue" in warmup) {
        const { issue } = warmup;
        if (typeof issue !== "string" && issue.key === "provider_failure") {
          return await replyInfoEmbed(interaction, locale, {
            titleKey: "commands.voice.join.unavailable_title",
            descriptionKey: `commands.voice.join.${issue.issue}`,
            color: ColorCode.WARN,
            ...resolveProviderErrorFooter({ providerName: issue.providerName, textCredentialSource: issue.source }),
          });
        }
        if (typeof issue !== "string" && issue.key === "speech_warm_failed") {
          return await replyInfoEmbed(interaction, locale, {
            ...(await voiceFailureEmbed(issue.failure, interaction.user.id, ready.persona.server_id)),
            color: ColorCode.WARN,
          });
        }
        if (issue === "speech_conversion_failed") {
          return await replyInfoEmbed(interaction, locale, {
            titleKey: "commands.voice.join.unavailable_title",
            descriptionKey: "commands.voice.join.speech_conversion_failed",
            tipKeys: ["genai.tips.test_speech_model"],
            footerKey: TOMORIBOT_ERROR_FOOTER_KEY,
            color: ColorCode.WARN,
          });
        }
        return await warnSetup({ issues: [issue], context: initial.context });
      }
      const latest = await check();
      if (!joinPending()) return await warn("room_changed");
      if (latest.sendBlock) return await warnSendBlocked(latest.sendBlock);
      if (!latest.ready) return await warnSetup(latest);
      if (!Bun.deepEquals(selection, voiceJoinSelection(latest.ready)) || !canWarmRoom()) {
        return await warn("setup_changed");
      }

      const destination = await checkVoiceJoinPrivacy(room, member.id, peerBotId);
      if (destination.issue) return await warn(destination.issue);
      if (!canWarmRoom()) return await warn("setup_changed");
      const connectingAt = performance.now();
      const { transcripts } = latest.ready;
      const roomSetup = {
        attemptSignal,
        canListen: () => joinPending() && getVoiceRoomIssues(room, member, transcripts, diagnostics).length === 0,
        joinTiming: diagnostics
          ? { startedAt, warmupMs, connectingAt, sttSocketOpenMs: transcriptionProbe.socketOpenMs, models }
          : undefined,
      };
      if (active) {
        const moved = await moveVoiceSession(
          active,
          room,
          transcripts,
          locale,
          { diagnosticsEnabled: diagnostics, minimal, stay, nudgesEnabled, peerBotId, members: destination.levels },
          roomSetup,
        );
        if (moved === "restored") return await warn("move_restored");
        if (moved === "failed") return await warn(callerRoomValid() ? "move_failed" : "room_changed");
        applyVoiceTranscriptionProbe(active, transcriptionProbe);
      } else {
        const session = startVoiceSession({
          client,
          persona: latest.ready.persona,
          voiceChannel: room,
          signal: attemptSignal,
          diagnosticsEnabled: diagnostics,
          minimal,
          stay,
          nudgesEnabled,
          peerBotId,
          members: destination.levels,
        });
        const playGreeting = attachVoiceTurnRunner(session);
        applyVoiceTranscriptionProbe(session, transcriptionProbe);
        if (
          !(await openVoiceRoom(session, room, transcripts, locale, {
            ...roomSetup,
            clips: {
              persona: latest.ready.persona,
              text: warmup.text,
              speech: latest.ready.speech,
              userId: latest.ready.userId,
              callerDiscId: member.id,
            },
          }))
        ) {
          return await warn(callerRoomValid() ? "failed_description" : "room_changed");
        }
        if (
          voiceRoomParticipantIds(room).length &&
          (!inviterActivity || session.room.members.get(member.id) === PrivacyLevel.MINIMAL)
        ) {
          playGreeting(warmup.greeting, ready.persona);
        }
      }

      const joined = joinedNotice(latest.ready.persona);
      const leaveHint = localizer(locale, "commands.voice.join.leave_hint");
      const details = [transcriptsNotice(transcripts)];
      const listeners = [...destination.levels.keys()].filter((id) => !guild.voiceStates.cache.get(id)?.deaf);
      details.push(
        localizer(
          locale,
          listeners.length > 1 ? "commands.voice.join.group_notice" : "commands.voice.join.solo_notice",
        ),
      );
      if (minimal) details.push(localizer(locale, "commands.voice.join.minimal_notice"));
      if (nudgesEnabled) details.push(localizer(locale, "commands.voice.join.nudges_notice"));
      if (diagnostics) details.push(localizer(locale, "commands.voice.diagnostics.join_notice"));
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.voice.join.success_title",
        description: `${joined} ${leaveHint}\n\n${details.map((detail) => `- ${detail}`).join("\n")}`,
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
