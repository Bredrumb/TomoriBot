import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { EventEmitter, once } from "node:events";
import {
  AudioPlayerStatus,
  getVoiceConnection,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
  type VoiceConnectionReadyState,
} from "@discordjs/voice";
import {
  Attachment,
  ChannelType,
  Client,
  Collection,
  MessageFlags,
  PermissionFlagsBits,
  SnowflakeUtil,
  type VoiceChannel,
  type VoiceState,
  type VoiceBasedChannel,
  type Guild,
  type MessageCreateOptions,
  type Webhook,
  type ChatInputCommandInteraction,
} from "discord.js";
import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import { execute as say } from "@/commands/voice/say";
import { execute as leave } from "@/commands/voice/leave";
import handleCommands from "@/events/interactionCreate/handleCommands";
import handleVoiceState from "@/events/voiceStateUpdate/voiceSession";
import { execute as join } from "@/commands/voice/join";
import {
  customEndpointSchema,
  PrivacyLevel,
  savedProviderConfigSchema,
  speechModelSchema,
  transcriptionModelSchema,
} from "@/types/db/schema";
import * as chat from "@/events/messageCreate/tomoriChat";
import * as access from "@/utils/chat/admissionGuards";
import * as keyRotation from "@/utils/security/keyRotation";
import * as crypto from "@/utils/security/crypto";
import * as credentials from "@/utils/provider/credentialResolver";
import * as speechRepo from "@/utils/db/repositories/SpeechRepository";
import * as remote from "@/utils/security/userRemoteFetch";
import * as textProvider from "@/utils/provider/providerFactory";
import * as textQuota from "@/utils/quota/textQuotaManager";
import * as credentialActivity from "@/utils/db/repositories/ApiKeyRetentionRepository";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { llmModelRepo, serverRepository, userNamingRepository, userRepository } from "@/utils/db/repositories";
import { setChannelLlmCache } from "@/utils/cache/channelLlmCache";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import * as userCache from "@/utils/cache/userCache";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { hasLocaleKey, initializeLocalizer, localizer } from "@/utils/text/localizer";
import {
  createVoiceAudioConsumer,
  encodeVoicePcmToOpusFrames,
  encodeWavMono,
  opusFramesToSttWav,
} from "@/utils/voice/audio";
import {
  getVoiceSession,
  isVoiceRoomReady,
  playVoiceAudioFrames,
  stopVoiceSession,
  type VoiceSession,
} from "@/utils/voice/voiceSession";
import { createSpokenReplyPlayback } from "@/utils/voice/spokenReplyPlayback";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import * as voiceSynthesis from "@/utils/speech/voiceMessageSynthesis";
import type { ResolvedVoiceSource } from "@/utils/speech/voiceMessageSynthesis";
import type { ProcessedChunk, StreamProvider } from "@/types/stream/interfaces";
import { createDefaultStreamState } from "@/types/stream/types";
import { buildStreamContext } from "@/utils/provider/streamContext";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import { StreamUiUpdater } from "@/utils/discord/stream/uiUpdater";
import { clearSendFailure, noteSendFailure } from "@/utils/discord/stream/sendFailureCache";
import * as personaBlocks from "@/utils/cache/personaUserBlockCache";
import { clearTomoriStateCache, invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import * as webhookManager from "@/utils/discord/webhookManager";
import * as singleAttemptMessage from "@/utils/discord/webhook/singleAttemptMessage";
import * as webhooks from "@/utils/discord/webhook/webhookCore";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { stubGlobalFetch } from "../../helpers/fetchStub";
import { expectForEveryLocale, localizedCopy, localizedProse } from "../../helpers/localeCases";
import { createLlmRow, createPersona, createUserRow } from "../../helpers/fixtures";
import { createSpeechMp3, createSpeechWav } from "../../helpers/speechAudio";

const guildId = "111111111111111111";
const roomId = "222222222222222222";
const NativeWebSocket = globalThis.WebSocket;

beforeAll(initializeLocalizer);

class FakeTranscriptionSocket extends EventTarget {
  readonly messages: { type: string; audio?: string }[] = [];
  closed = false;

  constructor(
    acceptUpgrade: boolean,
    private readonly autoConfirmSetup: boolean,
  ) {
    super();
    queueMicrotask(() => {
      if (this.closed) return;
      this.dispatchEvent(
        acceptUpgrade ? new Event("open") : new ErrorEvent("error", { message: "Expected 101 status code: 403" }),
      );
    });
  }

  send(data: string) {
    const message = JSON.parse(data) as (typeof this.messages)[number];
    this.messages.push(message);
    if (message.type === "session.update" && this.autoConfirmSetup) {
      queueMicrotask(() => this.confirmSetup());
    }
  }

  confirmSetup() {
    this.receive({ type: "session.updated", session: { type: "transcription" } });
  }

  receive(data: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.dispatchEvent(new CloseEvent("close", { code: 1000 }));
  }

  complete(itemId: string, transcript: string) {
    this.receive({ type: "conversation.item.input_audio_transcription.completed", item_id: itemId, transcript });
  }
}

async function voiceJoinFixture(
  options: {
    persona?: ReturnType<typeof createPersona>;
    transcripts?: boolean;
    withRoutes?: boolean;
    captionsAllowed?: boolean;
    roomType?: ChannelType.GuildVoice | ChannelType.GuildStageVoice;
    noticeFails?: boolean;
    diagnostics?: boolean;
    realtimeStt?: true | "manual-setup";
    guildId?: string;
  } = {},
) {
  const sockets: FakeTranscriptionSocket[] = [];
  Object.defineProperty(globalThis, "WebSocket", {
    value: class extends FakeTranscriptionSocket {
      constructor() {
        super(!!options.realtimeStt, options.realtimeStt !== "manual-setup" || sockets.length === 0);
        sockets.push(this);
      }
    },
  });
  const testGuildId = options.guildId ?? guildId;
  const order: string[] = [];
  const botId = "444444444444444449";
  const destinationId = "555555555555555555";
  const client = new Client({ intents: [] });
  Object.defineProperty(client, "user", {
    value: { id: botId, username: "Mirri", displayAvatarURL: () => "" },
  });
  const userId = "444444444444444444";
  spyOn(client.rest, "get").mockResolvedValue({ id: userId, username: "Juno", discriminator: "0", avatar: null });
  let currentRoom: VoiceChannel | null;
  let botRoom: VoiceBasedChannel | null = null;
  let stateChanged: Promise<void>;
  client.on("voiceStateUpdate", (previous, next) => {
    stateChanged = handleVoiceState(client, previous, next);
  });
  const event = (id: string, previous: VoiceBasedChannel | null, next: VoiceBasedChannel | null) => {
    client.emit(
      "voiceStateUpdate",
      { guild, id, channelId: previous?.id ?? null, channel: previous } as unknown as VoiceState,
      { guild, id, channelId: next?.id ?? null, channel: next } as unknown as VoiceState,
    );
    return stateChanged;
  };
  const speaker = {
    id: userId,
    user: await client.users.fetch(userId),
    displayName: "Juno",
    displayAvatarURL: () => "",
    roles: { cache: new Collection() },
    permissions: { has: (_flag: bigint) => false },
    get guild() {
      return guild;
    },
    voice: {
      get channel() {
        return currentRoom;
      },
      get channelId() {
        return currentRoom?.id ?? null;
      },
    },
  };
  const sendPayload = mock((payload: { d: { channel_id: string | null } }) => {
    if (payload.d.channel_id) {
      order.push("connect");
      queueMicrotask(() => {
        const connection = getVoiceConnection(testGuildId);
        const channel = guild.channels.cache.get(payload.d.channel_id) as VoiceBasedChannel | undefined;
        if (!connection || connection.state.status === VoiceConnectionStatus.Destroyed || !channel) return;
        if (connection.state.status !== VoiceConnectionStatus.Ready) {
          connection.state = {
            ...connection.state,
            status: VoiceConnectionStatus.Ready,
            networking: Object.assign(new EventEmitter(), {
              state: {},
              destroy() {},
              prepareAudioPacket() {},
              dispatchAudio() {},
              setSpeaking() {},
            }),
          } as unknown as VoiceConnectionReadyState;
        }
        const previous = botRoom;
        botRoom = channel;
        void event(botId, previous, botRoom);
      });
    }
    return true;
  });
  const speakers = new Collection([[userId, speaker]]);
  const bot = {
    voice: {
      get channelId() {
        return botRoom?.id ?? null;
      },
    },
    isCommunicationDisabled: () => false,
    displayAvatarURL: () => "",
  };
  const guild = {
    id: testGuildId,
    preferredLocale: "en-US",
    voiceAdapterCreator: () => ({ sendPayload, destroy() {} }),
    voiceStates: { cache: new Collection([[userId, speaker.voice]]) },
    channels: { cache: new Collection() },
    members: {
      me: bot,
      cache: speakers,
      fetch: async (id: string) => {
        order.push("member");
        return speakers.get(id) ?? null;
      },
      resolve: (id: string) => speakers.get(id) ?? null,
    },
  };
  const send = mock(async (_body: MessageCreateOptions) => {
    order.push("notice");
    if (options.noticeFails) throw new Error("Cannot send to room");
    return { delete: mock() };
  });
  const deniedPermissions = new Set<bigint>();
  const room = {
    client,
    guild,
    guildId: testGuildId,
    id: roomId,
    name: "Lounge",
    type: options.roomType ?? ChannelType.GuildVoice,
    send,
    isVoiceBased: () => true,
    isThread: () => false,
    permissionsFor: (member: unknown) => ({
      has: (permissions: bigint | bigint[]) =>
        [permissions]
          .flat()
          .every(
            (permission) =>
              !deniedPermissions.has(permission) &&
              (member === bot || permission !== PermissionFlagsBits.MoveMembers) &&
              (member !== bot ||
                options.captionsAllowed !== false ||
                permission !== PermissionFlagsBits.ManageWebhooks),
          ),
    }),
    isDMBased: () => false,
    isTextBased: () => true,
    isSendable: () => true,
    messages: { cache: new Collection() },
    fetchWebhooks: mock(),
    createWebhook: mock(),
  } as unknown as VoiceChannel;
  const sendDestination = mock(async (_body: MessageCreateOptions) => ({ delete: mock(async () => {}) }));
  const destination = { ...room, id: destinationId, send: sendDestination } as unknown as VoiceChannel;
  currentRoom = room;
  client.channels.cache.set(room.id, room).set(destination.id, destination);
  const channel = {
    id: "333333333333333333",
    type: ChannelType.GuildText,
    isVoiceBased: () => false,
    send: mock(),
  };
  guild.channels.cache.set(room.id, room).set(destination.id, destination).set(channel.id, channel);
  client.guilds.cache.set(testGuildId, guild as unknown as Guild);
  const { interaction, calls } = makeFakeInteraction({
    guildId: testGuildId,
    guild,
    channel,
    channelId: channel.id,
    user: {
      id: userId,
      displayName: "Juno",
      globalName: "Juno",
      username: "Juno",
      displayAvatarURL: () => "",
    },
  });
  const originalDefer = interaction.deferReply;
  const originalEdit = interaction.editReply;
  interaction.deferReply = (...args) => {
    order.push("defer");
    return originalDefer(...args);
  };
  interaction.editReply = (...args) => {
    order.push("edit");
    return originalEdit(...args);
  };

  const model = createLlmRow({ llm_id: 14, llm_codename: "fixture-warmup-model" });
  const persona =
    options.persona ??
    createPersona({
      persona_llm: model,
      speech_voice_design_prompt: "A gentle voice",
      ...(options.transcripts !== undefined ? { config: { voice_transcript_chat_mode: options.transcripts } } : {}),
    });
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona]);
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  const roomAccess = spyOn(whitelistCache, "getCachedWhitelistStatus").mockResolvedValue({
    hasActiveWhitelist: false,
    hasActiveChannelWhitelist: false,
    isChannelWhitelisted: false,
    hasActiveRoleWhitelist: false,
    isRoleWhitelisted: false,
    hasActivePersonaWhitelist: false,
    isTriggerAllowed: true,
    hasChannelCooldownOverride: false,
  });
  spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
  spyOn(access, "evaluateChatAccess").mockResolvedValue({
    rejectedByWhitelist: false,
    whitelistStatus: null,
    personalSpotlightStatus: null,
    allowedPersonaIds: null,
    blockedPersonaIds: new Set(),
  });
  spyOn(configRepository, "getSpeechConfig").mockResolvedValue(null);
  setChannelLlmCache(persona.server_id, room.id, null);
  setChannelLlmCache(persona.server_id, destination.id, null);
  spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValue({
    isOnCooldown: false,
    remainingSeconds: 0,
    cooldownType: persona.config.cooldown_type,
  });
  spyOn(llmModelRepo, "loadById").mockResolvedValue(options.withRoutes === false ? null : model);
  spyOn(credentials, "resolvePersonalCapabilityCredentials").mockResolvedValue(null);
  const textCredentials = spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
    source: "server",
    provider: model.llm_provider,
    modelId: model.llm_id,
    apiKey: "fixture-key",
    keyVersion: 1,
    savedConfig: savedProviderConfigSchema.parse({
      server_id: persona.server_id,
      provider: model.llm_provider,
      api_key: Buffer.from("fixture-key"),
      llm_id: model.llm_id,
      diffusion_model_id: null,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
    }),
  });
  spyOn(speechRepo, "loadSpeechRoutingPolicy").mockResolvedValue({ serverAllowed: true, fallbackEnabled: true });
  spyOn(speechRepo, "loadHostedTranscriptionSelections").mockResolvedValue({ personal: null, server: null });
  spyOn(speechRepo, "loadHostedSpeechSelection").mockResolvedValue(null);
  spyOn(speechRepo, "loadActiveEndpoint").mockImplementation(async (_server, capability) => {
    if (options.withRoutes === false || capability === "clone") return null;
    const transcription = capability === "transcription";
    return customEndpointSchema.parse({
      connection_id: transcription ? 1 : 2,
      server_id: persona.server_id,
      label: capability,
      capability: transcription ? "transcription" : "speech",
      api_style: transcription ? "openai-compatible-transcription" : "tts-clone",
      endpoint_url: transcription ? "https://1.1.1.1:4801" : "https://1.1.1.1:4802",
      requires_auth: false,
      extra_config: transcription ? { model: "fixture-whisper" } : { voice_mode: "voice-design" },
    });
  });
  const quota = spyOn(textQuota, "reserveTextQuota").mockResolvedValue({ allowed: true, reservation: null });
  const stream = mock<Awaited<ReturnType<typeof textProvider.getProviderForTomori>>["streamToDiscord"]>(async () => {
    order.push("text");
    return { status: "completed" };
  });
  type FixtureProvider = Awaited<ReturnType<typeof textProvider.getProviderForTomori>>;
  const provider: Pick<FixtureProvider, "createConfig" | "streamToDiscord" | "getInfo"> = {
    getInfo: () => ({ name: "google" }) as ReturnType<FixtureProvider["getInfo"]>,
    createConfig: async (state, apiKey) => ({
      model: state.llm.llm_codename,
      apiKey,
      temperature: 0,
      maxOutputTokens: state.config.llm_max_output_tokens ?? undefined,
    }),
    streamToDiscord: stream,
  };
  spyOn(textProvider, "getProviderForTomori").mockResolvedValue(provider as FixtureProvider);
  const transport = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (input) => {
    if (String(input).endsWith("/transcriptions")) {
      order.push("stt");
      return Response.json({ text: "" });
    }
    order.push("speech");
    return new Response(new Uint8Array(encodeWavMono(new Int16Array(3200), 16000)), {
      headers: { "Content-Type": "audio/wav" },
    });
  });
  const run = () =>
    join(
      client,
      Object.assign(interaction, {
        client,
        options: { getChannel: () => null, getBoolean: () => options.diagnostics ?? null },
      }) as unknown as ChatInputCommandInteraction,
      createUserRow(),
      "en-US",
    );
  const dispatchJoin = () => {
    spyOn(cooldownRepository, "hasCommandCategoryCooldown").mockImplementation(async () => {
      order.push("command-cooldown");
      return false;
    });
    spyOn(cooldownRepository, "setCommandCategoryCooldown").mockResolvedValue(undefined);
    spyOn(userCache, "getCachedBlacklistStatusOrThrow").mockResolvedValue(false);
    spyOn(userRepository, "loadByDiscordId").mockResolvedValue(createUserRow({ user_disc_id: userId }));
    spyOn(serverRepository, "loadServerIdByDiscId").mockResolvedValue(null);
    return handleCommands(
      client,
      Object.assign(interaction, {
        client,
        commandName: "voice",
        isAutocomplete: () => false,
        isChatInputCommand: () => true,
        options: {
          getSubcommandGroup: () => null,
          getSubcommand: () => "join",
          getChannel: () => null,
          getBoolean: () => options.diagnostics ?? null,
        },
      }) as unknown as ChatInputCommandInteraction,
    );
  };
  const moveRoom = (next: VoiceChannel | null = destination) => {
    const previous = currentRoom;
    currentRoom = next;
    return event(speaker.id, previous, next);
  };
  return {
    client,
    room,
    destination,
    sendDestination,
    roomAccess,
    channel,
    deniedPermissions,
    moveBot(next: VoiceBasedChannel | null) {
      const connection = getVoiceConnection(testGuildId);
      if (connection && next) connection.joinConfig.channelId = next.id;
      const previous = botRoom;
      botRoom = next;
      return event(botId, previous, next);
    },
    async addSpeaker(
      id: string,
      username: string,
      options?: { room?: VoiceChannel; moderator?: boolean; bot?: boolean },
    ) {
      spyOn(client.rest, "get").mockResolvedValue({
        id,
        username,
        discriminator: "0",
        avatar: null,
        bot: options?.bot,
      });
      const member = {
        ...speaker,
        id,
        user: await client.users.fetch(id),
        displayName: username,
        permissions: { has: (flag: bigint) => !!options?.moderator && flag === PermissionFlagsBits.ManageGuild },
        voice: options?.room ? { channel: options.room, channelId: options.room.id } : speaker.voice,
      };
      speakers.set(id, member);
      guild.voiceStates.cache.set(id, member.voice);
      return member;
    },
    async control(command: typeof join | typeof leave, member = speaker, target?: VoiceChannel, diagnostics?: boolean) {
      const { interaction: invocation, calls: receipts } = makeFakeInteraction({
        guildId: testGuildId,
        guild,
        channel,
        channelId: channel.id,
        user: {
          id: member.id,
          username: member.user.username,
          displayName: member.displayName,
          globalName: member.user.globalName ?? member.user.username,
          displayAvatarURL: () => "",
        },
      });
      await command(
        client,
        Object.assign(invocation, {
          client,
          options: { getChannel: () => target ?? null, getBoolean: () => diagnostics ?? null },
        }) as unknown as ChatInputCommandInteraction,
        createUserRow({ user_disc_id: member.id }),
        "en-US",
      );
      return receipts;
    },
    async say(user: typeof speaker.user, text: string) {
      const { interaction: typing, calls: receipts } = makeFakeInteraction({
        guildId: testGuildId,
        guild,
        channel,
        channelId: channel.id,
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          globalName: user.globalName ?? user.username,
          displayAvatarURL: () => "",
        },
        options: { getString: () => text, getBoolean: () => null },
      });
      await say(
        client,
        typing as unknown as ChatInputCommandInteraction,
        createUserRow({ user_disc_id: user.id }),
        "en-US",
      );
      return receipts;
    },
    sendPayload,
    speaker,
    send,
    stream,
    quota,
    run,
    dispatchJoin,
    order,
    calls,
    transport,
    sockets,
    moveRoom,
    interaction,
    textCredentials,
  };
}

async function joinFromTextChannel(options?: Parameters<typeof voiceJoinFixture>[0], dispatch = false) {
  const fixture = await voiceJoinFixture(options);
  await (dispatch ? fixture.dispatchJoin() : fixture.run());
  const session = getVoiceSession(options?.guildId ?? guildId);
  if (!session) throw new Error("Voice join did not start a session");
  Object.defineProperty(session.player, "playable", { get: () => [session.connection] });
  return { session, ...fixture };
}

async function waitForVoiceTurn(session: { busy: boolean }) {
  for (let i = 0; session.busy && i < 400; i++) await Bun.sleep(10);
  expect(session.busy).toBe(false);
}

function noticeText(payload: MessageCreateOptions | undefined): string | undefined {
  const embed = payload?.embeds?.[0];
  return embed && "toJSON" in embed ? embed.toJSON().description : embed?.description;
}

afterEach(() => {
  stopVoiceSession(guildId);
  stopVoiceSession("111111111111111119");
  Object.defineProperty(globalThis, "WebSocket", { value: NativeWebSocket });
  clearTomoriStateCache();
  mock.restore();
});

function emptyVoiceRoomClock() {
  const start = globalThis.setTimeout;
  const cancel = globalThis.clearTimeout;
  const timers = new Map<ReturnType<typeof setTimeout>, { at: number; run: () => void }>();
  let now = 0;
  const schedule = <Args extends unknown[]>(callback: (...args: Args) => void, ms?: number, ...args: Args) => {
    if (ms !== 300_000) return start(callback, ms, ...args);
    const handle = start(callback, 2 ** 31 - 1, ...args);
    timers.set(handle, { at: now + ms, run: () => callback(...args) });
    return handle;
  };
  spyOn(globalThis, "setTimeout").mockImplementation(schedule as unknown as typeof setTimeout);
  spyOn(globalThis, "clearTimeout").mockImplementation((handle) => {
    const timer = handle as ReturnType<typeof setTimeout>;
    timers.delete(timer);
    cancel(timer);
  });
  return {
    nextExpiry: () => Math.min(...Array.from(timers.values(), (timer) => timer.at)),
    advance: (ms: number) => {
      now += ms;
      for (const [handle, timer] of timers) {
        if (timer.at > now) continue;
        timers.delete(handle);
        cancel(handle);
        timer.run();
      }
    },
  };
}

function voiceSegmentAudio(frameCount = 20) {
  const lastPacketAt = performance.now();
  return {
    frames: encodeVoicePcmToOpusFrames(new Int16Array(960 * 2 * frameCount)),
    durationMs: frameCount * 20,
    firstPacketAt: lastPacketAt - (frameCount - 1) * 20,
    lastPacketAt,
    trailingSilenceFrames: 0,
  };
}

function microphoneTurn(session: VoiceSession, userId: string, frameCount = 20): void {
  emitMicrophonePackets(session, userId, voiceSegmentAudio(frameCount).frames);
  session.connection.receiver.speaking.emit("end", userId);
}

function emitMicrophonePackets(session: VoiceSession, userId: string, frames: Buffer[]): void {
  const receiver = session.connection.receiver;
  receiver.speaking.emit("start", userId);
  const stream = receiver.subscriptions.get(userId);
  if (!stream) throw new Error("Expected an Opus receive stream");
  for (const frame of frames) stream.emit("data", frame);
}

async function waitForStt(predicate: () => boolean) {
  for (let i = 0; !predicate() && i < 200; i++) await Bun.sleep(10);
  expect(predicate()).toBe(true);
}

test("streaming waits for the speech minimum and speaker privacy before sending audio", async () => {
  const { session, speaker, sockets, transport, control } = await joinFromTextChannel({ realtimeStt: "manual-setup" });
  expect(sockets).toHaveLength(1);
  expect(sockets[0].closed).toBe(true);
  expect(sockets[0].messages.map(({ type }) => type)).toEqual(["session.update"]);
  transport.mockClear();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  microphoneTurn(session, speaker.id, 7);
  const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.FULL);
  microphoneTurn(session, speaker.id);
  await Bun.sleep(0);
  expect(privacy).toHaveBeenCalledWith(speaker.id);
  expect(sockets).toHaveLength(1);
  expect(transport).not.toHaveBeenCalled();

  privacy.mockResolvedValue(PrivacyLevel.MINIMAL);
  emitMicrophonePackets(session, speaker.id, voiceSegmentAudio(8).frames);
  await waitForStt(() => sockets[1]?.messages.some(({ type }) => type === "session.update") ?? false);
  expect(sockets[1].messages.map(({ type }) => type)).toEqual(["session.update"]);
  sockets[1].confirmSetup();
  await waitForStt(() => !!sockets[1]?.messages.some(({ type }) => type === "input_audio_buffer.append"));
  expect(sockets[1].messages.map(({ type }) => type)).toEqual(["session.update", "input_audio_buffer.append"]);
  expect(transport).not.toHaveBeenCalled();
  await control(leave);
  expect(getVoiceSession(session.guildId)).toBeUndefined();
  expect(sockets[1].closed).toBe(true);
});

test("a stream close and a final timeout fall back with complete audio and disable the route", async () => {
  const { session, speaker, sockets, transport } = await joinFromTextChannel({ realtimeStt: true });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const clip = voiceSegmentAudio(20).frames;
  const uploads: Buffer[] = [];
  transport.mockClear().mockImplementation(async (_input, init) => {
    const file = (init?.body as FormData).get("file");
    if (!(file instanceof Blob)) throw new Error("Expected batch audio upload");
    uploads.push(Buffer.from(await file.arrayBuffer()));
    return Response.json({ text: "" });
  });

  emitMicrophonePackets(session, speaker.id, clip.slice(0, 8));
  await waitForStt(() => !!sockets[1]?.messages.some(({ type }) => type === "input_audio_buffer.append"));
  sockets[1].close();
  emitMicrophonePackets(session, speaker.id, clip.slice(8));
  session.connection.receiver.speaking.emit("end", speaker.id);
  await waitForStt(() => uploads.length === 1);
  expect(uploads[0]).toEqual(opusFramesToSttWav(clip));

  emitMicrophonePackets(session, speaker.id, clip);
  session.connection.receiver.speaking.emit("end", speaker.id);
  await waitForStt(() => !!sockets[2]?.messages.some(({ type }) => type === "input_audio_buffer.commit"));
  sockets[2].receive({ type: "input_audio_buffer.committed", item_id: "item_slow" });
  await waitForStt(() => uploads.length === 2);
  expect(sockets[2].closed).toBe(true);
  expect(uploads[1]).toEqual(opusFramesToSttWav(clip));
  sockets[2].complete("item_slow", "Were you expecting me?");

  emitMicrophonePackets(session, speaker.id, clip);
  session.connection.receiver.speaking.emit("end", speaker.id);
  await waitForStt(() => uploads.length === 3);
  expect(sockets).toHaveLength(3);
  expect(session.history).toEqual([]);
});

test("the caller's realtime segments retain capture order when finals arrive out of order", async () => {
  const { session, speaker, sockets, transport } = await joinFromTextChannel({ realtimeStt: true });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  transport.mockClear();
  const admitted = Promise.withResolvers<string>();
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    if (await input.manualStreamingContextOverrides?.admitSpokenTurn?.()) admitted.resolve(input.message.content);
    return "run";
  });
  microphoneTurn(session, speaker.id);
  await waitForStt(() => !!sockets[1]?.messages.some(({ type }) => type === "input_audio_buffer.commit"));
  const socket = sockets[1];
  socket.receive({ type: "input_audio_buffer.committed", item_id: "item_first" });
  microphoneTurn(session, speaker.id);
  await waitForStt(() => socket.messages.filter(({ type }) => type === "input_audio_buffer.commit").length === 2);
  socket.receive({ type: "input_audio_buffer.committed", item_id: "item_second" });
  socket.complete("item_second", "Where do we go?");
  socket.complete("item_first", "It looks like rain, but");
  expect(await admitted.promise).toBe("It looks like rain, but Where do we go?");
  expect(transport).not.toHaveBeenCalled();
});

function turnHoldClock() {
  let now = 2000;
  const schedule = globalThis.setTimeout;
  const cancel = globalThis.clearTimeout;
  const holds = new Map<ReturnType<typeof setTimeout>, { deadline: number; run: () => void }>();
  spyOn(performance, "now").mockImplementation(() => now);
  const setTimer = <Args extends unknown[]>(callback: (...args: Args) => void, ms?: number, ...args: Args) => {
    if (!ms || ![600, 700, 2000, 10000].includes(ms)) return schedule(callback, ms, ...args);
    const timer = schedule(callback, 2 ** 31 - 1, ...args);
    holds.set(timer, { deadline: now + ms, run: () => callback(...args) });
    return timer;
  };
  spyOn(globalThis, "setTimeout").mockImplementation(setTimer as typeof setTimeout);
  spyOn(globalThis, "clearTimeout").mockImplementation((timer) => {
    const handle = timer as ReturnType<typeof setTimeout>;
    holds.delete(handle);
    cancel(handle);
  });
  return {
    advance(ms: number) {
      now += ms;
      for (const [timer, hold] of holds) {
        if (hold.deadline > now) continue;
        holds.delete(timer);
        cancel(timer);
        hold.run();
      }
    },
  };
}

test("a thinking pause joins transcripts and a complete question commits when its STT returns", async () => {
  const { session, speaker, transport } = await joinFromTextChannel({ transcripts: true });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const clock = turnHoldClock();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const finalTranscript = Promise.withResolvers<Response>();
  const answered = Promise.withResolvers<string>();
  const captions = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const stt = transport
    .mockClear()
    .mockImplementationOnce(async () => {
      first.resolve();
      return Response.json({ text: "I was thinking about, um." });
    })
    .mockImplementationOnce(async () => {
      second.resolve();
      return finalTranscript.promise;
    });
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    if (await input.manualStreamingContextOverrides?.admitSpokenTurn?.()) answered.resolve(input.message.content);
    return "run";
  });

  microphoneTurn(session, speaker.id);
  await first.promise;
  await Bun.sleep(0);
  clock.advance(1000);
  await Bun.sleep(0);
  expect(generate).not.toHaveBeenCalled();
  microphoneTurn(session, speaker.id);
  await second.promise;
  expect(generate).not.toHaveBeenCalled();
  finalTranscript.resolve(Response.json({ text: "What's it for?" }));
  await Bun.sleep(0);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(await answered.promise).toBe("I was thinking about, um. What's it for?");
  await waitForVoiceTurn(session);
  expect(stt).toHaveBeenCalledTimes(2);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(session.history.map(({ content }) => content)).toEqual(["I was thinking about, um. What's it for?"]);
  expect(captions.mock.calls.map((call) => call[3])).toEqual(["I was thinking about, um.", "What's it for?"]);
});

test("a neutral hold runs from the last packet while STT starts at segment end", async () => {
  const { session, speaker, transport } = await joinFromTextChannel();
  const clock = turnHoldClock();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const stt = transport.mockClear().mockResolvedValueOnce(Response.json({ text: "I found it." }));
  const admitted = Promise.withResolvers<void>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    if (await input.manualStreamingContextOverrides?.admitSpokenTurn?.()) admitted.resolve();
    return "run";
  });
  const audio = voiceSegmentAudio();
  clock.advance(100);
  await session.onSegment?.({ userId: speaker.id, ...audio });
  expect(stt).toHaveBeenCalledTimes(1);
  clock.advance(599);
  await Bun.sleep(0);
  expect(generate).not.toHaveBeenCalled();
  clock.advance(1);
  await admitted.promise;
  await waitForVoiceTurn(session);
  expect(session.history.map(({ content }) => content)).toEqual(["I found it."]);
});

test.each([false, true])("speech restarts an unheard reply with one answer (another speaker=%p)", async (another) => {
  const fixture = await joinFromTextChannel({ transcripts: true });
  const { session, speaker, transport } = fixture;
  const next = another ? await fixture.addSpeaker("444444444444444445", "Bau") : speaker;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  turnHoldClock();
  const started = Promise.withResolvers<AbortSignal>();
  const spoken = once(session.player, AudioPlayerStatus.Idle);
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const admitted = Promise.withResolvers<readonly (string | null)[]>();
  let questions = 0;
  transport
    .mockClear()
    .mockImplementationOnce(async () => Response.json({ text: "What's the address?" }))
    .mockImplementationOnce(async () => Response.json({ text: "Which entrance?" }));
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const context = input.manualStreamingContextOverrides;
    if (!context?.abortSignal || !(await context.admitSpokenTurn?.())) throw new Error("Expected voice admission");
    if (++questions === 1) {
      const finished = Promise.withResolvers<void>();
      context.abortSignal.addEventListener("abort", () => finished.resolve(), { once: true });
      started.resolve(context.abortSignal);
      await finished.promise;
    } else {
      admitted.resolve(context.spokenHistory?.map(({ content }) => content) ?? []);
      context.spokenTextTap?.("Use the east entrance.", true);
    }
    return "run";
  });

  microphoneTurn(session, speaker.id);
  const cancelled = await started.promise;
  const originalId = session.history[0]?.id;
  microphoneTurn(session, next.id);
  const turns = another ? ["What's the address?", "Which entrance?"] : ["What's the address? Which entrance?"];
  expect(await admitted.promise).toEqual(turns);
  await spoken;
  await waitForVoiceTurn(session);
  expect(cancelled.aborted).toBe(true);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(session.history.map(({ content }) => content)).toEqual([...turns, "Use the east entrance."]);
  expect(session.history[0]?.id).toBe(originalId);
  expect(caption.mock.calls.map((call) => call[3])).toEqual(["What's the address?", "Which entrance?"]);
});

test("a short blip skips STT and a tags-only laugh reaches the next turn as a speech cue", async () => {
  const { session, speaker, transport } = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  turnHoldClock();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.admitSpokenTurn?.();
    return "run";
  });
  transport
    .mockClear()
    .mockImplementationOnce(async () => Response.json({ text: "［笑い］。" }))
    .mockImplementationOnce(async () => Response.json({ text: "そうですか？" }));

  microphoneTurn(session, speaker.id, 7);
  await Bun.sleep(0);
  expect(transport).not.toHaveBeenCalled();
  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio(8) });
  expect(generate).not.toHaveBeenCalled();
  expect(session.history).toEqual([]);
  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio(8) });
  await waitForVoiceTurn(session);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(session.history.map(({ content }) => content)).toEqual(["[laugh] そうですか？"]);
});

test("a silent member keeps the call open and returning resets the empty-room countdown", async () => {
  const clock = emptyVoiceRoomClock();
  const fixture = await joinFromTextChannel();
  const destroy = spyOn(fixture.session.connection, "destroy");
  await fixture.addSpeaker("444444444444444445", "Bau", { room: fixture.room, bot: true });
  clock.advance(600_000);
  expect(getVoiceSession(guildId)).toBe(fixture.session);

  await fixture.moveRoom(fixture.destination);
  clock.advance(240_000);
  await fixture.moveRoom(fixture.room);
  clock.advance(30_000);

  await fixture.moveRoom(null);
  clock.advance(299_999);
  expect(getVoiceSession(guildId)).toBe(fixture.session);
  clock.advance(1);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(clock.nextExpiry()).toBe(Infinity);
});

test("moving to an empty voice channel starts a new countdown for that room", async () => {
  const clock = emptyVoiceRoomClock();
  const fixture = await joinFromTextChannel();
  await fixture.moveRoom(null);
  clock.advance(240_000);
  await fixture.moveBot(fixture.destination);
  clock.advance(299_999);
  expect(getVoiceSession(guildId)).toBe(fixture.session);
  clock.advance(1);
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test("only participants and moderators can control an active call, and failed move warm-up keeps it", async () => {
  const fixture = await joinFromTextChannel();
  const { session, destination, control, stream, transport, sendDestination, sendPayload } = fixture;
  const stranger = await fixture.addSpeaker("444444444444444445", "Bau", { room: destination });
  stream.mockClear();
  transport.mockClear();
  sendPayload.mockClear();

  const refusedLeave = await control(leave, stranger);
  expect(JSON.stringify(refusedLeave)).toContain(localizedCopy("en-US", "commands.voice.leave.forbidden_title"));
  const refusedMove = await control(join, stranger);
  expect(JSON.stringify(refusedMove)).toContain(localizedCopy("en-US", "commands.voice.join.move_forbidden"));
  expect(stream).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(sendPayload).not.toHaveBeenCalled();

  transport.mockResolvedValueOnce(Response.json({ text: "" })).mockResolvedValueOnce(new Response("", { status: 503 }));
  const failedWarmup = await control(join, fixture.speaker, destination);
  expect(JSON.stringify(failedWarmup)).toContain(localizedCopy("en-US", "commands.voice.join.speech_warm_failed"));
  expect(isVoiceRoomReady(session)).toBe(true);
  expect(session.channelId).toBe(fixture.room.id);
  expect(sendPayload).not.toHaveBeenCalled();
  expect(sendDestination).not.toHaveBeenCalled();

  await control(join, fixture.speaker, destination);
  expect(getVoiceSession(guildId)).toBe(session);
  expect(session.channelId).toBe(destination.id);
  expect(isVoiceRoomReady(session)).toBe(true);
  expect(sendDestination).toHaveBeenCalledTimes(1);

  const moderator = await fixture.addSpeaker("444444444444444446", "Mirri", { room: fixture.room, moderator: true });
  await control(join, moderator);
  expect(session.channelId).toBe(fixture.room.id);
  await fixture.moveRoom(null);
  const stopped = await control(leave, moderator);
  expect(JSON.stringify(stopped)).toContain(localizedCopy("en-US", "commands.voice.leave.success_title"));
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test.each([
  "destination notice",
  "gateway request",
])("a slash move that fails at the %s restores the call after a fresh origin notice", async (failure) => {
  const fixture = await joinFromTextChannel({ diagnostics: true });
  const { session, room, destination, speaker, send, sendDestination, sendPayload } = fixture;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.admitSpokenTurn?.();
    return "run";
  });
  spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  await fixture.say(speaker.user, "One question before the move");
  await waitForVoiceTurn(session);
  const history = [...session.history];
  expect(history[0]?.content).toBe("One question before the move");
  const diagnostics = session.room.diagnostics;
  expect(diagnostics).toBeDefined();
  const publishing = Promise.withResolvers<void>();
  const finishNotice = Promise.withResolvers<{ delete: ReturnType<typeof mock<() => Promise<void>>> }>();
  send.mockImplementationOnce(async () => {
    publishing.resolve();
    return finishNotice.promise;
  });
  if (failure === "destination notice") sendDestination.mockRejectedValueOnce(new Error("Destination notice refused"));
  else sendPayload.mockImplementationOnce(() => false);
  sendPayload.mockClear();
  const moving = fixture.control(join, speaker, destination, false);
  try {
    expect(await Promise.race([publishing.promise.then(() => true), Bun.sleep(3000).then(() => false)])).toBe(true);
    expect(isVoiceRoomReady(session)).toBe(false);
    await fixture.say(speaker.user, "A question before redisclosure");
    expect(generate).toHaveBeenCalledTimes(1);
    expect(send.mock.calls.some(([payload]) => !!payload.files)).toBe(false);
    finishNotice.resolve({ delete: mock(async () => {}) });
    const receipts = await moving;
    expect(JSON.stringify(receipts)).toContain(localizedCopy("en-US", "commands.voice.join.move_restored"));
    expect(sendPayload.mock.calls.map(([payload]) => payload.d.channel_id)).toEqual([destination.id, room.id]);
    expect(noticeText(send.mock.calls.at(-1)?.[0])).toContain(
      localizedCopy("en-US", "commands.voice.diagnostics.listening_notice"),
    );
    expect(getVoiceSession(guildId)).toBe(session);
    expect(isVoiceRoomReady(session)).toBe(true);
    expect(session.channelId).toBe(room.id);
    expect(session.history).toEqual(history);
    expect(session.room.diagnostics).toBe(diagnostics);

    await fixture.say(speaker.user, "Another question after redisclosure");
    await waitForVoiceTurn(session);
    expect(session.history.at(-1)?.content).toBe("Another question after redisclosure");
  } finally {
    finishNotice.resolve({ delete: mock(async () => {}) });
  }
});

test("a slash move closes the session if the origin notice is also refused", async () => {
  const fixture = await joinFromTextChannel();
  const { session, sendDestination, send, destination, speaker } = fixture;
  sendDestination.mockRejectedValueOnce(new Error("Destination notice refused"));
  send.mockRejectedValueOnce(new Error("Origin notice refused"));
  const receipts = await fixture.control(join, speaker, destination);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(isVoiceRoomReady(session)).toBe(false);
  expect(JSON.stringify(receipts)).toContain(localizedCopy("en-US", "commands.voice.join.move_failed"));
});

test("leave cancels a pending cold join and its late warm-up cannot close a replacement", async () => {
  const fixture = await voiceJoinFixture();
  const pendingProbe = Promise.withResolvers<AbortSignal>();
  const finishProbe = Promise.withResolvers<{ status: "completed" }>();
  fixture.stream.mockImplementationOnce(async (...args) => {
    pendingProbe.resolve(args[10]?.abortSignal ?? new AbortController().signal);
    return finishProbe.promise;
  });
  const joining = fixture.run();
  const signal = await pendingProbe.promise;
  const outsider = await fixture.addSpeaker("444444444444444445", "Bau");
  const blocked = await fixture.control(leave, outsider);
  expect(JSON.stringify(blocked)).toContain(localizedCopy("en-US", "commands.voice.leave.forbidden_title"));
  const cancelled = await fixture.control(leave);
  expect(JSON.stringify(cancelled)).toContain(localizedCopy("en-US", "commands.voice.leave.cancelled_title"));
  expect(signal.aborted).toBe(true);
  await fixture.run();
  const replacement = getVoiceSession(guildId);
  expect(replacement && isVoiceRoomReady(replacement)).toBe(true);
  finishProbe.resolve({ status: "completed" });
  await joining;
  expect(getVoiceSession(guildId)).toBe(replacement);
  expect(fixture.send).toHaveBeenCalledTimes(1);
});

test.each([
  "permissions",
  "policy",
  "notice",
  "stage",
] as const)("a Discord move closes the old call when the destination fails %s", async (reason) => {
  const fixture = await joinFromTextChannel();
  const destroy = spyOn(fixture.session.connection, "destroy");
  if (reason === "permissions") fixture.deniedPermissions.add(PermissionFlagsBits.SendMessages);
  if (reason === "policy") {
    fixture.roomAccess.mockResolvedValueOnce({
      ...(await fixture.roomAccess(guildId, fixture.destination.id)),
      isTriggerAllowed: false,
    });
  }
  if (reason === "notice") fixture.sendDestination.mockRejectedValueOnce(new Error("Notice refused"));
  const destination =
    reason === "stage"
      ? ({ ...fixture.destination, type: ChannelType.GuildStageVoice } as unknown as VoiceBasedChannel)
      : fixture.destination;
  await fixture.moveBot(destination);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(fixture.session.history).toEqual([]);
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(fixture.send).toHaveBeenCalledTimes(1);
  if (reason === "notice") expect(fixture.sendDestination).toHaveBeenCalledTimes(1);
  else expect(fixture.sendDestination).not.toHaveBeenCalled();
});

test("a delayed notice from a superseded move is removed without closing the newer room", async () => {
  const fixture = await joinFromTextChannel();
  const { session, destination, room } = fixture;
  const sending = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<{ delete: ReturnType<typeof mock<() => Promise<void>>> }>();
  const remove = mock(async () => {});
  fixture.sendDestination.mockImplementationOnce(async () => {
    sending.resolve();
    return pending.promise;
  });
  const earlierMove = fixture.moveBot(destination);
  await sending.promise;
  expect(isVoiceRoomReady(session)).toBe(false);
  await fixture.moveBot(room);
  expect(isVoiceRoomReady(session)).toBe(true);
  pending.resolve({ delete: remove });
  await earlierMove;
  expect(remove).toHaveBeenCalledTimes(1);
  expect(getVoiceSession(guildId)).toBe(session);
  expect(session.channelId).toBe(room.id);
  expect(fixture.send).toHaveBeenCalledTimes(2);
});

test("a voice reconnect keeps the empty-room countdown and a gateway kick only ends its guild's call", async () => {
  const clock = emptyVoiceRoomClock();
  const first = await joinFromTextChannel();
  await first.moveRoom(null);
  clock.advance(100_000);
  const otherGuild = "111111111111111119";
  const second = await joinFromTextChannel({ guildId: otherGuild });
  await second.moveRoom(null);
  expect(getVoiceSession(otherGuild)).toBe(second.session);

  const connection = first.session.connection;
  const state = connection.state;
  if (state.status !== VoiceConnectionStatus.Ready) throw new Error("Fixture connection is unavailable");
  connection.state = {
    ...state,
    status: VoiceConnectionStatus.Disconnected,
    reason: VoiceConnectionDisconnectReason.EndpointRemoved,
  };
  expect(isVoiceRoomReady(first.session)).toBe(false);
  connection.state = state;
  expect(isVoiceRoomReady(first.session)).toBe(true);
  expect(first.send).toHaveBeenCalledTimes(1);
  expect(clock.nextExpiry()).toBe(300_000);
  await first.moveBot(null);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(getVoiceSession(otherGuild)).toBe(second.session);
  expect(clock.nextExpiry()).toBe(400_000);
});

test("a native move aborts delayed transcription and drops the superseded waiting turn", async () => {
  const fixture = await joinFromTextChannel({ transcripts: true });
  const { session, speaker, transport, destination } = fixture;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const generation = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.admitSpokenTurn?.();
    return "run";
  });
  const sttStarted = Promise.withResolvers<AbortSignal>();
  const sttResult = Promise.withResolvers<Response>();
  transport.mockClear();
  transport.mockImplementationOnce(async (_input, init) => {
    sttStarted.resolve(init?.signal ?? new AbortController().signal);
    return sttResult.promise;
  });
  microphoneTurn(session, speaker.id);
  const signal = await sttStarted.promise;
  await fixture.say(speaker.user, "Queued in the first room");
  expect(session.pendingTurn?.userId).toBe(speaker.id);

  await fixture.moveBot(destination);
  await fixture.moveRoom(destination);
  expect(signal.aborted).toBe(true);
  expect(session.pendingTurn).toBeNull();
  await fixture.say(speaker.user, "Spoken from the new room");
  await waitForVoiceTurn(session);
  sttResult.resolve(Response.json({ text: "A late microphone result" }));
  await Bun.sleep(30);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(generation).toHaveBeenCalledTimes(1);
  expect(generation.mock.calls[0]?.[0].message.channelId).toBe(destination.id);
  expect(caption.mock.calls.map(([room]) => room.id)).toEqual([destination.id]);
  expect(session.history.map(({ content }) => content)).toEqual(["Spoken from the new room"]);
});

test("ineligible microphone turns cannot displace the newest eligible waiting turn", async () => {
  const fixture = await joinFromTextChannel({ transcripts: true });
  const { session, speaker, transport } = fixture;
  const privateSpeaker = await fixture.addSpeaker("444444444444444445", "Bau");
  const blockedSpeaker = await fixture.addSpeaker("444444444444444446", "Tavi");
  const delayedSpeaker = await fixture.addSpeaker("444444444444444447", "Neri");
  const firstReply = Promise.withResolvers<void>();
  const active = Promise.withResolvers<void>();
  const latePrivacy = Promise.withResolvers<PrivacyLevel>();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(
    async (id, userId) => id === guildId && userId === blockedSpeaker.id,
  );
  spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (userId) =>
    userId === privateSpeaker.id
      ? PrivacyLevel.FULL
      : userId === delayedSpeaker.id
        ? latePrivacy.promise
        : PrivacyLevel.MINIMAL,
  );
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const generation = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.admitSpokenTurn?.();
    active.resolve();
    await firstReply.promise;
    return "run";
  });
  transport.mockClear();
  try {
    await fixture.say(speaker.user, "First question");
    await active.promise;
    const audio = voiceSegmentAudio();
    const late = session.onSegment?.({ userId: delayedSpeaker.id, ...audio });
    await fixture.say(speaker.user, "Waiting question");
    await session.onSegment?.({ userId: privateSpeaker.id, ...audio });
    await session.onSegment?.({ userId: blockedSpeaker.id, ...audio });
    latePrivacy.resolve(PrivacyLevel.FULL);
    await late;
    expect(session.pendingTurn).toMatchObject({ userId: speaker.id, transcript: "Waiting question" });
  } finally {
    firstReply.resolve();
    latePrivacy.resolve(PrivacyLevel.FULL);
  }
  await waitForVoiceTurn(session);
  const turns = ["First question", "Waiting question"];
  expect(generation.mock.calls.map(([input]) => input.message.content)).toEqual(turns);
  expect(caption.mock.calls.map(([, , , transcript]) => transcript)).toEqual(turns);
  expect(transport).not.toHaveBeenCalled();
});

test("diagnostics attach one timing-only report to each voice room after it closes", async () => {
  const persona = createPersona({
    persona_llm: createLlmRow({ llm_id: 14, llm_codename: "fixture-warmup-model" }),
    speech_voice_design_prompt: "A gentle voice",
    config: { voice_transcript_chat_mode: false },
  });
  const fixture = await joinFromTextChannel({ persona, diagnostics: true, captionsAllowed: false }, true);
  const { session, speaker, room, destination, send, sendDestination, channel, transport } = fixture;
  const transcript = "Private microphone words";
  const typed = "Private typed words";
  const reply = "Private spoken reply.";
  const streamedPcm = Int16Array.from({ length: 4000 }, (_, index) => 6000 * Math.sin(index / 12));
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook");
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const ctx = input.manualStreamingContextOverrides;
    expect(await ctx?.admitSpokenTurn?.()).toBe(true);
    ctx?.spokenTextTap?.(reply, true);
    return "run";
  });
  transport.mockImplementation(async (input) => {
    if (String(input).endsWith("/transcriptions")) return Response.json({ text: transcript });
    if (session.channelId === destination.id) {
      return new Response(new Uint8Array(createSpeechWav()), { headers: { "content-type": "audio/wav" } });
    }
    return new Response(new Uint8Array(streamedPcm.buffer), {
      headers: { "content-type": "application/octet-stream", "x-audio-sample-rate": "16000" },
    });
  });

  const notice = localizedCopy("en-US", "commands.voice.diagnostics.listening_notice");
  expect(noticeText(send.mock.calls[0]?.[0])).toContain(notice);
  const micPlayed = once(session.player, AudioPlayerStatus.Idle);
  microphoneTurn(session, speaker.id);
  await micPlayed;
  await waitForVoiceTurn(session);
  expect(send).toHaveBeenCalledTimes(1);

  await fixture.moveBot(destination);
  await fixture.moveRoom(destination);
  expect(noticeText(sendDestination.mock.calls[0]?.[0])).toContain(notice);
  const typedPlayed = once(session.player, AudioPlayerStatus.Idle);
  await fixture.say(speaker.user, typed);
  await typedPlayed;
  await waitForVoiceTurn(session);
  expect(sendDestination).toHaveBeenCalledTimes(1);
  await fixture.control(leave);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(caption).not.toHaveBeenCalled();
  expect(channel.send).not.toHaveBeenCalled();

  for (const [roomSend, kind] of [
    [send, "microphone"],
    [sendDestination, "typed"],
  ] as const) {
    const reports = roomSend.mock.calls.flatMap(([message]) => message.files ?? []);
    expect(reports).toHaveLength(1);
    const file = reports[0];
    if (typeof file !== "object" || !file || file instanceof Attachment || !("attachment" in file)) {
      throw new Error("Expected a Markdown attachment");
    }
    const { attachment, name } = file;
    if (!Buffer.isBuffer(attachment)) throw new Error("Expected in-memory Markdown");
    expect(name).toBe("voice-latency.md");
    const markdown = attachment.toString("utf8");
    const rows = markdown.split("\n").filter((line) => /^\| \d+ \|/.test(line));
    expect(rows).toHaveLength(1);
    const [, input, ...cells] = rows[0]
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    expect(input).toBe(localizedCopy("en-US", `commands.voice.diagnostics.${kind}`));
    const offsets = cells.slice(0, 10);
    const [hold, joins, restarts] = cells.slice(10);
    if (kind === "typed") {
      expect([hold, joins, restarts]).toEqual(["-", "-", "-"]);
    } else {
      expect(hold).toBe(localizedCopy("en-US", "commands.voice.diagnostics.hold_neutral"));
      expect([joins, restarts]).toEqual(["0", "0"]);
      const attempts = markdown.split("\n").find((line) => line.startsWith("| - | 0 |"));
      expect(attempts).toMatch(
        localizedProse("en-US", "commands.voice.diagnostics.stt_batch", {
          provider: "openai-compatible-transcription",
        }),
      );
    }
    const [queued, started, sttRequest, sttReady] = offsets;
    if (kind === "typed") expect([sttRequest, sttReady]).toEqual(["-", "-"]);
    else expect(Number(sttReady)).toBeGreaterThanOrEqual(Number(sttRequest));
    const available = [queued, started, ...offsets.slice(4)];
    expect(available.every((offset) => /^\d+$/.test(offset))).toBe(true);
    for (let i = 1; i < available.length; i++)
      expect(Number(available[i])).toBeGreaterThanOrEqual(Number(available[i - 1]));
    for (const value of [
      room.id,
      destination.id,
      speaker.id,
      speaker.displayName,
      transcript,
      typed,
      reply,
      "fixture-key",
    ]) {
      expect(markdown).not.toContain(value);
    }
  }
});

test("diagnostics require Attach Files before warm-up while an ordinary join can still proceed", async () => {
  const fixture = await voiceJoinFixture({ diagnostics: true });
  fixture.deniedPermissions.add(PermissionFlagsBits.AttachFiles);
  await fixture.run();
  expect(JSON.stringify(fixture.calls)).toContain(
    localizedCopy("en-US", "commands.voice.join.bot_diagnostics_permissions"),
  );
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(getVoiceSession(guildId)).toBeUndefined();

  await fixture.control(join);
  const session = getVoiceSession(guildId);
  expect(session && isVoiceRoomReady(session)).toBe(true);
  await fixture.control(leave);
  expect(fixture.send).toHaveBeenCalledTimes(1);
  expect(fixture.send.mock.calls[0]?.[0].files).toBeUndefined();
});

test("the listening notice requires Embed Links before warm-up", async () => {
  const fixture = await voiceJoinFixture();
  fixture.deniedPermissions.add(PermissionFlagsBits.EmbedLinks);
  await fixture.run();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.bot_chat_permissions"));
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test("a native move cancels a streaming TTS body and queued clauses before the new room can speak", async () => {
  const fixture = await joinFromTextChannel();
  const { session, speaker, transport, destination } = fixture;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const providerStarted = Promise.withResolvers<AbortSignal>();
  const cancelled = Promise.withResolvers<void>();
  const firstPacket = Promise.withResolvers<void>();
  const packets: string[] = [];
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    if (packet.equals(Buffer.from([0xf8, 0xff, 0xfe]))) return;
    packets.push(session.channelId);
    firstPacket.resolve();
    return undefined;
  });
  let providerBody!: ReadableStreamDefaultController<Uint8Array>;
  transport.mockClear();
  transport.mockImplementationOnce(async (_input, init) => {
    providerStarted.resolve(init?.signal ?? new AbortController().signal);
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          providerBody = controller;
          const pcm = Int16Array.from({ length: 4000 }, (_, index) => 6000 * Math.sin(index / 12));
          controller.enqueue(new Uint8Array(pcm.buffer));
        },
        cancel() {
          cancelled.resolve();
        },
      }),
      {
        headers: { "content-type": "application/octet-stream", "x-audio-sample-rate": "16000" },
      },
    );
  });
  const generation = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    expect(await input.manualStreamingContextOverrides?.admitSpokenTurn?.()).toBe(true);
    input.manualStreamingContextOverrides?.spokenTextTap?.("First phrase. A pending second clause.", true);
    return "run";
  });
  try {
    await fixture.say(speaker.user, "Tell me a story");
    const signal = await providerStarted.promise;
    await firstPacket.promise;
    await fixture.say(speaker.user, "Old waiting turn");
    const second = await fixture.addSpeaker("444444444444444445", "Bau");
    await fixture.say(second.user, "Newest waiting turn");
    expect(session.pendingTurn).toMatchObject({ userId: second.id, transcript: "Newest waiting turn" });
    await fixture.moveBot(destination);
    expect(signal.aborted).toBe(true);
    await cancelled.promise;
    await Bun.sleep(100);
    expect(() => providerBody.enqueue(new Uint8Array(8000))).toThrow();
    expect(packets.length).toBeGreaterThan(0);
    expect(new Set(packets)).toEqual(new Set([fixture.room.id]));
    expect(transport).toHaveBeenCalledTimes(1);
    expect(generation).toHaveBeenCalledTimes(1);
    expect(session.player.state.status).toBe(AudioPlayerStatus.Idle);
    expect(fixture.sendDestination).toHaveBeenCalledTimes(1);
  } finally {
    stopVoiceSession(guildId, session);
  }
});

test.each([
  "blacklist",
  "privacy",
  "permission",
])("a live %s change prevents the speaker's next speech request", async (policy) => {
  const fixture = await joinFromTextChannel();
  const { session, speaker, transport } = fixture;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const blacklist = spyOn(userCache, "getCachedBlacklistStatus");
  const privacy = spyOn(userCache, "getCachedPrivacyLevel");
  spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const firstPacket = Promise.withResolvers<void>();
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    if (!packet.equals(Buffer.from([0xf8, 0xff, 0xfe]))) firstPacket.resolve();
    return undefined;
  });
  const syntheses: string[] = [];
  transport.mockImplementation(async (input, init) => {
    if (String(input).endsWith("/transcriptions")) return Response.json({ text: "Tell me a story" });
    syntheses.push((JSON.parse(String(init?.body)) as { text: string }).text);
    return new Response(new Uint8Array(createSpeechWav()), { headers: { "Content-Type": "audio/wav" } });
  });
  const first = "The harbor was quiet.";
  const second = "The captain brought a lantern.";
  spyOn(chat, "tomoriChat").mockImplementation(async ({ manualStreamingContextOverrides: spoken }) => {
    if (!spoken || !(await spoken.admitSpokenTurn?.())) throw new Error("Expected to admit the original speaker");
    spoken.spokenTextTap?.(first);
    await firstPacket.promise;
    if (policy === "blacklist") blacklist.mockResolvedValue(true);
    else if (policy === "privacy") privacy.mockResolvedValue(PrivacyLevel.FULL);
    else {
      spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
        createPersona({ config: { voice_message_enabled: false } }),
      ]);
      invalidateTomoriStateCache(guildId);
    }
    spoken.spokenTextTap?.(` ${second}`, true);
    return "run";
  });

  microphoneTurn(session, speaker.id);
  expect(await Promise.race([firstPacket.promise.then(() => true), Bun.sleep(3000).then(() => false)])).toBe(true);
  await waitForVoiceTurn(session);
  expect(syntheses).toEqual([first]);
  expect(session.history.at(-1)?.content).toBe(first);
});

test("cold join defers privately, completes all probes, and posts its notice in the actual voice room", async () => {
  const fixture = await voiceJoinFixture();
  await fixture.dispatchJoin();
  expect(fixture.calls[0]).toEqual({ method: "deferReply", args: [{ flags: MessageFlags.Ephemeral }] });
  expect(fixture.calls.filter(({ method }) => method === "deferReply")).toHaveLength(1);
  expect(fixture.order.filter((event) => event !== "edit")).toEqual([
    "defer",
    "command-cooldown",
    "member",
    "text",
    "stt",
    "speech",
    "connect",
    "notice",
  ]);
  expect(fixture.order.indexOf("edit")).toBeLessThan(fixture.order.indexOf("text"));
  expect(fixture.stream.mock.calls[0]?.[3].maxOutputTokens).toBeLessThanOrEqual(32);
  expect(fixture.stream.mock.calls[0]?.[10]).toMatchObject({ discardProviderOutput: true, disableAllTools: true });
  expect(noticeText(fixture.send.mock.calls[0]?.[0])).toBe(
    localizedCopy("en-US", "commands.voice.join.listening_hidden"),
  );
  expect(getVoiceSession(guildId)?.history).toEqual([]);
});

test("missing settings and caption permissions are listed together with no provider requests", async () => {
  const fixture = await voiceJoinFixture({ transcripts: true, withRoutes: false, captionsAllowed: false });
  await fixture.dispatchJoin();
  const reply = JSON.stringify(fixture.calls);
  for (const issue of ["bot_caption_permissions", "text_model", "stt_model", "speech_model"]) {
    expect(reply).toContain(JSON.stringify(localizedCopy("en-US", `commands.voice.join.${issue}`)).slice(1, -1));
  }
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test("every locale resolves the voice setup warning and has its own shared setting labels", () => {
  const warning = "commands.voice.join.bot_caption_permissions";
  expectForEveryLocale((locale) => {
    const expectedLocale = hasLocaleKey(locale, warning) ? locale : "en-US";
    expect(localizer(locale, warning)).toBe(localizedCopy(expectedLocale, warning));
    expect(localizedCopy(locale, "commands.capabilities.manage.voicemessage_option")).toBeTruthy();
    expect(localizedCopy(locale, "commands.config.panel.speech_transcripts_description")).toBeTruthy();
  });
});

test.each([false, true])("rechecks credential changes after warming (key rotated: %s)", async (rotated) => {
  const fixture = await voiceJoinFixture();
  const credential = await credentials.resolveCapabilityCredentials(1, "text");
  fixture.stream.mockImplementation(async () => {
    fixture.textCredentials.mockResolvedValue({
      ...credential,
      apiKey: rotated ? "fixture-rotated-key" : credential.apiKey,
      savedConfig: {
        ...credential.savedConfig,
        credential_revision: rotated ? 2 : credential.savedConfig.credential_revision,
        credential_last_attempt_at: new Date(),
      },
    });
    return { status: "completed" };
  });
  await fixture.run();
  if (rotated) {
    expect(fixture.sendPayload).not.toHaveBeenCalled();
    expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.setup_changed"));
  } else {
    expect(fixture.send).toHaveBeenCalledTimes(1);
  }
});

test("server text quota refusal prevents all provider requests and leaves the room untouched", async () => {
  const fixture = await voiceJoinFixture();
  fixture.quota.mockResolvedValue({ allowed: false, reservation: null, reason: "user_quota_exceeded" });
  await fixture.run();
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.text_spend"));
});

test.each([
  ["permission_disabled", { persona: createPersona({ config: { voice_message_enabled: false } }) }],
  ["unsupported_room", { roomType: ChannelType.GuildStageVoice }],
] as const)("%s refuses the join before any provider requests", async (issue, options) => {
  const fixture = await voiceJoinFixture(options);
  await fixture.run();
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toMatch(localizedProse("en-US", `commands.voice.join.${issue}`));
});

test("a failed private progress edit prevents warm-up", async () => {
  const fixture = await voiceJoinFixture();
  fixture.interaction.editReply = async () => {
    throw new Error("Interaction reply unavailable");
  };
  await fixture.run();
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test.each(["before warm-up", "during text warm-up"])("a known notice block stops spending %s", async (when) => {
  const fixture = await voiceJoinFixture();
  const refuse = () => noteSendFailure(fixture.room.id, "missing_permissions");
  if (when === "before warm-up") refuse();
  else {
    fixture.stream.mockImplementation(async () => {
      refuse();
      return { status: "completed" };
    });
  }
  try {
    await fixture.run();
    if (when === "before warm-up") expect(fixture.stream).not.toHaveBeenCalled();
    expect(fixture.transport).not.toHaveBeenCalled();
    expect(fixture.sendPayload).not.toHaveBeenCalled();
    expect(fixture.send).not.toHaveBeenCalled();
    expect(JSON.stringify(fixture.calls)).toContain(
      localizedCopy("en-US", "commands.shared.send_blocked.send_refused_title"),
    );
    expect(JSON.stringify(fixture.calls)).toMatch(/<t:\d+:R>/);
  } finally {
    clearSendFailure(fixture.room.id);
  }
});

test("the listening notice reports hidden transcripts by default without webhook permission and visible when enabled", async () => {
  const hidden = await voiceJoinFixture({ captionsAllowed: false });
  await hidden.run();
  expect(noticeText(hidden.send.mock.calls[0]?.[0])).toBe(
    localizedCopy("en-US", "commands.voice.join.listening_hidden"),
  );
  await stopVoiceSession(guildId);

  const visible = await voiceJoinFixture({ transcripts: true });
  await visible.run();
  expect(noticeText(visible.send.mock.calls[0]?.[0])).toBe(
    localizedCopy("en-US", "commands.voice.join.listening_visible"),
  );
});

test("failed synthesis leaves the room untouched and the warning private", async () => {
  const fixture = await voiceJoinFixture();
  fixture.transport.mockImplementation(async (input) =>
    String(input).endsWith("/transcriptions") ? Response.json({ text: "" }) : new Response(null, { status: 503 }),
  );
  await fixture.run();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.speech_warm_failed"));
});

const cloneRefusal = {
  success: false,
  backendKey: "elevenlabs",
  errorKind: "elevenlabs_clone_plan_required",
} as const satisfies Awaited<ReturnType<typeof synthesizeVoiceMessage>>;
const cloneRefusalCopy = () => localizedCopy("en-US", "commands.generate.voice-message.elevenlabs_clone_plan_required");

test("an ElevenLabs clone refusal during warm-up names the plan requirement privately", async () => {
  const fixture = await voiceJoinFixture();
  spyOn(voiceSynthesis, "synthesizeVoiceMessage").mockResolvedValue(cloneRefusal);
  await fixture.run();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toContain(cloneRefusalCopy());
});

test("an ElevenLabs clone refusal during a call names the plan requirement in the room", async () => {
  const persona = createPersona({
    speech_voice_design_prompt: "A gentle voice",
    config: { voice_transcript_chat_mode: false },
  });
  const { session, speaker, send, say } = await joinFromTextChannel({ persona, captionsAllowed: false });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const ctx = input.manualStreamingContextOverrides;
    expect(await ctx?.admitSpokenTurn?.()).toBe(true);
    ctx?.spokenTextTap?.("A reply that cannot be spoken.", true);
    return "run";
  });
  spyOn(voiceSynthesis, "synthesizeVoiceMessage").mockResolvedValue(cloneRefusal);
  await say(speaker.user, "Say something");
  await waitForVoiceTurn(session);
  expect(send).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(send.mock.calls.at(-1)?.[0].embeds)).toContain(cloneRefusalCopy());
});

test("a local Fish clone with no reference transcript is rejected before paid warm-up", async () => {
  const persona = createPersona({ speech_voice_sample_id: 3, voice_source_priority: "clone" });
  const fixture = await voiceJoinFixture({ persona });
  spyOn(speechRepo, "loadVoiceSampleById").mockResolvedValue({
    sample_id: 3,
    server_id: persona.server_id,
    name: "Reference",
    file_path: "data/voice-samples/sample.wav",
    ref_text: null,
    duration_ms: 10_000,
  });
  const endpoint = spyOn(speechRepo, "loadActiveEndpoint");
  const original = endpoint.getMockImplementation();
  endpoint.mockImplementation(async (...args) =>
    args[1] === "clone"
      ? customEndpointSchema.parse({
          connection_id: 3,
          server_id: persona.server_id,
          label: "Local cloning",
          capability: "speech",
          api_style: "tts-clone",
          endpoint_url: "https://1.1.1.1:4803",
          requires_auth: false,
          extra_config: { voice_mode: "clone", script_markup: "bracket-tags" },
        })
      : (original?.(...args) ?? null),
  );
  fixture.transport.mockResolvedValue(Response.json({ status: "ok", model_family: "Fish Audio S2 Pro" }));

  await fixture.run();
  expect(fixture.transport.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual(["/health"]);
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toContain(
    localizedCopy("en-US", "commands.voice.join.speech_reference_transcript"),
  );
});

test("an expired text warm-up aborts the request before transcription, connection, or notice", async () => {
  const fixture = await voiceJoinFixture();
  const deadline = new AbortController();
  const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
  spyOn(AbortSignal, "timeout").mockImplementation((ms) => (ms === 30_000 ? deadline.signal : nativeTimeout(ms)));
  fixture.stream.mockImplementation(async (...args) => {
    deadline.abort(new DOMException("Timed out", "TimeoutError"));
    expect(args[10]?.abortSignal?.aborted).toBe(true);
    return new Promise(() => {});
  });
  await fixture.run();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.text_timeout"));
});

test("moving rooms during warm-up cancels the pending join even when the provider completes", async () => {
  const fixture = await voiceJoinFixture();
  fixture.stream.mockImplementation(async () => {
    fixture.moveRoom();
    return { status: "completed" };
  });
  await fixture.run();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.room_changed"));
});

test.each([
  "text",
  "transcription",
])("revoking voice permission during %s warm-up prevents later probes", async (stage) => {
  const fixture = await voiceJoinFixture();
  const revoke = () => {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
      createPersona({ config: { voice_message_enabled: false } }),
    ]);
    invalidateTomoriStateCache(guildId);
  };
  if (stage === "text") {
    fixture.stream.mockImplementation(async () => {
      revoke();
      return { status: "completed" };
    });
  } else {
    fixture.transport.mockImplementation(async () => {
      revoke();
      return Response.json({ text: "" });
    });
  }

  await fixture.run();
  expect(fixture.transport.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual(
    stage === "text" ? [] : ["/v1/audio/transcriptions"],
  );
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.permission_disabled"));
});

test("a failed repeat join preserves the existing session and spends no provider work", async () => {
  const { session, run, stream, transport, send, sendPayload } = await joinFromTextChannel();
  stream.mockClear();
  transport.mockClear();
  send.mockClear();
  sendPayload.mockClear();
  await run();
  expect(getVoiceSession(guildId)).toBe(session);
  expect(session.destroyed).toBe(false);
  expect(stream).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(sendPayload).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("a refused room notice closes the new session and reports the error privately", async () => {
  const fixture = await voiceJoinFixture({ noticeFails: true });
  await fixture.run();
  expect(fixture.send).toHaveBeenCalledTimes(1);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.notice_failed"));
});

test("joining from another channel receives speech and captions the utterance in the connected VC", async () => {
  const { session, room, sendPayload, speaker } = await joinFromTextChannel({ transcripts: true });
  expect(sendPayload).toHaveBeenCalledWith(
    expect.objectContaining({
      d: expect.objectContaining({ channel_id: room.id, self_deaf: false }),
    }),
  );
  const user = createUserRow({ user_id: 28, user_disc_id: speaker.user.id });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(user);
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
  const personaModel = createLlmRow({ llm_id: 14, llm_codename: "fixture-persona-model" });
  const persona = createPersona({
    persona_llm: personaModel,
    speech_voice_design_prompt: "A gentle voice",
    config: { voice_transcript_chat_mode: true },
  });
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona]);
  spyOn(access, "evaluateChatAccess").mockResolvedValue({
    rejectedByWhitelist: false,
    whitelistStatus: null,
    personalSpotlightStatus: null,
    allowedPersonaIds: null,
    blockedPersonaIds: new Set(),
  });
  spyOn(configRepository, "getSpeechConfig").mockResolvedValue(null);
  setChannelLlmCache(persona.server_id, room.id, null);
  spyOn(llmModelRepo, "loadById").mockResolvedValue(personaModel);
  spyOn(credentials, "resolvePersonalCapabilityCredentials").mockResolvedValue(null);
  const textCredentials = spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
    source: "server",
    provider: personaModel.llm_provider,
    modelId: personaModel.llm_id,
    apiKey: "fixture-key",
    keyVersion: 1,
    savedConfig: savedProviderConfigSchema.parse({
      server_id: persona.server_id,
      provider: personaModel.llm_provider,
      api_key: Buffer.from("fixture-key"),
      llm_id: personaModel.llm_id,
      diffusion_model_id: null,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
    }),
  });
  const policy = spyOn(speechRepo, "loadSpeechRoutingPolicy").mockResolvedValue({
    serverAllowed: true,
    fallbackEnabled: true,
  });
  spyOn(speechRepo, "loadHostedTranscriptionSelections").mockResolvedValue({ personal: null, server: null });
  spyOn(speechRepo, "loadHostedSpeechSelection").mockResolvedValue(null);
  const endpoint = (connection: number, capability: "transcription" | "speech", extraConfig: object) =>
    customEndpointSchema.parse({
      connection_id: connection,
      server_id: persona.server_id,
      label: capability,
      capability,
      api_style: capability === "transcription" ? "openai-compatible-transcription" : "tts-clone",
      endpoint_url: `http://localhost:${4800 + connection}`,
      requires_auth: false,
      extra_config: extraConfig,
    });
  const stt = endpoint(1, "transcription", { model: "fixture-whisper", language: "ja" });
  const design = endpoint(2, "speech", { voice_mode: "voice-design" });
  const clone = endpoint(3, "speech", { voice_mode: "clone" });
  spyOn(speechRepo, "loadActiveEndpoint").mockImplementation(async (_server, capability) =>
    capability === "transcription" ? stt : capability === "design" ? design : clone,
  );
  const transcript = "Coffee in the lounge";
  const providerRequest = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (input) => {
    if (String(input).endsWith("/transcriptions")) return Response.json({ text: transcript });
    return new Response(new Uint8Array(encodeWavMono(new Int16Array(3200), 16000)), {
      headers: { "Content-Type": "audio/wav" },
    });
  });
  providerRequest.mockClear();
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const reply = "Meet me in the lounge.";
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    setImmediate(async () => {
      expect(await input.manualStreamingContextOverrides?.admitSpokenTurn?.()).toBe(true);
      const tap = input.manualStreamingContextOverrides?.spokenTextTap;
      const captionText = [tap?.("[deli"), tap?.(`very: softly] ${reply}`), tap?.("", true)].join("").trim();
      expect(captionText).toBe(reply);
      void input.onGenerationResult?.({
        status: "completed",
        personaResponses: [{ text: captionText, personaName: "Mirri", personaId: persona.persona_id }],
        streamResults: [],
      });
    });
    return "queued";
  });
  const played = once(session.player, AudioPlayerStatus.Idle);
  const userId = speaker.user.id;
  const receiver = session.connection.receiver;
  receiver.speaking.emit("start", userId);
  const stream = receiver.subscriptions.get(userId);
  if (!stream) throw new Error("Missing speaker subscription");
  for (const frame of encodeVoicePcmToOpusFrames(new Int16Array(960 * 2 * 20))) stream.push(frame);
  await Bun.sleep(0);
  receiver.speaking.emit("end", userId);
  await played;
  expect(policy).toHaveBeenCalledWith(persona.server_id, user.user_id);
  expect(textCredentials).toHaveBeenCalledWith(persona.server_id, "text", {
    userId: user.user_id,
    textModel: personaModel,
  });
  const [transcriptionRequest, speechRequest] = providerRequest.mock.calls;
  expect(transcriptionRequest?.[0]).toBe(`${stt.endpoint_url}/v1/audio/transcriptions`);
  const form = transcriptionRequest?.[1]?.body as FormData;
  expect(form.get("model")).toBe("fixture-whisper");
  expect(form.get("language")).toBe("ja");
  const audio = form.get("file") as File;
  expect(await audio.slice(0, 4).text()).toBe("RIFF");
  expect(caption.mock.calls[0]?.[0]).toBe(room);
  expect(caption.mock.calls[0]?.[1]).toBe(speaker.displayName);
  expect(caption.mock.calls[0]?.[3]).toBe(transcript);
  expect(generate.mock.calls[0]?.[0].message.channelId).toBe(room.id);
  expect(generate.mock.calls[0]?.[0].message.author.id).toBe(userId);
  expect(generate.mock.calls[0]?.[0]).toMatchObject({
    selectedPersonaId: persona.persona_id,
    replyAsPersona: true,
    isUserImpersonation: true,
    impersonatedUserId: userId,
  });
  expect(speechRequest?.[0]).toBe(`${design.endpoint_url}/synthesize`);
  expect(JSON.parse(String(speechRequest?.[1]?.body))).toEqual({
    text: reply,
    instruct: `${persona.speech_voice_design_prompt}\n\nFor this message only: softly`,
  });
  await waitForVoiceTurn(session);
  expect(session.history.at(-1)?.content).toBe(reply);
});

test.each([
  "whitelist",
  "permissions",
  "quota",
] as const)("a room turn barred by %s stops before transcription or any conversation post", async (restriction) => {
  const { session, speaker, send, quota, stream, deniedPermissions, transport } = await joinFromTextChannel();
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const guard = spyOn(access, "evaluateChatAccess").mockResolvedValue({
    rejectedByWhitelist: restriction === "whitelist",
    whitelistStatus: null,
    personalSpotlightStatus: null,
    allowedPersonaIds: null,
    blockedPersonaIds: new Set(),
  });
  if (restriction === "permissions") deniedPermissions.add(PermissionFlagsBits.Speak);
  if (restriction === "quota") {
    quota.mockResolvedValue({ allowed: false, reservation: null, reason: "user_quota_exceeded" });
  }
  const config = spyOn(configRepository, "getSpeechConfig");
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook");
  config.mockClear();
  stream.mockClear();
  transport.mockClear();
  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
  await waitForVoiceTurn(session);
  if (restriction === "whitelist") expect(guard).toHaveBeenCalled();
  if (restriction !== "quota") expect(config).not.toHaveBeenCalled();
  expect(caption).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
  expect(session.history).toEqual([]);
});

test.each([true, false])("voice turns use only the call chat with transcripts=%p", async (transcripts) => {
  const persona = createPersona({
    persona_nickname: "Mirri",
    persona_llm: createLlmRow({ llm_id: 14, llm_codename: "fixture-warmup-model" }),
    speech_voice_design_prompt: "A gentle voice",
    config: { voice_transcript_chat_mode: transcripts },
  });
  const fixture = await joinFromTextChannel({ persona, captionsAllowed: transcripts }, true);
  const { session, speaker, stream, transport, send, room, channel } = fixture;
  const second = await fixture.addSpeaker("444444444444444445", "Bau");
  spyOn(cooldownRepository, "setMessageTriggerCooldownWithWhitelist").mockResolvedValue(undefined);
  spyOn(keyRotation, "selectApiKey").mockResolvedValue({ apiKey: "fixture-key", rotationKeyId: null, isMainKey: true });
  spyOn(keyRotation, "hasAvailableRotationKey").mockResolvedValue(false);
  spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map());
  spyOn(userRepository, "getBlacklistedMemberIds").mockResolvedValue([]);
  spyOn(personaBlocks, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
  const firstUser = createUserRow({ user_id: 28, user_disc_id: speaker.id });
  const secondUser = createUserRow({ user_id: 29, user_disc_id: second.id });
  const users = new Map([
    [speaker.id, firstUser],
    [second.id, secondUser],
  ]);
  spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) => users.get(id) ?? null);
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
    id === second.id ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
  );
  const speechPolicy = spyOn(speechRepo, "loadSpeechRoutingPolicy");
  speechPolicy.mockClear();
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockImplementation(
    async (channel) =>
      ({ id: SnowflakeUtil.generate().toString(), channelId: channel.id }) as NonNullable<
        Awaited<ReturnType<typeof webhooks.sendUserTranscriptViaWebhook>>
      >,
  );
  const webhook = { id: "666666666666666666", guildId, channelId: roomId } as Webhook;
  const lookup = spyOn(webhookManager, "getOrCreateWebhook").mockImplementation(async (channel) => ({
    webhook: { ...webhook, channelId: channel.id } as Webhook,
  }));
  const opening = "I remember,";
  const ending = "the amber lantern.";
  const utterance = "Remember our code phrase, amber lantern.";
  const followUp = "What phrase did Juno give you?";
  const releaseText = Promise.withResolvers<void>();
  const firstSynthesis = Promise.withResolvers<void>();
  const firstPacket = Promise.withResolvers<void>();
  const packetRooms = new Set<string>();
  const silence = Buffer.from([0xf8, 0xff, 0xfe]);
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    if (!packet.equals(silence)) {
      packetRooms.add(session.channelId);
      firstPacket.resolve();
    }
    return undefined;
  });
  const dispatch = spyOn(webhooks, "dispatchWebhookWithIdentity").mockImplementation(
    async (selected, identity, run) => {
      const selection = { webhook: selected, webhookId: selected.id, identity: identity ?? {} };
      return { ...selection, result: await run(selection) };
    },
  );
  const delivered = spyOn(singleAttemptMessage, "sendSelectedWebhookMessageOnce").mockImplementation(
    async (selection, payload, beforePost) => {
      await beforePost();
      return {
        id: SnowflakeUtil.generate().toString(),
        channelId: selection.webhook.channelId,
        webhookId: selection.webhook.id,
        content: payload.content,
        author: { id: selection.webhook.id, username: selection.identity.username },
      } as Awaited<ReturnType<typeof singleAttemptMessage.sendSelectedWebhookMessageOnce>>;
    },
  );
  const prompts: string[] = [];
  const results: Awaited<ReturnType<StreamOrchestrator["streamToDiscord"]>>[] = [];
  const synthesis: string[] = [];
  const providerError = { type: "api_error", message: "Private provider payload", retryable: false } as const;
  const transcribe = mock(async () => Response.json({ text: utterance }));
  const hostedModel = "openai/whisper-large-v3-turbo";
  if (!transcripts) {
    spyOn(speechRepo, "loadHostedTranscriptionSelections").mockResolvedValue({
      personal: null,
      server: {
        model: transcriptionModelSchema.parse({
          transcription_model_id: 1,
          provider: "openrouter",
          codename: hostedModel,
        }),
        owner: { kind: "server", ownerId: persona.server_id },
        credentialId: 1,
        credentialRevision: 1,
        credentialProvider: "openrouter",
        apiKey: Buffer.from("fixture-ciphertext"),
        keyVersion: 1,
      },
    });
    spyOn(crypto, "decryptApiKey").mockResolvedValue("fixture-stt-key");
    spyOn(credentialActivity, "loadCredentialActivityReferences").mockResolvedValue([]);
    stubGlobalFetch(async (input, init) => {
      expect(String(input)).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture-stt-key");
      const body = JSON.parse(String(init?.body)) as { model: string; input_audio: { data: string; format: string } };
      expect(body.model).toBe(hostedModel);
      expect(body.input_audio.format).toBe("mp3");
      expect(Buffer.from(body.input_audio.data, "base64").length).toBeGreaterThan(0);
      return transcribe();
    });
  }
  let replyUnavailable = false;
  let holdText = false;
  const lateText = Promise.withResolvers<AbortSignal | undefined>();
  const releaseLateText = Promise.withResolvers<void>();
  const lateResult = Promise.withResolvers<void>();
  transport.mockClear();
  stream.mockClear();
  transport.mockImplementation(async (input, init) => {
    if (String(input).endsWith("/transcriptions")) {
      expect(transcripts).toBe(true);
      return transcribe();
    }
    const request = JSON.parse(String(init?.body)) as { text: string };
    synthesis.push(request.text);
    firstSynthesis.resolve();
    return new Response(new Uint8Array(createSpeechWav()), { headers: { "Content-Type": "audio/wav" } });
  });
  stream.mockImplementation(
    async (
      channel,
      client,
      state,
      config,
      contextItems,
      currentTurnModelParts,
      emojiStrings,
      functionInteractionHistory,
      initialInteraction,
      replyToMessage,
      streamingContext,
      userLocale,
      webhook,
      personaAvatarUrl,
      personaUsername,
      prefixStrippingName,
    ) => {
      expect(streamingContext?.disableAllTools).toBe(true);
      prompts.push(JSON.stringify(contextItems));
      const first = prompts.length === 1;
      const delayed = holdText;
      const source: StreamProvider = {
        async *startStream() {
          const raw = (chunk: ProcessedChunk) => ({ provider: "fixture", data: chunk });
          if (delayed) {
            lateText.resolve(streamingContext?.abortSignal);
            await releaseLateText.promise;
            yield raw({ type: "text", content: "Obsolete answer from a previous room." });
            yield raw({ type: "done" });
            return;
          }
          if (replyUnavailable) {
            yield raw({ type: "error", error: providerError });
            return;
          }
          if (first) {
            yield raw({ type: "text", content: `[delivery: quietly] ${opening}` });
            await releaseText.promise;
            yield raw({ type: "text", content: " <think>private reasoning</think> " });
            yield raw({ type: "text", content: `\`code\` ${ending}` });
          } else {
            yield raw({ type: "text", content: "It was the amber lantern." });
          }
          yield raw({ type: "done" });
        },
        processChunk: (chunk) => chunk.data as ProcessedChunk,
        handleProviderError: () => ({ type: "unknown", retryable: false, message: "Fixture failure" }),
        createErrorDescription: () => null,
        getProviderInfo: () => ({
          name: "fixture",
          version: "1",
          supportsStreaming: true,
          supportsFunctionCalling: true,
        }),
      };
      const result = await new StreamOrchestrator().streamToDiscord(
        source,
        {
          ...config,
          maxMessageLength: 1950,
          flushBufferSize: 1000,
          flushBufferSizeCodeBlock: 15000,
          inactivityTimeoutMs: 10000,
          baseTypeSpeedMsPerChar: 0,
          maxTypingTimeMs: 0,
          minVisibleTypingDurationMs: 0,
          humanizer: humanizerSettingsFromDegree(0),
          emojiUsageEnabled: false,
        },
        buildStreamContext({
          provider: "fixture",
          channel,
          client,
          tomoriState: state,
          contextItems,
          currentTurnModelParts,
          emojiStrings,
          functionInteractionHistory,
          initialInteraction,
          replyToMessage,
          streamingContext,
          userLocale,
          webhook,
          personaAvatarUrl,
          personaUsername,
          prefixStrippingName,
        }),
      );
      results.push(result);
      if (delayed) lateResult.resolve();
      return result;
    },
  );
  try {
    const audio = voiceSegmentAudio();
    await session.onSegment?.({ userId: second.id, ...audio });
    await waitForVoiceTurn(session);
    expect(transport).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
    expect(caption).not.toHaveBeenCalled();
    expect(speechPolicy).not.toHaveBeenCalled();

    microphoneTurn(session, speaker.id);
    const started = await Promise.race([firstSynthesis.promise.then(() => true), Bun.sleep(4000).then(() => false)]);
    expect(started).toBe(true);
    const played = await Promise.race([firstPacket.promise.then(() => true), Bun.sleep(4000).then(() => false)]);
    expect(played).toBe(true);
    expect(synthesis).toEqual([opening]);
    releaseText.resolve();
    await waitForVoiceTurn(session);
    await fixture.moveBot(fixture.destination);
    await fixture.moveRoom(fixture.destination);
    expect(getVoiceSession(guildId)).toBe(session);
    expect(fixture.sendDestination).toHaveBeenCalledTimes(1);
    const receipts = await fixture.say(second.user, followUp);
    expect(receipts[0]).toEqual({ method: "deferReply", args: [{ flags: MessageFlags.Ephemeral }] });
    await waitForVoiceTurn(session);

    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(packetRooms).toEqual(new Set([room.id, fixture.destination.id]));
    expect(prompts[0]).toContain(utterance);
    expect(prompts[1]).toContain(utterance);
    expect(prompts[1]).toContain(opening);
    expect(prompts[1]).toContain(followUp);
    expect(synthesis).toEqual([opening, ending, "It was the amber lantern."]);
    expect(speechPolicy).toHaveBeenCalledWith(persona.server_id, firstUser.user_id);
    expect(speechPolicy).toHaveBeenCalledWith(persona.server_id, secondUser.user_id);
    expect(session.history.map((entry) => [entry.authorName, entry.content])).toEqual([
      [speaker.displayName, utterance],
      ["Mirri", `${opening} ${ending}`],
      [second.displayName, followUp],
      ["Mirri", "It was the amber lantern."],
    ]);
    if (transcripts) {
      expect(caption.mock.calls.map(([room, name, , content]) => [room.id, name, content])).toEqual([
        [room.id, speaker.displayName, utterance],
        [fixture.destination.id, second.displayName, followUp],
      ]);
      expect(delivered.mock.calls.length).toBeGreaterThan(0);
      expect(new Set(delivered.mock.calls.map(([selection]) => selection.webhook.channelId))).toEqual(
        new Set([room.id, fixture.destination.id]),
      );
      for (const [selection] of delivered.mock.calls) {
        expect(selection.identity.username).toBe("Mirri");
      }
    } else {
      expect(caption).not.toHaveBeenCalled();
      expect(lookup).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
      expect(delivered).not.toHaveBeenCalled();
      expect(results[0]?.status).toBe("completed");
      expect(results[0]?.firstMessageId).toBeUndefined();
      expect(results[0]?.accumulatedText?.trim()).toContain(ending);
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect(channel.send).not.toHaveBeenCalled();

    if (transcripts) {
      fixture.quota.mockResolvedValueOnce({ allowed: false, reservation: null, reason: "user_quota_exceeded" });
      await fixture.say(speaker.user, "This request is over quota.");
      await waitForVoiceTurn(session);
      expect(caption).toHaveBeenCalledTimes(2);
      expect(prompts).toHaveLength(2);
      expect(session.history).toHaveLength(4);
      expect(send).toHaveBeenCalledTimes(1);
    } else {
      transcribe.mockResolvedValueOnce(Response.json({ text: "" }));
      await session.onSegment?.({ userId: speaker.id, ...audio });
      await waitForVoiceTurn(session);
      expect(send).toHaveBeenCalledTimes(1);
      expect(prompts).toHaveLength(2);
      expect(session.history).toHaveLength(4);

      transcribe.mockResolvedValueOnce(new Response(providerError.message, { status: 503 }));
      await session.onSegment?.({ userId: speaker.id, ...audio });
      await waitForVoiceTurn(session);
      expect(JSON.stringify(fixture.sendDestination.mock.calls.at(-1))).toContain(
        localizedCopy("en-US", "commands.voice.turn.stt_failed"),
      );
      expect(prompts).toHaveLength(2);

      replyUnavailable = true;
      await fixture.say(speaker.user, followUp);
      await waitForVoiceTurn(session);
      expect(results.at(-1)?.status).toBe("error");
      expect(JSON.stringify(fixture.sendDestination.mock.calls.at(-1))).toContain(
        localizedCopy("en-US", "commands.voice.turn.text_failed"),
      );
      expect(JSON.stringify(fixture.sendDestination.mock.calls)).not.toContain(providerError.message);
      expect(caption).not.toHaveBeenCalled();
      expect(lookup).not.toHaveBeenCalled();
      expect(synthesis).toHaveLength(3);
    }

    replyUnavailable = false;
    holdText = true;
    const deliveredBefore = delivered.mock.calls.length;
    const synthesisBefore = synthesis.length;
    await fixture.say(speaker.user, "Hold this reply until I leave.");
    const signal = await lateText.promise;
    expect(signal?.aborted).toBe(false);
    await fixture.control(leave);
    expect(signal?.aborted).toBe(true);
    expect(session.history).toEqual([]);
    releaseLateText.resolve();
    await lateResult.promise;
    expect(delivered.mock.calls).toHaveLength(deliveredBefore);
    expect(synthesis).toHaveLength(synthesisBefore);

    holdText = false;
    stream.mockImplementationOnce(async () => ({ status: "completed" }));
    await fixture.run();
    const fresh = getVoiceSession(guildId);
    expect(fresh).toBeDefined();
    expect(fresh).not.toBe(session);
    expect(fresh?.history).toEqual([]);
  } finally {
    releaseLateText.resolve();
    releaseText.resolve();
  }
}, 15000);

test("the player delivers each Opus packet through a gap between synthesized clauses", async () => {
  const { session } = await joinFromTextChannel();
  const sent = spyOn(session.connection, "prepareAudioPacket");
  const pcm = Int16Array.from({ length: 960 * 2 * 8 }, (_, i) => Math.round(8000 * Math.sin(i / 40)));
  const frames = encodeVoicePcmToOpusFrames(pcm);
  async function* delayedFrames() {
    yield* frames.slice(0, 4);
    await Bun.sleep(800);
    yield* frames.slice(4);
  }
  await playVoiceAudioFrames(session, delayedFrames());
  const packets = sent.mock.calls
    .map(([packet]) => packet)
    .filter((packet) => !packet.equals(Buffer.from([248, 255, 254])));
  expect(packets).toEqual(frames);
});

test.each([
  "after a hidden notice",
  "during transcription",
  "before Discord posts",
])("live transcript changes protect both sides of the call %s", async (when) => {
  const disclosed = when !== "after a hidden notice";
  const persona = createPersona({
    speech_voice_design_prompt: "A gentle voice",
    config: { voice_transcript_chat_mode: disclosed },
  });
  const fixture = await joinFromTextChannel({ persona });
  const { session, room, speaker, client, transport } = fixture;
  const setTranscripts = (enabled: boolean) => {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
      { ...persona, config: { ...persona.config, voice_transcript_chat_mode: enabled } },
    ]);
    invalidateTomoriStateCache(guildId);
  };
  if (!disclosed) setTranscripts(true);
  const reply = "Meet me in the lounge.";
  const synthesis = mock(
    () => new Response(new Uint8Array(createSpeechWav()), { headers: { "Content-Type": "audio/wav" } }),
  );
  transport.mockImplementation(async (input) => {
    if (String(input).endsWith("/transcriptions")) {
      if (when === "during transcription") setTranscripts(false);
      return Response.json({ text: "Where should we meet?" });
    }
    return synthesis();
  });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const webhook = { id: "666666666666666666", guildId, channelId: room.id } as Webhook;
  spyOn(webhookManager, "getOrCreateWebhook").mockResolvedValue({ webhook });
  spyOn(webhooks, "dispatchWebhookWithIdentity").mockImplementation(async (hook, identity, run) => {
    const selection = { webhook: hook, webhookId: hook.id, identity: identity ?? {} };
    return { ...selection, result: await run(selection) };
  });
  const posts = mock();
  const attempted = Promise.withResolvers<void>();
  const allowCheck = Promise.withResolvers<void>();
  let readyToPost = 0;
  spyOn(singleAttemptMessage, "sendSelectedWebhookMessageOnce").mockImplementation(
    async (_selected, payload, beforePost) => {
      if (++readyToPost === 2) attempted.resolve();
      if (when === "before Discord posts") await allowCheck.promise;
      await beforePost();
      posts(payload.content);
      throw new Error("Unexpected transcript publication");
    },
  );
  const generated = Promise.withResolvers<void>();
  spyOn(chat, "tomoriChat").mockImplementation(async ({ manualStreamingContextOverrides: spoken }) => {
    if (!spoken || !(await spoken.admitSpokenTurn?.())) throw new Error("Expected to admit the voice turn");
    const context = buildStreamContext({
      provider: "fixture",
      channel: room,
      client,
      tomoriState: persona,
      contextItems: [],
      currentTurnModelParts: [],
      emojiStrings: [],
      functionInteractionHistory: [],
      streamingContext: { ...spoken, disableYouTubeProcessing: true },
      webhook,
      personaUsername: persona.persona_nickname,
    });
    const updater = new StreamUiUpdater({
      hasStopRequest: () => false,
      requestStop: () => true,
      notifyStreamProgress: () => undefined,
    });
    spoken.spokenTextTap?.(reply, true);
    await updater.sendSinglePayload({ content: reply }, reply, context, createDefaultStreamState());
    generated.resolve();
    return "run";
  });

  try {
    microphoneTurn(session, speaker.id);
    if (when === "before Discord posts") {
      expect(await Promise.race([attempted.promise.then(() => true), Bun.sleep(3000).then(() => false)])).toBe(true);
      setTranscripts(false);
      allowCheck.resolve();
    }
    expect(await Promise.race([generated.promise.then(() => true), Bun.sleep(3000).then(() => false)])).toBe(true);
    await waitForVoiceTurn(session);
    expect(posts).not.toHaveBeenCalled();
    expect(synthesis).toHaveBeenCalledTimes(1);
    expect(session.history.at(-1)?.content).toBe(reply);
  } finally {
    allowCheck.resolve();
  }
});

test.each([
  ["fish-audio/s2.1-pro", "clone", "complete"],
  ["bytedance-seed/seed-audio-1-0", "design", "complete"],
  ["bytedance-seed/seed-audio-1-0", "design", "cancel"],
  ["fish-audio/s2.1-pro", "clone", "failure"],
] as const)(
  "plays OpenRouter %s %s through delayed HTTP (%s)",
  async (model, mode, outcome) => {
    const { session } = await joinFromTextChannel();
    const firstAudio = await createSpeechMp3(1.41);
    const nextAudio = await createSpeechMp3(0.21);
    const initial = firstAudio.subarray(0, 4099);
    expect(initial.length).toBeLessThan(firstAudio.length);
    const audioEnd = Promise.withResolvers<void>();
    const textEnd = Promise.withResolvers<void>();
    const firstPacket = Promise.withResolvers<void>();
    const firstResult = Promise.withResolvers<Awaited<ReturnType<typeof synthesizeVoiceMessage>>>();
    const requests: Record<string, unknown>[] = [];
    const providerResults: Awaited<ReturnType<typeof synthesizeVoiceMessage>>[] = [];
    let audioReleased = false;
    let textReleased = false;
    const endpoint = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        expect(new URL(request.url).pathname).toBe("/api/v1/audio/speech");
        expect(request.headers.get("Authorization")).toBe("Bearer fixture-key");
        requests.push(await request.json());
        const isFirst = requests.length === 1;
        return new Response(
          new ReadableStream({
            async start(stream) {
              try {
                if (isFirst) {
                  stream.enqueue(initial.subarray(0, 57));
                  stream.enqueue(initial.subarray(57));
                  await audioEnd.promise;
                  if (outcome === "failure") {
                    stream.error(new Error("Fixture response stopped"));
                    return;
                  }
                  stream.enqueue(firstAudio.subarray(initial.length));
                } else {
                  stream.enqueue(nextAudio);
                }
                stream.close();
              } catch {}
            },
          }),
          { headers: { "Content-Type": "audio/mpeg" } },
        );
      },
    });
    const realFetch = globalThis.fetch;
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          expect(String(input)).toBe("https://openrouter.ai/api/v1/audio/speech");
          return realFetch(new URL("/api/v1/audio/speech", endpoint.url), init);
        },
        { preconnect: () => undefined },
      ),
    );
    const packets: Buffer[] = [];
    const silence = Buffer.from([248, 255, 254]);
    spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
      if (!packet.equals(silence)) {
        packets.push(Buffer.from(packet));
        firstPacket.resolve();
      }
      return undefined;
    });
    const controller = new AbortController();
    const target = {
      kind: "hosted-model" as const,
      endpoint: null,
      owner: { kind: "personal" as const, ownerId: 1 },
      credentialProvider: "openrouter",
      apiKey: "fixture-key",
      credentialId: 1,
      credentialRevision: 1,
      model: speechModelSchema.parse({ speech_model_id: 1, provider: "openrouter", codename: model, voice_mode: mode }),
    };
    const source: ResolvedVoiceSource =
      mode === "clone"
        ? { kind: "clone-buffer", refAudio: createSpeechWav(), refText: "Reference words" }
        : { kind: "design", designPrompt: "A gentle voice" };
    spyOn(speechRepo, "loadSpeechRoutingPolicy").mockResolvedValue({ serverAllowed: true, fallbackEnabled: true });
    const resolveFallback = spyOn(speechRepo, "loadHostedSpeechSelection");
    resolveFallback.mockClear();
    const persona = createPersona({ persona_id: 1 });
    const opening = "Bring the map,";
    const ending = "then take the lantern.";
    const playback = createSpokenReplyPlayback(
      async (script, emit, signal, voiceInstructions) => {
        const result = await synthesizeVoiceMessage({
          target,
          routing: { serverId: 1, userId: 1, persona: { ...persona, persona_id: 1 }, sourceIsExplicit: true },
          source,
          endpoint: null,
          endpointApiKey: "",
          script,
          voiceInstructions,
          spokenReply: true,
          abortSignal: signal,
          consumeAudio: createVoiceAudioConsumer(emit),
        });
        providerResults.push(result);
        firstResult.resolve(result);
        return result.success ? undefined : null;
      },
      2000,
      controller.signal,
    );
    const playing = playVoiceAudioFrames(session, playback, controller.signal);
    const writing = (async () => {
      playback.push(`[delivery: quietly] ${mode === "clone" ? "[whisper] " : ""}${opening}`);
      await textEnd.promise;
      playback.push(` ${ending}`);
      playback.end();
    })();
    try {
      const started = await Promise.race([firstPacket.promise.then(() => true), Bun.sleep(5000).then(() => false)]);
      expect(started).toBe(true);
      expect([textReleased, audioReleased]).toEqual([false, false]);
      expect(providerResults).toHaveLength(0);
      expect(requests).toHaveLength(1);
      if (mode === "clone") {
        expect(requests[0]).toMatchObject({
          model,
          input: `[whisper] ${opening}`,
          instructions: "quietly",
          response_format: "mp3",
          input_references: [
            { type: "input_audio", input_audio: { data: expect.stringMatching(/^data:audio\/wav;base64,/) } },
            { type: "text", text: "Reference words" },
          ],
        });
      } else {
        expect(requests[0]).toMatchObject({
          model,
          input: `Speaker (A gentle voice) says, quietly: "${opening}"`,
          response_format: "mp3",
        });
      }
      if (outcome === "cancel") {
        controller.abort();
        await playing;
        const count = packets.length;
        textReleased = true;
        textEnd.resolve();
        await writing;
        expect(audioReleased).toBe(false);
        const result = await Promise.race([firstResult.promise, Bun.sleep(2000).then(() => null)]);
        expect(result?.errorKind).toBe("cancelled");
        expect(packets).toHaveLength(count);
        expect(requests).toHaveLength(1);
        return;
      }
      textReleased = true;
      textEnd.resolve();
      await writing;
      expect(requests).toHaveLength(1);
      audioReleased = true;
      audioEnd.resolve();
      await playing;
      expect(requests).toHaveLength(2);
      expect(requests[1]?.input).toBe(
        mode === "clone" ? ending : `Speaker (A gentle voice) says, quietly: "${ending}"`,
      );
      expect(providerResults.map((result) => result.success)).toEqual([outcome !== "failure", true]);
      expect(playback.spokenText).toBe(outcome === "failure" ? ending : `${opening} ${ending}`);
      expect(resolveFallback).not.toHaveBeenCalled();
      const expected: Buffer[] = [];
      const capture = createVoiceAudioConsumer(async (packet) => {
        expected.push(packet);
      });
      const signal = controller.signal;
      if (outcome !== "failure") {
        await capture(new Response(new Uint8Array(firstAudio)), { codec: "mp3" }, firstAudio.length, signal);
      }
      const nextStart = expected.length;
      await capture(new Response(new Uint8Array(nextAudio)), { codec: "mp3" }, nextAudio.length, signal);
      if (outcome === "failure") {
        expect(packets.length).toBeGreaterThan(nextStart);
        expect(packets.slice(-expected.length)).toEqual(expected);
      } else {
        expect(packets).toEqual(expected);
      }
    } finally {
      controller.abort();
      audioEnd.resolve();
      textEnd.resolve();
      await writing;
      await playing;
      endpoint.stop(true);
    }
  },
  15000,
);
