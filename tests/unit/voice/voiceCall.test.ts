import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import type { ProviderStructuredJsonRequest, SupportsStructuredOutput } from "@/types/provider/featureInterfaces";
import { EventEmitter, once } from "node:events";
import {
  AudioPlayerStatus,
  getVoiceConnection,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
  type VoiceConnectionReadyState,
} from "@discordjs/voice";
import {
  ApplicationCommandOptionType,
  type APIEmbed,
  type AutocompleteInteraction,
  type ButtonInteraction,
  Attachment,
  ActivityType,
  GatewayIntentBits,
  InteractionType,
  ChannelType,
  Client,
  Collection,
  DMChannel,
  Events,
  Message,
  MessageType,
  TextChannel,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  SnowflakeUtil,
  SlashCommandSubcommandBuilder,
  Status,
  type VoiceChannel,
  type VoiceState,
  type VoiceBasedChannel,
  type Guild,
  type GuildMember,
  OverwriteType,
  PermissionsBitField,
  type MessageCreateOptions,
  type Webhook,
  type ChatInputCommandInteraction,
} from "discord.js";
import { sendFetchProgressNotice } from "@/tools/fetchUrl/fetchProgressNotice";
import { FetchUrlTool } from "@/tools/fetchUrl/fetchUrlTool";
import * as searchCapabilities from "@/tools/webSearch/capabilities";
import { WebSearchTool } from "@/tools/webSearch/webSearchTool";
import { ReminderProcessor } from "@/timers/reminderProcessor";
import { startScheduledWorkLanes, waitForScheduledWorkLanes } from "@/timers/scheduledWorkLanes";
import * as personaPosts from "@/utils/discord/webhook/personaPost";
import { InteractWithChannelTool } from "@/tools/functionCalls/interactWithChannelTool";
import { RelayToVcTool } from "@/tools/functionCalls/relayToVcTool";
import { HangUpTool } from "@/tools/functionCalls/hangUpTool";
import { ManageTaskTool } from "@/tools/functionCalls/manageTaskTool";
import { ManageMessageTool } from "@/tools/functionCalls/manageMessageTool";
import * as taskNotices from "@/utils/discord/expandableEmbedNotice";
import { ToolRegistry } from "@/tools/toolRegistry";
import { getAvailableToolsForContext, getAvailableToolsWithMCP } from "@/tools/availability";
import * as geminiLive from "@/providers/google/geminiLive";
import { GoogleProvider } from "@/providers/google/googleProvider";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import * as toolNoticeEmbeds from "@/utils/discord/embedHelper";
import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import { execute as say } from "@/commands/voice/say";
import { execute as refresh } from "@/commands/voice/refresh";
import { execute as leave } from "@/commands/voice/leave";
import { execute as removePersona } from "@/commands/persona/remove";
import { generationPersonaOptionValue } from "@/utils/persona/personaOptionValue";
import { DatabaseUnavailableError } from "@/types/errors";
import handleCommands from "@/events/interactionCreate/handleCommands";
import restoreVoiceRoomMembers from "@/events/guildAvailable/00_voiceSession";
import handleVoiceState from "@/events/voiceStateUpdate/voiceSession";
import {
  autocomplete as autocompleteJoin,
  configureSubcommand as configureJoin,
  execute as join,
} from "@/commands/voice/join";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import { VoiceNudgePacing } from "@/utils/voice/voiceNudges";
import {
  CooldownType,
  customEndpointSchema,
  embeddingModelSchema,
  type LlmRow,
  personalMemorySchema,
  reminderSchema,
  type ReminderRow,
  serverMemorySchema,
  PrivacyLevel,
  savedProviderConfigSchema,
  serverStmConfigSchema,
  speechModelSchema,
  transcriptionModelSchema,
  userSavedProviderConfigSchema,
} from "@/types/db/schema";
import * as chat from "@/events/messageCreate/tomoriChat";
import * as access from "@/utils/chat/admissionGuards";
import * as generation from "@/utils/chat/generationTurn";
import * as channelContextNoteCache from "@/utils/cache/channelContextNoteCache";
import * as channelPromptCache from "@/utils/cache/channelPromptCache";
import * as planner from "@/utils/chat/turnPlanner";
import { isChannelProcessingLocked } from "@/utils/chat/channelQueue";
import * as mentionHelper from "@/utils/discord/mentionHelper";
import { createLocalTurnAnchor, isLocalTurnAnchor } from "@/utils/discord/turnAnchor";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import { UNPAIRED_SAMPLE_DIALOGUE_SENTINEL } from "@/types/preset/presetExport";
import * as keyRotation from "@/utils/security/keyRotation";
import * as crypto from "@/utils/security/crypto";
import * as credentials from "@/utils/provider/credentialResolver";
import * as speechRepo from "@/utils/db/repositories/SpeechRepository";
import * as toolIntent from "@/utils/tools/deliberateToolMode";
import { voiceNamingPreferences } from "@/utils/cache/voiceContextRows";
import * as dbClient from "@/utils/db/client";
import { lorebookRepository } from "@/modules/lorebooks/db/repositories";
import * as remote from "@/utils/security/userRemoteFetch";
import * as textProvider from "@/utils/provider/providerFactory";
import * as providerUsage from "@/utils/provider/providerUsage";
import * as providerCapabilities from "@/utils/provider/providerCapabilityResolver";
import * as providerErrors from "@/utils/provider/providerErrorMetrics";
import * as voiceMemories from "@/utils/voice/voiceMemoryExtraction";
import * as reunionPresence from "@/utils/chat/reunionPresence";
import { statRepository } from "@/utils/db/repositories/StatRepository";
import * as textQuota from "@/utils/quota/textQuotaManager";
import { QuotaUnavailableError } from "@/utils/quota/quotaErrors";
import * as voiceSession from "@/utils/voice/voiceSession";
import * as credentialActivity from "@/utils/db/repositories/ApiKeyRetentionRepository";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import {
  llmModelRepo,
  llmProviderRepo,
  personalMemoryRepository,
  personaUserBlockRepository,
  ragRepository,
  serverMemoryRepository,
  serverScheduleRepository,
  serverRepository,
  userNamingRepository,
  userRepository,
} from "@/utils/db/repositories";
import * as ragAvailability from "@/utils/db/ragAvailability";
import { clearChannelLlmCache, setChannelLlmCache } from "@/utils/cache/channelLlmCache";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import * as spotlightCache from "@/utils/cache/personalSpotlightCache";
import { memoryGuard } from "@/utils/security/rateLimiter";
import { personalConfigOperations } from "@/utils/discord/interactions/personalConfigOperations";
import { resolveVoiceTurnRoutes } from "@/utils/voice/voiceTurnRouting";
import { voicePrivacyChanged } from "@/utils/voice/voicePrivacyGuard";
import * as userCache from "@/utils/cache/userCache";
import * as stm from "@/utils/cache/shortTermMemoryCache";
import * as stmSummarizer from "@/utils/memory/stmSummarizer";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import { conditioningMemoryRepository } from "@/utils/db/repositories/ConditioningMemoryRepository";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { shortTermMemoryRepository } from "@/utils/db/repositories/ShortTermMemoryRepository";
import { log } from "@/utils/misc/logger";
import * as textDisplayModal from "@/utils/discord/textDisplayModal";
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
import { VOICE_REMINDER_DELIVERY_TIMEOUT_MS } from "@/utils/voice/voiceReminders";
import { rememberCustomProviderLabel } from "@/utils/provider/customProviderUtils";
import { VoiceRoomDiagnostics } from "@/utils/voice/voiceDiagnostics";
import { createSpokenReplyPlayback } from "@/utils/voice/spokenReplyPlayback";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import * as voiceSynthesis from "@/utils/speech/voiceMessageSynthesis";
import * as voiceSampleStorage from "@/utils/storage/voiceSampleStorage";
import { ZONOS_PREPARATION_MS } from "@/providers/custom/styles/zonosReference";
import type { ResolvedVoiceSource } from "@/utils/speech/voiceMessageSynthesis";
import type { ProcessedChunk, StreamProvider } from "@/types/stream/interfaces";
import type { SpokenTurn } from "@/types/tool/interfaces";
import { createDefaultStreamState } from "@/types/stream/types";
import { buildStreamContext } from "@/utils/provider/streamContext";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import { StreamUiUpdater } from "@/utils/discord/stream/uiUpdater";
import { clearSendFailure, noteSendFailure } from "@/utils/discord/stream/sendFailureCache";
import * as personaBlocks from "@/utils/cache/personaUserBlockCache";
import { clearTomoriStateCache, getRecordedDbError, invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import * as webhookManager from "@/utils/discord/webhookManager";
import * as singleAttemptMessage from "@/utils/discord/webhook/singleAttemptMessage";
import * as webhooks from "@/utils/discord/webhook/webhookCore";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { useEnvSandbox } from "../../helpers/env";
import { stubGlobalFetch } from "../../helpers/fetchStub";
import { expectForEveryLocale, localizedCopy, localizedProse } from "../../helpers/localeCases";
import { createGuildTextChannel } from "../../helpers/discordChannels";
import { createLlmRow, createPersona, createUserRow } from "../../helpers/fixtures";
import { enableGuildMcp } from "../../helpers/guildMcp";
import { createSpeechMp3, createSpeechWav } from "../../helpers/speechAudio";

const guildId = "111111111111111111";
const roomId = "222222222222222222";
const NativeWebSocket = globalThis.WebSocket;

useEnvSandbox(["VOICE_TURN_DETECTOR_BASE_URL"]);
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

type VoiceJoinMode = "default" | "minimal" | "live";

async function voiceJoinFixture(
  options: {
    persona?: ReturnType<typeof createPersona>;
    transcripts?: boolean;
    withRoutes?: boolean;
    presenceIntent?: boolean;
    captionsAllowed?: boolean;
    roomType?: ChannelType.GuildVoice | ChannelType.GuildStageVoice;
    diagnostics?: boolean;
    stay?: boolean;
    nudges?: boolean;
    talkativeness?: number;
    mode?: VoiceJoinMode;
    peer?: { id: string; bot: boolean };
    realtimeStt?: true | "manual-setup";
    guildId?: string;
    clipOutput?: (request: ProviderStructuredJsonRequest) => unknown;
    structuredMemoryModel?: boolean;
    realMcpRouting?: boolean;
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
  const client = new Client({ intents: options.presenceIntent ? [GatewayIntentBits.GuildPresences] : [] });
  Object.defineProperty(client, "user", {
    value: { id: botId, username: "Mirri", displayAvatarURL: () => "" },
  });
  const userId = "444444444444444444";
  spyOn(client.rest, "get").mockResolvedValue({ id: userId, username: "Juno", discriminator: "0", avatar: null });
  let currentRoom: VoiceChannel | null;
  let deafened = false;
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
      get deaf() {
        return deafened;
      },
      get channel() {
        return currentRoom;
      },
      get channelId() {
        return currentRoom?.id ?? null;
      },
    },
  };
  const confirmBotRoom = (channelId: string) => {
    const connection = getVoiceConnection(testGuildId);
    const channel = guild.channels.cache.get(channelId) as VoiceBasedChannel | undefined;
    if (!connection || connection.state.status === VoiceConnectionStatus.Destroyed || !channel) return;
    if (connection.state.status !== VoiceConnectionStatus.Ready) {
      connection.state = {
        ...connection.state,
        status: VoiceConnectionStatus.Ready,
        networking: Object.assign(new EventEmitter(), {
          state: {},
          destroy() {},
          prepareAudioPacket() {},
          dispatchAudio() {
            return true;
          },
          setSpeaking() {},
        }),
      } as unknown as VoiceConnectionReadyState;
    }
    const previous = botRoom;
    botRoom = channel;
    order.push("gateway-confirmed");
    void event(botId, previous, botRoom);
  };
  const sendPayload = mock((payload: { d: { channel_id: string | null } }) => {
    const channelId = payload.d.channel_id;
    if (channelId) {
      order.push("connect");
      queueMicrotask(() => confirmBotRoom(channelId));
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
    available: true,
    shard: { status: Status.Ready },
    preferredLocale: "en-US",
    roles: { everyone: { id: testGuildId } },
    voiceAdapterCreator: () => ({ sendPayload, destroy() {} }),
    voiceStates: { cache: new Collection([[userId, speaker.voice]]) },
    channels: {
      cache: new Collection(),
      resolve(id: string) {
        return this.cache.get(id) ?? null;
      },
      fetchActiveThreads: async () => ({ threads: new Collection() }),
    },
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
  const send = mock(async (_body: MessageCreateOptions) => ({ delete: mock() }));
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
    permissionOverwrites: { cache: new Collection() },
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

  const model = createLlmRow({
    llm_id: 14,
    llm_codename: "fixture-warmup-model",
    supports_structoutput: options.structuredMemoryModel ?? false,
  });
  const persona =
    options.persona ??
    createPersona({
      persona_llm: model,
      speech_voice_design_prompt: "A gentle voice",
      config: {
        api_key: Buffer.from("fixture-key"),
        ...(options.transcripts !== undefined ? { voice_transcript_chat_mode: options.transcripts } : {}),
      },
    });
  const personas = persona.is_alter ? [{ ...createPersona(), config: persona.config }, persona] : [persona];
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue(personas);
  spyOn(naturalNudgeRepository, "loadPersonaConfigs").mockImplementation(
    async (ids) =>
      new Map(
        ids.map((id) => [
          id,
          {
            persona_id: id,
            talkativeness: options.talkativeness ?? 2,
            interests: [],
            idle_nudges: [],
            disabled_idle_nudge_ids: [],
            has_override: true,
            idle_nudges_override: false,
            idle_nudges_inherited: false,
          },
        ]),
      ),
  );
  if (!options.realMcpRouting) {
    spyOn(getGuildMcpManager(), "getGuildMCPRouting").mockResolvedValue({ routes: new Map(), replaced: new Set() });
  }
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  spyOn(userCache, "getCachedBlacklistStatusOrThrow").mockResolvedValue(false);
  spyOn(userRepository, "getPrivacyLevel").mockImplementation((id) => userCache.getCachedPrivacyLevel(id));
  spyOn(userRepository, "getPrivacyLevels").mockImplementation(
    async (ids) =>
      new Map(await Promise.all(ids.map(async (id) => [id, await userCache.getCachedPrivacyLevel(id)] as const))),
  );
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
  spyOn(spotlightCache, "getCachedPersonalSpotlightStatus").mockResolvedValue(null);
  spyOn(personaBlocks, "getCachedActiveBlocksForUser").mockResolvedValue([]);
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
      thinking_level: persona.config.thinking_level,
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
      label: transcription ? "whisperx" : "local-voice",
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
  const clipRequest = mock(async (request: ProviderStructuredJsonRequest, _responseSchema: Record<string, unknown>) => {
    order.push("clips");
    return options.clipOutput?.(request);
  });
  const provider: Pick<FixtureProvider, "createConfig" | "streamToDiscord" | "getInfo"> &
    Partial<SupportsStructuredOutput> = {
    getInfo: () => ({ name: "google" }) as ReturnType<FixtureProvider["getInfo"]>,
    createConfig: async (state, apiKey) => ({
      model: state.llm.llm_codename,
      apiKey,
      temperature: 0,
      maxOutputTokens: state.config.llm_max_output_tokens ?? undefined,
    }),
    streamToDiscord: stream,
    callStructuredJSON: options.clipOutput
      ? async (request, responseSchema, schema) => {
          const parsed = schema.safeParse(await clipRequest(request, responseSchema));
          return parsed.success
            ? { success: true, data: parsed.data }
            : { success: false, error: "Malformed clip JSON", failure: "malformed" };
        }
      : undefined,
  };
  spyOn(textProvider, "getProviderForTomori").mockResolvedValue(provider as FixtureProvider);
  const transport = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (input) => {
    if (String(input).endsWith("/transcriptions")) {
      order.push("stt");
      return Response.json({ text: "" });
    }
    order.push("speech");
    const wav =
      options.clipOutput && order.includes("gateway-confirmed")
        ? createSpeechWav()
        : encodeWavMono(new Int16Array(3200), 16000);
    return new Response(new Uint8Array(wav), {
      headers: { "Content-Type": "audio/wav" },
    });
  });
  const joinOptions = {
    getChannel: () => null,
    getUser: () => options.peer ?? null,
    getBoolean: (name: "diagnostics" | "stay" | "nudges") => options[name] ?? null,
    getString: (name: string) =>
      name === "mode"
        ? (options.mode ?? "default")
        : persona.is_alter && persona.persona_id
          ? generationPersonaOptionValue(persona.persona_id)
          : null,
  };
  const run = () =>
    join(
      client,
      Object.assign(interaction, {
        client,
        options: joinOptions,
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
          ...joinOptions,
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
    clipRequest,
    client,
    persona,
    setDeaf: (deaf: boolean) => {
      deafened = deaf;
    },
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
        voice: {
          channel: options?.room ?? currentRoom,
          channelId: (options?.room ?? currentRoom)?.id ?? null,
          deaf: false,
        },
      };
      speakers.set(id, member);
      guild.voiceStates.cache.set(id, member.voice);
      await event(id, null, member.voice.channel);
      return member;
    },
    async moveSpeaker(member: typeof speaker, next: VoiceChannel | null) {
      const previous = member.voice.channel;
      const voice = { channel: next, channelId: next?.id ?? null, deaf: false };
      Object.assign(member, { voice });
      guild.voiceStates.cache.set(member.id, voice);
      await event(member.id, previous, next);
    },
    async control(
      command: typeof join | typeof leave,
      member = speaker,
      target?: VoiceChannel,
      settings: {
        persona?: string;
        diagnostics?: boolean;
        mode?: VoiceJoinMode;
        stay?: boolean;
        nudges?: boolean;
      } = {},
    ) {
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
          options: {
            getChannel: () => target ?? null,
            getUser: () => null,
            getBoolean: (name: "diagnostics" | "stay" | "nudges") => settings[name] ?? null,
            getString: (name: string) => (name === "mode" ? (settings.mode ?? "default") : (settings.persona ?? null)),
          },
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
    confirmBotRoom,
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
  clearChannelLlmCache();
  mock.restore();
});

function voiceRoomClock(delays = [300_000]) {
  const start = globalThis.setTimeout;
  const cancel = globalThis.clearTimeout;
  const timers = new Map<ReturnType<typeof setTimeout>, { at: number; run: () => void }>();
  let now = 0;
  const schedule = <Args extends unknown[]>(callback: (...args: Args) => void, ms?: number, ...args: Args) => {
    if (ms === undefined || !delays.includes(ms)) return start(callback, ms, ...args);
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

const [microphoneFrame] = await encodeVoicePcmToOpusFrames(new Int16Array(960 * 2));

function voiceSegmentAudio(frameCount = 20) {
  const lastPacketAt = performance.now();
  return {
    frames: Array.from({ length: frameCount }, () => Buffer.from(microphoneFrame)),
    durationMs: frameCount * 20,
    firstPacketAt: lastPacketAt - (frameCount - 1) * 20,
    lastPacketAt,
    lastSpeechPacketAt: lastPacketAt,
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

function transcriptsNotice(transcripts: boolean) {
  const settings = [
    "/config",
    localizedCopy("en-US", "commands.config.panel.category_behavior"),
    localizedCopy("en-US", "commands.config.panel.page_behavior_notices"),
    localizedCopy("en-US", "commands.config.panel.speech_transcripts_title"),
  ].join(" > ");
  return localizedCopy(
    "en-US",
    transcripts ? "commands.voice.join.transcripts_on" : "commands.voice.join.transcripts_off",
    { settings },
  );
}

test.each([
  false,
  true,
])("early batch transcription uses only the confirmed audio (speech resumes: %p)", async (resumes) => {
  const { session, speaker, transport, send } = await joinFromTextChannel({ diagnostics: true });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const silence = Buffer.from([0xf8, 0xff, 0xfe]);
  const frames = voiceSegmentAudio().frames;
  const first = frames.slice(0, 12);
  const tail = Array<Buffer>(3).fill(silence);
  const uploads: Buffer[] = [];
  const earlyResponse = Promise.withResolvers<Response>();
  transport.mockClear().mockImplementation(async (_url, init) => {
    const file = (init?.body as FormData).get("file");
    if (!(file instanceof Blob)) throw new Error("Expected a batch upload");
    uploads.push(Buffer.from(await file.arrayBuffer()));
    return uploads.length === 1 ? earlyResponse.promise : Response.json({ text: "Where is the garden?" });
  });
  const replies: string[] = [];
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    replies.push(input.message.content);
    return "run";
  });
  emitMicrophonePackets(session, speaker.id, [...first, ...tail]);
  await waitForStt(() => uploads.length === 1);
  expect(uploads[0]).toEqual(await opusFramesToSttWav(first));
  if (resumes) {
    emitMicrophonePackets(session, speaker.id, [...frames.slice(12), ...tail]);
  }
  earlyResponse.resolve(Response.json({ text: "Is this the garden?" }));
  await Bun.sleep(0);
  expect(replies).toEqual([]);
  session.connection.receiver.speaking.emit("end", speaker.id);
  await waitForStt(() => replies.length > 0);
  expect(replies).toEqual([resumes ? "Where is the garden?" : "Is this the garden?"]);
  const expected = resumes
    ? [await opusFramesToSttWav(first), await opusFramesToSttWav([...first, ...tail, ...frames.slice(12)])]
    : [await opusFramesToSttWav(first)];
  expect(uploads).toEqual(expected);
  await session.room.diagnostics?.postReport();
  const report = send.mock.calls.flatMap(([payload]) => payload.files ?? []).at(-1);
  if (
    !report ||
    typeof report !== "object" ||
    report instanceof Attachment ||
    !("attachment" in report) ||
    !Buffer.isBuffer(report.attachment)
  ) {
    throw new Error("Expected a latency report");
  }
  expect(report.attachment.toString()).toContain(
    localizedCopy("en-US", "commands.voice.diagnostics.early_batch_summary", {
      started: 1,
      discarded: Number(resumes),
    }),
  );
});

test("trailing silence cannot send a short or access-revoked segment to batch transcription", async () => {
  const { session, speaker, transport, quota } = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const blocked = spyOn(userCache, "getCachedBlacklistStatus");
  const end = spyOn(session, "onSegment");
  const tail = Array<Buffer>(5).fill(Buffer.from([0xf8, 0xff, 0xfe]));
  transport.mockClear();
  emitMicrophonePackets(session, speaker.id, [...voiceSegmentAudio(7).frames, ...tail]);
  session.connection.receiver.speaking.emit("end", speaker.id);
  await Bun.sleep(0);
  expect(end).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();

  quota.mockClear();
  emitMicrophonePackets(session, speaker.id, voiceSegmentAudio().frames);
  await waitForStt(() => quota.mock.calls.length > 0);
  blocked.mockResolvedValue(true);
  emitMicrophonePackets(session, speaker.id, tail);
  await Bun.sleep(0);
  session.connection.receiver.speaking.emit("end", speaker.id);
  await end.mock.results[0]?.value;
  expect(transport).not.toHaveBeenCalled();
});

test("streaming waits for the speech minimum and reuses room privacy and the cached main persona", async () => {
  process.env.VOICE_TURN_DETECTOR_BASE_URL = "http://127.0.0.1:8023";
  const { session, speaker, sockets, transport, control } = await joinFromTextChannel({ realtimeStt: "manual-setup" });
  const detector = stubGlobalFetch(() => Response.json({ probability: 0.5 }));
  expect(sockets).toHaveLength(1);
  expect(sockets[0].closed).toBe(true);
  expect(sockets[0].messages.map(({ type }) => type)).toEqual(["session.update"]);
  transport.mockClear();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockClear();
  const personas = spyOn(personaRepository, "loadAllForServer").mockClear();
  microphoneTurn(session, speaker.id, 7);
  await Bun.sleep(0);
  expect(sockets).toHaveLength(1);
  expect(transport).not.toHaveBeenCalled();
  expect(detector).not.toHaveBeenCalled();

  emitMicrophonePackets(session, speaker.id, voiceSegmentAudio(8).frames);
  await waitForStt(() => sockets[1]?.messages.some(({ type }) => type === "session.update") ?? false);
  expect(sockets[1].messages.map(({ type }) => type)).toEqual(["session.update"]);
  sockets[1].confirmSetup();
  emitMicrophonePackets(session, speaker.id, Array<Buffer>(4).fill(Buffer.from([0xf8, 0xff, 0xfe])));
  await waitForStt(() => !!sockets[1]?.messages.some(({ type }) => type === "input_audio_buffer.append"));
  expect(sockets[1].messages.map(({ type }) => type)).toEqual(["session.update", "input_audio_buffer.append"]);
  expect(privacy).not.toHaveBeenCalled();
  expect(personas).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(detector).not.toHaveBeenCalled();
  session.connection.receiver.speaking.emit("end", speaker.id);
  await waitForStt(() => detector.mock.calls.length > 0);
  await control(leave);
  expect(getVoiceSession(session.guildId)).toBeUndefined();
  expect(sockets[1].closed).toBe(true);
});

test.each([
  "blacklist",
  "whitelist",
] as const)("an open transcription stream stops when speaker %s changes", async (policy) => {
  process.env.VOICE_TURN_DETECTOR_BASE_URL = "http://127.0.0.1:8023";
  const { session, speaker, sockets, transport, persona, roomAccess } = await joinFromTextChannel({
    realtimeStt: true,
  });
  persona.config.always_reply_enabled = true;
  const detector = stubGlobalFetch(() => Response.json({ probability: 0.5 }));
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const blacklist = spyOn(userCache, "getCachedBlacklistStatus");
  const permitted = await roomAccess(guildId, session.channelId);
  const segment = spyOn(session, "onSegment");
  const { frames } = voiceSegmentAudio();
  transport.mockClear();
  emitMicrophonePackets(session, speaker.id, frames.slice(0, 8));
  await waitForStt(() => !!sockets[1]?.messages.some(({ type }) => type === "input_audio_buffer.append"));
  const messages = [...sockets[1].messages];

  if (policy === "blacklist") blacklist.mockResolvedValue(true);
  if (policy === "whitelist") {
    roomAccess.mockResolvedValue({
      ...permitted,
      hasActiveWhitelist: true,
      hasActiveRoleWhitelist: true,
      isTriggerAllowed: false,
      blockReason: "role",
    });
  }
  emitMicrophonePackets(session, speaker.id, frames.slice(8));
  await waitForStt(() => sockets[1].closed);
  expect(sockets[1].messages).toEqual(messages);

  blacklist.mockResolvedValue(false);
  roomAccess.mockResolvedValue(permitted);
  session.connection.receiver.speaking.emit("end", speaker.id);
  const revoked = segment.mock.results[0]?.value;
  const eligibleFrames = 12;
  microphoneTurn(session, speaker.id, eligibleFrames);
  await revoked;
  expect(transport).not.toHaveBeenCalled();
  await waitForStt(() => detector.mock.calls.length > 0);
  const bodies = detector.mock.calls.map(([, init]) => init?.body);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toBeInstanceOf(Uint8Array);
  expect((bodies[0] as Uint8Array).byteLength).toBe(eligibleFrames * 20 * 16 * 2);
});

test("a stream close and a final timeout fall back with complete audio and disable the route", async () => {
  const { session, speaker, sockets, transport } = await joinFromTextChannel({ realtimeStt: true });
  const stats = spyOn(statRepository, "recordStat").mockImplementation(() => {});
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
  expect(uploads[0]).toEqual(await opusFramesToSttWav(clip));

  emitMicrophonePackets(session, speaker.id, clip);
  session.connection.receiver.speaking.emit("end", speaker.id);
  await waitForStt(() => !!sockets[2]?.messages.some(({ type }) => type === "input_audio_buffer.commit"));
  sockets[2].receive({ type: "input_audio_buffer.committed", item_id: "item_slow" });
  await waitForStt(() => uploads.length === 2);
  expect(sockets[2].closed).toBe(true);
  expect(uploads[1]).toEqual(await opusFramesToSttWav(clip));
  sockets[2].complete("item_slow", "Were you expecting me?");

  emitMicrophonePackets(session, speaker.id, clip);
  session.connection.receiver.speaking.emit("end", speaker.id);
  await waitForStt(() => uploads.length === 3);
  await waitForStt(() => stats.mock.calls.filter(([entry]) => entry.metric === "speech_transcribed").length === 3);
  expect(sockets).toHaveLength(3);
  expect(session.history).toEqual([]);
});

test("the caller's realtime segments retain capture order when finals arrive out of order", async () => {
  const { session, speaker, sockets, transport } = await joinFromTextChannel({ realtimeStt: true });
  const stats = spyOn(statRepository, "recordStat").mockImplementation(() => {});
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  transport.mockClear();
  const admitted = Promise.withResolvers<string>();
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    if (await input.manualStreamingContextOverrides?.spokenTurn?.admit()) admitted.resolve(input.message.content);
    return "run";
  });
  microphoneTurn(session, speaker.id);
  await waitForStt(() => !!sockets[1]?.messages.some(({ type }) => type === "input_audio_buffer.commit"));
  const socket = sockets[1];
  socket.receive({ type: "input_audio_buffer.committed", item_id: "item_first" });
  microphoneTurn(session, speaker.id);
  await waitForStt(() => socket.messages.filter(({ type }) => type === "input_audio_buffer.commit").length === 2);
  socket.receive({ type: "input_audio_buffer.committed", item_id: "item_second" });
  expect(stats.mock.calls.some(([entry]) => entry.metric === "speech_transcribed")).toBe(false);
  socket.complete("item_second", "Where do we go?");
  socket.complete("item_first", "It looks like rain, but");
  expect(await admitted.promise).toBe("It looks like rain, but Where do we go?");
  const keys = stats.mock.calls.flatMap(([entry]) => (entry.metric === "speech_transcribed" ? [entry.metricKey] : []));
  expect(keys).toEqual(["voice_call:openai-compatible-transcription", "voice_call:openai-compatible-transcription"]);
  expect(transport).not.toHaveBeenCalled();
});

function turnHoldClock(...delays: number[]) {
  let now = 2000;
  const schedule = globalThis.setTimeout;
  const cancel = globalThis.clearTimeout;
  const holds = new Map<ReturnType<typeof setTimeout>, { deadline: number; run: () => void }>();
  spyOn(performance, "now").mockImplementation(() => now);
  const setTimer = <Args extends unknown[]>(callback: (...args: Args) => void, ms?: number, ...args: Args) => {
    if (!ms || ![450, 600, 700, 2500, 10000, ...delays].includes(ms)) return schedule(callback, ms, ...args);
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

const MINUTE_MS = 60_000;
const FIRST_CHECK_UP_DELAY_MS = 10_000;
const SECOND_CHECK_UP_DELAY_MS = 30_000;
const EXPECTED_CHECK_UP_DELAYS_MS = [
  FIRST_CHECK_UP_DELAY_MS,
  SECOND_CHECK_UP_DELAY_MS,
  ...[1, 3, 5, 10, 20, 40].map((minutes) => minutes * MINUTE_MS),
];

async function voiceReminderFixture(selfTask = false, options?: Parameters<typeof voiceJoinFixture>[0]) {
  const clock = turnHoldClock(...EXPECTED_CHECK_UP_DELAYS_MS, VOICE_REMINDER_DELIVERY_TIMEOUT_MS);
  const fixture = await joinFromTextChannel(options);
  const { client, persona, room, session, speaker, stream, transport } = fixture;
  const speakerRow = createUserRow({ user_disc_id: speaker.id });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(speakerRow);
  spyOn(userRepository, "loadByDiscordId").mockResolvedValue(speakerRow);
  spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map());
  spyOn(personaBlocks, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
  spyOn(keyRotation, "selectApiKey").mockResolvedValue({ apiKey: "fixture-key", rotationKeyId: null, isMainKey: true });
  spyOn(keyRotation, "hasAvailableRotationKey").mockResolvedValue(false);
  spyOn(shortTermMemoryRepository, "getStmConfig").mockResolvedValue(null);
  spyOn(stm, "preWarmStmEntry").mockResolvedValue(undefined);
  spyOn(stm, "storeShortTermMemory").mockResolvedValue(undefined);
  const deleted = spyOn(serverScheduleRepository, "deleteReminderById").mockResolvedValue(true);
  const settled = spyOn(serverScheduleRepository, "settleSpokenReminder").mockResolvedValue(true);
  const finished = spyOn(serverScheduleRepository, "finishSpokenReminderCheckUp").mockResolvedValue(undefined);
  const mentioned = spyOn(mentionHelper, "ensureDiscordUserMention").mockResolvedValue(undefined);
  const textAnchor = createLocalTurnAnchor(room, speaker.user, "See you later.");
  Object.assign(room.messages, { fetch: async () => new Collection([[textAnchor.id, textAnchor]]) });
  spyOn(client.channels, "fetch").mockResolvedValue(room);
  const created = Promise.withResolvers<ReminderRow>();
  const add = spyOn(serverScheduleRepository, "addReminder").mockImplementation(async (input) =>
    reminderSchema.parse({
      ...input,
      reminder_id: 42,
      server_disc_id: session.guildId,
      created_by_user_disc_id: speaker.id,
      created_at: new Date(),
      updated_at: new Date(),
    }),
  );
  const task = new ManageTaskTool();
  const runChat = chat.tomoriChat;
  const calls = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const spoken = input.manualStreamingContextOverrides?.spokenTurn;
    if (input.reminderData) {
      if (spoken) return runChat(input);
      await input.onGenerationResult?.({ status: "completed", streamResults: [], personaResponses: [] });
    } else if (spoken && (await spoken.admit()) && add.mock.calls.length === 0) {
      const context = {
        channel: room,
        client,
        guildId: session.guildId,
        userId: speaker.id,
        message: input.message,
        tomoriState: persona,
        locale: "en-US",
        provider: "google",
        streamContext: { disableYouTubeProcessing: true, spokenTurn: spoken },
      };
      const reminderArgs = { reminder_purpose: "Study for tomorrow.", minutes_from_now: 20, self_reminder: selfTask };
      const invalid = await task.execute({ ...reminderArgs, target_user: "Bau" }, context);
      expect(invalid.success).toBe(false);
      const result = await task.execute(reminderArgs, context);
      expect(result.success).toBe(true);
      const row = await add.mock.results[0]?.value;
      if (!row) throw new Error("Expected persisted reminder");
      created.resolve(reminderSchema.parse(row));
    }
    return "run";
  });
  transport
    .mockClear()
    .mockImplementation(
      async () => new Response(new Uint8Array(createSpeechWav()), { headers: { "Content-Type": "audio/wav" } }),
    );
  stream.mockClear().mockImplementation(async (...[, , , , , modelParts, , , , , context]) => {
    const content = selfTask ? "Here is a joke." : "Juno, time to study.";
    modelParts.push({ text: content });
    context?.spokenTurn?.textTap(content, true);
    return { status: "completed", accumulatedText: content };
  });
  await fixture.say(speaker.user, "Remind me to study in 20 minutes.");
  const reminder = await created.promise;
  await waitForVoiceTurn(session);
  calls.mockClear();
  const spoken = () =>
    calls.mock.calls
      .map(([input]) => input)
      .filter((input) => input.reminderData && input.manualStreamingContextOverrides?.spokenTurn);
  const text = () =>
    calls.mock.calls
      .map(([input]) => input)
      .filter((input) => input.reminderData && !input.manualStreamingContextOverrides?.spokenTurn);
  return {
    ...fixture,
    clock,
    reminder,
    processor: new ReminderProcessor(client),
    deleted,
    settled,
    finished,
    mentioned,
    spoken,
    text,
    calls,
  };
}

test("a voice reminder settles after playback and checks up at increasing intervals", async () => {
  const fixture = await voiceReminderFixture();
  const { clock, processor, reminder, speaker, session, stream, settled, mentioned, spoken, text } = fixture;
  expect(reminder.channel_disc_id).toBe(session.channelId);
  expect(reminder.user_discord_id).toBe(speaker.id);
  const synthesisStarted = Promise.withResolvers<void>();
  const synthesis = Promise.withResolvers<Response>();
  fixture.transport.mockImplementationOnce(async () => {
    synthesisStarted.resolve();
    return synthesis.promise;
  });
  const delivery = processor.executeReminder(reminder);
  await synthesisStarted.promise;
  expect(settled).not.toHaveBeenCalled();
  clock.advance(10_000);
  synthesis.resolve(new Response(new Uint8Array(createSpeechWav()), { headers: { "Content-Type": "audio/wav" } }));
  await delivery;
  await waitForVoiceTurn(session);

  expect(settled).toHaveBeenCalledWith(reminder.reminder_id, reminder.reminder_time, null, expect.any(String));
  expect(mentioned).not.toHaveBeenCalled();
  expect(text()).toHaveLength(0);
  expect(spoken()[0]).toMatchObject({
    textQuotaSource: "system",
    textQuotaUserDiscId: speaker.id,
    reminderRecipientID: speaker.id,
    reminderData: { reminder_purpose: reminder.reminder_purpose },
  });
  const prompt = JSON.stringify(stream.mock.calls[0]?.[4]);
  expect(prompt).toContain(speaker.displayName);
  expect(prompt).toContain(reminder.reminder_purpose);
  expect(session.history.at(-1)?.authorType).toBe("persona");

  let elapsed = 0;
  for (const [index, delay] of EXPECTED_CHECK_UP_DELAYS_MS.entries()) {
    elapsed += delay;
    clock.advance(delay - 1);
    await Bun.sleep(0);
    expect(spoken()).toHaveLength(index + 1);
    clock.advance(1);
    await waitForStt(() => spoken().length === index + 2);
    await waitForVoiceTurn(session);
    expect(spoken().at(-1)?.reminderData).toMatchObject({
      reminder_lateness: null,
      voice_check_up: {
        earlierAttempts: index + 1,
        unansweredForMs: elapsed,
        sinceRecipientTurnMs: expect.any(Number),
      },
    });
    const followUp = stream.mock.calls
      .at(-1)?.[4]
      ?.flatMap((item) => item.parts)
      .find((part) => part.type === "text" && part.text.includes(reminder.reminder_purpose));
    expect(followUp?.type === "text" && followUp.text).toContain(String(elapsed / 1_000));
  }
  clock.advance(40 * MINUTE_MS);
  await Bun.sleep(0);
  expect(spoken()).toHaveLength(1 + EXPECTED_CHECK_UP_DELAYS_MS.length);
  expect(settled).toHaveBeenCalledTimes(1);
  expect(text()).toHaveLength(0);
}, 10_000);

test.each([
  "left",
  "deafened",
  "text origin",
  "ended",
] as const)("a due reminder reaches the original text channel when the call route is %s", async (reason) => {
  const fixture = await voiceReminderFixture();
  const { processor, reminder, room, speaker, spoken, text, mentioned, deleted } = fixture;
  if (reason === "left") await fixture.moveRoom(null);
  if (reason === "deafened") fixture.setDeaf(true);
  if (reason === "ended") await fixture.control(leave);
  const occurrence = reason === "text origin" ? { ...reminder, reminder_id: 43 } : reminder;

  await processor.executeReminder(occurrence);
  expect(spoken()).toHaveLength(0);
  expect(text().map((input) => input.message.channelId)).toEqual([room.id]);
  expect(mentioned).toHaveBeenCalledWith(expect.objectContaining({ channel: room, targetUserId: speaker.id }));
  expect(deleted).toHaveBeenCalledWith(occurrence.reminder_id);
});

test("a quota refusal skips one check-up and keeps the later attempts", async () => {
  const fixture = await voiceReminderFixture();
  const { clock, processor, quota, reminder, session, spoken, stream, text } = fixture;
  await processor.executeReminder(reminder);
  await waitForVoiceTurn(session);

  quota.mockResolvedValueOnce({ allowed: false, reservation: null, reason: "user_quota_exceeded" });
  clock.advance(FIRST_CHECK_UP_DELAY_MS);
  await waitForStt(() => spoken().length === 2);
  await waitForVoiceTurn(session);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(text()).toHaveLength(0);

  clock.advance(SECOND_CHECK_UP_DELAY_MS);
  await waitForStt(() => spoken().length === 3);
  await waitForVoiceTurn(session);
  expect(stream).toHaveBeenCalledTimes(2);
  expect(spoken().at(-1)?.reminderData?.voice_check_up).toMatchObject({
    earlierAttempts: 1,
    unansweredForMs: FIRST_CHECK_UP_DELAY_MS + SECOND_CHECK_UP_DELAY_MS,
  });
  expect(text()).toHaveLength(0);
  await fixture.say(fixture.speaker.user, "Thanks.");
  await waitForVoiceTurn(session);
});

test("a new occurrence replaces the prior check-up series for the same reminder", async () => {
  const fixture = await voiceReminderFixture();
  const { clock, processor, reminder, session, spoken, text, settled, finished } = fixture;
  const repeating = { ...reminder, repetition_interval_minutes: 1 };
  await processor.executeReminder(repeating);
  await waitForVoiceTurn(session);
  const nextTime = settled.mock.calls[0]?.[2]?.time;
  if (!nextTime) throw new Error("Expected a new occurrence");
  clock.advance(FIRST_CHECK_UP_DELAY_MS);
  await waitForStt(() => spoken().length === 2);
  await waitForVoiceTurn(session);
  clock.advance(SECOND_CHECK_UP_DELAY_MS);
  await waitForStt(() => spoken().length === 3);
  await waitForVoiceTurn(session);
  clock.advance(MINUTE_MS - FIRST_CHECK_UP_DELAY_MS - SECOND_CHECK_UP_DELAY_MS);
  await processor.executeReminder({ ...repeating, reminder_time: nextTime });
  await waitForVoiceTurn(session);
  expect(finished).toHaveBeenCalledWith(reminder.reminder_id, reminder.reminder_time, expect.any(String), false);

  clock.advance(FIRST_CHECK_UP_DELAY_MS);
  await waitForStt(() => spoken().length === 5);
  await waitForVoiceTurn(session);
  clock.advance(SECOND_CHECK_UP_DELAY_MS);
  await waitForStt(() => spoken().length >= 6);
  await waitForVoiceTurn(session);
  expect(spoken()).toHaveLength(6);
  expect(text()).toHaveLength(0);
  await fixture.say(fixture.speaker.user, "Thanks.");
  await waitForVoiceTurn(session);
});

test("a counted recipient reply stops check-ups and another speaker's reply leaves them pending", async () => {
  const fixture = await voiceReminderFixture();
  const { clock, processor, reminder, session, speaker, spoken, text } = fixture;
  const other = await fixture.addSpeaker("444444444444444442", "Bau");
  await processor.executeReminder(reminder);
  await waitForVoiceTurn(session);
  await fixture.say(other.user, "Okay.");
  await waitForVoiceTurn(session);

  clock.advance(FIRST_CHECK_UP_DELAY_MS);
  await waitForStt(() => spoken().length === 2);
  await waitForVoiceTurn(session);
  await fixture.say(speaker.user, "Thanks.");
  await waitForVoiceTurn(session);
  clock.advance(40 * MINUTE_MS);
  await fixture.control(leave);
  await Bun.sleep(0);
  expect(spoken()).toHaveLength(2);
  expect(text()).toHaveLength(0);
});

test.each([
  "recipient leaves",
  "call ends",
] as const)("a pending series survives a move and queues a text reminder when the %s", async (reason) => {
  const fixture = await voiceReminderFixture();
  const { clock, processor, reminder, session, spoken, text, settled, finished } = fixture;
  await processor.executeReminder(reminder);
  await waitForVoiceTurn(session);
  await fixture.moveBot(fixture.destination);
  await fixture.moveRoom(fixture.destination);
  clock.advance(FIRST_CHECK_UP_DELAY_MS);
  await waitForStt(() => spoken().length === 2);
  expect(spoken().at(-1)?.message.channelId).toBe(fixture.destination.id);
  await waitForVoiceTurn(session);

  if (reason === "recipient leaves") await fixture.moveRoom(null);
  else await fixture.control(leave);
  await waitForStt(() => finished.mock.calls.length === 1);
  stopVoiceSession(session.guildId);
  clock.advance(40 * MINUTE_MS);
  await Bun.sleep(0);
  expect(spoken()).toHaveLength(2);
  expect(text()).toHaveLength(0);
  expect(finished).toHaveBeenCalledWith(reminder.reminder_id, reminder.reminder_time, expect.any(String), true);
  expect(finished).toHaveBeenCalledTimes(1);
  expect(settled).toHaveBeenCalledTimes(1);
});

test("the selected Alter speaks a due self-task to an occupied room and starts no check-ups", async () => {
  const fixture = await voiceReminderFixture(true, {
    persona: createPersona({
      persona_id: 2,
      persona_lineage_id: 200,
      is_alter: true,
      persona_nickname: "Neri",
      speech_voice_design_prompt: "A crisp voice",
      config: { api_key: Buffer.from("fixture-key") },
    }),
  });
  const { clock, processor, reminder, room, session, spoken, text, deleted } = fixture;
  await fixture.addSpeaker("444444444444444442", "Bau", { room });
  await fixture.moveRoom(null);
  await processor.executeReminder(reminder);
  await waitForVoiceTurn(session);

  expect(spoken()).toHaveLength(1);
  expect(spoken()[0]?.selectedPersonaId).toBe(2);
  expect(spoken()[0]?.reminderData?.self_reminder).toBe(true);
  expect(deleted).toHaveBeenCalledWith(reminder.reminder_id);
  clock.advance(40 * MINUTE_MS);
  stopVoiceSession(session.guildId);
  await Bun.sleep(0);
  expect(spoken()).toHaveLength(1);
  expect(text()).toHaveLength(0);
});

test("a due self-task reaches text when every human is deafened", async () => {
  const fixture = await voiceReminderFixture(true);
  fixture.setDeaf(true);
  await fixture.processor.executeReminder(fixture.reminder);
  expect(fixture.spoken()).toHaveLength(0);
  expect(fixture.text().map((input) => input.message.channelId)).toEqual([fixture.room.id]);
  expect(fixture.deleted).toHaveBeenCalledWith(fixture.reminder.reminder_id);
});

test("a blocked spoken turn releases the server reminder lane at its deadline", async () => {
  const fixture = await voiceReminderFixture();
  const { clock, processor, reminder, session, spoken, text, stream, deleted } = fixture;
  const start = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  stream.mockImplementation(async (...[, , , , , , , , , , context]) => {
    start.resolve();
    await release.promise;
    context?.spokenTurn?.textTap("Late reminder.", true);
    return { status: "completed" };
  });
  const next = mock(async () => {});
  const work = { signal: new AbortController().signal, hasOwnership: () => true };
  startScheduledWorkLanes(
    [
      { serverId: reminder.server_id, dueAt: 0, run: () => processor.executeReminder(reminder, work) },
      { serverId: reminder.server_id, dueAt: 1, run: next },
    ],
    work,
    () => {},
  );
  try {
    await start.promise;
    clock.advance(VOICE_REMINDER_DELIVERY_TIMEOUT_MS - 1);
    await Bun.sleep(0);
    expect(next).not.toHaveBeenCalled();
    expect(text()).toHaveLength(0);
    clock.advance(1);
    await waitForScheduledWorkLanes();
    expect(next).toHaveBeenCalledTimes(1);
    expect(text()).toHaveLength(1);
    expect(spoken()[0]?.manualStreamingContextOverrides?.abortSignal?.aborted).toBe(true);
    expect(deleted).toHaveBeenCalledWith(reminder.reminder_id);
  } finally {
    release.resolve();
    await waitForVoiceTurn(session);
  }
  expect(session.history.some((entry) => entry.authorType === "persona")).toBe(false);
});

const SOLO_PAUSE_MS = 20_000;
const GROUP_PAUSE_MS = 35_000;

function nudgeClock() {
  spyOn(Math, "random").mockReturnValue(0);
  return turnHoldClock(1000, 13_000, 16_000, SOLO_PAUSE_MS, 30_000, GROUP_PAUSE_MS, 120_000, 240_000);
}

test("voice nudges vary the pause, slow down with call age and pick up after renewed conversation", () => {
  const clock = turnHoldClock();
  const random = spyOn(Math, "random").mockReturnValue(0);
  const pacing = new VoiceNudgePacing();
  const delay = () => pacing.delayMs(false, 2);
  expect(delay()).toBe(SOLO_PAUSE_MS);
  random.mockReturnValueOnce(0.8);
  expect(delay()).toBeGreaterThan(SOLO_PAUSE_MS);
  expect(pacing.delayMs(true, 2)).toBeGreaterThan(SOLO_PAUSE_MS);
  pacing.attempted();
  clock.advance(5000);
  expect(delay()).toBeUndefined();
  pacing.heard("direct", performance.now());
  expect(delay()).toBe(2 * MINUTE_MS - 5000);
  random.mockReturnValueOnce(0.5);
  expect(delay()).toBeGreaterThan(2 * MINUTE_MS - 5000);
  clock.advance(60 * MINUTE_MS);
  const longPause = delay();
  expect(longPause).toBeGreaterThan(SOLO_PAUSE_MS);
  for (let i = 0; i < 3; i++) {
    clock.advance(10_000);
    pacing.heard("direct", performance.now());
  }
  const afterBurst = delay();
  expect(afterBurst).toBeLessThan(longPause ?? 0);
  const warmChance = pacing.revisitChance;
  clock.advance(5 * MINUTE_MS);
  expect(delay()).toBeGreaterThan(afterBurst ?? 0);
  expect(delay()).toBeLessThan(longPause ?? 0);
  expect(pacing.revisitChance).toBeLessThan(warmChance);
});

test("sustained engagement shortens the outstanding cooldown without removing minimum spacing", () => {
  const clock = nudgeClock();
  const pacing = new VoiceNudgePacing();
  clock.advance(60 * MINUTE_MS);
  pacing.attempted();
  pacing.heard("reaction", performance.now());
  expect(pacing.delayMs(false, 2)).toBeUndefined();
  pacing.heard("side", performance.now());
  const quietRoom = pacing.delayMs(false, 2);
  pacing.heard("direct", performance.now());
  expect(pacing.delayMs(false, 2)).toBeLessThan(quietRoom ?? 0);
  for (let i = 0; i < 8; i++) {
    clock.advance(5000);
    pacing.heard("followup", performance.now());
  }
  expect(pacing.delayMs(false, 4)).toBe(2 * MINUTE_MS - 40_000);
});

test.each([
  [1, 30_000],
  [2, 20_000],
  [3, 16_000],
  [4, 13_000],
])("talkativeness %i changes how long the persona waits before starting a topic", async (talkativeness, delay) => {
  const clock = nudgeClock();
  const { session } = await joinFromTextChannel({ talkativeness });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  clock.advance(delay - 1);
  await waitForVoiceTurn(session);
  expect(generate).not.toHaveBeenCalled();
  clock.advance(1);
  await waitForVoiceTurn(session);
  expect(generate).toHaveBeenCalledTimes(1);
});

test("nudges:false survives a move and leaves arrival reactions enabled", async () => {
  const clock = nudgeClock();
  const f = await joinFromTextChannel({ nudges: false });
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  clock.advance(SOLO_PAUSE_MS);
  expect(generate).not.toHaveBeenCalled();
  await f.control(join, f.speaker, f.destination, { mode: "minimal" });
  await f.moveRoom(f.destination);
  clock.advance(1000);
  await waitForVoiceTurn(f.session);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(generate.mock.calls[0]?.[0].injectedContextItems)).toContain(f.speaker.displayName);
  clock.advance(60 * MINUTE_MS);
  await waitForVoiceTurn(f.session);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(f.session.room.silenceTimer).toBeUndefined();
});

test.each([
  "silent persona",
  "deafened listener",
  "blacklisted listener",
])("no voice nudge for a %s", async (reason) => {
  const clock = nudgeClock();
  const f = await joinFromTextChannel({ talkativeness: reason === "silent persona" ? 0 : 4 });
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  if (reason === "deafened listener") f.setDeaf(true);
  if (reason === "blacklisted listener") spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(true);
  clock.advance(SOLO_PAUSE_MS);
  await waitForVoiceTurn(f.session);
  expect(generate).not.toHaveBeenCalled();
});

test("a silence nudge omits <listen> and ignores an unsolicited marker without retrying", async () => {
  const clock = nudgeClock();
  const { session, stream, transport, caption, promptText } = await textInCallFixture();
  clock.advance(1000);
  await waitForVoiceTurn(session);
  const history = [...session.history];
  transport.mockClear();
  stream.mockClear().mockImplementationOnce(async (...args) => {
    const spoken = args[10]?.spokenTurn;
    expect(spoken?.textTap("<li")).toBe("");
    expect(spoken?.textTap("sten>", true)).toBe("");
    return { status: "completed", accumulatedText: "" };
  });
  clock.advance(GROUP_PAUSE_MS);
  await waitForVoiceTurn(session);
  clock.advance(60 * MINUTE_MS);
  await waitForVoiceTurn(session);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(promptText()).not.toContain("<listen>");
  expect(transport).not.toHaveBeenCalled();
  expect(caption).not.toHaveBeenCalled();
  expect(session.history).toEqual(history);
});

test("a group nudge accepts another listener's answer without a wake word", async () => {
  const clock = nudgeClock();
  const { session, second, stream, transport } = await textInCallFixture();
  clock.advance(1000);
  await waitForVoiceTurn(session);
  stream.mockClear();
  clock.advance(GROUP_PAUSE_MS - 1);
  expect(stream).not.toHaveBeenCalled();
  clock.advance(1);
  await waitForVoiceTurn(session);
  expect(stream.mock.calls[0]?.[10]?.spokenTurn?.unprompted).toBe(true);
  const beforeAnswer = session.nudgePacing.revisitChance;
  clock.advance(2000);
  transport.mockResolvedValueOnce(Response.json({ text: "Where did you see that cat?" }));
  await session.onSegment?.({ userId: second.id, ...voiceSegmentAudio() });
  clock.advance(1000);
  await waitForVoiceTurn(session);
  expect(stream).toHaveBeenCalledTimes(2);
  expect(stream.mock.calls[1]?.[10]?.spokenTurn?.unprompted).toBeUndefined();
  expect(session.nudgePacing.revisitChance).toBeGreaterThan(beforeAnswer + 0.15);
  expect(session.room.silenceTimer).toBeDefined();
});

test.each([
  "Guys, be quiet.",
  "Mirri, be quiet.",
])("asking for quiet (%s) suppresses topics through side talk until the persona is addressed", async (request) => {
  const clock = nudgeClock();
  const f = await joinFromTextChannel();
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  await f.addSpeaker("444444444444444445", "Neri");
  clock.advance(1000);
  await waitForVoiceTurn(f.session);
  generate.mockClear();
  const speak = async (text: string) => {
    f.transport.mockResolvedValueOnce(Response.json({ text }));
    await f.session.onSegment?.({ userId: f.speaker.id, ...voiceSegmentAudio() });
    clock.advance(1000);
    await waitForVoiceTurn(f.session);
  };
  await speak(request);
  generate.mockClear();
  await speak("Neri, have you finished?");
  await speak("Has anyone seen my keys?");
  clock.advance(GROUP_PAUSE_MS);
  await waitForVoiceTurn(f.session);
  expect(generate).not.toHaveBeenCalled();
  await speak("Mirri, are you there?");
  clock.advance(GROUP_PAUSE_MS);
  await waitForVoiceTurn(f.session);
  expect(generate.mock.calls.map(([input]) => input.message.content)).toEqual(["Mirri, are you there?", ""]);
});

test("a quiet room hears and remembers one topic until a human speaks again", async () => {
  const clock = nudgeClock();
  const { session, speaker, room, stream, transport, quota } = await joinFromTextChannel({ transcripts: true });
  const runChat = chat.tomoriChat;
  const chatTurns = spyOn(chat, "tomoriChat").mockImplementation(runChat);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: speaker.id }));
  spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map());
  spyOn(personaBlocks, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
  spyOn(keyRotation, "selectApiKey").mockResolvedValue({ apiKey: "fixture-key", rotationKeyId: null, isMainKey: true });
  spyOn(keyRotation, "hasAvailableRotationKey").mockResolvedValue(false);
  spyOn(shortTermMemoryRepository, "getStmConfig").mockResolvedValue(null);
  spyOn(shortTermMemoryRepository, "getStmCategories").mockResolvedValue([]);
  spyOn(stm, "preWarmStmEntry").mockResolvedValue(undefined);
  const store = spyOn(stm, "storeShortTermMemory").mockResolvedValue(undefined);
  spyOn(stm, "incrementStmTurnCounter").mockResolvedValue(1);
  spyOn(stmSummarizer, "startStmSummarizer").mockReturnValue(undefined);
  spyOn(webhookManager, "getOrCreateWebhook").mockResolvedValue({
    webhook: { id: "666666666666666666", guildId, channelId: room.id } as Webhook,
  });
  const speakerCaption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const cooldown = spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockClear();
  const reply = "What would you name a midnight café?";
  const speech = Promise.withResolvers<Response>();
  transport.mockClear().mockImplementationOnce(() => speech.promise);
  quota.mockClear();
  stream.mockClear().mockImplementation(async (...[, , , , , modelParts, , , , , context]) => {
    expect(context?.suppressTextOutput).toBe(false);
    expect(await context?.spokenTurn?.canPublishText()).toBe(true);
    modelParts.push({ text: reply });
    context?.spokenTurn?.textTap(reply, true);
    return { status: "completed", accumulatedText: reply };
  });

  clock.advance(SOLO_PAUSE_MS - 1);
  expect(chatTurns).not.toHaveBeenCalled();
  clock.advance(1);
  await waitForStt(() => transport.mock.calls.length === 1);
  const turn = chatTurns.mock.calls[0]?.[0];
  if (!turn) throw new Error("Expected a voice nudge");
  expect(turn.manualStreamingContextOverrides?.spokenTurn).toMatchObject({ toolNames: [], mcpTools: false });
  expect(isLocalTurnAnchor(turn.message)).toBe(true);
  expect(turn.message.content).toBe("");
  expect(turn.message.author.id).toBe(speaker.id);
  const instructions = turn.injectedContextItems?.filter(
    (item) => item.metadataTag === ContextItemTag.DIALOGUE_HISTORY,
  );
  expect(instructions).toHaveLength(1);
  expect(instructions?.[0].parts).toEqual([{ type: "text", text: expect.stringMatching(/^\[System: .*Mirri.*\]$/u) }]);
  expect(turn.manualStreamingContextOverrides?.spokenTurn?.history).toEqual([]);
  expect(quota).toHaveBeenCalledTimes(1);
  expect(cooldown).not.toHaveBeenCalled();
  expect(session.history).toEqual([]);
  expect(speakerCaption).not.toHaveBeenCalled();
  expect(store).not.toHaveBeenCalled();

  clock.advance(300_000);
  speech.resolve(new Response(new Uint8Array(createSpeechWav()), { headers: { "content-type": "audio/wav" } }));
  expect(await turn.manualStreamingContextOverrides?.spokenTurn?.replyHeard).toBe(reply);
  await waitForVoiceTurn(session);
  await waitForStt(() => store.mock.calls.length > 0);
  expect(session.history.map(({ authorType, content }) => ({ authorType, content }))).toEqual([
    { authorType: "persona", content: reply },
  ]);
  expect(store.mock.calls[0]?.slice(0, 2)).toEqual([null, room.id]);
  expect(store.mock.calls[0]?.[2]).toEqual([expect.objectContaining({ role: "model", content: reply })]);
  expect(speakerCaption).not.toHaveBeenCalled();
  expect(transport.mock.calls.every(([url]) => String(url).endsWith("/synthesize"))).toBe(true);

  clock.advance(60 * MINUTE_MS);
  expect(chatTurns).toHaveBeenCalledTimes(1);
  expect(session.room.silenceTimer).toBeUndefined();
  expect(getVoiceSession(session.guildId)).toBe(session);
});

test.each([
  { transcript: "Is everybody ready?", resets: true, transcribed: true },
  { transcript: "[laughter]", resets: true, transcribed: true },
  { transcript: "", resets: false, transcribed: true },
  { transcript: "ご視聴ありがとうございました。", resets: false, transcribed: true },
  { transcript: "Is everybody ready?", resets: false, transcribed: false },
])("voice silence uses usable transcripts (%p)", async ({ transcript, resets, transcribed }) => {
  const clock = nudgeClock();
  const fixture = await joinFromTextChannel();
  const { session, speaker, transport } = fixture;
  const other = await fixture.addSpeaker("444444444444444445", "Bau");
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(
    async (_guild, id) => !transcribed && id === other.id,
  );
  transport.mockClear().mockImplementation(async () => Response.json({ text: transcript }));
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  clock.advance(1000);
  await waitForVoiceTurn(session);
  generate.mockClear();
  const nudges = () =>
    generate.mock.calls
      .map(([input]) => input)
      .filter((input) => input.manualStreamingContextOverrides?.spokenTurn?.unprompted);

  clock.advance(GROUP_PAUSE_MS - 6000);
  await session.onSegment?.({ userId: other.id, ...voiceSegmentAudio() });
  await waitForVoiceTurn(session);
  expect(transport.mock.calls.length > 0).toBe(transcribed);

  clock.advance(5000);
  await waitForVoiceTurn(session);
  if (resets) {
    expect(nudges()).toHaveLength(0);
    clock.advance(GROUP_PAUSE_MS - 5000);
    await waitForVoiceTurn(session);
  }
  expect(nudges().map((input) => input.message.author.id)).toEqual([resets ? other.id : speaker.id]);
});

test("silence expiring during transcription waits another pause before nudging", async () => {
  const clock = nudgeClock();
  const { session, speaker, transport } = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const transcript = Promise.withResolvers<Response>();
  transport.mockClear().mockImplementationOnce(() => transcript.promise);
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");

  clock.advance(SOLO_PAUSE_MS - 1);
  const transcribing = session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
  try {
    await waitForStt(() => transport.mock.calls.length > 0);
    clock.advance(1);
    await waitForVoiceTurn(session);
    expect(generate).not.toHaveBeenCalled();
  } finally {
    transcript.resolve(Response.json({ text: "" }));
    await transcribing;
  }
  clock.advance(SOLO_PAUSE_MS);
  await waitForVoiceTurn(session);
  expect(generate.mock.calls.map(([turn]) => turn.message.content)).toEqual([""]);
});

test("a nudge uses a remaining eligible member after the last speaker leaves", async () => {
  const clock = nudgeClock();
  const fixture = await joinFromTextChannel();
  const { session, speaker, room, destination, transport } = fixture;
  const other = await fixture.addSpeaker("444444444444444445", "Bau", { room });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  transport.mockResolvedValueOnce(Response.json({ text: "Mirri, are we all ready?" }));
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
  await waitForVoiceTurn(session);
  await fixture.moveRoom(destination);
  clock.advance(1000);
  await waitForVoiceTurn(session);
  generate.mockClear();
  clock.advance(SOLO_PAUSE_MS);
  await waitForVoiceTurn(session);
  expect(generate.mock.calls.map(([turn]) => turn.message.author.id)).toEqual([other.id]);
});

test("a late transcript does not change which speaker spoke most recently", async () => {
  const clock = nudgeClock();
  const fixture = await joinFromTextChannel();
  const { session, speaker, transport } = fixture;
  const other = await fixture.addSpeaker("444444444444444445", "Bau");
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const earlier = Promise.withResolvers<Response>();
  transport
    .mockClear()
    .mockImplementationOnce(() => earlier.promise)
    .mockImplementationOnce(async () => Response.json({ text: "Are we ready?" }));
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  const first = session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
  try {
    await waitForStt(() => transport.mock.calls.length > 0);
    clock.advance(100);
    await session.onSegment?.({ userId: other.id, ...voiceSegmentAudio() });
  } finally {
    earlier.resolve(Response.json({ text: "Shall we go?" }));
    await first;
  }
  await waitForVoiceTurn(session);
  clock.advance(1000);
  await waitForVoiceTurn(session);
  clock.advance(GROUP_PAUSE_MS);
  await waitForVoiceTurn(session);
  expect(generate.mock.calls.at(-1)?.[0].message).toMatchObject({ content: "", author: { id: other.id } });
});

test.each([
  "Speak",
  "whitelist",
] as const)("typed input refused by %s leaves pending work and silence unchanged", async (policy) => {
  const clock = nudgeClock();
  const fixture = await joinFromTextChannel();
  const { session, speaker, deniedPermissions } = fixture;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const first = Promise.withResolvers<void>();
  const generate = spyOn(chat, "tomoriChat")
    .mockImplementationOnce(async () => {
      await first.promise;
      return "run";
    })
    .mockResolvedValue("run");
  const guard = spyOn(access, "evaluateChatAccess");
  let whitelistRevoked = false;
  guard.mockImplementation(async () => ({
    rejectedByWhitelist: whitelistRevoked,
    whitelistStatus: null,
    personalSpotlightStatus: null,
    allowedPersonaIds: null,
    blockedPersonaIds: new Set(),
  }));

  try {
    await fixture.say(speaker.user, "First question");
    await waitForStt(() => generate.mock.calls.length > 0);
    clock.advance(5000);
    await fixture.say(speaker.user, "Waiting question");
    clock.advance(5000);
    if (policy === "Speak") deniedPermissions.add(PermissionFlagsBits.Speak);
    else whitelistRevoked = true;
    await fixture.say(speaker.user, "Refused question");
    expect(session.pendingTurn?.transcript).toBe("Waiting question");
  } finally {
    deniedPermissions.delete(PermissionFlagsBits.Speak);
    whitelistRevoked = false;
    first.resolve();
  }
  await waitForVoiceTurn(session);
  clock.advance(SOLO_PAUSE_MS - 5000);
  await waitForVoiceTurn(session);
  expect(generate.mock.calls.map(([turn]) => turn.message.content)).toEqual(["First question", "Waiting question", ""]);
});

test("typed voice input and a room move each start a new silence interval", async () => {
  const clock = nudgeClock();
  const fixture = await joinFromTextChannel();
  const { session, destination, speaker } = fixture;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  clock.advance(SOLO_PAUSE_MS - 5000);
  await fixture.say(speaker.user, "I am still here.");
  await waitForVoiceTurn(session);
  expect(generate.mock.calls.map(([turn]) => turn.message.content)).toEqual(["I am still here."]);

  clock.advance(5000);
  expect(generate).toHaveBeenCalledTimes(1);
  clock.advance(SOLO_PAUSE_MS - 10_000);
  await fixture.moveBot(destination);
  await fixture.moveRoom(destination);
  clock.advance(1000);
  await waitForVoiceTurn(session);
  generate.mockClear();
  clock.advance(SOLO_PAUSE_MS - 1001);
  expect(generate).not.toHaveBeenCalled();
  clock.advance(1);
  await waitForVoiceTurn(session);
  expect(generate.mock.calls.map(([turn]) => [turn.message.channelId, turn.message.content])).toEqual([
    [destination.id, ""],
  ]);
});

test.each([
  "silence",
  "arrival",
] as const)("speech before %s playback cancels the nudge and gets its own reply", async (reason) => {
  const clock = nudgeClock();
  const fixture = await joinFromTextChannel({ transcripts: true });
  const { session, transport } = fixture;
  const speaker = reason === "arrival" ? await fixture.addSpeaker("444444444444444445", "Neri") : fixture.speaker;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const speakerCaption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const speech = Promise.withResolvers<Response>();
  const checkInAudio = Promise.withResolvers<void>();
  const liveSpeech = Promise.withResolvers<SpokenTurn>();
  const utterance = "Mirri, did you hear me?";
  transport.mockClear().mockImplementation(async (url, init) => {
    if (String(url).endsWith("/transcriptions")) return Response.json({ text: utterance });
    if (String(init?.body).includes("Still with me?")) {
      checkInAudio.resolve();
      return speech.promise;
    }
    return new Response(new Uint8Array(createSpeechWav()), { headers: { "content-type": "audio/wav" } });
  });
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const spoken = input.manualStreamingContextOverrides?.spokenTurn;
    if (!spoken || !(await spoken.admit())) throw new Error("Expected a spoken turn");
    if (spoken.unprompted) spoken.textTap("Still with me?", true);
    else {
      liveSpeech.resolve(spoken);
      spoken.textTap("Yes, I heard you.", true);
    }
    return "run";
  });

  try {
    clock.advance(reason === "arrival" ? 1000 : SOLO_PAUSE_MS);
    await checkInAudio.promise;
    expect(session.history).toEqual([]);
    microphoneTurn(session, speaker.id);
    const checkIn = generate.mock.calls[0]?.[0].manualStreamingContextOverrides;
    expect(await checkIn?.spokenTurn?.replyHeard).toBeNull();
    expect(checkIn?.abortSignal?.aborted).toBe(true);
    expect(await (await liveSpeech.promise).replyHeard).toBe("Yes, I heard you.");
    if (reason === "arrival")
      expect(JSON.stringify(generate.mock.calls.at(-1)?.[0].injectedContextItems)).toContain(speaker.displayName);
    expect(session.history.map(({ content }) => content)).toEqual([utterance, "Yes, I heard you."]);
    expect(speakerCaption.mock.calls.map((call) => call[3])).toEqual([utterance]);
  } finally {
    speech.resolve(new Response(new Uint8Array(createSpeechWav()), { headers: { "content-type": "audio/wav" } }));
  }
});

test("a quiet call welcomes eligible arrivals together with no speaker caption or invented speech", async () => {
  const clock = turnHoldClock(1000);
  const f = await joinFromTextChannel({ mode: "minimal", transcripts: true });
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const reply = "Welcome, Bau and Neri!";
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const spoken = input.manualStreamingContextOverrides?.spokenTurn;
    if (await spoken?.admit()) spoken?.textTap(reply, true);
    return "run";
  });
  const first = await f.addSpeaker("444444444444444445", "Bau");
  const second = await f.addSpeaker("444444444444444446", "Neri");
  const left = await f.addSpeaker("444444444444444447", "Pip");
  await f.moveSpeaker(left, null);
  const blocked = await f.addSpeaker("444444444444444448", "Tavi");
  spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(async (_, id) => id === blocked.id);
  expect(generate).not.toHaveBeenCalled();
  clock.advance(1000);
  await waitForVoiceTurn(f.session);
  expect(generate).toHaveBeenCalledTimes(1);
  const input = generate.mock.calls[0][0];
  const prompt = JSON.stringify(input.injectedContextItems);
  const events = input.injectedContextItems?.map((item) => JSON.stringify(item)) ?? [];
  expect(
    events.some(
      (event) =>
        event.includes(first.displayName) && event.includes(second.displayName) && !event.includes(left.displayName),
    ),
  ).toBe(true);
  expect(events.some((event) => event.includes(left.displayName) && !event.includes(first.displayName))).toBe(true);
  expect(prompt).not.toContain(blocked.displayName);
  expect(input.message.content).toBe("");
  expect(input.manualStreamingContextOverrides?.spokenTurn).toMatchObject({
    unprompted: true,
    toolNames: [],
    mcpTools: false,
  });
  expect(caption).not.toHaveBeenCalled();
  expect(f.session.history.map(({ authorType, content }) => [authorType, content])).toEqual([["persona", reply]]);
});

test("a departure during a reply gets its own spoken reaction, and the last departure stays silent", async () => {
  const clock = turnHoldClock(1000);
  const f = await joinFromTextChannel();
  const visitor = await f.addSpeaker("444444444444444445", "Neri");
  const speaking = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    if (input.message.content) {
      speaking.resolve();
      await finish.promise;
    } else {
      const spoken = input.manualStreamingContextOverrides?.spokenTurn;
      if (await spoken?.admit()) spoken?.textTap("Just us now.", true);
    }
    return "run";
  });
  await f.say(f.speaker.user, "Hello");
  await speaking.promise;
  try {
    await f.moveSpeaker(visitor, null);
    clock.advance(1000);
    expect(generate).toHaveBeenCalledTimes(1);
  } finally {
    finish.resolve();
  }
  await waitForVoiceTurn(f.session);
  clock.advance(1000);
  await waitForVoiceTurn(f.session);
  expect(generate).toHaveBeenCalledTimes(2);
  const reaction = generate.mock.calls[1][0];
  expect(reaction.message.author.id).toBe(f.speaker.id);
  expect(reaction.message.content).toBe("");
  expect(JSON.stringify(reaction.injectedContextItems)).toContain(visitor.displayName);
  expect(f.session.history.at(-1)?.content).toBe("Just us now.");
  await f.moveSpeaker(f.speaker, null);
  clock.advance(1000);
  await waitForVoiceTurn(f.session);
  expect(generate).toHaveBeenCalledTimes(2);
  await f.moveSpeaker(visitor, f.room);
  clock.advance(1000);
  await waitForVoiceTurn(f.session);
  const welcome = generate.mock.calls[2][0];
  expect(welcome.message.content).toBe("");
  expect(JSON.stringify(welcome.injectedContextItems)).toContain(f.speaker.displayName);
  expect(JSON.stringify(welcome.injectedContextItems)).toContain(visitor.displayName);
});

test("the next speaker's first reply includes the previous listener's departure after an empty room", async () => {
  const clock = turnHoldClock(1000);
  const f = await joinFromTextChannel();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    return "run";
  });
  await f.moveRoom(null);
  clock.advance(1000);
  expect(generate).not.toHaveBeenCalled();
  const newcomer = await f.addSpeaker("444444444444444445", "Neri", { room: f.room });
  await f.say(newcomer.user, "Who's here?");
  await waitForVoiceTurn(f.session);
  const [input] = generate.mock.calls[0];
  expect(input.message.content).toBe("Who's here?");
  const context = JSON.stringify(input.injectedContextItems);
  expect(context).toContain(f.speaker.displayName);
  expect(context).toContain(newcomer.displayName);
  clock.advance(1000);
  await waitForVoiceTurn(f.session);
  expect(generate).toHaveBeenCalledTimes(1);
  await f.say(newcomer.user, "Hello again.");
  await waitForVoiceTurn(f.session);
  expect(JSON.stringify(generate.mock.calls[1][0].injectedContextItems)).not.toContain(f.speaker.displayName);
});

test("an arrival during a reply waits for the next human turn and is welcomed once", async () => {
  const clock = turnHoldClock(1000);
  const f = await joinFromTextChannel();
  const active = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    if (input.message.content === "One") {
      active.resolve();
      await release.promise;
    }
    return "run";
  });
  await f.say(f.speaker.user, "One");
  await active.promise;
  try {
    const visitor = await f.addSpeaker("444444444444444445", "Neri");
    await f.say(visitor.user, "Two");
    clock.advance(1000);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0][0].manualStreamingContextOverrides?.abortSignal?.aborted).toBe(false);
  } finally {
    release.resolve();
  }
  await waitForVoiceTurn(f.session);
  await f.say(f.speaker.user, "Three");
  await waitForVoiceTurn(f.session);
  const turns = generate.mock.calls.map(([input]) => [
    input.message.content,
    JSON.stringify(input.injectedContextItems).includes("Neri"),
  ]);
  expect(turns).toEqual([
    ["One", false],
    ["Two", true],
    ["Three", false],
  ]);
});

test("a refused nudge stays silent without a notice, queued reply or repeated quota checks", async () => {
  const clock = nudgeClock();
  const { session, speaker, quota, send, stream } = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: speaker.id }));
  quota.mockClear().mockResolvedValue({ allowed: false, reservation: null, reason: "user_quota_exceeded" });
  send.mockClear();
  stream.mockClear();
  const runChat = chat.tomoriChat;
  const dispositions: Awaited<ReturnType<typeof runChat>>[] = [];
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const disposition = await runChat(input);
    dispositions.push(disposition);
    return disposition;
  });

  clock.advance(SOLO_PAUSE_MS);
  await waitForVoiceTurn(session);
  expect(quota).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
  expect(dispositions).toEqual(["run"]);
  clock.advance(60 * MINUTE_MS);
  await waitForVoiceTurn(session);
  expect(quota).toHaveBeenCalledTimes(1);
});

test("a busy voice channel drops an expired nudge instead of replaying it after the lock", async () => {
  const clock = nudgeClock();
  const { client, room, speaker, session, quota, stream } = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: speaker.id }));
  quota.mockClear();
  stream.mockClear();
  const locked = Promise.withResolvers<void>();
  const unlock = Promise.withResolvers<void>();
  const plan = spyOn(planner, "planChatTurns").mockImplementationOnce(async (lockedTurn) => {
    locked.resolve();
    await unlock.promise;
    return { lockedTurn, turns: [] };
  });
  const chatTurn = chat.tomoriChat({
    client,
    message: createLocalTurnAnchor(room, speaker.user, "What time is it?"),
    isFromQueue: false,
    isManuallyTriggered: true,
  });
  try {
    await Promise.race([locked.promise, chatTurn]);
    expect(isChannelProcessingLocked(room.id)).toBe(true);
    clock.advance(SOLO_PAUSE_MS);
    await waitForVoiceTurn(session);
    expect(quota).not.toHaveBeenCalled();
  } finally {
    unlock.resolve();
    await chatTurn;
  }
  expect(plan).toHaveBeenCalledTimes(1);
  expect(stream).not.toHaveBeenCalled();
});

test.each([
  {
    enabled: true,
    hasTools: true,
    deliberate: false,
    utterance: "Can you look up the match?",
    expected: ["fetch_url", "hang_up", "interact_with_channel", "manage_task", "web_search"],
  },
  {
    enabled: false,
    hasTools: true,
    deliberate: false,
    utterance: "Can you look up the match?",
    expected: ["hang_up", "interact_with_channel", "manage_task"],
  },
  {
    enabled: false,
    crossChannel: false,
    hasTools: true,
    deliberate: false,
    utterance: "Can you look at general?",
    expected: ["hang_up", "manage_task"],
  },
  { enabled: true, hasTools: false, deliberate: false, utterance: "Can you look up the match?", expected: [] },
  { enabled: true, hasTools: true, deliberate: true, utterance: "通話を切って", expected: ["hang_up"] },
  {
    enabled: true,
    hasTools: true,
    deliberate: true,
    utterance: "Can you search the web for the match?",
    expected: ["fetch_url", "web_search"],
  },
  {
    enabled: true,
    hasTools: true,
    deliberate: true,
    utterance: "Remind me to study in 20 minutes.",
    expected: ["manage_task"],
  },
  {
    enabled: true,
    hasTools: true,
    deliberate: true,
    utterance: "In 10 minutes, tell us a joke.",
    expected: ["manage_task"],
  },
  { enabled: true, hasTools: true, deliberate: true, utterance: "Cancel the reminder.", expected: [] },
  { enabled: true, hasTools: true, deliberate: true, utterance: "Roll a die.", expected: [] },
  {
    enabled: true,
    hasTools: true,
    deliberate: false,
    mcp: "general",
    utterance: "What do my notes say about the match?",
    expected: ["fetch_url", "hang_up", "interact_with_channel", "lookup_topics", "manage_task", "web_search"],
  },
  {
    enabled: true,
    hasTools: true,
    deliberate: false,
    mcp: "web_search",
    utterance: "Can you look up the match results?",
    expected: ["fetch_url", "hang_up", "interact_with_channel", "lookup_topics", "manage_task"],
  },
  {
    enabled: true,
    hasTools: true,
    deliberate: true,
    mcp: "web_search",
    utterance: "Can you search the web for the match results?",
    expected: ["fetch_url", "lookup_topics"],
  },
  {
    enabled: true,
    hasTools: true,
    deliberate: true,
    mcp: "general",
    utterance: "もう通話を切って",
    expected: ["hang_up"],
  },
])("a spoken provider request scopes its tool declarations ($enabled, $hasTools, $deliberate, $utterance)", async ({
  enabled,
  crossChannel = true,
  hasTools,
  deliberate,
  mcp = "none",
  utterance,
  expected,
}) => {
  using _mcp = mcp === "none" ? undefined : enableGuildMcp("lookup_topics", mcp === "general" ? null : mcp);
  const llm = createLlmRow({ llm_id: 14, llm_codename: "fixture-warmup-model", has_tools: hasTools });
  const persona = createPersona({
    llm,
    persona_llm: llm,
    speech_voice_design_prompt: "A gentle voice",
    config: {
      api_key: Buffer.from("fixture-key"),
      web_search_enabled: enabled,
      deliberate_tool_mode: deliberate,
      manage_message_enabled: true,
      cross_channel_messaging_enabled: crossChannel,
    },
  });
  const fixture = await joinFromTextChannel({ persona, realMcpRouting: mcp !== "none" });
  spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
  spyOn(keyRotation, "selectApiKey").mockResolvedValue({ apiKey: "fixture-key", rotationKeyId: null, isMainKey: true });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: fixture.speaker.id }));
  spyOn(personaBlocks, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
  spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map());
  spyOn(userRepository, "getBlacklistedMemberIds").mockResolvedValue([]);
  const tools = [
    new FetchUrlTool(),
    new WebSearchTool(),
    new ManageMessageTool(),
    new ManageTaskTool(),
    new InteractWithChannelTool(),
    new RelayToVcTool(),
    new HangUpTool(),
  ];
  spyOn(ToolRegistry, "getAvailableToolsWithMCP").mockImplementation((provider, state, streamingContext) =>
    getAvailableToolsWithMCP(tools, provider, state, streamingContext),
  );
  spyOn(textProvider, "getProviderForTomori").mockResolvedValue(new GoogleProvider());
  const generate = spyOn(StreamOrchestrator.prototype, "streamToDiscord").mockResolvedValue({
    status: "completed",
    accumulatedText: "They won.",
  });
  const routing = spyOn(getGuildMcpManager(), "getGuildMCPRouting");
  routing.mockClear();
  await fixture.say(fixture.speaker.user, utterance);
  await waitForVoiceTurn(fixture.session);

  expect(generate).toHaveBeenCalledTimes(1);
  const declarations = (generate.mock.calls[0]?.[1].tools ?? []).flatMap(
    (entry) =>
      (entry as { functionDeclarations?: { name: string; parameters?: { properties?: object } }[] })
        .functionDeclarations ?? [],
  );
  expect(declarations.map(({ name }) => name).sort()).toEqual([...expected]);
  const task = declarations.find(({ name }) => name === "manage_task");
  if (task) {
    expect(Object.keys(task.parameters?.properties ?? {}).sort()).toEqual([
      "minutes_from_now",
      "reminder_purpose",
      "reminder_time",
      "self_reminder",
    ]);
  }
  expect(new Set(routing.mock.calls.map(([, mode]) => mode))).toEqual(new Set(["connected"]));
});

test("a call runs an MCP tool behind a wait line and answers after an empty model reply", async () => {
  using mcp = enableGuildMcp("lookup_topics", "web_search");
  const f = await textInCallFixture({ mode: "default", realMcpRouting: true });
  const waitClip = spyOn(f.session.clips, "nextWait");
  f.stream
    .mockResolvedValueOnce({
      status: "function_call",
      accumulatedText: "Let me check.",
      data: { name: "lookup_topics", args: { query: "match" } },
    })
    .mockResolvedValueOnce({ status: "empty_response" });
  await f.say(f.speaker.user, "Can you look up the match?");
  await waitForVoiceTurn(f.session);
  expect(mcp.callTool.mock.calls.map(([call]) => call)).toEqual([
    { name: "lookup_topics", arguments: { query: "match" } },
  ]);
  expect(waitClip.mock.calls).toEqual([["web_search", "en"]]);
  expect(f.stream).toHaveBeenCalledTimes(3);
  expect(f.session.history.at(-1)).toMatchObject({ authorType: "persona", content: "That cat looks very cozy." });
});

test("a search MCP that connects during a spoken turn can be called in that turn", async () => {
  using mcp = enableGuildMcp("lookup_topics", "web_search");
  const connect = mcp.connect.getMockImplementation();
  if (!connect) throw new Error("Expected the fixture connection");
  mcp.connect.mockResolvedValue(null);
  const f = await textInCallFixture({ mode: "default", realMcpRouting: true });
  f.stream.mockImplementationOnce(async () => {
    mcp.connect.mockImplementation(connect);
    await getGuildMcpManager().getGuildMCPRouting(f.persona.server_id);
    return { status: "function_call", data: { name: "lookup_topics", args: { query: "match" } } };
  });
  await f.say(f.speaker.user, "Can you look up the match?");
  await waitForVoiceTurn(f.session);
  expect(mcp.callTool).toHaveBeenCalledTimes(1);
});

test.each([
  { mode: "default", type: "General Purpose", serverType: null, connects: 1, generic: true },
  { mode: "default", type: "Prose Linter", serverType: "prose_linter", connects: 0, generic: false },
  { mode: "minimal", type: "General Purpose", serverType: null, connects: 0, generic: false },
] as const)("a $mode call connects a $type MCP $connects times on joining", async ({
  mode,
  serverType,
  connects,
  generic,
}) => {
  using mcp = enableGuildMcp("lookup_topics", serverType);
  const persona = createPersona({
    speech_voice_design_prompt: "A gentle voice",
    config: { web_search_enabled: false, cross_channel_messaging_enabled: false, task_management_enabled: false },
  });
  const { clipRequest } = await joinFromTextChannel({
    persona,
    mode,
    realMcpRouting: true,
    clipOutput: () => ({ en: [], ja: [] }),
  });
  await waitForStt(() => clipRequest.mock.calls.length > 0);
  expect(mcp.connect).toHaveBeenCalledTimes(connects);
  const lines = Object.keys((clipRequest.mock.calls[0]?.[1] as { properties: object }).properties);
  expect(lines.includes("generic_wait")).toBe(generic);
  expect(lines).not.toContain("wait");
});

async function textInCallFixture({
  asAlter = false,
  privateRoom = false,
  transcripts = true,
  canSendFromText = true,
  mode = "minimal",
  seesMedia = true,
  diagnostics = false,
  deliberateTools = false,
  clipOutput,
  realMcpRouting,
}: {
  asAlter?: boolean;
  privateRoom?: boolean;
  transcripts?: boolean;
  canSendFromText?: boolean;
  mode?: VoiceJoinMode;
  seesMedia?: boolean;
  diagnostics?: boolean;
  deliberateTools?: boolean;
  clipOutput?: (request: ProviderStructuredJsonRequest) => unknown;
  realMcpRouting?: boolean;
} = {}) {
  const llm = createLlmRow({
    llm_id: 14,
    llm_codename: "fixture-warmup-model",
    sees_images: seesMedia,
    sees_videos: seesMedia,
  });
  const persona = createPersona({
    llm,
    persona_llm: llm,
    persona_nickname: "Mirri",
    trigger_words: ["Mirri"],
    speech_voice_design_prompt: "A gentle voice",
    config: {
      api_key: Buffer.from("fixture-key"),
      voice_transcript_chat_mode: transcripts,
      deliberate_tool_mode: deliberateTools,
      short_term_memory_enabled: false,
      sticker_usage_enabled: false,
      emoji_usage_enabled: false,
      private_channel_ids: privateRoom ? [roomId] : [],
    },
  });
  const alter = createPersona({
    ...persona,
    persona_id: 2,
    persona_lineage_id: 200,
    is_alter: true,
    speech_voice_design_prompt: "A crisp voice",
    persona_nickname: "Bau",
    trigger_words: ["Bau"],
  });
  const fixture = await joinFromTextChannel({
    persona: asAlter ? alter : persona,
    mode,
    diagnostics,
    clipOutput,
    realMcpRouting,
  });
  const { session, client, room, speaker, stream, transport } = fixture;
  const second = await fixture.addSpeaker("444444444444444445", "Neri");
  const outside = await fixture.addSpeaker("444444444444444446", "Pip", { room: fixture.destination });
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona, alter]);
  clearTomoriStateCache();
  spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
  spyOn(keyRotation, "selectApiKey").mockResolvedValue({ apiKey: "fixture-key", rotationKeyId: null, isMainKey: true });
  spyOn(keyRotation, "hasAvailableRotationKey").mockResolvedValue(false);
  spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) => createUserRow({ user_disc_id: id }));
  spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map());
  spyOn(personaBlocks, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
  spyOn(userRepository, "getBlacklistedMemberIds").mockResolvedValue([]);
  spyOn(shortTermMemoryRepository, "getStmConfig").mockResolvedValue(null);
  spyOn(shortTermMemoryRepository, "getStmCategories").mockResolvedValue([]);
  spyOn(cooldownRepository, "setMessageTriggerCooldownWithWhitelist").mockResolvedValue(undefined);
  spyOn(statRepository, "getUserPersonaReunionInfo").mockResolvedValue(null);
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const packets = spyOn(session.connection, "prepareAudioPacket");
  const hasSpeechPackets = () => packets.mock.calls.some(([frame]) => !frame.equals(Buffer.from([0xf8, 0xff, 0xfe])));
  transport.mockClear();
  stream.mockClear();

  const general: TextChannel = Object.assign(Object.create(TextChannel.prototype), {
    client,
    id: fixture.channel.id,
    type: ChannelType.GuildText,
    guild: room.guild,
    name: "general",
    permissionsFor: () => ({ has: () => canSendFromText }),
    permissionOverwrites: { cache: new Collection() },
    messages: {
      cache: new Collection<string, Message>(),
      fetch: async ({ before, limit }: { before?: string; limit: number }) =>
        new Collection(
          [...general.messages.cache]
            .filter(([id]) => !before || BigInt(id) < BigInt(before))
            .reverse()
            .slice(0, limit),
        ),
    },
    sendTyping: mock(async () => {}),
    send: mock(async (_payload: MessageCreateOptions) => ({})),
  });
  client.channels.cache.set(general.id, general);
  room.guild.channels.cache.set(general.id, general);
  setChannelLlmCache(persona.server_id, general.id, null);
  const dm: DMChannel = Object.assign(Object.create(DMChannel.prototype), {
    client,
    id: "555555555555556667",
    type: ChannelType.DM,
    recipientId: speaker.id,
    messages: { cache: new Collection<string, Message>(), fetch: async () => dm.messages.cache },
    send: mock(),
  });
  client.channels.cache.set(dm.id, dm);
  const deliver = mock(async (_channelId: string) => {});
  let replyByVoice = true;
  let allowVoiceGeneration: Promise<void> | undefined;
  stream.mockImplementation(
    async (channel, _client, _state, _config, _items, _parts, _emoji, _functions, _interaction, _reply, overrides) => {
      if (overrides?.spokenTurn) {
        if (allowVoiceGeneration) await allowVoiceGeneration;
        if (replyByVoice) {
          overrides.spokenTurn.textTap("That cat looks very cozy.", true);
          return { status: "completed", accumulatedText: "That cat looks very cozy." };
        }
        return { status: "completed", accumulatedText: "" };
      }
      await deliver(channel.id);
      return { status: "completed", accumulatedText: "That cat looks very cozy." };
    },
  );

  let nextId = BigInt(SnowflakeUtil.generate().toString());
  function text({
    channel = general,
    author = speaker.user,
    content = "Mirri, look at this cat",
    reference,
    media = [],
    embeds = [],
    invoker,
    mention = false,
  }: {
    channel?: TextChannel | VoiceChannel | DMChannel;
    author?: typeof speaker.user;
    content?: string;
    reference?: Message;
    media?: { id: string; filename: string; content_type: string; url: string }[];
    embeds?: APIEmbed[];
    invoker?: typeof speaker.user;
    mention?: boolean;
  } = {}) {
    const message: Message = Reflect.construct(Message, [
      client,
      {
        id: String(nextId++),
        channel_id: channel.id,
        guild_id: "guild" in channel ? room.guild.id : undefined,
        type: invoker ? MessageType.ChatInputCommand : reference ? MessageType.Reply : MessageType.Default,
        interaction_metadata: invoker && {
          id: String(nextId++),
          type: InteractionType.ModalSubmit,
          user: invoker.toJSON(),
          authorizing_integration_owners: { "0": room.guild.id },
        },
        content,
        author: invoker ? { id: client.user?.id, username: "Mirri", bot: true } : author.toJSON(),
        attachments: media.map((entry) => ({ ...entry, proxy_url: entry.url, size: 1024 })),
        embeds,
        components: [],
        mentions: mention ? [{ id: client.user?.id, username: "Mirri", bot: true }] : [],
        mention_roles: [],
        mention_everyone: false,
        ...(reference && { message_reference: { message_id: reference.id, channel_id: reference.channelId } }),
      },
    ]);
    if (channel.type === ChannelType.DM) {
      channel.messages.cache.set(message.id, message);
    } else if (message.inGuild()) {
      channel.messages.cache.set(message.id, message);
    }
    const react = spyOn(message, "react");
    return { message, react, run: () => chat.tomoriChat({ client, message, isFromQueue: false }) };
  }
  return {
    ...fixture,
    persona,
    alter,
    second,
    outside,
    general,
    dm,
    caption,
    hasSpeechPackets,
    deliver,
    text,
    withoutSpeech: () => {
      replyByVoice = false;
    },
    holdVoice: (until: Promise<void>) => {
      allowVoiceGeneration = until;
    },
    promptText: () =>
      stream.mock.calls
        .flatMap(([, , , , items]) =>
          items.flatMap((item) => item.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))),
        )
        .join("\n"),
  };
}

test("a text relay is offered outside voice and speaks once in the matched room", async () => {
  const f = await textInCallFixture({ deliberateTools: true });
  Object.assign(f.room.guild, { available: true });
  Object.assign(f.destination, { name: "Garden" });
  const ask = () => f.text({ author: f.outside.user, content: "Mirri, tell the person in VC they are cute." }).run();
  await ask();
  expect(f.stream.mock.calls.at(-1)?.[10]?.voiceRelay).toBeUndefined();
  await f.moveSpeaker(f.outside, null);
  await ask();
  const streamContext = f.stream.mock.calls.at(-1)?.[10];
  expect(streamContext?.deliberateToolAllowedNames).toContain("relay_to_vc");
  expect(streamContext?.voiceRelay?.channelId).toBe(f.room.id);
  const tool = new RelayToVcTool();
  const context = {
    guildId,
    userId: f.outside.id,
    provider: "google",
    tomoriState: f.persona,
    locale: "en-US",
    client: f.client,
    channel: f.general,
    streamContext,
  };
  const state = {
    server_id: String(f.persona.server_id),
    activePersonaHasElevenlabsVoice: false,
    llm: f.persona.llm,
    config: f.persona.config,
  };
  expect(getAvailableToolsForContext([tool], "google", state)).toBeEmpty();
  const declared = getAvailableToolsForContext([tool], "google", state, streamContext);
  expect(declared[0]?.description).toContain(f.room.name);
  expect(declared[0]?.description).toContain(f.room.id);
  f.deniedPermissions.add(PermissionFlagsBits.Speak);
  expect(tool.isAvailableForContext("google", context)).toBe(false);
  f.deniedPermissions.clear();
  const request = "Call Neri a cutie.";
  const send = (channel: string) => tool.execute({ channel, text: request }, context);
  expect((await send(f.destination.name)).data).toEqual({ status: "wrong_room" });
  Object.assign(f.destination, { name: f.room.name });
  expect((await send(f.room.name)).data).toEqual({ status: "wrong_room" });
  Object.assign(f.destination, { name: "Garden" });
  f.transport.mockImplementation(
    async () => new Response(new Uint8Array(createSpeechWav()), { headers: { "content-type": "audio/wav" } }),
  );
  const prior = "We were talking about a sleepy cat.";
  await f.say(f.speaker.user, prior);
  await waitForVoiceTurn(f.session);
  f.stream.mockClear();
  const answer = "Neri, Pip thinks you're cute.";
  f.stream.mockImplementationOnce(async (...args) => {
    args[10]?.spokenTurn?.textTap(answer, true);
    return { status: "completed", accumulatedText: answer };
  });
  const synthesis = spyOn(voiceSynthesis, "synthesizeVoiceMessage");
  const stats = spyOn(statRepository, "recordStat").mockImplementation(() => {});
  spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) =>
    createUserRow({ user_disc_id: id, user_id: id === f.outside.id ? 3 : 1 }),
  );
  const policy = spyOn(speechRepo, "loadSpeechRoutingPolicy").mockClear();
  const personalText = spyOn(credentials, "resolvePersonalCapabilityCredentials").mockClear();
  expect((await send("Loung")).data).toEqual({ status: "spoken" });
  const call = f.stream.mock.calls.find((args) => args[10]?.spokenTurn);
  expect(call?.[0].id).toBe(f.room.id);
  expect(call?.[10]?.spokenTurn).toMatchObject({ toolNames: [], mcpTools: false });
  const prompt = f.promptText();
  for (const field of [request, prior, f.outside.displayName, f.general.name]) expect(prompt).toContain(field);
  const listeners = prompt
    .split("\n")
    .find(
      (line) =>
        line.includes(JSON.stringify(f.speaker.displayName)) && line.includes(JSON.stringify(f.second.displayName)),
    );
  expect(listeners).toBeDefined();
  expect(policy).toHaveBeenCalledWith(f.persona.server_id, null);
  expect(personalText.mock.calls.some(([, capability]) => capability === "text")).toBe(false);
  expect(synthesis.mock.calls.map(([params]) => params.script).join(" ")).toBe(answer);
  expect(synthesis.mock.calls.every(([params]) => params.routing?.userId === null)).toBe(true);
  const synthesized = stats.mock.calls.flatMap(([entry]) => (entry.metric === "speech_synthesized" ? [entry] : []));
  expect(synthesized).toEqual(
    synthesis.mock.calls.map(() => ({
      serverId: f.persona.server_id,
      userId: 3,
      metric: "speech_synthesized",
      metricKey: "voice_call:tts-clone",
    })),
  );
  expect(f.session.history.at(-1)?.content).toBe(answer);
  expect(f.session.history.some((entry) => entry.authorType === "user" && entry.content === request)).toBe(false);
  expect((await send(f.room.id)).data).toEqual({ status: "attempted" });
  await f.moveBot(f.destination);
  expect(tool.isAvailableForContext("google", context)).toBe(false);
});

test.each([
  "private text",
  "voice channel text",
])("a relay from %s finishes inside the originating text turn", async (source) => {
  const f = await textInCallFixture();
  Object.assign(f.room.guild, { available: true });
  await f.moveSpeaker(f.outside, null);
  const channel = source === "private text" ? f.general : f.room;
  if (channel === f.general) f.persona.config.private_channel_ids = [channel.id];
  else Object.assign(channel.messages, { fetch: async () => channel.messages.cache });
  f.transport.mockImplementation(
    async () => new Response(new Uint8Array(createSpeechWav()), { headers: { "content-type": "audio/wav" } }),
  );
  const request = "Tell everyone the cookies are ready.";
  const answer = "The cookies are ready!";
  let relayed = false;
  f.stream.mockImplementation(async (...args) => {
    const streamContext = args[10];
    if (streamContext?.spokenTurn) {
      const prompt = args[4].flatMap((item) => item.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])));
      const attribution = prompt.find((line) => line.includes(f.outside.displayName) && line.includes("request"));
      expect(attribution).toBeDefined();
      if (source === "private text") expect(attribution).not.toContain(channel.name);
      expect(prompt).toContain(JSON.stringify(request));
      streamContext.spokenTurn.textTap(answer, true);
      return { status: "completed", accumulatedText: answer };
    }
    const result = await new RelayToVcTool().execute(
      { channel: f.room.id, text: request },
      {
        guildId,
        userId: f.outside.id,
        provider: "google",
        tomoriState: f.persona,
        locale: "en-US",
        client: f.client,
        channel,
        streamContext,
      },
    );
    relayed = result.success;
    return { status: "completed", accumulatedText: "Delivered." };
  });
  await f.text({ channel, author: f.outside.user, content: "Mirri, pass my request to the call." }).run();
  expect(relayed).toBe(true);
  expect(f.session.history.at(-1)?.content).toBe(answer);
});

test("a relay prepared in one room cannot play after the bot moves", async () => {
  const f = await textInCallFixture();
  Object.assign(f.room.guild, { available: true });
  await f.moveSpeaker(f.outside, null);
  await f.text({ author: f.outside.user, content: "Mirri, say hello to the call." }).run();
  const streamContext = f.stream.mock.calls.at(-1)?.[10];
  expect(streamContext?.voiceRelay?.channelId).toBe(f.room.id);
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const attemptedSpeech = spyOn(voiceSynthesis, "synthesizeVoiceMessage");
  f.stream.mockImplementationOnce(async (...args) => {
    started.resolve();
    await resume.promise;
    args[10]?.spokenTurn?.textTap("Hello from Pip!", true);
    return { status: "completed", accumulatedText: "Hello from Pip!" };
  });
  const pending = new RelayToVcTool().execute(
    { channel: f.room.id, text: "Hello!" },
    {
      guildId,
      userId: f.outside.id,
      provider: "google",
      tomoriState: f.persona,
      locale: "en-US",
      client: f.client,
      channel: f.general,
      streamContext,
    },
  );
  await started.promise;
  await f.moveBot(f.destination);
  resume.resolve();
  expect((await pending).success).toBe(false);
  expect(attemptedSpeech).not.toHaveBeenCalled();
});

test("a rebuilt voice prompt attributes an interrupted persona reply once and preserves quoted names", async () => {
  const f = await textInCallFixture();
  f.transport.mockImplementation(
    async () => new Response(new Uint8Array(createSpeechWav()), { headers: { "content-type": "audio/wav" } }),
  );
  await f.say(f.speaker.user, "Tell me a story.");
  await waitForVoiceTurn(f.session);
  const prior = f.session.history.findLast(({ authorType }) => authorType === "persona");
  if (!prior) throw new Error("Expected a spoken reply");
  const marker = "[System: the speaker interrupted here.]";
  prior.content = `Mirri: Mirri：ねこがいた。\nMirri: 「Mirri: ここだよ」\n${marker}`;
  const userLine = "Mirri: is how the note begins.";
  f.stream.mockClear();
  await f.say(f.speaker.user, userLine);
  await waitForVoiceTurn(f.session);
  const prompt = f.promptText();
  expect(prompt).toContain(`Mirri: ねこがいた。\n「Mirri: ここだよ」\n${marker}`);
  expect(prompt).not.toContain("Mirri: Mirri");
  expect(prompt).toContain(userLine);
});

test.each(["default", "minimal"] as const)("reunion lookups follow heard replies per speaker in %s", async (mode) => {
  const fixture = await textInCallFixture({ mode, transcripts: false });
  const { session, speaker, second, transport } = fixture;
  spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) =>
    createUserRow({ user_disc_id: id, user_id: id === second.id ? 2 : 1 }),
  );
  const seen = new Set<number>();
  const read = spyOn(statRepository, "getUserPersonaReunionInfo").mockImplementation(async (userId) => ({
    seenToday: seen.has(userId),
    lastPreviousDayAt: null,
  }));
  const write = spyOn(statRepository, "recordPresenceSeen").mockImplementation(async ({ userId }) => {
    seen.add(userId);
    return true;
  });
  const resolveReunion = reunionPresence.resolveReunionNote;
  spyOn(reunionPresence, "resolveReunionNote").mockImplementation((args) =>
    resolveReunion(args, { isTrackingEnabled: true, getUserPersonaReunionInfo: read, recordPresenceSeen: write }),
  );
  transport.mockImplementation(async (input) =>
    String(input).endsWith("/transcriptions")
      ? Response.json({ text: "" })
      : new Response(new Uint8Array(createSpeechWav()), { headers: { "content-type": "audio/wav" } }),
  );
  const speak = async (user: typeof speaker.user) => {
    await fixture.say(user, "Are you there?");
    await waitForVoiceTurn(session);
  };

  session.onSilence?.();
  await waitForVoiceTurn(session);
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();

  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await speak(speaker.user);
  expect(read).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
  await speak(speaker.user);
  await speak(second.user);
  await fixture.moveBot(fixture.destination);
  await fixture.moveRoom(fixture.destination);
  await speak(speaker.user);
  expect(read.mock.calls.map(([userId]) => userId)).toEqual([1, 1, 2]);
  expect(write.mock.calls.map(([{ userId }]) => userId)).toEqual([1, 2, 1]);

  await fixture.control(leave);
  const joined = await fixture.control(join, speaker, fixture.destination, { mode });
  const fresh = getVoiceSession(guildId);
  if (!fresh) throw new Error(`Expected a fresh call: ${JSON.stringify(joined)}`);
  await fixture.say(speaker.user, "Hello again.");
  await waitForVoiceTurn(fresh);
  expect(read.mock.calls.map(([userId]) => userId)).toEqual([1, 1, 2, 1]);
});

const pointedImage = {
  id: "555555555555556661",
  filename: "cat.jpg",
  content_type: "image/jpeg",
  url: "https://cdn.discordapp.com/attachments/555555555555555555/555555555555556661/cat.jpg",
};
const pointedVideo = {
  id: "555555555555556662",
  filename: "cat.mp4",
  content_type: "video/mp4",
  url: "https://cdn.discordapp.com/attachments/555555555555555555/555555555555556662/cat.mp4",
};
const pointedGif = {
  id: "555555555555556663",
  filename: "cat.gif",
  content_type: "image/gif",
  url: "https://cdn.discordapp.com/attachments/555555555555555555/555555555555556663/cat.gif",
};

test.each(["cached", "spoken", "unavailable"] as const)("persona hangup with farewell source %s", async (source) => {
  const diagnostics = source === "spoken";
  const f = await textInCallFixture({
    mode: "default",
    transcripts: false,
    deliberateTools: true,
    diagnostics,
    clipOutput:
      source === "unavailable"
        ? undefined
        : () => ({
            en: [],
            ja: [],
            farewell: { en: ["See you."], ja: [] },
            generic_wait: { en: ["Gimme a sec."], ja: [] },
          }),
  });
  if (source !== "unavailable") await waitForStt(() => f.session.clips.preparation.kept === 2);
  const cached = f.session.clips.next("farewell", "en");
  const nextClip = spyOn(f.session.clips, "next");
  const waitClip = spyOn(f.session.clips, "nextWait");
  let prepared: Buffer | undefined;
  const sent: Buffer[] = [];
  const silence = Buffer.from([0xf8, 0xff, 0xfe]);
  spyOn(f.session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    prepared = packet;
    return packet;
  });
  spyOn(f.session.connection, "dispatchAudio").mockImplementation(() => {
    if (prepared && !prepared.equals(silence) && getVoiceSession(f.session.guildId) === f.session) sent.push(prepared);
    prepared = undefined;
    return true;
  });
  const tool = new HangUpTool();
  const getTool = ToolRegistry.getTool.bind(ToolRegistry);
  spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === tool.name ? tool : getTool(name)));
  f.stream.mockImplementationOnce(async (...args) => {
    if (source === "spoken") args[10]?.spokenTurn?.textTap("Goodbye.", true);
    return { status: "function_call", data: { name: tool.name, args: {} } };
  });
  await f.text({ mention: true, content: "Mirri, please hang up." }).run();
  expect(getVoiceSession(f.session.guildId)).toBeUndefined();
  expect(waitClip).not.toHaveBeenCalled();
  if (source === "cached") {
    if (!cached?.length) throw new Error("Expected a cached farewell");
    expect(sent).toEqual(cached);
  } else if (source === "spoken") {
    expect(sent.length).toBeGreaterThan(0);
    expect(nextClip).not.toHaveBeenCalledWith("farewell", "en");
  } else expect(sent).toEqual([]);
  expect(f.deliver).not.toHaveBeenCalled();
  expect(f.stream).toHaveBeenCalledTimes(1);
  expect(f.send.mock.calls.flatMap(([payload]) => payload.files ?? [])).toHaveLength(diagnostics ? 1 : 0);
});

test("a voice channel send survives a silent text handoff without posting twice", async () => {
  const f = await textInCallFixture({ mode: "default", transcripts: false, deliberateTools: true });
  const waitClip = spyOn(f.session.clips, "nextWait");
  Object.assign(f.general, { permissionOverwrites: { cache: new Collection() } });
  const request = f.text({ mention: true, content: "Mirri, send a message to general saying hi" });
  const tool = new InteractWithChannelTool();
  const getTool = ToolRegistry.getTool.bind(ToolRegistry);
  spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === tool.name ? tool : getTool(name)));
  const send = spyOn(personaPosts, "sendPersonaPost").mockResolvedValue({
    status: "sent",
    message: request.message,
    receipt: {
      messageId: request.message.id,
      channelId: f.general.id,
      route: "bot",
      webhookId: null,
      identity: {},
      speaker: null,
    },
  });
  f.withoutSpeech();
  f.stream.mockResolvedValueOnce({
    status: "function_call",
    data: { name: tool.name, args: { mode: "send", channel: "general", message: "hi" } },
  });
  await request.run();
  expect(waitClip.mock.calls).toEqual([["channel_send", "en"]]);
  expect(
    send.mock.calls.filter(([ctx, payload]) => ctx.channel.id === f.general.id && payload.content === "hi"),
  ).toHaveLength(1);
  expect(f.stream.mock.calls.some((call) => !call[10]?.spokenTurn && call[10]?.disableCrossChannelMessage)).toBe(true);
});

test("the next voice turn can use search findings after the answer stops before playback", async () => {
  const f = await textInCallFixture({ mode: "default", transcripts: false, deliberateTools: true });
  const marker = "amber-lantern-742";
  const search = new WebSearchTool();
  const execute = spyOn(search, "execute").mockResolvedValue({
    success: true,
    data: { summary: marker },
    lookupText: marker,
  });
  const getTool = ToolRegistry.getTool.bind(ToolRegistry);
  spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === search.name ? search : getTool(name)));
  f.stream
    .mockResolvedValueOnce({ status: "function_call", data: { name: search.name, args: { query: "harbor lights" } } })
    .mockResolvedValueOnce({ status: "stopped_by_user" });
  await f.say(f.speaker.user, "Search the web for harbor lights");
  await waitForVoiceTurn(f.session);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(f.hasSpeechPackets()).toBe(false);
  f.withoutSpeech();
  for (let followup = 1; followup <= 6; followup++) {
    f.stream.mockClear();
    await f.say(f.speaker.user, `What was result number ${followup}?`);
    await waitForVoiceTurn(f.session);
    const request = f.stream.mock.calls[0];
    expect(request).toBeDefined();
    const items = request[4];
    const pinned = items.findIndex((item) => item.metadataTag === ContextItemTag.KNOWLEDGE_TOOL_RESULTS);
    if (followup <= 5) {
      expect(pinned).toBeGreaterThanOrEqual(0);
      expect(pinned).toBeLessThan(items.findIndex((item) => item.metadataTag === ContextItemTag.DIALOGUE_HISTORY));
      expect(JSON.stringify(items[pinned])).toContain(marker);
    } else {
      expect(pinned).toBe(-1);
    }
    expect(request[7] ?? []).toHaveLength(0);
  }
  expect(execute).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(f.session.history)).not.toContain(marker);
});

test.each([
  "public",
  "private",
  "late listener",
  "permission revoked",
] as const)("a channel look restarts the spoken turn with media (%s)", async (mode) => {
  const f = await textInCallFixture({
    mode: "default",
    diagnostics: true,
    deliberateTools: true,
    clipOutput: () => ({ en: [], ja: [], generic_wait: { en: ["Gimme a sec."], ja: ["ちょっと待って"] } }),
  });
  const { client, general, room, speaker, stream, session, send } = f;
  Object.assign(room.guild, { available: true, shard: { status: Status.Ready }, shardId: 0 });
  await waitForStt(() => session.clips.preparation.kept > 0);
  const waitClip = spyOn(session.clips, "nextWait");
  if (mode === "permission revoked") waitClip.mockReturnValue(undefined);
  const store = spyOn(stm, "storeShortTermMemory").mockResolvedValue(undefined);
  spyOn(stm, "incrementStmTurnCounter").mockResolvedValue(1);
  const tool = new InteractWithChannelTool();
  const getTool = ToolRegistry.getTool.bind(ToolRegistry);
  spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === tool.name ? tool : getTool(name)));
  spyOn(personaUserBlockRepository, "loadActiveBlocksForPersona").mockResolvedValue([]);
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);

  const denied = new Set<string>();
  if (mode === "private" || mode === "late listener") {
    denied.add(room.guild.id);
    for (const [id, state] of room.guild.voiceStates.cache) {
      room.guild.voiceStates.cache.set(id, { ...state, member: room.guild.members.cache.get(id) } as VoiceState);
    }
  }
  Object.assign(general, {
    permissionsFor: (member: { id: string }) => ({ has: () => !denied.has(member.id) }),
    permissionOverwrites: { cache: new Collection() },
  });
  const content = "I posted this photo and video.";
  const preview = "https://example.org/preview.png";
  const reference = "https://example.org/reference.png";
  f.text({ content, media: [pointedVideo], embeds: [{ url: preview, thumbnail: { url: preview } }] });
  f.text({
    invoker: speaker.user,
    content: "",
    media: [pointedImage],
    embeds: [{ title: "Cat portrait", thumbnail: { url: reference } }],
  });
  const spokenReply = "That's a very cozy cat.";
  stream
    .mockResolvedValueOnce({
      status: "function_call",
      data: {
        name: tool.name,
        args: mode === "public" ? { mode: "read", channel: "general" } : { channel: "general" },
      },
    })
    .mockImplementationOnce(
      async (_ch, _client, _state, _config, _items, _parts, _emoji, _functions, _interaction, _reply, overrides) => {
        if (mode === "late listener") {
          denied.add(f.outside.id);
          const state = room.guild.voiceStates.cache.get(f.outside.id);
          room.guild.voiceStates.cache.set(f.outside.id, {
            ...state,
            member: room.guild.members.cache.get(f.outside.id),
            channelId: room.id,
          } as VoiceState);
        }
        if (mode === "permission revoked") {
          expect(await overrides?.spokenTurn?.canPublishText()).toBe(true);
          overrides?.spokenTurn?.textTap("Here is what I found in the garden. ");
          await waitForStt(f.hasSpeechPackets);
          denied.add(f.second.id);
          const permissionOverwrites = createGuildTextChannel(general.id, {
            guildId,
            memberViewDenied: true,
          }).permissionOverwrites;
          client.emit(Events.Raw, {
            t: "CHANNEL_UPDATE",
            d: {
              id: general.id,
              guild_id: guildId,
              type: ChannelType.GuildText,
              permission_overwrites: [
                { id: f.second.id, type: 1, allow: "0", deny: PermissionFlagsBits.ViewChannel.toString() },
              ],
            },
            op: 0,
            s: 1,
          });
          Object.assign(general, { permissionOverwrites });
          expect(overrides?.spokenTurn?.textTap(spokenReply, true)).toBe("");
          expect(await overrides?.spokenTurn?.canPublishText()).toBe(false);
        } else {
          overrides?.spokenTurn?.textTap(spokenReply, true);
        }
        return { status: "completed", accumulatedText: spokenReply };
      },
    );

  await f.say(speaker.user, "Can you look at general?");
  await waitForVoiceTurn(session);

  expect(stream.mock.calls[0]?.[10]?.deliberateToolAllowedNames).toContain(tool.name);
  expect(waitClip).toHaveBeenCalledWith("channel_read", "en");
  expect(stream.mock.calls[0]?.[2].llm).toMatchObject({ sees_images: false, sees_videos: false });
  expect(stream.mock.calls[1]?.[2].llm).toMatchObject({ sees_images: true, sees_videos: true });
  const followUp = stream.mock.calls[1]?.[4].flatMap((item) => item.parts);
  expect(followUp).toContainEqual(expect.objectContaining({ type: "image", uri: pointedImage.url }));
  expect(followUp).toContainEqual(expect.objectContaining({ type: "image", uri: preview }));
  expect(followUp).not.toContainEqual(expect.objectContaining({ type: "image", uri: reference }));
  expect(followUp).toContainEqual(expect.objectContaining({ type: "video", uri: pointedVideo.url }));
  expect(JSON.stringify(followUp)).toContain(content);
  expect(session.history.find((entry) => entry.authorType === "persona")?.content).toBe(
    mode === "public" ? spokenReply : undefined,
  );
  expect(await stream.mock.calls[1]?.[10]?.spokenTurn?.replyHeard).toBe(mode === "public" ? spokenReply : null);
  if (mode !== "public") expect(store).not.toHaveBeenCalled();

  await session.room.diagnostics?.postReport();
  const report = send.mock.calls.flatMap(([payload]) => payload.files ?? []).at(-1);
  const markdown = (report as { attachment?: Buffer } | undefined)?.attachment?.toString();
  expect(markdown).toContain(
    localizedCopy("en-US", "commands.voice.diagnostics.channel_looks", { looks: 1, images: 2, videos: 1 }),
  );
  expect(markdown).not.toContain(content);
});

test.each([
  "general",
  "room",
] as const)("a ping in %s plays in the call and leaves its message untouched", async (channel) => {
  const fixture = await textInCallFixture({ canSendFromText: channel === "room" });
  const { stream, hasSpeechPackets, deliver, caption, text, room, send } = fixture;
  const post = spyOn(personaPosts, "sendPersonaPost");
  const source = text({
    channel: fixture[channel],
    content: "Look at this cat",
    mention: true,
    media: [pointedImage, pointedVideo],
  });
  expect(await source.run()).toBe("ignore");
  expect(stream.mock.calls.map(([target]) => target.id)).toEqual([room.id]);
  expect(hasSpeechPackets()).toBe(true);
  expect(deliver).not.toHaveBeenCalled();
  expect(source.react).not.toHaveBeenCalled();
  expect(caption).not.toHaveBeenCalled();
  expect(send.mock.calls.filter(([payload]) => Boolean(payload.content))).toHaveLength(1);
  expect(post.mock.calls.map(([target]) => target.selfReplyChain?.originUserDiscId)).toEqual([fixture.speaker.id]);
  const parts = stream.mock.calls[0]?.[4].flatMap((item) => item.parts);
  expect(parts).toContainEqual(expect.objectContaining({ type: "image", uri: pointedImage.url }));
  expect(parts).toContainEqual(expect.objectContaining({ type: "video", uri: pointedVideo.url }));
  const place = channel === "room" ? room.name : fixture.general.name;
  expect(fixture.promptText()).toContain(`#${place}`);
  expect(fixture.promptText()).toContain(fixture.speaker.displayName);
});

test.each([
  "deafened",
  "outside",
  "alter",
  "autochat",
  "dm",
] as const)("%s input follows normal text chat", async (mode) => {
  const fixture = await textInCallFixture();
  const { speaker, outside, persona, alter, text, general, dm, stream, hasSpeechPackets, deliver } = fixture;
  if (mode === "deafened") fixture.setDeaf(true);
  if (mode === "autochat") persona.config.always_reply_enabled = true;
  if (mode === "dm") {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona]);
    clearTomoriStateCache();
  }
  const channel = mode === "dm" ? dm : general;
  const source = text({
    channel,
    author: mode === "outside" ? outside.user : speaker.user,
    content: mode === "alter" ? "Bau, look at this cat" : mode === "autochat" ? "Look at the cat" : undefined,
  });
  const call = await source.run();
  expect(call).toBe("run");
  expect(deliver.mock.calls).toEqual([[channel.id]]);
  expect(hasSpeechPackets()).toBe(false);
  expect(stream.mock.calls[0]?.[2].persona_id).toBe(mode === "alter" ? alter.persona_id : persona.persona_id);
});

test.each([
  "visible",
  "full",
  "blacklisted",
  "blind-model",
] as const)("a spoken reply keeps the normal media and author limits (%s)", async (mode) => {
  const fixture = await textInCallFixture({ seesMedia: mode !== "blind-model" });
  const { text, outside, stream, room } = fixture;
  if (mode === "full") {
    spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
      id === outside.id ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
    );
  }
  if (mode === "blacklisted") {
    spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(async (_server, id) => id === outside.id);
  }
  const referenced = text({
    author: outside.user,
    content: "The cat likes the wool blanket",
    media: [pointedGif],
  }).message;
  const source = text({ reference: referenced, media: [pointedImage] });
  await source.run();
  expect(stream.mock.calls.map(([channel]) => channel.id)).toEqual([room.id]);
  const parts = stream.mock.calls[0]?.[4].flatMap((item) => item.parts) ?? [];
  const urls = parts.flatMap((part) => (part.type === "image" ? [part.uri] : []));
  const messageIdMap = stream.mock.calls[0]?.[10]?.messageIdMap;
  expect(messageIdMap?.getImages(source.message.id)).toEqual([pointedImage.url]);
  expect(messageIdMap?.getImages(referenced.id)).toEqual(
    mode === "full" || mode === "blacklisted" ? undefined : [pointedGif.url],
  );
  expect(urls.includes(pointedGif.url)).toBe(mode === "visible");
  expect(urls.includes(pointedImage.url)).toBe(mode !== "blind-model");
  expect(fixture.promptText().includes("wool blanket")).toBe(mode !== "full" && mode !== "blacklisted");
});

test.each(["quota", "no_speech"] as const)("a voice turn with %s falls back to one text response", async (reason) => {
  const fixture = await textInCallFixture({ diagnostics: true });
  const { room, text, general, stream, quota, hasSpeechPackets, deliver, caption, send } = fixture;
  if (reason === "quota") {
    quota.mockResolvedValueOnce({ allowed: false, reason: "user_quota_exceeded", reservation: null });
  } else {
    fixture.withoutSpeech();
  }
  const source = text();
  expect(await source.run()).toBe("run");
  expect(stream.mock.calls.map(([target]) => target.id)).toEqual(
    reason === "quota" ? [general.id] : [room.id, general.id],
  );
  expect(deliver.mock.calls).toEqual([[general.id]]);
  expect(hasSpeechPackets()).toBe(false);
  expect(caption).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  await fixture.control(leave);
  const file = send.mock.calls.flatMap(([payload]) => payload.files ?? [])[0];
  if (
    !file ||
    typeof file !== "object" ||
    file instanceof Attachment ||
    !("attachment" in file) ||
    !Buffer.isBuffer(file.attachment)
  ) {
    throw new Error("Expected an in-memory diagnostics report");
  }
  expect(file.attachment.toString()).toContain(
    localizedCopy("en-US", "commands.voice.diagnostics.text_handoff_fallbacks", {
      reasons: `${localizedCopy("en-US", `commands.voice.diagnostics.text_handoff_reason.${reason}`)} (1)`,
    }),
  );
});

test("a silent text-to-voice reply confirms a task the voice turn already scheduled", async () => {
  const fixture = await textInCallFixture({ mode: "default" });
  const { general, hasSpeechPackets, persona, room, stream, text } = fixture;
  persona.config.task_management_enabled = true;
  const task = new ManageTaskTool();
  const getTool = ToolRegistry.getTool.bind(ToolRegistry);
  spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === task.name ? task : getTool(name)));
  spyOn(userRepository, "loadByDiscordId").mockResolvedValue(createUserRow({ user_disc_id: fixture.speaker.id }));
  const add = spyOn(serverScheduleRepository, "addReminder").mockImplementation(async (input) =>
    reminderSchema.parse({ ...input, reminder_id: 42 }),
  );
  const args = { reminder_purpose: "Water the fern.", minutes_from_now: 20 };
  stream
    .mockResolvedValueOnce({ status: "function_call", data: { name: task.name, args } })
    .mockResolvedValueOnce({ status: "completed", accumulatedText: "" })
    .mockResolvedValueOnce({ status: "function_call", data: { name: task.name, args: { ...args, action: "create" } } });

  expect(await text({ content: "Mirri, remind me to water the fern in twenty minutes." }).run()).toBe("run");
  expect(stream.mock.calls.slice(0, 3).map(([channel]) => channel.id)).toEqual([room.id, room.id, general.id]);
  expect(stream.mock.calls[2]?.[10]?.disableTaskCreation).toBe(true);
  expect(JSON.stringify(stream.mock.calls[2]?.[4])).toContain("Water the fern.");
  expect(add).toHaveBeenCalledTimes(1);
  expect(hasSpeechPackets()).toBe(false);
});

test("replacing the waiting text message releases only that message to text chat", async () => {
  const fixture = await textInCallFixture();
  const { general, room, session, text, stream, deliver } = fixture;
  const held = Promise.withResolvers<void>();
  fixture.holdVoice(held.promise);
  const speaking = text({ content: "Mirri, look at a blue cat" }).run();
  const displaced = text({ content: "Mirri, look at a green cat" });
  const newest = text({ content: "Mirri, look at an orange cat" });
  await waitForStt(() => stream.mock.calls.length > 0);
  try {
    const waiting = displaced.run();
    await waitForStt(() => session.pendingTurn?.textSource?.message.id === displaced.message.id);
    const inVoice = newest.run();
    expect(await waiting).toBe("run");
    expect(deliver.mock.calls).toEqual([[general.id]]);
    held.resolve();
    expect(await speaking).toBe("ignore");
    expect(await inVoice).toBe("ignore");
    expect(stream.mock.calls.map(([target]) => target.id)).toEqual([room.id, general.id, room.id]);
  } finally {
    held.resolve();
  }
});

test.each([
  "public",
  "manual",
  "member overwrite",
] as const)("text prompts describe the current call with privacy=%s", async (privacy) => {
  const fixture = await textInCallFixture({ privateRoom: privacy === "manual" });
  const { outside, text, speaker, second, room } = fixture;
  if (privacy === "member overwrite") {
    const permissionOverwrites = createGuildTextChannel(room.id, {
      guildId,
      memberViewDenied: true,
    }).permissionOverwrites;
    Object.assign(room, { permissionOverwrites });
  }
  await text({ author: outside.user }).run();
  const serverInfo = fixture
    .promptText()
    .split("\n")
    .find((line) => line.includes("is currently in the Discord server"));
  expect(serverInfo).toContain("in a voice call");
  for (const detail of [`#${room.name}`, speaker.displayName, second.displayName]) {
    expect(serverInfo?.includes(detail)).toBe(privacy === "public");
  }
});

test.each([
  "visible",
  "restricted",
  "unavailable",
  "minimal",
] as const)("a reply in text gives the voice persona its source conversation (%s)", async (mode) => {
  const f = await textInCallFixture({ transcripts: false, mode: mode === "minimal" ? "minimal" : "default" });
  const { general, room, text, second, outside } = f;
  Object.assign(room.guild, { available: true, shard: { status: Status.Ready }, shardId: 0 });
  const categoryId = "555555555555556669";
  Object.assign(general, { parentId: categoryId });
  Object.assign(room.guild.channels, {
    resolve: (id: string) =>
      id === categoryId ? { id, name: "Workshop", type: ChannelType.GuildCategory } : room.guild.channels.cache.get(id),
  });
  const fetch = spyOn(general.messages, "fetch");
  if (mode === "restricted") {
    Object.assign(general, {
      permissionOverwrites: {
        cache: new Collection([
          [
            second.id,
            { type: OverwriteType.Member, deny: new PermissionsBitField(PermissionFlagsBits.ReadMessageHistory) },
          ],
        ]),
      },
      permissionsFor: (member: GuildMember) => ({
        has: (flag: bigint) => member.id !== second.id || flag !== PermissionFlagsBits.ReadMessageHistory,
      }),
    });
  }
  if (mode === "unavailable") fetch.mockRejectedValue(new Error("Channel history unavailable"));
  spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
    id === outside.id ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
  );
  const first = text({ author: second.user, content: "The test phrase was amber lantern." }).message;
  const next = text({ content: "Then we tried a whisper." }).message;
  const hidden = text({ author: outside.user, content: "Hidden calibration notes." }).message;
  const botId = f.client.user?.id;
  if (!botId) throw new Error("Expected the bot identity");
  const bot = await f.addSpeaker(botId, "Mirri", { bot: true });
  for (const [id, state] of room.guild.voiceStates.cache) {
    room.guild.voiceStates.cache.set(id, { ...state, member: room.guild.members.cache.get(id) } as VoiceState);
  }
  const target = text({ author: bot.user, content: "Did the whisper work?" }).message;
  const reply = text({ reference: target, content: "Yes, the delivery was fine.", mention: true });
  const later = text({ content: "Something typed after the reply." }).message;
  expect(await reply.run()).toBe("ignore");
  expect(f.hasSpeechPackets()).toBe(true);
  const prompt = f.promptText();
  expect(prompt).toContain("#general");
  expect(prompt).toContain(`#${room.name}`);
  if (mode === "visible") {
    expect(prompt).toContain("Workshop");
    expect(prompt).toContain(first.content);
    expect(prompt.indexOf(next.content)).toBeGreaterThan(prompt.indexOf(first.content));
    expect(prompt.indexOf(target.content)).toBeGreaterThan(prompt.indexOf(next.content));
    expect(prompt.split(target.content)).toHaveLength(2);
    expect(JSON.stringify(f.session.history)).not.toContain(first.content);
  } else {
    expect(prompt).not.toContain(first.content);
    expect(prompt).not.toContain(next.content);
    if (mode === "restricted" || mode === "minimal") expect(fetch).not.toHaveBeenCalled();
  }
  expect(prompt).toContain(target.content);
  expect(prompt).not.toContain(hidden.content);
  expect(prompt).not.toContain(later.content);
  expect(prompt).toContain(reply.message.content);
});

test("a text reply to the main persona plays with transcripts off", async () => {
  const fixture = await textInCallFixture({ transcripts: false });
  const botId = fixture.client.user?.id;
  if (!botId) throw new Error("Expected the bot identity");
  const bot = await fixture.addSpeaker(botId, "Mirri", { bot: true });
  const referenced = fixture.text({ author: bot.user, content: "Did you meet the cat?" }).message;
  const source = fixture.text({ reference: referenced, content: "Yes, I did.", mention: true });
  expect(await source.run()).toBe("ignore");
  expect(fixture.hasSpeechPackets()).toBe(true);
  expect(fixture.caption).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
});

test("a jailed text match leaves the only reply slot for the call persona", async () => {
  const fixture = await textInCallFixture({ asAlter: true });
  const { persona, alter, room, text, stream } = fixture;
  persona.config.match_limit = 1;
  persona.jailed_until = new Date(Date.now() + 60_000);
  expect(await text({ content: "Mirri and Bau, look at the cat." }).run()).toBe("ignore");
  expect(stream.mock.calls.map(([channel, , state]) => [channel.id, state.persona_id])).toEqual([
    [room.id, alter.persona_id],
  ]);
});

test.each(["Main", "Alter"])("a message to both personas gets only the call persona aloud (%s)", async (selected) => {
  const asAlter = selected === "Alter";
  const fixture = await textInCallFixture({ asAlter });
  const { general, room, text, stream, persona, alter, deliver } = fixture;
  expect(await text({ content: "Mirri and Bau, look at the cat." }).run()).toBe("run");
  expect(stream.mock.calls.map(([channel, , state]) => [channel.id, state.persona_id])).toEqual([
    [room.id, asAlter ? alter.persona_id : persona.persona_id],
    [general.id, asAlter ? persona.persona_id : alter.persona_id],
  ]);
  expect(deliver.mock.calls).toEqual([[general.id]]);
});

test.each([
  "default",
  "minimal",
] as const)("an Alter answers its own trigger aloud and leaves direct bot mentions in text (%s)", async (mode) => {
  const f = await textInCallFixture({ asAlter: true, mode, transcripts: false });
  expect(await f.text({ content: "Bau, did you see it?" }).run()).toBe("ignore");
  expect(f.hasSpeechPackets()).toBe(true);
  expect(f.session.history.at(-1)).toMatchObject({
    authorPersonaId: f.alter.persona_id,
    authorPersonaLineageId: f.alter.persona_lineage_id,
    authorName: f.alter.persona_nickname,
  });
  expect(f.transport.mock.calls.some(([, init]) => String(init?.body).includes("A crisp voice"))).toBe(true);
  expect(await f.text({ content: "What do you think?", mention: true }).run()).toBe("run");
  expect(f.stream.mock.calls.map(([channel, , state]) => [channel.id, state.persona_id])).toEqual([
    [f.room.id, f.alter.persona_id],
    [f.general.id, f.persona.persona_id],
  ]);
});

test("only the active Alter sees the call and can relay a message from outside", async () => {
  const f = await textInCallFixture({ asAlter: true });
  await f.moveSpeaker(f.outside, null);
  for (const persona of [f.persona, f.alter]) {
    f.stream.mockClear();
    await f
      .text({ author: f.outside.user, content: `${persona.persona_nickname}, tell the people in VC hello.` })
      .run();
    expect(f.stream.mock.calls[0]?.[2].persona_id).toBe(persona.persona_id);
    const serverInfo = f
      .promptText()
      .split("\n")
      .find((line) => line.includes("is currently in the Discord server"));
    expect(serverInfo?.includes(`#${f.room.name}`)).toBe(persona === f.alter);
    expect(f.stream.mock.calls[0]?.[10]?.voiceRelay?.channelId).toBe(persona === f.alter ? f.room.id : undefined);
  }
});

test("Live resolves a Google payer under the personal and server billing settings", async () => {
  await voiceJoinFixture();
  const server = savedProviderConfigSchema.parse(
    (await credentials.resolveCapabilityCredentials(1, "text")).savedConfig,
  );
  const user = userSavedProviderConfigSchema.parse({ ...server, user_id: 1, enabled_capabilities: ["text"] });
  const personal = spyOn(llmProviderRepo, "loadUserSavedProviderConfig").mockResolvedValue(user);
  const shared = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(server);
  const policy = spyOn(speechRepo, "loadSpeechRoutingPolicy").mockResolvedValue({
    serverAllowed: false,
    fallbackEnabled: false,
  });
  const decrypt = spyOn(crypto, "decryptApiKey").mockResolvedValue("fixture");
  expect(await geminiLive.hasLiveCredential(1, 1)).toBe(true);
  expect(decrypt).not.toHaveBeenCalled();
  expect((await geminiLive.resolveLiveCredential(1, 1))?.source).toBe("personal");
  personal.mockResolvedValue({ ...user, enabled_capabilities: [] });
  expect(await geminiLive.hasLiveCredential(1, 1)).toBe(false);
  expect(await geminiLive.resolveLiveCredential(1, 1)).toBeNull();
  policy.mockResolvedValue({ serverAllowed: true, fallbackEnabled: false });
  expect(await geminiLive.hasLiveCredential(1, 1)).toBe(false);
  expect(await geminiLive.resolveLiveCredential(1, 1)).toBeNull();
  expect(shared).not.toHaveBeenCalled();
  policy.mockResolvedValue({ serverAllowed: true, fallbackEnabled: true });
  expect(await geminiLive.hasLiveCredential(1, 1)).toBe(true);
  expect((await geminiLive.resolveLiveCredential(1, 1))?.source).toBe("server");
  expect(shared).toHaveBeenCalledWith(1, "google");
  shared.mockResolvedValue(null);
  expect(await geminiLive.hasLiveCredential(1, 1)).toBe(false);
});

test("Live declines a server-funded join before opening either connection when quota is exhausted", async () => {
  const fixture = await voiceJoinFixture({ mode: "live", withRoutes: false });
  spyOn(geminiLive, "resolveLiveCredential").mockResolvedValue({
    apiKey: "fixture",
    ciphertext: Buffer.from("fixture"),
    source: "server",
    serverId: fixture.persona.server_id,
    userId: 1,
  });
  fixture.quota.mockResolvedValue({ allowed: false, reason: "serverwide_quota_exceeded", reservation: null });
  await fixture.run();
  expect(fixture.sockets).toHaveLength(0);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(fixture.quota).toHaveBeenCalledWith(fixture.persona.server_id, fixture.speaker.id);
});

function stubLiveConversation(serverId: number, source: "personal" | "server" = "personal") {
  spyOn(geminiLive, "resolveLiveCredential").mockResolvedValue({
    apiKey: "fixture",
    ciphertext: Buffer.from("fixture"),
    source,
    serverId,
    userId: 1,
  });
  const socket = { closed: false, close: mock(), send: mock(() => true), text: mock() };
  spyOn(geminiLive, "openGeminiLive").mockResolvedValue(socket);
  return socket;
}

test.each([
  ["typed", "initial", "personal"],
  ["microphone", "initial", "personal"],
  ["typed", "admission", "personal"],
  ["microphone", "final", "personal"],
  ["microphone", "final", "server"],
] as const)("Live skips %s input when the %s roster lookup fails (%s key)", async (input, lookup, source) => {
  const f = await voiceJoinFixture({ mode: "live", withRoutes: false });
  const socket = stubLiveConversation(f.persona.server_id, source);
  const user = spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  await f.run();
  const session = getVoiceSession(guildId);
  if (!session?.live) throw new Error("Live session missing");
  const failLookup = () => {
    invalidateTomoriStateCache(guildId);
    spyOn(personaRepository, "loadAllForServer").mockRejectedValueOnce(new DatabaseUnavailableError("Unavailable"));
  };
  if (lookup === "initial") failLookup();
  else if (lookup === "admission") {
    user.mockImplementationOnce(async () => {
      failLookup();
      return createUserRow();
    });
  } else {
    spyOn(access, "enforceGlobalRateLimit").mockImplementationOnce(async () => {
      failLookup();
      return true;
    });
  }
  const reservation = { quotaDate: "2026-01-01", userCounted: true, serverwidePeriodStart: null };
  const release = spyOn(textQuota, "releaseTextQuota").mockResolvedValue(undefined);
  if (source === "server") f.quota.mockResolvedValueOnce({ allowed: true, reservation });
  if (input === "typed") await f.say(f.speaker.user, "Can you hear me?");
  else {
    const speech = await encodeVoicePcmToOpusFrames(
      Int16Array.from({ length: 960 * 12 }, (_, i) => 8000 * Math.sin(i / 40)),
    );
    emitMicrophonePackets(session, f.speaker.id, speech);
    await waitForStt(() => !!getRecordedDbError(guildId));
  }
  expect(socket.send).not.toHaveBeenCalled();
  expect(socket.text).not.toHaveBeenCalled();
  if (source === "server") expect(release).toHaveBeenCalledWith(f.persona.server_id, f.speaker.id, reservation);
  expect(getVoiceSession(guildId)).toBe(session);
  await f.say(f.speaker.user, "And now?");
  expect(socket.text).toHaveBeenCalledWith("And now?");
});

test("Live executes admitted tools as the selected Alter and correlates results and cancellations", async () => {
  const f = await voiceJoinFixture({
    mode: "live",
    withRoutes: false,
    persona: createPersona({
      persona_id: 2,
      persona_lineage_id: 200,
      is_alter: true,
      persona_nickname: "Neri",
      config: { web_search_enabled: true, task_management_enabled: true, cross_channel_messaging_enabled: true },
    }),
  });
  const search = new WebSearchTool();
  spyOn(searchCapabilities, "resolveWebSearchToolCapabilities").mockResolvedValue({
    categories: ["text"],
    engineLabel: "OpenRouter Search",
  });
  const tools = [search, new HangUpTool(), new ManageTaskTool(), new InteractWithChannelTool(), new FetchUrlTool()];
  spyOn(ToolRegistry, "getTool").mockImplementation((name) => tools.find((tool) => tool.name === name));
  spyOn(geminiLive, "resolveLiveCredential").mockResolvedValue({
    apiKey: "fixture",
    ciphertext: Buffer.from("fixture"),
    source: "personal",
    serverId: f.persona.server_id,
    userId: 1,
  });
  spyOn(credentialActivity, "loadCredentialActivityReferences").mockResolvedValue([]);
  spyOn(credentialActivity, "recordCredentialRequestAttempt").mockResolvedValue(undefined);
  const user = createUserRow({ user_disc_id: f.speaker.id });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(user);
  spyOn(userRepository, "loadByDiscordId").mockResolvedValue(user);
  const add = spyOn(serverScheduleRepository, "addReminder").mockImplementation(async (input) =>
    reminderSchema.parse({ ...input, reminder_id: 42 }),
  );
  spyOn(taskNotices, "sendTaskEmbedWithExpand").mockResolvedValue(undefined);
  const responses: { id: string; response: { text?: string; error?: unknown } }[] = [];
  const stats = spyOn(statRepository, "recordStat").mockImplementation(() => {});
  const spoken = () =>
    stats.mock.calls.flatMap(([entry]) =>
      entry.metric === "voice_turn" || entry.metric === "model_used" ? [entry.metric] : [],
    );
  let microphoneCommitted = false;
  let declarations: { name: string; parameters?: { properties: object } }[] = [];
  let receive!: (message: object) => void;
  class Socket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    onopen?: () => void;
    onmessage?: (event: MessageEvent) => void;
    constructor() {
      receive = (message) => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) }));
      queueMicrotask(() => this.onopen?.());
    }
    send(raw: string) {
      const message = JSON.parse(raw);
      if (message.setup) {
        declarations = message.setup.tools[0].functionDeclarations;
        queueMicrotask(() => receive({ setupComplete: {} }));
      }
      if (message.realtimeInput?.activityEnd) microphoneCommitted = true;
      if (message.toolResponse) responses.push(...message.toolResponse.functionResponses);
    }
    close() {
      this.readyState = 3;
    }
  }
  Object.defineProperty(globalThis, "WebSocket", { value: Socket });
  await f.run();
  expect(declarations.map((tool) => tool.name).sort()).toEqual(tools.map((tool) => tool.name).sort());
  expect(declarations.find((tool) => tool.name === "manage_task")?.parameters?.properties).not.toHaveProperty(
    "target_user",
  );
  const request = (id: string, name: string, args = {}) =>
    receive({ toolCall: { functionCalls: [{ id, name, args }] } });
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  request("early", "hang_up");
  await waitForStt(() => responses.some((response) => response.id === "early" && !!response.response.error));
  await f.say(f.speaker.user, "Remind me to water the fern in twenty minutes");
  request("invalid", "manage_task", { minutes_from_now: 20, target_user: "Bau" });
  await waitForStt(() => responses.some((response) => response.id === "invalid" && !!response.response.error));
  expect(add).not.toHaveBeenCalled();
  request("reminder", "manage_task", { reminder_purpose: "Water the fern", minutes_from_now: 20 });
  await waitForStt(() => responses.some((response) => response.id === "reminder" && !!response.response.text));
  expect(add.mock.calls[0]?.[0]).toMatchObject({
    channel_disc_id: f.room.id,
    user_discord_id: f.speaker.id,
    persona_id: f.persona.persona_id,
  });
  request("unknown", "manage_message", { action: "delete" });
  await waitForStt(() => responses.some((response) => response.id === "unknown" && !!response.response.error));
  const privateQuery = "private-search-input";
  spyOn(ToolRegistry, "executeTool").mockRejectedValueOnce(new Error(privateQuery));
  request("exception", "web_search", { query: privateQuery });
  await waitForStt(() => responses.some((response) => response.id === "exception" && !!response.response.error));
  expect(warnings.mock.calls.map(([, , context]) => context?.metadata)).toContainEqual({
    tool: "web_search",
    reason: "exception",
  });
  expect(JSON.stringify([warnings.mock.calls, responses])).not.toContain(privateQuery);
  const started = Promise.withResolvers<AbortSignal>();
  const searching = spyOn(search, "execute")
    .mockImplementationOnce(async (_args, context) => {
      const signal = context.abortSignal;
      if (!signal) throw new Error("Missing call signal");
      started.resolve(signal);
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      return { success: true, data: { summary: "obsolete" } };
    })
    .mockImplementationOnce(async () => {
      const data = Buffer.alloc(9600).toString("base64");
      receive({
        serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data } }] } },
      });
      receive({ usageMetadata: { promptTokenCount: 5 } });
      receive({ serverContent: { generationComplete: true } });
      receive({ serverContent: { turnComplete: true }, usageMetadata: { promptTokenCount: 10 } });
      return { success: true, data: { summary: "amber" } };
    });
  request("cancelled", "web_search", { query: "fern" });
  const signal = await started.promise;
  receive({ toolCallCancellation: { ids: ["cancelled"] } });
  expect(signal.aborted).toBe(true);
  receive({ serverContent: { turnComplete: true } });
  request("after_cancel", "hang_up");
  await waitForStt(() => responses.some((response) => response.id === "after_cancel" && !!response.response.error));
  const session = getVoiceSession(guildId);
  if (!session) throw new Error("Live session missing");
  const speech = await encodeVoicePcmToOpusFrames(
    Int16Array.from({ length: 960 * 12 }, (_, i) => 8000 * Math.sin(i / 40)),
  );
  emitMicrophonePackets(session, f.speaker.id, speech);
  await waitForStt(() => microphoneCommitted);
  request("lookup", "web_search", { query: "lantern" });
  await waitForStt(() => responses.some((response) => response.id === "lookup" && response.response.text === "amber"));
  expect(responses.some((response) => response.id === "cancelled")).toBe(false);
  await waitForStt(
    () => session.player.state.status === AudioPlayerStatus.Playing && session.player.state.playbackDuration >= 60,
  );
  receive({
    serverContent: { turnComplete: true, interactionStatus: "IN_PROGRESS" },
    usageMetadata: { promptTokenCount: 20 },
  });
  expect(spoken()).toEqual([]);
  receive({ serverContent: { turnComplete: true } });
  expect(spoken()).toEqual(["voice_turn", "model_used"]);
  request("late", "hang_up");
  await waitForStt(() => responses.some((response) => response.id === "late" && !!response.response.error));
  await f.say(f.speaker.user, "Search for a fern");
  f.persona.config.web_search_enabled = false;
  request("disabled", "web_search", { query: "fern" });
  await waitForStt(() => responses.some((response) => response.id === "disabled" && !!response.response.error));
  expect(searching).toHaveBeenCalledTimes(2);
  user.personal_deliberate_tool_mode = "on";
  request("unmatched", "hang_up");
  await waitForStt(() => responses.some((response) => response.id === "unmatched" && !!response.response.error));
  microphoneCommitted = false;
  emitMicrophonePackets(session, f.speaker.id, speech);
  await waitForStt(() => microphoneCommitted);
  request("untranscribed", "hang_up");
  await waitForStt(() => responses.some((response) => response.id === "untranscribed" && !!response.response.error));
  receive({ serverContent: { inputTranscription: { text: "Please" } } });
  receive({ serverContent: { inputTranscription: { text: " hang up" } } });
  receive({ usageMetadata: { promptTokenCount: 30 } });
  request("end", "hang_up");
  await waitForStt(() => getVoiceSession(guildId) === undefined);
  expect(spoken()).toEqual(["voice_turn", "model_used"]);
  expect(stats.mock.calls.flatMap(([entry]) => (entry.metric === "tokens_in" ? [entry.delta] : []))).toEqual([
    10, 20, 30,
  ]);
});

test.each([
  "server",
  "personal",
] as const)("Live captions heard turns in order and keeps call memories only when the text route matches a %s payer", async (source) => {
  const f = await voiceJoinFixture({ mode: "live", transcripts: true, structuredMemoryModel: true });
  const stats = spyOn(statRepository, "recordStat").mockImplementation(() => {});
  spyOn(geminiLive, "resolveLiveCredential").mockResolvedValue({
    apiKey: "fixture",
    ciphertext: Buffer.from("fixture"),
    source,
    serverId: f.persona.server_id,
    userId: 1,
  });
  spyOn(cooldownRepository, "setMessageTriggerCooldownWithWhitelist").mockResolvedValue(undefined);
  spyOn(credentialActivity, "loadCredentialActivityReferences").mockResolvedValue([]);
  spyOn(credentialActivity, "recordCredentialRequestAttempt").mockResolvedValue(undefined);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: f.speaker.id }));
  const posts: string[] = [];
  const chainOwners: (string | null | undefined)[] = [];
  spyOn(webhooks, "sendUserTranscriptViaWebhook").mockImplementation(async (_room, name, _avatar, text) => {
    posts.push(`${name}: ${text}`);
    return null;
  });
  spyOn(personaPosts, "sendPersonaPost").mockImplementation(async (context, payload) => {
    posts.push(`${context.persona.persona_nickname}: ${payload.content}`);
    chainOwners.push(context.selfReplyChain?.originUserDiscId);
    return {
      status: "sent",
      message: {} as Message,
      receipt: { messageId: "1", channelId: f.room.id, route: "bot", webhookId: null, identity: {}, speaker: null },
    };
  });
  const extraction = spyOn(voiceMemories, "extractVoiceCallMemories").mockResolvedValue(undefined);
  let setup: object | undefined;
  const inputs: string[] = [];
  let receive!: (message: object) => void;
  class Socket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    onopen?: () => void;
    onmessage?: (event: MessageEvent) => void;
    constructor() {
      receive = (message) => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) }));
      queueMicrotask(() => this.onopen?.());
    }
    send(raw: string) {
      const message = JSON.parse(raw);
      if (message.setup) {
        setup = message.setup;
        queueMicrotask(() => receive({ setupComplete: {} }));
      }
      if (message.realtimeInput?.activityStart) inputs.push("start");
      if (message.realtimeInput?.activityEnd) inputs.push("end");
    }
    close() {
      this.readyState = 3;
    }
  }
  Object.defineProperty(globalThis, "WebSocket", { value: Socket });
  await f.run();
  expect(noticeText(f.calls.at(-1)?.args[0] as MessageCreateOptions)).toContain(transcriptsNotice(true));
  expect(setup).toMatchObject({
    inputAudioTranscription: { customVocabulary: [f.persona.persona_nickname] },
    outputAudioTranscription: {},
  });
  const session = getVoiceSession(guildId);
  if (!session) throw new Error("Live session missing");
  const speech = await encodeVoicePcmToOpusFrames(
    Int16Array.from({ length: 960 * 12 }, (_, i) => 8000 * Math.sin(i / 40)),
  );
  const reply = (text: string, frames: number, done: boolean) => {
    receive({ serverContent: { outputTranscription: { text } } });
    const data = Buffer.alloc(frames * 960).toString("base64");
    receive({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data } }] },
        ...(done && { generationComplete: true, turnComplete: true }),
      },
    });
  };
  emitMicrophonePackets(session, f.speaker.id, speech);
  await waitForStt(() => inputs.includes("end"));
  receive({ serverContent: { inputTranscription: { text: "I race dinghies" } } });
  receive({ serverContent: { inputTranscription: { text: " every summer." } } });
  reply("Then let's talk about wind.", 10, true);
  await waitForStt(() => posts.length === 2);
  expect(stats.mock.calls.filter(([entry]) => entry.metric === "voice_turn")).toHaveLength(1);
  await f.say(f.speaker.user, "Count to ten");
  const counting = "One two three four five six seven eight nine ten.";
  reply(counting, 100, false);
  await waitForStt(
    () => session.player.state.status === AudioPlayerStatus.Playing && session.player.state.playbackDuration >= 400,
  );
  emitMicrophonePackets(session, f.speaker.id, speech);
  await waitForStt(() => inputs.filter((input) => input === "start").length === 2);
  receive({ serverContent: { interrupted: true } });
  receive({ serverContent: { turnComplete: true } });
  receive({ serverContent: { inputTranscription: { text: "Wait." } } });
  await waitForStt(() => posts.length === 4);
  const heard = posts[3].slice(`${f.persona.persona_nickname}: `.length);
  expect(heard).not.toBe("");
  expect(heard).not.toBe(counting);
  expect(counting.startsWith(heard)).toBe(true);
  expect(posts).toEqual([
    `${f.speaker.displayName}: I race dinghies every summer.`,
    `${f.persona.persona_nickname}: Then let's talk about wind.`,
    `${f.speaker.displayName}: Count to ten`,
    `${f.persona.persona_nickname}: ${heard}`,
  ]);
  expect(chainOwners).toEqual([f.speaker.id, f.speaker.id]);
  await f.control(leave);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(posts).toHaveLength(4);
  expect(stats.mock.calls.filter(([entry]) => entry.metric === "voice_turn")).toHaveLength(1);
  const lines = extraction.mock.calls.flatMap(([, , transcript]) =>
    transcript.map(({ kind, content }) => [kind, content]),
  );
  expect(lines).toEqual(
    source === "server"
      ? [
          ["user", "I race dinghies every summer."],
          ["persona", "Then let's talk about wind."],
          ["persona", heard],
          ["user", "Wait."],
        ]
      : [],
  );
});

test("Live diagnostics require room attachment permission before contacting Google", async () => {
  const fixture = await voiceJoinFixture({ mode: "live", diagnostics: true, withRoutes: false });
  fixture.deniedPermissions.add(PermissionFlagsBits.AttachFiles);
  const credential = spyOn(geminiLive, "resolveLiveCredential");
  await fixture.run();
  expect(JSON.stringify(fixture.calls)).toContain(
    localizedCopy("en-US", "commands.voice.join.bot_diagnostics_permissions"),
  );
  expect(credential).not.toHaveBeenCalled();
  expect(fixture.sockets).toHaveLength(0);
});

test.each([
  { mode: "default", peer: { id: "444444444444444444", bot: false }, issue: "invalid_peer" },
  { mode: "minimal", peer: { id: "444444444444444449", bot: true }, issue: "invalid_peer" },
  { mode: "live", peer: { id: "444444444444444445", bot: true }, issue: "live_turn_options" },
  { mode: "live", nudges: true, issue: "live_nudges" },
] as const)("declines unsupported voice join options before warm-up (%o)", async (options) => {
  const fixture = await voiceJoinFixture(options);
  await fixture.run();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", `commands.voice.join.${options.issue}`));
  expect(fixture.transport).not.toHaveBeenCalled();
});

test("Live declines stay before contacting Google", async () => {
  const fixture = await voiceJoinFixture({ mode: "live", stay: true, withRoutes: false });
  const credential = spyOn(geminiLive, "resolveLiveCredential");
  await fixture.run();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.live_stay"));
  expect(credential).not.toHaveBeenCalled();
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test.each([
  "the caller uses leave",
  "the caller uses leave with a server key",
  "access is revoked after a cooldown",
  "the caller refreshes and then leaves",
  "another speaker joins",
  "the shard disconnects",
  "privacy changes",
  "the payer changes",
  "Gemini reports quota exhaustion",
  "Gemini reports quota exhaustion and the caller has DMs closed",
  "the private confirmation fails",
] as const)("Live streams admitted turns and closes when %s", async (reason) => {
  const diagnostics = reason === "the caller uses leave" || reason === "the shard disconnects";
  const cooldownCase = reason === "access is revoked after a cooldown";
  const serverFunded = reason === "the caller uses leave with a server key" || cooldownCase;
  const providerFailure = reason.startsWith("Gemini");
  const dmsClosed = reason === "Gemini reports quota exhaustion and the caller has DMs closed";
  const refreshes = reason === "the caller refreshes and then leaves";
  const fixture = await voiceJoinFixture({
    mode: "live",
    withRoutes: false,
    diagnostics,
    persona: refreshes ? createPersona({ persona_id: 2, is_alter: true, persona_nickname: "Neri" }) : undefined,
  });
  if (cooldownCase) fixture.persona.config.cooldown_type = CooldownType.PER_USER;
  const soloReply = "Aye, steady as she goes.";
  const sharedMemory = "The crew sails every Friday.";
  if (refreshes) {
    fixture.persona.server_memories = [sharedMemory];
    spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockResolvedValue([
      serverMemorySchema.parse({
        server_id: fixture.persona.server_id,
        persona_lineage_id: fixture.persona.persona_lineage_id,
        content: sharedMemory,
        user_id: 1,
      }),
    ]);
    spyOn(personalMemoryRepository, "loadForUserLineage").mockResolvedValue([
      personalMemorySchema.parse({
        user_id: 1,
        persona_lineage_id: fixture.persona.persona_lineage_id,
        content: "{user} keeps bees.",
      }),
    ]);
    fixture.persona.preset_lineage_id = 1770;
    fixture.persona.preset_language = "zh-TW";
    fixture.persona.gemini_live_voice_name = "aoede";
    fixture.persona.naming_config.addressTerms.neutral = "mate";
    fixture.persona.sample_dialogues_in = [
      "Ready, {{char}}?",
      "Too long ".repeat(500),
      UNPAIRED_SAMPLE_DIALOGUE_SENTINEL,
    ];
    fixture.persona.sample_dialogues_out = [
      "Aye, {user_term}. Welcome aboard, {user}!",
      "Overboard ".repeat(400),
      soloReply,
    ];
  }
  const dmSend = mock(async (_payload: MessageCreateOptions) => {
    if (dmsClosed)
      throw Object.assign(new Error("DMs closed"), { code: RESTJSONErrorCodes.CannotSendMessagesToThisUser });
    return { delete: mock(async () => {}) };
  });
  spyOn(fixture.speaker.user, "createDM").mockResolvedValue({
    id: "777777777777777777",
    client: fixture.client,
    send: dmSend,
  } as unknown as DMChannel);
  const key: geminiLive.GeminiLiveCredential = {
    apiKey: "fixture-google",
    ciphertext: Buffer.from("fixture"),
    source: serverFunded ? "server" : "personal",
    serverId: fixture.persona.server_id,
    userId: 1,
  };
  const payer = spyOn(geminiLive, "resolveLiveCredential").mockResolvedValue(key);
  const stats = spyOn(statRepository, "recordStat").mockImplementation(() => {});
  if (serverFunded) spyOn(cooldownRepository, "setMessageTriggerCooldownWithWhitelist").mockResolvedValue(undefined);
  spyOn(credentialActivity, "loadCredentialActivityReferences").mockResolvedValue([]);
  spyOn(credentialActivity, "recordCredentialRequestAttempt").mockResolvedValue(undefined);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const captions = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const received: {
    setup?: { model: string; systemInstruction: { parts: { text: string }[] } };
    realtimeInput?: { audio?: { data: string; mimeType: string }; activityEnd?: object };
    clientContent?: object;
  }[] = [];
  let closed = false;
  let audioReplies = 0;
  let typedInputs = 0;
  let typedRepliesDelivered = 0;
  let microphoneReplyCompleted = false;
  const provider = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request, server) {
      if (!server.upgrade(request)) return new Response(null, { status: 400 });
    },
    websocket: {
      open(socket) {
        socket.subscribe("live-quota");
      },
      message(socket, raw) {
        const message = JSON.parse(raw.toString()) as (typeof received)[number];
        received.push(message);
        if (message.setup) socket.send(JSON.stringify({ setupComplete: {} }));
        if (audioReplies === 1 && message.realtimeInput && "activityStart" in message.realtimeInput)
          socket.send(JSON.stringify({ serverContent: { interrupted: true, turnComplete: true } }));
        if (message.clientContent && ++typedInputs !== 2) {
          socket.send(JSON.stringify({ goAway: { timeLeft: "12.5s" } }));
          socket.send(JSON.stringify({ usageMetadata: { totalTokenCount: 0 } }));
          socket.send(
            JSON.stringify({ serverContent: { waitingForInput: true, turnComplete: true, interactionStatus: "IDLE" } }),
          );
        }
        if (message.realtimeInput?.activityEnd) {
          audioReplies++;
          socket.send(
            JSON.stringify({
              usageMetadata: {
                promptTokenCount: 50,
                responseTokenCount: 6,
                totalTokenCount: 56,
                thoughtsTokenCount: 0,
                promptTokensDetails: [
                  { modality: "AUDIO", tokenCount: 38 },
                  { modality: "TEXT", tokenCount: 12 },
                ],
                responseTokensDetails: [{ modality: "AUDIO", tokenCount: 6 }],
                ignoredDetail: "fixture-secret",
              },
            }),
          );
          const pcm = Buffer.alloc(24_000);
          socket.send(
            JSON.stringify({
              serverContent: {
                modelTurn: {
                  parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm.toString("base64") } }],
                },
                generationComplete: true,
                turnComplete: audioReplies === 2,
              },
            }),
          );
        }
      },
      close() {
        closed = true;
      },
    },
  });
  Object.defineProperty(globalThis, "WebSocket", {
    value: class extends NativeWebSocket {
      constructor() {
        super(`ws://127.0.0.1:${provider.port}`);
        this.addEventListener("message", (event) => {
          if (typeof event.data !== "string") return;
          const content = JSON.parse(event.data).serverContent;
          if (content?.interactionStatus === "IDLE") typedRepliesDelivered++;
          if (content?.modelTurn && content.turnComplete) microphoneReplyCompleted = true;
        });
      }
    },
  });
  try {
    const notice = Promise.withResolvers<void>();
    const editReply = fixture.interaction.editReply;
    const confirmation = spyOn(fixture.interaction, "editReply").mockImplementationOnce(async (...args) => {
      await notice.promise;
      if (reason === "the private confirmation fails") throw new Error("Could not deliver join confirmation");
      await editReply(...args);
    });
    const joining = fixture.run();
    await waitForStt(() => confirmation.mock.calls.length > 0);
    const session = getVoiceSession(guildId);
    if (!session) throw new Error("Live session missing");
    const speech = await encodeVoicePcmToOpusFrames(
      Int16Array.from({ length: 960 * 2 * 12 }, (_, i) => 8_000 * Math.sin(i / 40)),
    );
    emitMicrophonePackets(session, fixture.speaker.id, speech);
    expect(received.map((m) => m.setup?.model)).toEqual(["models/gemini-live-1"]);
    notice.resolve();
    await joining;
    expect(fixture.send).not.toHaveBeenCalled();
    if (reason === "the private confirmation fails") {
      await waitForStt(() => closed);
      expect(getVoiceSession(guildId)).toBeUndefined();
      expect(received.map((m) => m.setup?.model)).toEqual(["models/gemini-live-1"]);
      return;
    }
    const payerNotice = localizedCopy(
      "en-US",
      serverFunded ? "commands.voice.join.live_notice_server" : "commands.voice.join.live_notice_personal",
    );
    const joined = localizedCopy(
      "en-US",
      refreshes ? "commands.voice.join.alter_joined" : "commands.voice.join.success_description",
      {
        room: `<#${fixture.room.id}>`,
        persona: fixture.persona.persona_nickname,
      },
    );
    const leaveHint = localizedCopy("en-US", "commands.voice.join.leave_hint");
    const reportHint = localizedCopy("en-US", "commands.voice.diagnostics.join_notice");
    const expectedNotice = `${joined} ${leaveHint}\n\n- ${transcriptsNotice(false)}\n- ${payerNotice}${diagnostics ? `\n- ${reportHint}` : ""}`;
    expect(fixture.calls[0]).toMatchObject({ method: "deferReply", args: [{ flags: MessageFlags.Ephemeral }] });
    expect(noticeText(fixture.calls.at(-1)?.args[0] as MessageCreateOptions)).toBe(expectedNotice);
    emitMicrophonePackets(session, fixture.speaker.id, speech);
    await waitForStt(() => received.some((m) => m.realtimeInput?.activityEnd));
    expect(received.some((m) => m.realtimeInput?.audio?.mimeType === "audio/pcm;rate=16000")).toBe(true);
    await waitForStt(
      () => session.player.state.status === AudioPlayerStatus.Playing && session.player.state.playbackDuration >= 80,
    );
    const clock = cooldownCase ? voiceRoomClock([500]) : undefined;
    if (clock) {
      const before = received.length;
      fixture.quota.mockClear();
      const cooldown = spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockClear();
      const blocked = {
        isOnCooldown: true,
        cooldownType: CooldownType.PER_USER,
        remainingSeconds: 1,
        expiresAt: Date.now() + 1000,
      } as const;
      cooldown.mockResolvedValueOnce(blocked);
      emitMicrophonePackets(session, fixture.speaker.id, speech);
      await waitForStt(() => cooldown.mock.calls.length > 0);
      expect(getVoiceSession(guildId)).toBe(session);
      emitMicrophonePackets(session, fixture.speaker.id, speech);
      clock.advance(500);
      await Bun.sleep(0);
      expect(cooldown).toHaveBeenCalledTimes(1);
      expect(fixture.quota).not.toHaveBeenCalled();
      expect(received).toHaveLength(before);
      const copy = localizedCopy("en-US", "commands.voice.turn.cooldown", {
        retry: `<t:${Math.ceil(blocked.expiresAt / 1000)}:R>`,
      });
      expect(noticeText(fixture.send.mock.calls[0]?.[0])).toBe(copy);
      cooldown.mockResolvedValueOnce(blocked);
      const receipts = await fixture.say(fixture.speaker.user, "Still waiting");
      expect(receipts[0]).toMatchObject({ method: "deferReply", args: [{ flags: MessageFlags.Ephemeral }] });
      expect(noticeText(receipts.at(-1)?.args[0] as MessageCreateOptions)).toBe(copy);
      expect(fixture.send).toHaveBeenCalledTimes(1);
      expect(getVoiceSession(guildId)).toBe(session);
    }
    emitMicrophonePackets(session, fixture.speaker.id, speech);
    clock?.advance(500);
    await waitForStt(() => microphoneReplyCompleted);
    await waitForStt(() => stats.mock.calls.some(([entry]) => entry.metric === "voice_turn"));
    await fixture.say(fixture.speaker.user, "Hello again");
    await waitForStt(() => typedRepliesDelivered === 1);
    if (diagnostics) {
      await fixture.say(fixture.speaker.user, "One more thing");
      await fixture.say(fixture.speaker.user, "And another");
      await waitForStt(() => typedRepliesDelivered === 2);
    }
    expect(fixture.transport).not.toHaveBeenCalled();
    expect(fixture.stream).not.toHaveBeenCalled();
    expect(captions).not.toHaveBeenCalled();
    if (serverFunded) expect(fixture.quota).toHaveBeenCalled();
    else expect(fixture.quota).not.toHaveBeenCalled();
    if (refreshes) {
      const instructions = received[0].setup?.systemInstruction.parts[0].text;
      expect(instructions).toContain(`Ready, ${fixture.persona.persona_nickname}?`);
      expect(instructions).toContain(`Aye, mate. Welcome aboard, ${fixture.speaker.displayName}!`);
      expect(instructions).toContain(soloReply);
      expect(instructions).not.toContain(UNPAIRED_SAMPLE_DIALOGUE_SENTINEL);
      expect(instructions).not.toContain("Too long");
      expect(instructions).not.toContain("Overboard");
      expect(instructions).toContain(sharedMemory);
      expect(instructions).toContain(`${fixture.speaker.displayName} keeps bees.`);
      expect(JSON.stringify(received.slice(1))).not.toContain(soloReply);
      const updatedReply = "Let's sail at dawn.";
      fixture.persona.sample_dialogues_in = ["When do we leave?"];
      fixture.persona.sample_dialogues_out = [updatedReply];
      spyOn(userRepository, "getPrivacyLevel").mockResolvedValueOnce(PrivacyLevel.PARTIAL);
      const clear = spyOn(stm, "deleteChannelShortTermMemory").mockResolvedValue(true);
      const beforeRefresh = received.length;
      const receipt = await fixture.control(refresh);
      expect(receipt[0]).toMatchObject({ method: "deferReply", args: [] });
      expect(clear.mock.calls).toEqual([[fixture.room.id]]);
      expect(JSON.stringify(receipt)).toContain(localizedCopy("en-US", "commands.voice.refresh.title"));
      await waitForStt(() => closed);
      expect(received.slice(beforeRefresh).map((message) => message.setup?.model)).toEqual(["models/gemini-live-1"]);
      for (const index of [0, beforeRefresh]) {
        expect(received[index].setup).toMatchObject({
          generationConfig: {
            speechConfig: { languageCode: "zh-TW", voiceConfig: { prebuiltVoiceConfig: { voiceName: "aoede" } } },
          },
        });
      }
      const refreshed = received[beforeRefresh].setup?.systemInstruction.parts[0].text;
      expect(refreshed).toContain(updatedReply);
      expect(refreshed).not.toContain(soloReply);
      expect(refreshed).toContain(sharedMemory);
      expect(refreshed).not.toContain("keeps bees");
      closed = false;
      await fixture.say(fixture.speaker.user, "Fresh question");
      await waitForStt(() => received.length > beforeRefresh + 1);
      expect(received.at(-1)?.clientContent).toBeDefined();
    }
    const before = received.length;
    if (cooldownCase) {
      spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValueOnce({
        isOnCooldown: true,
        cooldownType: CooldownType.OFF,
        blockedByWhitelist: true,
        whitelistBlockReason: "role",
        remainingSeconds: 0,
      });
      emitMicrophonePackets(session, fixture.speaker.id, speech);
    } else if (reason === "the caller uses leave" || refreshes || serverFunded) await fixture.control(leave);
    else if (reason === "another speaker joins") await fixture.addSpeaker("555555555555555559", "Bau");
    else if (reason === "privacy changes") voicePrivacyChanged(fixture.speaker.id);
    else if (reason === "the shard disconnects") {
      Object.assign(fixture.room.guild, { shardId: 0 });
      fixture.client.emit(Events.ShardReconnecting, 0);
    } else if (providerFailure) {
      provider.publish("live-quota", JSON.stringify({ error: { code: 429, message: "Private Gemini error" } }));
    } else {
      payer.mockResolvedValue(null);
      emitMicrophonePackets(session, fixture.speaker.id, speech);
    }
    await waitForStt(() => closed);
    expect(received).toHaveLength(before);
    expect(getVoiceSession(guildId)).toBeUndefined();
    expect(session.player.state.status).toBe(AudioPlayerStatus.Idle);
    if (providerFailure) {
      const copy = localizedCopy("en-US", "commands.voice.turn.live_quota");
      await waitForStt(() => dmSend.mock.calls.length > 0 && (!dmsClosed || fixture.send.mock.calls.length > 0));
      expect(dmSend.mock.calls.map(([body]) => noticeText(body))).toEqual([copy]);
      expect(fixture.send.mock.calls.flatMap(([body]) => noticeText(body) ?? [])).toEqual(dmsClosed ? [copy] : []);
    } else {
      expect(dmSend).not.toHaveBeenCalled();
    }
    const scope = {
      serverId: fixture.persona.server_id,
      userId: 1,
      lineageId: fixture.persona.persona_lineage_id ?? 0,
    };
    expect(
      stats.mock.calls.flatMap(([entry]) =>
        entry.metric === "voice_turn" || entry.metric === "model_used" ? [entry] : [],
      ),
    ).toEqual([
      { ...scope, metric: "voice_turn", metricKey: "live" },
      { ...scope, metric: "model_used", metricKey: geminiLive.GEMINI_LIVE_MODEL },
    ]);
    const files = fixture.send.mock.calls.flatMap(([body]) => body.files ?? []);
    if (!diagnostics) {
      expect(files).toHaveLength(0);
      return;
    }
    expect(files).toHaveLength(1);
    const file = files[0] as { name: string; attachment: Buffer };
    expect(file.name).toBe("voice-latency.md");
    const markdown = file.attachment.toString();
    const rows = (key: string) => {
      const header = localizedCopy("en-US", `commands.voice.diagnostics.live.${key}`);
      expect(markdown).toContain(header);
      return markdown
        .split(header)[1]
        .trim()
        .split("\n\n")[0]
        .split("\n")
        .slice(1)
        .map((line) =>
          line
            .split("|")
            .slice(1, -1)
            .map((s) => s.trim()),
        );
    };
    const inputs = rows("inputs");
    expect(inputs[0][1]).toBe(localizedCopy("en-US", "commands.voice.diagnostics.microphone"));
    expect(Number(inputs[0][6])).toBeGreaterThan(0);
    expect(Number(inputs[0][7])).toBeGreaterThanOrEqual(450);
    expect(inputs[2][1]).toBe(localizedCopy("en-US", "commands.voice.diagnostics.typed"));
    expect(inputs[2][7]).toBe("-");
    const replies = rows("replies");
    expect(replies[0][1]).toBe(inputs[0][0]);
    expect(replies[0].slice(2, 9).every((value) => /^\d+$/.test(value))).toBe(true);
    expect(replies[1][1]).toBe(inputs[1][0]);
    expect(replies[2][1]).toBe(inputs[2][0]);
    expect(replies[2][2]).toBe("-");
    expect(replies[2][10]).toBe("IDLE");
    expect(replies[3][1]).toBe("-");
    expect(markdown).toContain("12500");
    const audio = rows("audio");
    expect(audio[0][2]).toBe("500");
    expect(Number(audio[0][4])).toBeGreaterThan(0);
    expect(Number(audio[0][5])).toBeGreaterThan(0);
    expect(audio[0].slice(6, 8).every((value) => /^\d+$/.test(value))).toBe(true);
    expect(rows("usage").map((cells) => cells.slice(1))).toEqual([
      ["50", "6", "-", "0", "56", "38", "12", "6", "-"],
      ["50", "6", "-", "0", "56", "38", "12", "6", "-"],
      ["-", "-", "-", "-", "0", "-", "-", "-", "-"],
      ["-", "-", "-", "-", "0", "-", "-", "-", "-"],
    ]);
    expect(
      stats.mock.calls.flatMap(([entry]) =>
        entry.metricKey === geminiLive.GEMINI_LIVE_MODEL && entry.metric.startsWith("tokens_")
          ? [[entry.metric, entry.delta]]
          : [],
      ),
    ).toEqual([
      ["tokens_in", 50],
      ["tokens_out", 6],
      ["tokens_in", 50],
      ["tokens_out", 6],
    ]);
    for (const secret of [
      key.apiKey,
      "fixture-secret",
      "Hello again",
      fixture.speaker.id,
      fixture.speaker.displayName,
    ]) {
      expect(markdown).not.toContain(secret);
    }
  } finally {
    await provider.stop(true);
  }
});

test.each([
  "disabled",
  "succeeds",
  "fails",
] as const)("a personal transcription quota failure notifies after server fallback %s", async (fallback) => {
  const fixture = await joinFromTextChannel();
  const { session, speaker, send, transport, client } = fixture;
  const second = await fixture.addSpeaker("444444444444444445", "Bau");
  const userId = 29;
  const user = createUserRow({ user_id: userId, user_disc_id: second.id });
  spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) => (id === second.id ? user : null));
  spyOn(speechRepo, "loadSpeechRoutingPolicy").mockResolvedValue({
    serverAllowed: true,
    fallbackEnabled: fallback !== "disabled",
  });
  spyOn(speechRepo, "loadHostedTranscriptionSelections").mockResolvedValue({
    personal: {
      model: transcriptionModelSchema.parse({
        transcription_model_id: 1,
        provider: "openrouter",
        codename: "openai/whisper-large-v3-turbo",
      }),
      owner: { kind: "personal", ownerId: userId },
      credentialId: 1,
      credentialRevision: 1,
      credentialProvider: "openrouter",
      apiKey: Buffer.from("fixture-ciphertext"),
      keyVersion: 1,
    },
    server: null,
  });
  spyOn(crypto, "decryptApiKey").mockResolvedValue("fixture-stt-key");
  spyOn(credentialActivity, "loadCredentialActivityReferences").mockResolvedValue([]);
  stubGlobalFetch(async () => new Response("Private provider payload", { status: 429 }));
  transport.mockImplementation(async () =>
    fallback === "succeeds" ? Response.json({ text: "" }) : new Response(null, { status: 429 }),
  );
  const joinerDm = spyOn(speaker.user, "createDM");
  const dm = mock(async (_payload: MessageCreateOptions) => ({ delete: mock(async () => {}) }));
  spyOn(second.user, "createDM").mockResolvedValue({
    id: "777777777777777777",
    client,
    send: dm,
  } as unknown as DMChannel);
  send.mockClear();
  for (let index = 0; index < 2; index++) {
    await session.onSegment?.({ userId: second.id, ...voiceSegmentAudio() });
    await waitForVoiceTurn(session);
  }
  const notice = localizedCopy("en-US", "commands.voice.turn.stt_quota");
  expect(dm.mock.calls.map(([body]) => noticeText(body))).toEqual(fallback === "disabled" ? [notice] : []);
  expect(send.mock.calls.flatMap(([body]) => noticeText(body) ?? [])).toEqual(fallback === "fails" ? [notice] : []);
  expect(joinerDm).not.toHaveBeenCalled();
  expect(getVoiceSession(guildId)).toBe(session);
});

test.each([
  { mode: "default", cooldownType: CooldownType.PER_USER },
  { mode: "minimal", cooldownType: CooldownType.PER_CHANNEL },
  { mode: "default", cooldownType: CooldownType.SERVER_WIDE },
] as const)("microphone warnings in $mode follow cooldown scope $cooldownType and expire", async ({
  mode,
  cooldownType,
}) => {
  const { session, speaker, second, send, stream, transport } = await textInCallFixture({ mode });
  const clock = voiceRoomClock([15_000]);
  const now = Date.now();
  spyOn(Date, "now").mockReturnValue(now);
  const expiresAt = now + 10_000;
  spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValue({
    cooldownType,
    isOnCooldown: true,
    remainingSeconds: 10,
    expiresAt,
  });
  const remove = mock();
  send.mockClear().mockResolvedValue({ delete: remove });
  for (const member of [speaker, speaker, second]) {
    await session.onSegment?.({ userId: member.id, ...voiceSegmentAudio() });
    await waitForVoiceTurn(session);
  }
  const expectedNames =
    cooldownType === CooldownType.PER_USER ? [speaker.displayName, second.displayName] : [undefined];
  expect(
    send.mock.calls.map(([body]) => {
      const embed = body.embeds?.[0];
      const data = embed && "toJSON" in embed ? embed.toJSON() : embed;
      expect(body.allowedMentions).toEqual({ parse: [] });
      expect(data?.description).toBe(
        localizedCopy("en-US", "commands.voice.turn.cooldown", {
          retry: `<t:${Math.ceil(expiresAt / 1000)}:R>`,
        }),
      );
      expect(data?.footer?.text).toBe(
        localizedCopy("en-US", cooldownRepository.getCooldownTypeFooterKey(cooldownType)),
      );
      return data?.author?.name;
    }),
  ).toEqual(expectedNames);
  expect(transport).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
  clock.advance(10_000);
  expect(remove).not.toHaveBeenCalled();
  clock.advance(5_000);
  expect(remove).toHaveBeenCalledTimes(expectedNames.length);
});

test("a queued voice say cooldown updates the private receipt without a room notice", async () => {
  const { session, speaker, say, send, stream } = await textInCallFixture();
  const expiresAt = Date.now() + 7_000;
  spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValue({
    cooldownType: CooldownType.PER_USER,
    isOnCooldown: true,
    remainingSeconds: 7,
    expiresAt,
  });
  send.mockClear();
  const receipts = await say(speaker.user, "Please repeat that");
  await waitForVoiceTurn(session);
  expect(receipts[0]).toMatchObject({ method: "deferReply", args: [{ flags: MessageFlags.Ephemeral }] });
  expect(noticeText(receipts.at(-1)?.args[0] as MessageCreateOptions)).toBe(
    localizedCopy("en-US", "commands.voice.turn.cooldown", { retry: `<t:${Math.ceil(expiresAt / 1000)}:R>` }),
  );
  expect(send).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
});

test("a reply provider rate limit warns once and keeps the call open", async () => {
  const { session, speaker, say, send, stream } = await textInCallFixture();
  stream.mockResolvedValue({
    status: "error",
    providerFailureReported: true,
    data: { type: "rate_limit", code: "429", message: "Private provider payload", retryable: true },
  });
  send.mockClear();

  for (const text of ["Where are we?", "Can you hear me?"]) {
    await say(speaker.user, text);
    await waitForVoiceTurn(session);
  }

  expect(send.mock.calls.flatMap(([body]) => noticeText(body) ?? [])).toEqual([
    localizedCopy("en-US", "commands.voice.turn.text_quota"),
  ]);
  expect(getVoiceSession(guildId)).toBe(session);
});

test("voice join requires a mode and offers an optional persona picker, stay and nudges", () => {
  const { options } = configureJoin(new SlashCommandSubcommandBuilder()).toJSON();
  expect(options?.[0]).toMatchObject({
    name: "mode",
    required: true,
    choices: [
      { name: localizedCopy("en-US", "commands.voice.join.default_option"), value: "default" },
      { name: localizedCopy("en-US", "commands.voice.join.minimal_option"), value: "minimal" },
      { name: localizedCopy("en-US", "commands.voice.join.live_option"), value: "live" },
    ],
  });
  expect(options?.some((option) => option.name === "minimal")).toBe(false);
  expect(options?.find((option) => option.name === "persona")).toMatchObject({
    type: ApplicationCommandOptionType.String,
    required: false,
    autocomplete: true,
    description: localizedCopy("en-US", "commands.voice.join.persona_description"),
  });
  expect(options?.find((option) => option.name === "nudges")).toMatchObject({
    type: ApplicationCommandOptionType.Boolean,
    required: false,
    description: localizedCopy("en-US", "commands.voice.join.nudges_description"),
  });
  expect(options?.find((option) => option.name === "stay")).toMatchObject({
    type: ApplicationCommandOptionType.Boolean,
    required: false,
    description: localizedCopy("en-US", "commands.voice.join.stay_description"),
  });
});

test("the voice picker uses the destination's persona list and join rechecks blocks before warm-up", async () => {
  const alter = createPersona({ persona_id: 2, is_alter: true, persona_nickname: "Bau" });
  const f = await voiceJoinFixture({ persona: alter });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: f.speaker.id }));
  const access = await f.roomAccess(guildId, f.room.id);
  f.roomAccess.mockImplementation(async (_guild, channel) => ({
    ...access,
    hasActivePersonaWhitelist: true,
    restrictedPersonaIds: [1, 2],
    whitelistedPersonaIds: channel === f.destination.id ? [2] : [1],
  }));
  const respond = mock(async (_choices: unknown[]) => {});
  for (const target of [null, f.destination]) {
    await autocompleteJoin(f.client, {
      guild: f.room.guild,
      user: f.speaker.user,
      options: { get: () => target && { value: target.id }, getFocused: () => "" },
      respond,
    } as unknown as AutocompleteInteraction);
  }
  expect(respond.mock.calls.map(([choices]) => choices)).toEqual([
    [{ name: "Mirri", value: generationPersonaOptionValue(1) }],
    [{ name: alter.persona_nickname, value: generationPersonaOptionValue(2) }],
  ]);
  spyOn(personaBlocks, "getCachedActiveBlocksForUser").mockResolvedValue([
    {
      server_id: alter.server_id,
      persona_id: 2,
      user_disc_id: f.speaker.id,
      block_type: "block",
      reason: "",
      expires_at: new Date(Date.now() + 60_000),
    },
  ]);
  const receipt = await f.control(join, f.speaker, f.destination, { persona: generationPersonaOptionValue(2) });
  expect(noticeText(receipt.at(-1)?.args[0] as MessageCreateOptions)).toContain(
    localizedCopy("en-US", "commands.voice.join.persona_blocked"),
  );
  expect(f.stream).not.toHaveBeenCalled();
  expect(f.transport).not.toHaveBeenCalled();
  expect(f.sendPayload).not.toHaveBeenCalled();
});

test.each(["bau", "1"])("typing %s selects the named Alter even when another persona has that ID", async (name) => {
  const f = await voiceJoinFixture({
    persona: createPersona({
      persona_id: 2,
      is_alter: true,
      persona_nickname: name.toUpperCase(),
      speech_voice_design_prompt: "A crisp voice",
    }),
  });
  await f.control(join, f.speaker, f.room, { persona: name });
  expect(getVoiceSession(guildId)?.personaId).toBe(2);
});

test("a failed picker lookup reports unavailable access without starting a call", async () => {
  const f = await voiceJoinFixture();
  invalidateTomoriStateCache(guildId);
  spyOn(personaRepository, "loadAllForServer").mockRejectedValueOnce(new DatabaseUnavailableError("Unavailable"));
  const receipt = await f.control(join, f.speaker, f.room, { persona: generationPersonaOptionValue(1) });
  expect(JSON.stringify(receipt)).toContain(localizedCopy("en-US", "commands.voice.join.access_unavailable"));
  expect(f.sendPayload).not.toHaveBeenCalled();
});

test.each([
  generationPersonaOptionValue(2),
  "1abc",
  "0",
  "Bau",
])("an unavailable or ambiguous persona %s never starts a call as Main", async (persona) => {
  const f = await voiceJoinFixture();
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
    createPersona({ persona_nickname: "2", speech_voice_design_prompt: "A gentle voice" }),
    createPersona({ persona_id: 3, persona_nickname: "Bau", is_alter: true }),
    createPersona({ persona_id: 4, persona_nickname: "BAU", is_alter: true }),
  ]);
  const receipt = await f.control(join, f.speaker, f.room, { persona });
  expect(JSON.stringify(receipt)).toContain(localizedCopy("en-US", "commands.voice.join.invalid_persona"));
  expect(f.stream).not.toHaveBeenCalled();
  expect(f.sendPayload).not.toHaveBeenCalled();
});

test("an Alter stays selected through moves and refresh and cannot switch mid-call", async () => {
  const f = await textInCallFixture({ asAlter: true, transcripts: false });
  const { session, alter, speaker, room, destination } = f;
  expect(session.personaId).toBe(2);
  expect(naturalNudgeRepository.loadPersonaConfigs).toHaveBeenCalledWith([alter.persona_id]);
  expect(noticeText(f.calls.at(-1)?.args[0] as MessageCreateOptions)).toContain(
    localizedCopy("en-US", "commands.voice.join.alter_joined", {
      room: `<#${room.id}>`,
      persona: alter.persona_nickname,
    }),
  );
  for (const target of [room, destination]) {
    const receipt = await f.control(join, speaker, target, { persona: generationPersonaOptionValue(1) });
    expect(JSON.stringify(receipt)).toContain(localizedCopy("en-US", "commands.voice.join.persona_change"));
    expect(session.channelId).toBe(room.id);
  }
  expect(f.stream).not.toHaveBeenCalled();
  await f.control(join, speaker, destination);
  expect(session.channelId).toBe(destination.id);
  expect(f.stream.mock.calls[0][2].persona_id).toBe(alter.persona_id);
  await f.moveRoom(destination);
  f.roomAccess.mockResolvedValue({
    ...(await f.roomAccess(guildId, room.id)),
    hasActivePersonaWhitelist: true,
    restrictedPersonaIds: [1],
    whitelistedPersonaIds: [],
  });
  await f.moveBot(room);
  await f.moveRoom(room);
  expect(isVoiceRoomReady(session)).toBe(true);
  spyOn(stm, "deleteChannelShortTermMemory").mockResolvedValue(true);
  await f.control(refresh);
  await f.say(speaker.user, "How are you?");
  await waitForVoiceTurn(session);
  expect(session.history.at(-1)?.authorPersonaId).toBe(alter.persona_id);
});

test("a failed persona lookup skips one voice turn and keeps the call open", async () => {
  const f = await textInCallFixture({ asAlter: true, transcripts: false });
  invalidateTomoriStateCache(guildId);
  spyOn(personaRepository, "loadAllForServer").mockRejectedValueOnce(new DatabaseUnavailableError("Unavailable"));
  await f.say(f.speaker.user, "Can you hear me?");
  expect(f.stream).not.toHaveBeenCalled();
  expect(getVoiceSession(guildId)).toBe(f.session);
  await f.say(f.speaker.user, "And now?");
  await waitForVoiceTurn(f.session);
  expect(f.session.history.at(-1)?.authorPersonaId).toBe(f.alter.persona_id);
});

test.each(["removed", "replaced"])("a %s Alter ends the call without giving Main its next turn", async (change) => {
  const f = await textInCallFixture({ asAlter: true, transcripts: false });
  const remaining = [f.persona];
  if (change === "replaced") remaining.push({ ...f.alter, persona_lineage_id: 300 });
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue(remaining);
  invalidateTomoriStateCache(guildId);
  await f.say(f.speaker.user, "Can you hear me?");
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(f.stream).not.toHaveBeenCalled();
});

test("removing the selected Alter disconnects an idle call", async () => {
  const f = await textInCallFixture({ asAlter: true });
  const remove = spyOn(personaRepository, "removePersona").mockResolvedValue(true);
  const { interaction } = makeFakeInteraction({
    guildId,
    guild: f.room.guild,
    memberPermissions: { has: (flag) => flag === "ManageGuild" },
    options: { getString: () => String(f.alter.persona_id), getBoolean: () => null },
  });
  await removePersona(f.client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
  expect(remove).toHaveBeenCalledWith(f.alter.persona_id);
  expect(getVoiceSession(guildId)).toBeUndefined();
});

async function voiceModelFixture(...models: LlmRow[]) {
  const persona = createPersona({ speech_voice_design_prompt: "A gentle voice" });
  const fixture = await voiceJoinFixture({ persona });
  const server = await fixture.textCredentials(persona.server_id, "text");
  fixture.textCredentials.mockImplementation(async (_serverId, _capability, options) => ({
    ...server,
    modelId: options?.textModel?.llm_id,
  }));
  const catalog = [persona.llm, ...models];
  spyOn(llmModelRepo, "loadById").mockImplementation(async (id) => catalog.find((row) => row.llm_id === id) ?? null);
  spyOn(llmModelRepo, "loadByProviderAndCodename").mockImplementation(
    async (provider, name) => catalog.find((row) => row.llm_provider === provider && row.llm_codename === name) ?? null,
  );
  return fixture;
}

test("joining and moving a call warm up the model for each destination voice channel", async () => {
  const lounge = createLlmRow({ llm_id: 21, llm_codename: "lounge-model" });
  const studio = createLlmRow({ llm_id: 22, llm_codename: "studio-model" });
  const fixture = await voiceModelFixture(lounge, studio);
  const { room, destination, persona, stream } = fixture;
  setChannelLlmCache(persona.server_id, room.id, lounge);
  setChannelLlmCache(persona.server_id, destination.id, studio);

  await fixture.run();
  const session = getVoiceSession(guildId);
  expect(session?.channelId).toBe(room.id);
  expect(stream.mock.calls[0][3].model).toBe(lounge.llm_codename);
  await fixture.control(join, fixture.speaker, destination);
  expect(session?.channelId).toBe(destination.id);
  expect(stream.mock.calls.at(-1)?.[3].model).toBe(studio.llm_codename);
});

test("voice turns prefer personal, server voice, persona, channel and server default models in order", async () => {
  const channelModel = createLlmRow({ llm_id: 21, llm_codename: "lounge-model" });
  const personaModel = createLlmRow({ llm_id: 22, llm_codename: "persona-model" });
  const voiceModel = createLlmRow({ llm_id: 23, llm_codename: "voice-model" });
  const personalModel = createLlmRow({ llm_id: 24, llm_codename: "personal-model" });
  const { room, persona } = await voiceModelFixture(channelModel, personaModel, voiceModel, personalModel);
  if (!persona.persona_id) throw new Error("Missing fixture persona");
  const options = {
    persona: { ...persona, persona_id: persona.persona_id },
    channel: room,
    userId: 1,
    needsTranscription: false,
  };
  expect((await resolveVoiceTurnRoutes(options)).text.state?.llm).toEqual(persona.llm);
  setChannelLlmCache(persona.server_id, room.id, channelModel);
  expect((await resolveVoiceTurnRoutes(options)).text.state?.llm).toEqual(channelModel);

  const withPersona = { ...options, persona: { ...options.persona, persona_llm: personaModel } };
  expect((await resolveVoiceTurnRoutes(withPersona)).text.state?.llm).toEqual(personaModel);
  const withVoice = {
    ...options,
    persona: { ...withPersona.persona, config: { ...persona.config, voice_llm_id: voiceModel.llm_id } },
  };
  const fromVoice = await resolveVoiceTurnRoutes(withVoice);
  expect(fromVoice.text.state?.llm).toEqual(voiceModel);

  spyOn(credentials, "resolvePersonalCapabilityCredentials").mockResolvedValue({
    provider: personalModel.llm_provider,
    modelId: personalModel.llm_id,
    source: "personal",
    apiKey: "personal-fixture-key",
    keyVersion: 1,
    savedConfig: userSavedProviderConfigSchema.parse({
      ...fromVoice.text.credentials?.savedConfig,
      user_id: options.userId,
      api_key: Buffer.from("personal-fixture-key"),
      assigned_capabilities: ["text"],
      enabled_capabilities: ["text"],
      llm_id: personalModel.llm_id,
    }),
  });
  const personal = await resolveVoiceTurnRoutes(withVoice);
  expect(personal.text.state?.llm).toEqual(personalModel);
  expect(personal.text.credentials?.source).toBe("personal");
});

test("route preparation shares the speaker policy and picks up a policy change on the next turn", async () => {
  const { room, persona } = await voiceJoinFixture();
  if (!persona.persona_id) throw new Error("Missing fixture persona");
  const options = {
    persona: { ...persona, persona_id: persona.persona_id },
    channel: room,
    userId: 1,
    needsTranscription: true,
  };
  const policy = spyOn(speechRepo, "loadSpeechRoutingPolicy");
  const allowed = await resolveVoiceTurnRoutes(options);
  expect(policy.mock.calls).toEqual([[persona.server_id, options.userId]]);
  expect(allowed.transcription?.targets.length).toBeGreaterThan(0);
  expect(allowed.speech.failureReason).toBeUndefined();
  policy.mockResolvedValue({ serverAllowed: false, fallbackEnabled: false });
  const denied = await resolveVoiceTurnRoutes(options);
  expect(policy).toHaveBeenCalledTimes(2);
  expect(denied.transcription?.targets).toEqual([]);
  expect(denied.speech.failureReason).toBeDefined();
  expect(configRepository.getSpeechConfig).not.toHaveBeenCalled();
});

test.each(["default", "minimal"] as const)("spoken requests and the join reply respect %s mode", async (mode) => {
  const minimal = mode === "minimal";
  const sampleIn = "How does the harbor look?";
  const sampleOut = "The lanterns are dancing on the tide.";
  const conditioning = spyOn(conditioningMemoryRepository, "loadGroupsForPersona").mockResolvedValue([]);
  const llm = createLlmRow({
    llm_id: 14,
    llm_codename: minimal ? "gemini-3-flash-preview" : "gemini-2.5-flash",
    has_tools: true,
  });
  const persona = createPersona({
    llm,
    persona_llm: llm,
    sample_dialogues_in: [sampleIn],
    sample_dialogues_out: [sampleOut],
    speech_voice_design_prompt: "A gentle voice",
    config: { api_key: Buffer.from("fixture-key"), web_search_enabled: true, thinking_level: "high" },
  });
  let channelPrompt = { mode: "append" as const, prompt: "Use nautical terms in the lounge." };
  let channelNote = { note: "The harbor is closed.", depth: 0 };
  spyOn(channelPromptCache, "getCachedChannelPrompt").mockImplementation(async (server, channel) =>
    server === persona.server_id && channel === roomId ? channelPrompt : null,
  );
  spyOn(channelContextNoteCache, "getCachedChannelContextNote").mockImplementation(async (server, channel) =>
    server === persona.server_id && channel === roomId ? channelNote : null,
  );
  const fixture = await joinFromTextChannel({
    persona,
    mode,
    diagnostics: true,
    clipOutput: () => ({ en: ["mm"], ja: [] }),
  });
  const { clipRequest, room, send, session, speaker } = fixture;
  await waitForStt(() => session.clips.preparation.kept > 0);
  const promptText = (items: StructuredContextItem[]) =>
    items.flatMap((item) => item.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))).join("\n");
  const greeting = promptText(fixture.stream.mock.calls[0][4]);
  expect(fixture.stream.mock.calls[0][2].config.thinking_level).toBe("none");
  expect(greeting).toContain(sampleIn);
  expect(greeting).toContain(sampleOut);
  expect(greeting).toContain(channelPrompt.prompt);
  expect(greeting).toContain(channelNote.note);
  expect(clipRequest.mock.calls[0][0].userPrompt).toContain(sampleOut);
  const schema = clipRequest.mock.calls[0]?.[1];
  expect(schema).toHaveProperty("properties.en");
  expect(schema).toHaveProperty("properties.ja");
  if (minimal) {
    expect(schema).not.toHaveProperty("properties.wait");
    expect(schema).not.toHaveProperty("properties.farewell");
  } else {
    for (const language of ["en", "ja"]) {
      expect(schema).toHaveProperty(`properties.farewell.properties.${language}.maxItems`, 1);
    }
    expect(schema).toHaveProperty("properties.wait.properties.web_search");
    expect(schema).toHaveProperty("properties.wait.properties.channel_read");
    expect(schema).toHaveProperty("properties.wait.properties.channel_send");
    expect(schema).toHaveProperty("properties.wait.properties.manage_task");
  }
  const notice = localizedCopy("en-US", "commands.voice.join.minimal_notice");
  expect(JSON.stringify(fixture.calls.at(-1)).includes(notice)).toBe(minimal);

  const namingReads: number[] = [];
  const sql = spyOn(dbClient, "sql").mockImplementation((async (query: TemplateStringsArray, ids: number[]) => {
    if (query.join("").includes("FROM user_persona_naming_preferences")) namingReads.push(...ids);
    return [];
  }) as unknown as typeof dbClient.sql);
  Object.assign(sql, { array: (values: unknown[]) => values });
  spyOn(keyRotation, "selectApiKey").mockResolvedValue({ apiKey: "fixture-key", rotationKeyId: null, isMainKey: true });
  const other = await fixture.addSpeaker("444444444444444445", "Bau");
  spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) =>
    createUserRow({ user_disc_id: id, user_id: id === speaker.id ? 1 : 2 }),
  );
  spyOn(personaBlocks, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
  voiceNamingPreferences.invalidateMany([1, 2]);
  const intentScan = spyOn(toolIntent, "resolveDeliberateToolScope");
  spyOn(userRepository, "getBlacklistedMemberIds").mockResolvedValue([]);
  spyOn(ragAvailability, "isRagAvailable").mockReturnValue(true);
  spyOn(memoryGuard, "getStatus").mockReturnValue("safe");
  spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  const memory = personalMemorySchema.parse({
    user_id: 1,
    persona_lineage_id: persona.persona_lineage_id,
    content: "Keeps a blue notebook.",
  });
  const otherMemory = { ...memory, user_id: 2, content: "Plays the cello." };
  const personalMemories = spyOn(personalMemoryRepository, "loadForUserLineage").mockImplementation(async (id) =>
    id === memory.user_id ? [memory] : [otherMemory],
  );
  const candidates = spyOn(userRepository, "loadContextReferenceCandidates").mockResolvedValue([]);
  const reminders = spyOn(serverScheduleRepository, "getPendingRemindersForUser").mockResolvedValue([]);
  const hasDocuments = spyOn(serverMemoryRepository, "hasDocumentInScope").mockResolvedValue(true);
  spyOn(llmModelRepo, "loadEmbeddingModelById").mockResolvedValue(
    embeddingModelSchema.parse({
      embedding_model_id: 14,
      provider: "google",
      codename: "fixture-embedding",
      model_family: "fixture",
    }),
  );
  const google = new GoogleProvider();
  const embed = spyOn(google, "generateEmbeddings").mockResolvedValue([[1, 0]]);
  spyOn(providerCapabilities, "resolveEmbeddingsCapability").mockResolvedValue(google);
  const retrieve = spyOn(ragRepository, "retrieveRelevantChunks").mockResolvedValue([
    {
      document_id: 3,
      document_name: "Fixture Handbook",
      chunk_index: 0,
      content: "The match starts at noon.",
      similarity: 0.9,
    },
  ]);
  spyOn(shortTermMemoryRepository, "getStmConfig").mockResolvedValue(null);
  spyOn(shortTermMemoryRepository, "getStmCategories").mockResolvedValue([]);
  spyOn(stm, "preWarmServerStmEntries").mockResolvedValue(undefined);
  const readMemory = spyOn(stm, "getShortTermMemoryForServerChannel").mockReturnValue({
    serverId: guildId,
    channelId: room.id,
    messages: [],
    summary: "Juno wanted to follow the match.",
    lastUpdated: Date.now(),
  });
  const tools = [
    new FetchUrlTool(),
    new WebSearchTool(),
    new ManageTaskTool(),
    new InteractWithChannelTool(),
    new HangUpTool(),
  ];
  spyOn(ToolRegistry, "getAvailableToolsWithMCP").mockImplementation((provider, state, streamingContext) =>
    getAvailableToolsWithMCP(tools, provider, state, streamingContext),
  );
  spyOn(textProvider, "getProviderForTomori").mockResolvedValue(google);
  const generate = spyOn(StreamOrchestrator.prototype, "streamToDiscord").mockResolvedValue({
    status: "completed",
    accumulatedText: "The match starts at noon.",
  });

  channelPrompt = { mode: "append", prompt: "Answer like a scorekeeper." };
  channelNote = { note: "The match is outdoors.", depth: 0 };
  await fixture.say(speaker.user, "Can you look up when the match starts?");
  await waitForVoiceTurn(session);
  expect(generate).toHaveBeenCalledTimes(1);
  const [, config, prompt] = generate.mock.calls[0];
  expect(config).toHaveProperty("thinkingConfig", minimal ? { thinkingLevel: "MINIMAL" } : { thinkingBudget: 0 });
  expect(persona.config.thinking_level).toBe("high");
  if (minimal) expect(config.tools ?? []).toEqual([]);
  else {
    expect(config.tools).toEqual([
      expect.objectContaining({
        functionDeclarations: expect.arrayContaining(tools.map(({ name }) => expect.objectContaining({ name }))),
      }),
    ]);
  }
  for (const operation of [readMemory, candidates, reminders, conditioning]) expect(operation).not.toHaveBeenCalled();
  if (minimal) expect(intentScan).not.toHaveBeenCalled();
  else expect(intentScan).toHaveBeenCalledWith(expect.objectContaining({ spoken: true }));
  for (const operation of [hasDocuments, embed, retrieve]) {
    if (minimal) expect(operation).not.toHaveBeenCalled();
    else expect(operation).toHaveBeenCalled();
  }
  const tags = prompt.contextItems.map((item) => item.metadataTag);
  const voiceInstruction = prompt.contextItems.find(
    (item) => item.metadataTag === ContextItemTag.SPOKEN_REPLY_INSTRUCTION,
  );
  expect(voiceInstruction?.parts).toEqual([{ type: "text", text: expect.stringMatching(/^\[System: .*\]$/u) }]);
  expect(tags.includes(ContextItemTag.KNOWLEDGE_SERVER_DOCUMENTS)).toBe(!minimal);
  expect(tags).not.toContain(ContextItemTag.KNOWLEDGE_SHORT_TERM_MEMORY);
  expect(tags).not.toContain(ContextItemTag.KNOWLEDGE_USER_STATUS);
  expect(tags).toContain(ContextItemTag.KNOWLEDGE_CURRENT_CONTEXT);
  expect(promptText(prompt.contextItems)).toContain(channelPrompt.prompt);
  expect(promptText(prompt.contextItems)).toContain(channelNote.note);
  expect(promptText(prompt.contextItems)).toContain(memory.content);
  expect(promptText(prompt.contextItems)).not.toContain(sampleIn);
  expect(promptText(prompt.contextItems)).not.toContain(sampleOut);
  personalMemories.mockClear();
  await fixture.say(other.user, "What instrument do I play?");
  await waitForVoiceTurn(session);
  expect(personalMemories.mock.calls.map(([userId]) => userId)).toEqual([otherMemory.user_id]);
  const nextPrompt = promptText(generate.mock.calls[1][2].contextItems);
  expect(nextPrompt).toContain("Can you look up when the match starts?");
  expect(nextPrompt).toContain(otherMemory.content);
  expect(nextPrompt).not.toContain(memory.content);
  personalMemories.mockClear();
  await fixture.moveRoom(null);
  spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.PARTIAL);
  await fixture.moveRoom(room);
  await fixture.say(speaker.user, "What do you remember?");
  await waitForVoiceTurn(session);
  expect(generate).toHaveBeenCalledTimes(3);
  expect(namingReads).toEqual([1, 2]);
  expect(personalMemories).not.toHaveBeenCalled();
  expect(promptText(generate.mock.calls[2][2].contextItems)).not.toContain(otherMemory.content);

  await fixture.control(leave);
  const file = send.mock.calls.flatMap(([payload]) => payload.files ?? [])[0];
  if (!file || typeof file !== "object" || file instanceof Attachment || !("attachment" in file)) {
    throw new Error("Expected a Markdown attachment");
  }
  const { attachment } = file;
  if (!Buffer.isBuffer(attachment)) throw new Error("Expected in-memory Markdown");
  const markdown = attachment.toString("utf8");
  expect(markdown).toContain(
    localizedCopy(
      "en-US",
      minimal ? "commands.voice.diagnostics.minimal_on" : "commands.voice.diagnostics.minimal_off",
    ),
  );
});

test.each([
  "logs",
  "none",
  "room",
] as const)("a fetch notice follows transcript permissions with destination %s", async (destination) => {
  const roomPosts = destination === "room";
  const logsId = "222222222222222223";
  const persona = createPersona({
    persona_llm: createLlmRow({ llm_id: 14, llm_codename: "fixture-warmup-model" }),
    speech_voice_design_prompt: "A gentle voice",
    config: {
      voice_transcript_chat_mode: roomPosts,
      thought_log_channel_disc_id: destination === "logs" ? logsId : null,
      tool_notice_verbosity: "verbose",
    },
  });
  const fixture = await joinFromTextChannel({ persona });
  const logs = { ...fixture.destination, id: logsId, type: ChannelType.GuildText } as unknown as VoiceChannel;
  spyOn(fixture.client.channels, "fetch").mockResolvedValue(logs);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: fixture.speaker.id }));
  spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const notice = spyOn(toolNoticeEmbeds, "sendStandardEmbed").mockResolvedValue(undefined);
  const generated = spyOn(chat, "tomoriChat").mockImplementation(async ({ manualStreamingContextOverrides }) => {
    if (!manualStreamingContextOverrides) throw new Error("Expected voice context");
    await sendFetchProgressNotice(
      {
        channel: fixture.room,
        client: fixture.client,
        tomoriState: persona,
        locale: "en-US",
        provider: "google",
        suppressProgressNotices: true,
        streamContext: { disableYouTubeProcessing: false, ...manualStreamingContextOverrides },
      },
      "https://example.test/match",
      "FetchUrlTool",
    );
    return "run";
  });
  await fixture.say(fixture.speaker.user, "Can you read the match report?");
  await waitForVoiceTurn(fixture.session);
  expect(generated).toHaveBeenCalledTimes(1);
  expect(notice.mock.calls.map(([channel]) => channel.id)).toEqual(
    destination === "none" ? [] : [destination === "logs" ? logsId : fixture.room.id],
  );
});

test.each([
  "wait",
  "reply already playing",
  "no clip for the language",
] as const)("tool-start wait audio in a committed turn with %s", async (scenario) => {
  const { session, clipRequest, speaker, ...fixture } = await joinFromTextChannel({
    clipOutput: () => ({
      en: [],
      ja: [],
      wait: {
        web_search: { en: ["Let me look that up."], ja: [] },
        fetch_url: { en: ["Let me read it."], ja: [] },
      },
    }),
  });
  await waitForStt(() => session.clips.preparation.kept === 2);
  expect(clipRequest).toHaveBeenCalledTimes(1);
  const selected = spyOn(session.clips, "nextWait");
  const dispatched: Buffer[] = [];
  let staged: Buffer | undefined;
  const silence = Buffer.from([0xf8, 0xff, 0xfe]);
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    staged = packet;
    return packet;
  });
  spyOn(session.connection, "dispatchAudio").mockImplementation(() => {
    if (!staged) return false;
    if (!staged.equals(silence)) dispatched.push(staged);
    staged = undefined;
    return true;
  });

  const toolFrames: Buffer[][] = [];
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async ({ manualStreamingContextOverrides }) => {
    const spoken = manualStreamingContextOverrides?.spokenTurn;
    if (!spoken || !(await spoken.admit())) throw new Error("Expected a committed voice turn");
    if (scenario === "reply already playing") {
      spoken.textTap("I am looking now.", true);
      await waitForStt(() => dispatched.length > 0);
    }
    spoken.onToolStart("web_search")?.();
    spoken.onToolStart("fetch_url")?.();
    for (const result of selected.mock.results) {
      if (result.type === "return" && result.value) toolFrames.push(result.value.frames);
    }
    spoken.textTap("The match is over.", true);
    return "run";
  });

  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: speaker.id }));
  await fixture.say(
    speaker.user,
    scenario === "no clip for the language" ? "試合はどうなった？" : "Can you check the match?",
  );
  await waitForVoiceTurn(session);
  expect(generate).toHaveBeenCalledTimes(1);
  if (scenario === "wait") {
    expect(selected.mock.calls).toEqual([["web_search", "en"]]);
    const clip = toolFrames[0] ?? [];
    expect(clip.length).toBeGreaterThan(0);
    expect(dispatched.slice(0, clip.length)).toEqual(clip);
    expect(dispatched.length).toBeGreaterThan(clip.length);
    expect(session.clips.nextWait("web_search", "en")).toBeUndefined();
  } else {
    expect(selected.mock.calls).toEqual(
      scenario === "reply already playing"
        ? []
        : [
            ["web_search", "ja"],
            ["fetch_url", "ja"],
          ],
    );
    expect(toolFrames).toEqual([]);
    expect(dispatched.length).toBeGreaterThan(0);
  }
  expect(session.history.at(-1)?.content).toBe(
    scenario === "reply already playing" ? "I am looking now. The match is over." : "The match is over.",
  );
});

test.each(["fast", "slow"] as const)("a %s reminder save in a voice turn", async (speed) => {
  const { session, speaker, say } = await joinFromTextChannel({
    clipOutput: () => ({ en: [], ja: [], generic_wait: { en: ["One sec."], ja: [] } }),
  });
  await waitForStt(() => session.clips.preparation.kept > 0);
  const clock = turnHoldClock(750);
  const selected = spyOn(session.clips, "nextWait");
  const packets = spyOn(session.connection, "prepareAudioPacket");
  let earlySelections: number | undefined;
  spyOn(chat, "tomoriChat").mockImplementation(async ({ manualStreamingContextOverrides }) => {
    const spoken = manualStreamingContextOverrides?.spokenTurn;
    if (!spoken || !(await spoken.admit())) throw new Error("Expected a committed voice turn");
    const finish = spoken.onToolStart("manage_task");
    clock.advance(749);
    earlySelections = selected.mock.calls.length;
    if (speed === "fast") spoken.recordReminder?.(1);
    clock.advance(1);
    if (speed === "slow") {
      const selection = selected.mock.results[0];
      const frames = selection?.type === "return" ? selection.value?.frames : undefined;
      if (!frames?.[0]) throw new Error("Expected a reminder wait clip");
      await waitForStt(() => packets.mock.calls.some(([frame]) => frame.equals(frames[0])));
      spoken.recordReminder?.(1);
    }
    finish?.();
    spoken.textTap("Your reminder is set.", true);
    return "run";
  });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: speaker.id }));
  await say(speaker.user, "Remind me to check the oven in a minute.");
  await waitForVoiceTurn(session);
  expect(earlySelections).toBe(0);
  expect(selected.mock.calls).toEqual(speed === "slow" ? [["manage_task", "en"]] : []);
  expect(session.history.at(-1)?.content).toBe("Your reminder is set.");
});

test("voice clips are prepared after joining, survive room moves, and are rebuilt on rejoin", async () => {
  const response = Promise.withResolvers<unknown>();
  const fixture = await joinFromTextChannel({ clipOutput: () => response.promise });
  const { session, clipRequest, order, destination, quota } = fixture;
  await waitForStt(() => clipRequest.mock.calls.length > 0);
  expect(order.indexOf("clips")).toBeGreaterThan(order.indexOf("gateway-confirmed"));
  expect(clipRequest.mock.calls[0][0]).toMatchObject({ apiKey: "fixture-key", privateOutput: true });
  expect(quota).toHaveBeenCalledTimes(2);
  expect(session.clips.next("backchannel", "en")).toBeUndefined();
  await fixture.moveBot(destination);
  await fixture.moveRoom(destination);
  response.resolve({ en: ["mm"], ja: [] });
  await waitForStt(() => session.clips.preparation.kept === 1);
  expect(clipRequest).toHaveBeenCalledTimes(1);
  expect(session.clips.next("backchannel", "en")?.length).toBeGreaterThan(0);
  expect(session.clips.next("backchannel", "ja")).toBeUndefined();
  await fixture.control(leave);
  expect(session.clips.next("backchannel", "en")).toBeUndefined();
  expect(clipRequest.mock.calls[0][0].abortSignal?.aborted).toBe(true);

  await fixture.moveBot(null);
  await fixture.moveRoom(fixture.room);
  clipRequest.mockResolvedValueOnce({ en: ["uh-huh", "oh"], ja: [] });
  fixture.transport.mockClear();
  await fixture.control(join);
  const rejoined = getVoiceSession(guildId);
  if (!rejoined) throw new Error("Expected a new voice session");
  await waitForStt(() => rejoined.clips.preparation.kept === 2);
  expect(clipRequest).toHaveBeenCalledTimes(2);
  const spoken = fixture.transport.mock.calls.flatMap(([url, init]) =>
    String(url).endsWith("/transcriptions") ? [] : [JSON.parse(String(init?.body)).text],
  );
  expect(spoken.slice(-2)).toEqual(["uh-huh", "oh"]);
});

test("a failed custom speech request for a voice clip produces one provider report", async () => {
  const response = Promise.withResolvers<unknown>();
  const { session, transport } = await joinFromTextChannel({ clipOutput: () => response.promise });
  const report = spyOn(providerErrors, "reportProviderFailure").mockResolvedValue(undefined);
  const detail = "Synthetic clip synthesis failure";
  transport.mockResolvedValueOnce(Response.json({ message: detail }, { status: 503 }));
  response.resolve({ en: ["mm", "oh"], ja: [] });

  await waitForStt(() => session.clips.preparation.kept === 1);
  const reports = report.mock.calls.filter(([entry]) => entry.detail?.includes(detail));
  expect(reports).toHaveLength(1);
  expect(reports[0]?.[0]).toMatchObject({ dimensions: { provider: "tts-voice-design" } });
});

test("tool waits rotate heard phrases across pools and turns", async () => {
  const { session } = await joinFromTextChannel({
    clipOutput: () => ({
      en: [],
      ja: [],
      generic_wait: { en: ["Gimme a sec.", "Hold on."], ja: [] },
      wait: { manage_task: { en: ["Setting that now.", "Adding a reminder."], ja: [] } },
    }),
  });
  await waitForStt(() => session.clips.preparation.kept === 4);
  spyOn(Math, "random").mockReturnValue(0);
  const play = (cue: "manage_task" | "channel_read" | "channel_send") => {
    const clip = session.clips.nextWait(cue, "en");
    if (!clip) throw new Error("Expected a tool wait clip");
    clip.onStart();
    return clip.frames;
  };
  const unplayed = session.clips.nextWait("manage_task", "en");
  const reminder = play("manage_task");
  expect(unplayed?.frames).toBe(reminder);
  const selections = [reminder, play("channel_read"), play("manage_task"), play("channel_send")];
  expect(new Set(selections).size).toBe(selections.length);
  expect(play("manage_task")).toBe(reminder);
});

test("a wait phrase recorded in two pools counts once in each language", async () => {
  const { session } = await joinFromTextChannel({
    clipOutput: () => ({
      en: [],
      ja: [],
      generic_wait: { en: ["One sec."], ja: ["ちょっと待って。"] },
      wait: { web_search: { en: ["ONE SEC!"], ja: ["ちょっと待って！"] } },
    }),
  });
  await waitForStt(() => session.clips.preparation.kept === 4);
  for (const language of ["en", "ja"] as const) {
    const first = session.clips.nextWait("fetch_url", language);
    expect(first).toBeDefined();
    first?.onStart();
  }
  for (const language of ["en", "ja"] as const) {
    expect(session.clips.nextWait("web_search", language)).toBeUndefined();
    expect(session.clips.nextWait("fetch_url", language)).toBeUndefined();
  }
});

test.each(["personal", "server"] as const)("clip usage follows the successful warm-up owner (%s)", async (owner) => {
  const fixture = await voiceJoinFixture({
    clipOutput: (request) => {
      request.onUsage?.({ inputTokens: 100, outputTokens: 10, costUsd: 0.01 });
      return { en: [], ja: [] };
    },
  });
  const server = await credentials.resolveCapabilityCredentials(1, "text");
  const personal = userSavedProviderConfigSchema.parse({
    ...server.savedConfig,
    user_id: 1,
    api_key: Buffer.from("personal-fixture-key"),
    enabled_capabilities: ["text"],
  });
  spyOn(llmProviderRepo, "loadUserSavedProviderConfigs").mockResolvedValue([personal]);
  spyOn(llmProviderRepo, "loadPersonalFallbackSettings").mockResolvedValue({
    fallback_model_refs: [],
    model_randomizer_enabled: false,
  });
  fixture.textCredentials.mockResolvedValue({ ...server, usageContext: { credentialScope: "server" } });
  spyOn(credentials, "resolvePersonalCapabilityCredentials").mockResolvedValue({
    ...server,
    savedConfig: personal,
    apiKey: "personal-fixture-key",
    source: "personal",
    usageContext: { credentialScope: "personal" },
  });
  if (owner === "server")
    fixture.stream.mockResolvedValueOnce({
      status: "error",
      data: { type: "api_error", code: "401", message: "private text rejection", retryable: false },
      providerFailureReported: true,
    });

  const usage = mock<providerUsage.ProviderUsageReporter>(() => {});
  const restoreReporter = providerUsage.registerProviderUsageReporter(usage);
  try {
    await fixture.run();
    await waitForStt(() => usage.mock.calls.length > 0);
  } finally {
    restoreReporter();
  }
  const request = fixture.clipRequest.mock.calls[0]?.[0];
  const successfulProbe = fixture.stream.mock.calls.at(-1)?.[3];
  expect(JSON.stringify(fixture.calls)).not.toContain(localizedCopy("en-US", "commands.voice.join.text_access_denied"));
  expect(request).toMatchObject({ model: successfulProbe?.model, apiKey: successfulProbe?.apiKey });
  expect(usage).toHaveBeenCalledWith(
    { credentialScope: owner },
    expect.objectContaining({ costUsd: 0.01, surface: "voice_call" }),
  );
  expect(fixture.quota).toHaveBeenCalledTimes(owner === "server" ? 2 : 0);
});

test.each([
  "{invalid JSON",
  { en: [], ja: [] },
])("a malformed or empty clip reply leaves the call quiet (%p)", async (output) => {
  const fixture = await joinFromTextChannel({ clipOutput: () => output });
  await waitForStt(() => fixture.clipRequest.mock.calls.length > 0);
  await Bun.sleep(0);
  expect(fixture.order.filter((event) => event === "speech")).toHaveLength(1);
  expect(fixture.session.clips.next("backchannel", "en")).toBeUndefined();
  expect(fixture.session.clips.next("backchannel", "ja")).toBeUndefined();
});

test.each([
  {
    en: ["mm"],
    ja: [],
    minimum: 200,
    delay: 300,
    hold: "I was thinking, um",
    resume: "We could try, um",
    end: "Would tomorrow work?",
  },
  {
    en: [],
    ja: ["うん"],
    minimum: 150,
    delay: 200,
    hold: "ちょっと待って",
    resume: "考えていて、",
    end: "明日はどう？",
  },
])("listener clips respect the speech minimum, pause delay, and spacing ($delay ms)", async (example) => {
  const fixture = await joinFromTextChannel({
    transcripts: true,
    clipOutput: () => ({ en: example.en, ja: example.ja }),
  });
  const { session, speaker, transport } = fixture;
  await waitForStt(() => session.clips.preparation.kept === 1);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const captions = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const clock = turnHoldClock(example.delay);
  let dispatches = 0;
  let staged = false;
  const silence = Buffer.from([0xf8, 0xff, 0xfe]);
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    staged = !packet.equals(silence);
    return packet;
  });
  spyOn(session.connection, "dispatchAudio").mockImplementation(() => {
    if (staged) dispatches++;
    staged = false;
    return true;
  });
  const admitted = Promise.withResolvers<string>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    if (await input.manualStreamingContextOverrides?.spokenTurn?.admit()) admitted.resolve(input.message.content);
    return "run";
  });
  const initial = example.en.length ? "I wonder, um" : "考えていて、";
  const texts = [initial, example.hold, example.resume, example.end];
  transport.mockImplementation(async () => Response.json({ text: texts.shift() }));
  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio(example.minimum - 1) });
  clock.advance(example.delay);
  expect(session.player.state.status).toBe(AudioPlayerStatus.Idle);
  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
  clock.advance(example.delay - 1);
  expect(session.player.state.status).toBe(AudioPlayerStatus.Idle);
  clock.advance(1);
  await waitForStt(() => dispatches > 0);
  expect(session.history).toEqual([]);
  expect(captions).not.toHaveBeenCalled();

  microphoneTurn(session, speaker.id);
  const sentBeforeResume = dispatches;
  await waitForStt(() => generate.mock.calls.some(([input]) => input.message.content.endsWith(example.resume)));
  clock.advance(example.delay);
  await Bun.sleep(40);
  expect(dispatches).toBe(sentBeforeResume);

  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
  expect(await admitted.promise).toBe([initial, example.hold, example.resume, example.end].join(" "));
  await waitForVoiceTurn(session);
  expect(session.history.map(({ content }) => content)).toEqual([
    [initial, example.hold, example.resume, example.end].join(" "),
  ]);
  expect(captions.mock.calls.map((call) => call[3])).toEqual([initial, example.hold, example.resume, example.end]);
});

test("an early incomplete score uses the previous segment's script while the transcript is pending", async () => {
  process.env.VOICE_TURN_DETECTOR_BASE_URL = "http://127.0.0.1:8023";
  const { session, speaker, transport } = await joinFromTextChannel({ clipOutput: () => ({ en: ["mm"], ja: [] }) });
  await waitForStt(() => session.clips.preparation.kept === 1);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const clock = turnHoldClock(300);
  const model = stubGlobalFetch(() => Response.json({ probability: 0.1 }));
  spyOn(chat, "tomoriChat").mockResolvedValue("run");
  const final = Promise.withResolvers<Response>();
  transport
    .mockImplementationOnce(async () => Response.json({ text: "I was thinking, um" }))
    .mockImplementationOnce(() => final.promise);
  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
  const pending = session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio(180) });
  await waitForStt(() => model.mock.calls.length === 2);
  await Bun.sleep(0);
  expect(session.player.state.status).toBe(AudioPlayerStatus.Idle);
  clock.advance(300);
  await waitForStt(() => session.player.state.status === AudioPlayerStatus.Playing);
  final.resolve(Response.json({ text: "Did you see it?" }));
  await pending;
});

test.each(["transcript", "dispatch"] as const)("listener feedback skips a late %s", async (late) => {
  const fixture = await joinFromTextChannel({ diagnostics: true, clipOutput: () => ({ en: ["mm"], ja: [] }) });
  const { session, speaker, transport, send } = fixture;
  await waitForStt(() => session.clips.preparation.kept === 1);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  spyOn(chat, "tomoriChat").mockResolvedValue("run");
  const clock = turnHoldClock(300, 999);
  let stagedClip = false;
  let stagedAudio = false;
  let dispatched = 0;
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    stagedAudio = !packet.equals(Buffer.from([0xf8, 0xff, 0xfe]));
    if (stagedAudio && !stagedClip) {
      stagedClip = true;
      clock.advance(701);
    }
    return packet;
  });
  spyOn(session.connection, "dispatchAudio").mockImplementation(() => {
    if (stagedAudio) dispatched++;
    stagedAudio = false;
    return true;
  });
  const transcript = Promise.withResolvers<Response>();
  transport.mockImplementation(() => transcript.promise);
  const waiting = session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio(200) });
  if (late === "transcript") clock.advance(1_001);
  transcript.resolve(Response.json({ text: "I'm thinking, um" }));
  await waiting;
  if (late === "dispatch") {
    clock.advance(300);
    await waitForStt(() => stagedClip && session.player.state.status === AudioPlayerStatus.Idle);
  }
  expect(dispatched).toBe(0);
  expect(session.player.state.status).toBe(AudioPlayerStatus.Idle);
  await fixture.control(leave);
  const report = send.mock.calls.flatMap(([message]) => message.files ?? []).at(-1);
  expect(report).toMatchObject({ name: "voice-latency.md" });
  if (!report || typeof report !== "object" || report instanceof Attachment || !("attachment" in report)) {
    throw new Error("Expected diagnostics file");
  }
  expect(report.attachment.toString()).toContain(
    localizedCopy("en-US", "commands.voice.diagnostics.backchannel_summary", {
      requests: 1,
      kept: 1,
      played: 0,
      late: 1,
    }),
  );
});

test("a continuation discards the early reply and its quota reservation", async () => {
  const { session, speaker, transport, quota, send } = await joinFromTextChannel({
    transcripts: true,
    diagnostics: true,
  });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const clock = turnHoldClock();
  const firstReply = Promise.withResolvers<void>();
  const secondStt = Promise.withResolvers<void>();
  const finalTranscript = Promise.withResolvers<Response>();
  const answered = Promise.withResolvers<string>();
  const captions = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const reservation = { quotaDate: "2026-01-01", userCounted: true, serverwidePeriodStart: null };
  quota.mockResolvedValueOnce({ allowed: true, reservation });
  const releaseQuota = spyOn(textQuota, "releaseTextQuota").mockResolvedValue(undefined);
  const stt = transport
    .mockClear()
    .mockResolvedValueOnce(Response.json({ text: "I found it." }))
    .mockImplementationOnce(async () => {
      secondStt.resolve();
      return finalTranscript.promise;
    });
  const discardedText = "A reply nobody should hear.";
  const generated = spyOn(chat, "tomoriChat")
    .mockImplementationOnce(async ({ manualStreamingContextOverrides: overrides }) => {
      const spoken = overrides?.spokenTurn;
      if (!spoken) throw new Error("Expected a spoken turn");
      spoken.textTap(discardedText, true);
      firstReply.resolve();
      expect(await spoken.canPublishText()).toBe(false);
      return "run";
    })
    .mockImplementationOnce(async (input) => {
      if (await input.manualStreamingContextOverrides?.spokenTurn?.admit()) answered.resolve(input.message.content);
      return "run";
    });

  microphoneTurn(session, speaker.id);
  await firstReply.promise;
  clock.advance(300);
  expect(session.history).toHaveLength(0);
  expect(captions).not.toHaveBeenCalled();
  expect(releaseQuota).not.toHaveBeenCalled();
  microphoneTurn(session, speaker.id);
  await secondStt.promise;
  expect(stt).toHaveBeenCalledTimes(2);
  expect(releaseQuota).toHaveBeenCalledWith(1, speaker.id, reservation);
  expect(generated.mock.calls[0]?.[0].manualStreamingContextOverrides?.abortSignal?.aborted).toBe(true);
  expect(await generated.mock.calls[0]?.[0].manualStreamingContextOverrides?.spokenTurn?.replyHeard).toBeNull();
  expect(session.history).toHaveLength(0);
  expect(captions).not.toHaveBeenCalled();
  finalTranscript.resolve(Response.json({ text: "What's it for?" }));
  expect(await answered.promise).toBe("I found it. What's it for?");
  await waitForVoiceTurn(session);
  expect(generated).toHaveBeenCalledTimes(2);
  expect(session.history.map(({ content }) => content)).toEqual(["I found it. What's it for?"]);
  expect(captions.mock.calls.map((call) => call[3])).toEqual(["I found it.", "What's it for?"]);
  expect(stt.mock.calls.every(([url]) => String(url).endsWith("/transcriptions"))).toBe(true);
  await session.room.diagnostics?.postReport();
  const report = send.mock.calls.flatMap(([payload]) => payload.files ?? []).at(-1);
  if (
    typeof report !== "object" ||
    !report ||
    report instanceof Attachment ||
    !("attachment" in report) ||
    !Buffer.isBuffer(report.attachment)
  ) {
    throw new Error("Expected the latency report");
  }
  expect(report.attachment.toString("utf8")).toContain(
    localizedCopy("en-US", "commands.voice.diagnostics.speculative_summary", {
      hold: localizedCopy("en-US", "commands.voice.diagnostics.hold_neutral"),
      started: 1,
      discarded: 1,
    }),
  );
  expect(report.attachment.toString("utf8")).not.toContain(discardedText);
});

test("early replies shorten only eligible pauses and leave two ordinary turns between attempts", async () => {
  const { session, speaker, transport } = await joinFromTextChannel();
  const clock = turnHoldClock(450);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  spyOn(Math, "random").mockReturnValue(0.1);
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    return "run";
  });
  for (const [text, hold] of [
    ["Give me a sec", 10000],
    ["I was going to", 2500],
    ["That sounds familiar", 450],
    ["I found another", 700],
    ["That one is mine", 700],
    ["I agree with that", 450],
  ] as const) {
    transport.mockResolvedValueOnce(Response.json({ text }));
    await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
    await waitForStt(() => generate.mock.lastCall?.[0].message.content === text);
    clock.advance(hold - 1);
    await Bun.sleep(0);
    expect(session.history.some((entry) => entry.content === text)).toBe(false);
    clock.advance(1);
    await waitForVoiceTurn(session);
    expect(session.history.at(-1)?.content).toBe(text);
  }
});

test("a neutral turn generates during the hold and plays the same reply at commit", async () => {
  const { session, speaker, transport, send } = await joinFromTextChannel({ diagnostics: true });
  const clock = turnHoldClock(400);
  spyOn(Math, "random").mockReturnValue(0.9);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const stt = transport.mockClear().mockResolvedValueOnce(Response.json({ text: "I found it." }));
  const generated = Promise.withResolvers<void>();
  const reply = "You can read it now.";
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    clock.advance(50);
    input.manualStreamingContextOverrides?.spokenTurn?.textTap(reply, true);
    generated.resolve();
    await input.manualStreamingContextOverrides?.spokenTurn?.waitForCommit?.();
    return "run";
  });
  const played = once(session.player, AudioPlayerStatus.Idle);
  const audio = voiceSegmentAudio();
  clock.advance(100);
  await session.onSegment?.({
    userId: speaker.id,
    ...audio,
    firstPacketAt: audio.firstPacketAt - 200,
    lastSpeechPacketAt: audio.lastPacketAt - 200,
    trailingSilenceFrames: 10,
  });
  await generated.promise;
  clock.advance(349);
  await Bun.sleep(0);
  expect(stt).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(session.history).toHaveLength(0);
  expect(session.player.state.status).toBe(AudioPlayerStatus.Idle);
  clock.advance(1);
  await played;
  await waitForVoiceTurn(session);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(session.history.map(({ content }) => content)).toEqual(["I found it.", reply]);
  await session.room.diagnostics?.postReport();
  const report = send.mock.calls.flatMap(([payload]) => payload.files ?? []).at(-1);
  if (
    typeof report !== "object" ||
    !report ||
    report instanceof Attachment ||
    !("attachment" in report) ||
    !Buffer.isBuffer(report.attachment)
  ) {
    throw new Error("Expected the latency report");
  }
  const row = report.attachment
    .toString("utf8")
    .split("\n")
    .find((line) => /^\| 1 \|/.test(line));
  const header = report.attachment
    .toString("utf8")
    .split("\n")
    .find((line) => line.includes(localizedCopy("en-US", "commands.voice.diagnostics.speculative_saved_column")));
  const column = header
    ?.split("|")
    .findIndex((cell) => cell.trim() === localizedCopy("en-US", "commands.voice.diagnostics.speculative_saved_column"));
  expect(row?.split("|")[column ?? -1]?.trim()).toBe("50");
});

test("another speaker can commit while the first speaker is still holding their turn", async () => {
  const fixture = await joinFromTextChannel();
  const { session, speaker, transport } = fixture;
  const other = await fixture.addSpeaker("444444444444444445", "Bau");
  const clock = turnHoldClock();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  transport
    .mockClear()
    .mockResolvedValueOnce(Response.json({ text: "Mirri, hold on." }))
    .mockResolvedValueOnce(Response.json({ text: "Mirri, where did you find it?" }));
  const waiting = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const spoken = input.manualStreamingContextOverrides?.spokenTurn;
    if (!spoken) throw new Error("Expected a spoken turn");
    if (input.message.author.id === speaker.id) waiting.resolve();
    if ((await spoken.admit()) && input.message.author.id === other.id) answered.resolve();
    return "run";
  });

  microphoneTurn(session, speaker.id);
  await waiting.promise;
  microphoneTurn(session, other.id);
  await answered.promise;
  expect(generate.mock.calls[0]?.[0].manualStreamingContextOverrides?.abortSignal?.aborted).toBe(true);
  expect(session.history.map(({ authorId }) => authorId)).toEqual([other.id]);
  clock.advance(10_000);
  await waitForVoiceTurn(session);
  expect(session.history.map(({ authorId }) => authorId)).toEqual([other.id, speaker.id]);
});

test.each([
  "model first",
  "transcript first",
  "complete cue",
] as const)("the turn detector runs alongside transcription (%s)", async (order) => {
  process.env.VOICE_TURN_DETECTOR_BASE_URL = "http://127.0.0.1:8023";
  const { session, speaker, transport } = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const clock = turnHoldClock();
  const modelStarted = Promise.withResolvers<void>();
  const modelResponse = Promise.withResolvers<Response>();
  const sttStarted = Promise.withResolvers<void>();
  const sttResponse = Promise.withResolvers<Response>();
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  stubGlobalFetch(() => {
    modelStarted.resolve();
    return modelResponse.promise;
  });
  transport.mockClear().mockImplementation(() => {
    sttStarted.resolve();
    return sttResponse.promise;
  });

  const audio = voiceSegmentAudio();
  clock.advance(100);
  const transcribing = session.onSegment?.({ userId: speaker.id, ...audio });
  await Promise.all([modelStarted.promise, sttStarted.promise]);
  if (order === "model first") {
    modelResponse.resolve(Response.json({ probability: 1 }));
    await Bun.sleep(0);
    expect(generate).not.toHaveBeenCalled();
  }
  sttResponse.resolve(Response.json({ text: order === "complete cue" ? "Did you see it?" : "I found it." }));
  await transcribing;
  await waitForStt(() => generate.mock.calls.length > 0);
  if (order === "transcript first") expect(session.history).toHaveLength(0);
  modelResponse.resolve(Response.json({ probability: order === "complete cue" ? 0 : 1 }));
  await waitForStt(() => generate.mock.calls.length > 0);
  await waitForVoiceTurn(session);
  expect(generate).toHaveBeenCalledTimes(1);
});

test("successive batch transcriptions start independently and join in speech order", async () => {
  const { session, speaker, transport } = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const first = Promise.withResolvers<Response>();
  const segment = spyOn(session, "onSegment");
  const generate = spyOn(chat, "tomoriChat").mockResolvedValue("run");
  transport
    .mockClear()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValueOnce(Response.json({ text: "Are we ready?" }));

  try {
    microphoneTurn(session, speaker.id);
    await waitForStt(() => transport.mock.calls.length === 1);
    microphoneTurn(session, speaker.id);
    await waitForStt(() => transport.mock.calls.length === 2);
    expect(generate).not.toHaveBeenCalled();
  } finally {
    first.resolve(Response.json({ text: "I found the map." }));
    await Promise.all(segment.mock.results.map(({ value }) => value));
  }
  await waitForVoiceTurn(session);
  expect(generate.mock.calls.map(([turn]) => turn.message.content)).toEqual(["I found the map. Are we ready?"]);
});

test("a caption waiting behind an earlier send respects the current whitelist", async () => {
  const { session, speaker, transport } = await joinFromTextChannel({ transcripts: true });
  turnHoldClock();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  let revoked = false;
  spyOn(access, "evaluateChatAccess").mockImplementation(async () => ({
    rejectedByWhitelist: revoked,
    whitelistStatus: null,
    personalSpotlightStatus: null,
    allowedPersonaIds: null,
    blockedPersonaIds: new Set(),
  }));
  spyOn(chat, "tomoriChat").mockImplementation(async ({ manualStreamingContextOverrides }) => {
    await manualStreamingContextOverrides?.spokenTurn?.admit();
    return "run";
  });
  const release = Promise.withResolvers<void>();
  const firstPosted = Promise.withResolvers<void>();
  const secondChecked = Promise.withResolvers<void>();
  const firstCaption = "I found the map.";
  const posted: string[] = [];
  spyOn(webhooks, "sendUserTranscriptViaWebhook").mockImplementation(
    async (_room, _name, _avatar, content, _signal, canPublish) => {
      if (await canPublish?.()) posted.push(content);
      if (content === firstCaption) {
        firstPosted.resolve();
        await release.promise;
      } else {
        secondChecked.resolve();
      }
      return null;
    },
  );
  transport
    .mockClear()
    .mockResolvedValueOnce(Response.json({ text: firstCaption }))
    .mockResolvedValueOnce(Response.json({ text: "Are we ready?" }));

  try {
    await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
    await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
    await firstPosted.promise;
    revoked = true;
  } finally {
    release.resolve();
  }
  await secondChecked.promise;
  expect(posted).toEqual([firstCaption]);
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
    .mockImplementationOnce(async () => Response.json({ text: "Mirri, what's the address?" }))
    .mockImplementationOnce(async () => Response.json({ text: "Mirri, which entrance?" }));
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const context = input.manualStreamingContextOverrides;
    if (!context?.abortSignal || !(await context.spokenTurn?.admit())) throw new Error("Expected voice admission");
    if (++questions === 1) {
      const finished = Promise.withResolvers<void>();
      context.abortSignal.addEventListener("abort", () => finished.resolve(), { once: true });
      started.resolve(context.abortSignal);
      await finished.promise;
    } else {
      admitted.resolve(context.spokenTurn?.history.map(({ content }) => content) ?? []);
      context.spokenTurn?.textTap("Use the east entrance.", true);
    }
    return "run";
  });

  microphoneTurn(session, speaker.id);
  const cancelled = await started.promise;
  const originalId = session.history[0]?.id;
  microphoneTurn(session, next.id);
  const turns = another
    ? ["Mirri, what's the address?", "Mirri, which entrance?"]
    : ["Mirri, what's the address? Mirri, which entrance?"];
  expect(await admitted.promise).toEqual(turns);
  await spoken;
  await waitForVoiceTurn(session);
  expect(cancelled.aborted).toBe(true);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(session.history.map(({ content }) => content)).toEqual([...turns, "Use the east entrance."]);
  expect(session.history[0]?.id).toBe(originalId);
  expect(caption.mock.calls.map((call) => call[3])).toEqual(["Mirri, what's the address?", "Mirri, which entrance?"]);
});

test.each([
  { text: "I meant the", delay: 300, roll: 0.24, plays: true },
  { text: "そうじゃなくて、その", delay: 200, roll: 0.24, plays: true },
  { text: "I meant the", delay: 300, roll: 0.25, plays: false },
  { text: "The one with", delay: 300, roll: 0, plays: false, resumes: true },
  { text: "Hold on", delay: 300, roll: 0, plays: false },
])("a cut-in gets one chance at a listening sound ($text, roll $roll)", async ({
  text,
  delay,
  roll,
  plays,
  resumes,
}) => {
  const { session, speaker, transport, say } = await joinFromTextChannel({
    mode: "minimal",
    clipOutput: () => ({ en: ["mm"], ja: ["うん"] }),
  });
  await waitForStt(() => session.clips.preparation.kept === 2);
  const trailingSilenceMs = 80;
  const clock = turnHoldClock(delay, delay - trailingSilenceMs);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  transport.mockImplementation(async (input) =>
    String(input).endsWith("/transcriptions")
      ? Response.json({ text })
      : new Response(new Uint8Array(createSpeechWav(0.8)), { headers: { "content-type": "audio/wav" } }),
  );
  spyOn(chat, "tomoriChat").mockImplementation(async ({ manualStreamingContextOverrides }) => {
    const spoken = manualStreamingContextOverrides?.spokenTurn;
    if (spoken && (await spoken.admit())) spoken.textTap("The path follows the river.", true);
    return "run";
  });
  const packets = spyOn(session.connection, "prepareAudioPacket");
  await say(speaker.user, "Tell me a story.");
  await waitForStt(
    () => packets.mock.calls.filter(([packet]) => !packet.equals(Buffer.from([0xf8, 0xff, 0xfe]))).length >= 3,
  );
  const play = spyOn(session.player, "play");
  const random = spyOn(Math, "random").mockReturnValue(roll);
  clock.advance(500);
  const audio = voiceSegmentAudio();
  clock.advance(trailingSilenceMs);
  await session.onSegment?.({
    userId: speaker.id,
    ...audio,
    lastPacketAt: performance.now(),
    trailingSilenceFrames: trailingSilenceMs / 20,
  });
  const history = [...session.history];
  clock.advance(delay - trailingSilenceMs - 1);
  await Bun.sleep(0);
  expect(play).not.toHaveBeenCalled();
  if (resumes) microphoneTurn(session, speaker.id, 8);
  clock.advance(1);
  if (plays) {
    await waitForStt(() => play.mock.calls.length > 0 && session.player.state.status === AudioPlayerStatus.Playing);
    expect(session.history).toEqual(history);
  } else {
    await Bun.sleep(0);
    expect(play).not.toHaveBeenCalled();
    random.mockReturnValue(0);
    transport.mockResolvedValueOnce(Response.json({ text: "I was thinking, um" }));
    await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
    clock.advance(delay);
    await Bun.sleep(0);
    expect(play).not.toHaveBeenCalled();
  }
});

test("the third consecutive cut-in by one speaker plays a cached reaction before the answer", async () => {
  const { session, speaker, addSpeaker, say, transport } = await joinFromTextChannel({
    mode: "minimal",
    clipOutput: () => ({ en: [], ja: [], interruption: { en: [], ja: ["ちょっと待ってね"] } }),
  });
  await waitForStt(() => session.clips.preparation.kept === 1);
  const other = await addSpeaker("444444444444444445", "Bau");
  const reaction = session.clips.next("interruption", "ja");
  if (!reaction?.length) throw new Error("Expected Japanese interruption audio");
  const nextClip = spyOn(session.clips, "next");
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  transport.mockImplementation(async (input) =>
    String(input).endsWith("/transcriptions")
      ? Response.json({ text: "Mirri、それからどうなった？", language: "ja" })
      : new Response(new Uint8Array(createSpeechWav(0.8)), { headers: { "content-type": "audio/wav" } }),
  );
  const packets = spyOn(session.connection, "prepareAudioPacket");
  const reply = "The path follows the river.";
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async ({ manualStreamingContextOverrides }) => {
    const spoken = manualStreamingContextOverrides?.spokenTurn;
    if (spoken && (await spoken.admit())) spoken.textTap(reply, true);
    return "run";
  });
  await say(speaker.user, "Tell me a story.");
  let replyNumber = 1;
  for (const participant of [speaker, speaker, other, other, other]) {
    await waitForStt(() => generate.mock.calls.length === replyNumber);
    packets.mockClear();
    await waitForStt(
      () => packets.mock.calls.filter(([packet]) => !packet.equals(Buffer.from([0xf8, 0xff, 0xfe]))).length >= 3,
    );
    expect(nextClip.mock.calls).toEqual([]);
    packets.mockClear();
    microphoneTurn(session, participant.id, 30);
    replyNumber++;
  }
  await waitForStt(() => generate.mock.calls.length === replyNumber);
  await waitForVoiceTurn(session);
  expect(nextClip.mock.calls).toEqual([["interruption", "ja"]]);
  const first = packets.mock.calls.findIndex(([frame]) => frame.equals(reaction[0]));
  expect(first).toBeGreaterThanOrEqual(0);
  expect(packets.mock.calls.slice(first, first + reaction.length).map(([frame]) => frame)).toEqual(reaction);
  expect(session.history.at(-1)?.content).toBe(reply);
});

test.each([
  { cutIn: "Yeah, yeaaah!", long: true, same: true, typed: true },
  { cutIn: "うんうん", long: true },
  { cutIn: "Mirri、ううん", long: true, newTurn: true },
  { cutIn: "wait", long: true, same: true, newTurn: true },
  { cutIn: "Mirri, hold on", long: true, newTurn: true, wait: true },
  { cutIn: "Mirri, really? Since when?", long: true, newTurn: true },
  { cutIn: "Yeah, but wait.", long: true, same: true, continueTurn: true },
  { cutIn: "Open the door?", same: true, afterGrace: true, newTurn: true },
  { cutIn: "It's for tonight?", same: true, fromTyped: true, continueTurn: true },
  { cutIn: "yeah", question: true, answerQuestion: true, newTurn: true },
  { cutIn: "Yeah.", question: true },
  { cutIn: "[laughter].", long: true, same: true, laugh: true },
])("handles $cutIn during a spoken reply", async (scenario) => {
  const fixture = await joinFromTextChannel({ transcripts: true });
  const { session, speaker, transport } = fixture;
  const next = scenario.same ? speaker : await fixture.addSpeaker("444444444444444445", "Bau");
  const clock = turnHoldClock();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const initial = "Mirri, where is the cabin?";
  const opening = scenario.question ? "Want to hear the rest?" : "We found the cabin.";
  const middle = "The bright lanterns clearly marked the winding path through the forest.";
  const ending = "The key was under the door.";
  const finalTranscript = Promise.withResolvers<Response>();
  let transcripts = scenario.fromTyped ? 1 : 0;
  transport.mockImplementation(async (input, init) => {
    if (String(input).endsWith("/transcriptions")) {
      switch (++transcripts) {
        case 1:
          return Response.json({ text: initial });
        case 2:
          return finalTranscript.promise;
        default:
          return Response.json({ text: "Mirri, can we go there?" });
      }
    }
    const script = (JSON.parse(String(init?.body)) as { text: string }).text;
    return new Response(new Uint8Array(createSpeechWav(script === middle ? 1.4 : 0.2)), {
      headers: { "content-type": "audio/wav" },
    });
  });
  let staged = false;
  let dispatched = 0;
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    staged = !packet.equals(Buffer.from([0xf8, 0xff, 0xfe]));
    return packet;
  });
  spyOn(session.connection, "dispatchAudio").mockImplementation(() => {
    if (staged) dispatched++;
    staged = false;
    return true;
  });
  const interrupts = scenario.newTurn || scenario.continueTurn;
  const first = Promise.withResolvers<AbortSignal>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const context = input.manualStreamingContextOverrides;
    if (!context?.abortSignal || !(await context.spokenTurn?.admit())) throw new Error("Expected voice admission");
    if (input.message.content === initial) {
      first.resolve(context.abortSignal);
      context.spokenTurn?.textTap("Mir");
      context.spokenTurn?.textTap(
        scenario.answerQuestion ? `ri: Mirri：${opening}` : `ri: Mirri：${opening}\nMirri: ${middle} ${ending}`,
        !scenario.answerQuestion,
      );
      if (interrupts) {
        const finished = Promise.withResolvers<void>();
        context.abortSignal.addEventListener("abort", () => finished.resolve(), { once: true });
        await finished.promise;
      }
    }
    return "run";
  });
  if (scenario.fromTyped) await fixture.say(speaker.user, initial);
  else microphoneTurn(session, speaker.id);
  const signal = await first.promise;
  await waitForStt(() => dispatched >= (scenario.answerQuestion ? 10 : 31));
  if (scenario.afterGrace) clock.advance(1_000);
  const historyId = session.history[0]?.id;
  const frames = voiceSegmentAudio(scenario.long ? 30 : 12).frames;
  emitMicrophonePackets(session, next.id, frames.slice(0, -1));
  if (scenario.long) {
    const before = dispatched;
    await waitForStt(() => dispatched > before);
    expect(session.player.state.status).toBe(AudioPlayerStatus.Playing);
  }
  emitMicrophonePackets(session, next.id, frames.slice(-1));
  if (scenario.long) await waitForStt(() => session.player.state.status === AudioPlayerStatus.Paused);
  else expect(session.player.state.status).toBe(AudioPlayerStatus.Playing);
  session.connection.receiver.speaking.emit("end", next.id);
  await waitForStt(() => transcripts === 2);
  expect(session.pendingTurn).toBeNull();
  expect(signal.aborted).toBe(false);
  if (scenario.typed) {
    await fixture.say(speaker.user, "Can you repeat the directions?");
    expect(session.pendingTurn?.transcript).toBe("Can you repeat the directions?");
    expect(generate).toHaveBeenCalledTimes(1);
  }
  finalTranscript.resolve(Response.json({ text: scenario.cutIn }));

  if (interrupts) {
    await waitForStt(() => signal.aborted);
    if (scenario.wait) {
      clock.advance(9_999);
      expect(generate).toHaveBeenCalledTimes(2);
      expect(session.history.find((entry) => entry.content === scenario.cutIn)).toBeUndefined();
      clock.advance(1);
    } else if (!scenario.question) {
      clock.advance(700);
    }
    await waitForStt(() => generate.mock.calls.length === 2);
    await waitForVoiceTurn(session);
    const response = generate.mock.calls[1]?.[0];
    const expected = scenario.continueTurn ? `${initial} ${scenario.cutIn}` : scenario.cutIn;
    expect(response?.message.content).toBe(expected);
    const history = session.history.filter(({ authorType }) => authorType === "user");
    expect(history.map(({ content }) => content)).toEqual(scenario.continueTurn ? [expected] : [initial, expected]);
    expect(history[0]?.id).toBe(historyId);
    const interrupted = session.history.find(({ authorType }) => authorType === "persona")?.content;
    if (!interrupted) throw new Error("Expected interrupted reply in call history");
    expect(await generate.mock.calls[0]?.[0].manualStreamingContextOverrides?.spokenTurn?.replyHeard).toBe(interrupted);
    const [heard, marker] = interrupted.split("\n");
    if (scenario.answerQuestion) expect(heard).toBe(opening);
    else expect(heard).toStartWith(`${opening} The bright`);
    expect(heard).not.toContain("through the forest");
    expect(heard).not.toContain(ending);
    expect(marker).toMatch(/^\[System: .+\]$/);
    const promptHistory = response?.manualStreamingContextOverrides?.spokenTurn?.history;
    expect(promptHistory?.find(({ authorType }) => authorType === "persona")?.content).toBe(interrupted);
    const notes = response?.injectedContextItems?.flatMap(({ parts }) => parts);
    expect(notes?.some((part) => part.type === "text" && part.text.includes(heard))).toBe(false);
    expect(caption.mock.calls.map(([, , , transcript]) => transcript)).toEqual([initial, scenario.cutIn]);
    if (scenario.continueTurn) {
      await fixture.say(speaker.user, "Which path should we take?");
      await waitForVoiceTurn(session);
      const next = generate.mock.calls.at(-1)?.[0].manualStreamingContextOverrides?.spokenTurn;
      if (!next) throw new Error("Expected a follow-up voice turn");
      const history = await next.selectStmHistory([...next.history]);
      expect(history?.map(({ content }) => content)).toContain(initial);
      expect(history?.map(({ content }) => content)).not.toContain(expected);
    }
  } else {
    if (scenario.long) await waitForStt(() => session.player.state.status === AudioPlayerStatus.Playing);
    await waitForVoiceTurn(session);
    expect(signal.aborted).toBe(false);
    expect(session.history.map(({ content }) => content)).toEqual([
      initial,
      `${opening} ${middle} ${ending}`,
      ...(scenario.typed ? ["Can you repeat the directions?"] : []),
    ]);
    if (scenario.laugh) {
      microphoneTurn(session, next.id);
      await waitForStt(() => generate.mock.calls.length === 2);
      expect(generate.mock.calls[1]?.[0].message.content).toBe("[laugh] Mirri, can we go there?");
    }
  }
}, 10_000);

test.each([
  "interruption",
  "move",
  "speaker departure",
  "leave",
] as const)("an active call stores the heard reply on %s during generation", async (end) => {
  const persona = createPersona({
    persona_llm: createLlmRow({ llm_id: 14, llm_codename: "fixture-warmup-model" }),
    speech_voice_design_prompt: "A gentle voice",
    config: { api_key: Buffer.from("fixture-key"), voice_transcript_chat_mode: true, short_term_memory_enabled: true },
  });
  const { session, speaker, room, stream, transport, moveBot, destination, moveRoom } = await joinFromTextChannel({
    persona,
  });
  const extraction = spyOn(voiceMemories, "extractVoiceCallMemories").mockResolvedValue(undefined);
  const clock = turnHoldClock();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: speaker.id }));
  spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map());
  spyOn(userRepository, "getBlacklistedMemberIds").mockResolvedValue([]);
  spyOn(personaBlocks, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
  spyOn(keyRotation, "selectApiKey").mockResolvedValue({ apiKey: "fixture-key", rotationKeyId: null, isMainKey: true });
  spyOn(keyRotation, "hasAvailableRotationKey").mockResolvedValue(false);
  spyOn(cooldownRepository, "setMessageTriggerCooldownWithWhitelist").mockResolvedValue(undefined);
  spyOn(shortTermMemoryRepository, "getStmConfig").mockResolvedValue(null);
  spyOn(shortTermMemoryRepository, "getStmCategories").mockResolvedValue([]);
  spyOn(stm, "preWarmServerStmEntries").mockResolvedValue(undefined);
  spyOn(stm, "preWarmStmEntry").mockResolvedValue(undefined);
  const store = spyOn(stm, "storeShortTermMemory").mockResolvedValue(undefined);
  const increment = spyOn(stm, "incrementStmTurnCounter").mockResolvedValue(20);
  const summarize = spyOn(stmSummarizer, "startStmSummarizer").mockReturnValue(undefined);
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const utterance = "Where is the cabin?";
  const cutIn = "Can we stop here?";
  const opening = "We found the cabin.";
  const generated = `${opening} The trail continues past the bridge.`;
  transport.mockClear().mockImplementation(async (url, init) => {
    if (String(url).endsWith("/transcriptions")) return Response.json({ text: cutIn });
    const text = (JSON.parse(String(init?.body)) as { text: string }).text;
    const samples = new Int16Array(text === opening ? 8_000 : 32_000).fill(1_000);
    return new Response(new Uint8Array(encodeWavMono(samples, 16_000)), {
      headers: { "content-type": "audio/wav" },
    });
  });
  const running = Promise.withResolvers<SpokenTurn>();
  const finish = Promise.withResolvers<void>();
  stream.mockClear().mockImplementationOnce(async (...[, , , , , modelParts, , , , , context]) => {
    const spoken = context?.spokenTurn;
    if (!spoken) throw new Error("Expected a spoken turn");
    expect(context.suppressTextOutput).toBe(false);
    modelParts.push({ text: generated });
    spoken.textTap(generated, true);
    running.resolve(spoken);
    await finish.promise;
    return { status: "completed", accumulatedText: generated };
  });
  let prepared = false;
  let dispatched = 0;
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    prepared = !packet.equals(Buffer.from([0xf8, 0xff, 0xfe]));
    return packet;
  });
  spyOn(session.connection, "dispatchAudio").mockImplementation(() => {
    if (prepared) dispatched++;
    prepared = false;
    return true;
  });

  try {
    transport.mockResolvedValueOnce(Response.json({ text: utterance }));
    await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
    await waitForStt(() => stream.mock.calls.length > 0);
    const spoken = await running.promise;
    await waitForStt(() => dispatched >= 26);
    clock.advance(1_000);
    if (end === "interruption") microphoneTurn(session, speaker.id);
    if (end === "move") await moveBot(destination);
    if (end === "speaker departure") await moveRoom(null);
    if (end === "leave") stopVoiceSession(guildId, session);
    await waitForVoiceTurn(session);
    const heard = await spoken.replyHeard;
    if (!heard) throw new Error("Expected the dispatched prefix");
    expect(heard).toContain(opening);
    expect(heard.split("\n")).toHaveLength(2);
    expect(heard).not.toContain(generated);
    const transcript = end === "leave" ? extraction.mock.calls[0]?.[2] : session.memoryTranscript.take();
    expect(transcript?.find(({ kind }) => kind === "persona")?.content).toBe(heard);
    if (end !== "leave")
      expect(session.history.find(({ authorType }) => authorType === "persona")?.content).toBe(heard);
    expect(caption).toHaveBeenCalled();
    await waitForStt(() => store.mock.calls.length > 0);
    expect(store).toHaveBeenCalledTimes(1);
    expect(store.mock.calls[0]?.[1]).toBe(room.id);
    expect(store.mock.calls[0]?.[2].map(({ content }) => content)).toEqual([utterance, heard]);
    expect(increment.mock.calls).toEqual([[room.id, guildId, null, persona.persona_id]]);
    expect(summarize).toHaveBeenCalledWith(
      expect.objectContaining({ spoken: true, replies: [expect.objectContaining({ content: heard })] }),
    );
  } finally {
    finish.resolve();
  }
}, 10_000);

test("a short blip skips STT and a tags-only laugh reaches the next turn as a speech cue", async () => {
  const { session, speaker, transport } = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  turnHoldClock();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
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

async function voiceMemoryFixture(
  options: {
    logs?: boolean;
    asAlter?: boolean;
    privateRoom?: boolean;
    autoSave?: boolean;
    personalMemories?: boolean;
    structured?: boolean;
    output?: unknown;
  } = {},
) {
  const logId = "555555555555555557";
  const persona = createPersona({
    ...(options.asAlter ? { persona_id: 2, persona_lineage_id: 200, persona_nickname: "Neri", is_alter: true } : {}),
    speech_voice_design_prompt: "A gentle voice",
    config: {
      self_teaching_enabled: options.autoSave ?? true,
      personal_memories_enabled: options.personalMemories ?? true,
      thought_log_channel_disc_id: options.logs ? logId : null,
      private_channel_ids: options.privateRoom ? [roomId] : [],
    },
  });
  const fixture = await joinFromTextChannel({ persona, structuredMemoryModel: options.structured ?? true });
  const { session, speaker, room, client, transport } = fixture;
  const sendLog = mock(async (_payload: MessageCreateOptions) => ({}));
  if (options.logs) {
    client.channels.cache.set(logId, {
      ...room,
      id: logId,
      type: ChannelType.GuildText,
      send: sendLog,
    } as unknown as VoiceChannel);
  }
  const profile = (id: string) => createUserRow({ user_id: id === speaker.id ? 7 : 8, user_disc_id: id });
  spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) => profile(id));
  spyOn(userCache, "getCachedBlacklistStatusOrThrow").mockResolvedValue(false);
  spyOn(userRepository, "loadByDiscordId").mockImplementation(async (id) => profile(id));
  const privacy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
  spyOn(personaBlocks, "getCachedActiveBlocksForUser").mockResolvedValue([]);
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    return "run";
  });
  const existing = "{user} keeps bees.";
  const memory = "{user} starts a new job on Monday.";
  const shared = "The server holds game nights on Fridays.";
  spyOn(personalMemoryRepository, "loadForUserLineage").mockResolvedValue([
    personalMemorySchema.parse({ user_id: 7, persona_lineage_id: persona.persona_lineage_id, content: existing }),
  ]);
  spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockResolvedValue([
    serverMemorySchema.parse({
      server_id: persona.server_id,
      persona_lineage_id: persona.persona_lineage_id,
      content: shared,
      user_id: 7,
    }),
  ]);
  const savePersonal = spyOn(personalMemoryRepository, "addWithEviction").mockImplementation(
    async (id, lineage, content) => ({
      status: "saved",
      evicted: null,
      memory: personalMemorySchema.parse({ user_id: id, persona_lineage_id: lineage, content }),
    }),
  );
  const saveServer = spyOn(serverMemoryRepository, "addWithEviction").mockResolvedValue({
    status: "refused",
    currentCount: 100,
    limit: 100,
  });
  spyOn(statRepository, "recordStat").mockImplementation(() => {});
  const failure = spyOn(providerErrors, "reportProviderFailure").mockResolvedValue(undefined);
  const request = mock(
    async (_input: ProviderStructuredJsonRequest) =>
      options.output ?? {
        memories: [
          { scope: "personal", speaker: "speaker_1", memory: existing },
          { scope: "server", speaker: "speaker_1", memory: shared },
          { scope: "personal", speaker: "speaker_1", memory },
          { scope: "personal", speaker: "speaker_1", memory },
          { scope: "server", speaker: "speaker_1", memory: "The server meets on Sundays." },
          { scope: "personal", speaker: "unknown", memory: "A fact about an unknown person." },
        ],
      },
  );
  const callStructuredJSON: SupportsStructuredOutput["callStructuredJSON"] = async <T>(
    input: ProviderStructuredJsonRequest,
  ) => {
    input.onUsage?.({ inputTokens: 100, outputTokens: 18 });
    return { success: true, data: (await request(input)) as T };
  };
  spyOn(providerCapabilities, "resolveStructuredOutputCapability").mockResolvedValue({
    callStructuredJSON,
  } as NonNullable<Awaited<ReturnType<typeof providerCapabilities.resolveStructuredOutputCapability>>>);

  let background: Promise<void> | undefined;
  const extract = voiceMemories.extractVoiceCallMemories;
  const extraction = spyOn(voiceMemories, "extractVoiceCallMemories").mockImplementation(
    (...args) => (background = extract(...args)),
  );
  const clock = turnHoldClock(300_000);
  const speak = async (text = "I start my new job on Monday!", id = speaker.id) => {
    transport.mockResolvedValueOnce(Response.json({ text }));
    await session.onSegment?.({ userId: id, ...voiceSegmentAudio(8) });
    clock.advance(2_000);
    await waitForVoiceTurn(session);
  };
  const finish = async () => {
    expect(background).toBeDefined();
    await background;
  };
  return {
    ...fixture,
    speak,
    clock,
    finish,
    request,
    extraction,
    savePersonal,
    saveServer,
    sendLog,
    memory,
    existing,
    shared,
    privacy,
    failure,
  };
}

test.each([
  "leave",
  "empty room",
] as const)("post-call memory runs once after %s and uses only the logs channel", async (end) => {
  const fixture = await voiceMemoryFixture({ logs: true, asAlter: end === "leave" });
  const server = await credentials.resolveCapabilityCredentials(1, "text");
  fixture.textCredentials.mockResolvedValue({ ...server, usageContext: { credentialScope: "server" } });
  await fixture.speak();
  expect(fixture.request).not.toHaveBeenCalled();
  const usage = mock<providerUsage.ProviderUsageReporter>(() => {});
  const restoreReporter = providerUsage.registerProviderUsageReporter(usage);
  try {
    if (end === "leave") await fixture.control(leave);
    else {
      await fixture.moveRoom(null);
      fixture.clock.advance(300_000);
    }
    await fixture.finish();
  } finally {
    restoreReporter();
  }

  expect(stopVoiceSession(guildId, fixture.session)).toBe(false);
  expect(fixture.extraction).toHaveBeenCalledTimes(1);
  expect(fixture.request).toHaveBeenCalledTimes(1);
  const request = fixture.request.mock.calls[0]?.[0];
  expect(request).toMatchObject({ apiKey: "fixture-key", model: "fixture-warmup-model", privateOutput: true });
  expect(request?.userPrompt).toContain(fixture.existing);
  expect(request?.userPrompt).toContain(fixture.shared);
  expect(usage).toHaveBeenCalledWith(
    { credentialScope: "server" },
    expect.objectContaining({
      modelCodename: "fixture-warmup-model",
      surface: "voice_call",
      inputTokens: 100,
      outputTokens: 18,
    }),
  );
  expect(statRepository.recordStat).toHaveBeenCalledWith(
    expect.objectContaining({ userId: 7, metric: "tokens_out", delta: 18 }),
  );
  expect(fixture.savePersonal).toHaveBeenCalledTimes(1);
  expect(fixture.savePersonal).toHaveBeenCalledWith(7, fixture.persona.persona_lineage_id, fixture.memory, false);
  expect(fixture.saveServer).toHaveBeenCalledTimes(1);
  expect(fixture.sendLog).toHaveBeenCalledTimes(1);
  expect(noticeText(fixture.sendLog.mock.calls[0]?.[0])).toContain("Juno starts a new job on Monday.");
  expect(fixture.send).not.toHaveBeenCalled();
});

test("post-call memory skips a transcript when another persona takes the Alter's place", async () => {
  const fixture = await voiceMemoryFixture({ asAlter: true });
  await fixture.speak();
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
    createPersona(),
    { ...fixture.persona, persona_lineage_id: 300 },
  ]);
  invalidateTomoriStateCache(guildId);
  await fixture.control(leave);
  await fixture.finish();
  expect(fixture.request).not.toHaveBeenCalled();
  expect(fixture.savePersonal).not.toHaveBeenCalled();
  expect(fixture.saveServer).not.toHaveBeenCalled();
});

test("a move keeps the transcript, but a private source room prevents the logs notice", async () => {
  const fixture = await voiceMemoryFixture({ logs: true, privateRoom: true });
  await fixture.speak("Mirri, I start work on Monday!");
  await fixture.moveBot(fixture.destination);
  await fixture.moveRoom(fixture.destination);
  await fixture.speak("I take the train to work!");
  expect(fixture.extraction).not.toHaveBeenCalled();
  await fixture.control(leave);
  await fixture.finish();

  expect(fixture.request).toHaveBeenCalledTimes(1);
  const prompt = fixture.request.mock.calls[0]?.[0].userPrompt;
  expect(prompt).toContain("I start work on Monday!");
  expect(prompt).toContain("I take the train to work!");
  expect(fixture.savePersonal).toHaveBeenCalledTimes(1);
  expect(fixture.sendLog).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.sendDestination).not.toHaveBeenCalled();
});

test.each([
  ["no microphone speech", {}],
  ["automatic saving is off", { autoSave: false }],
  ["the model lacks structured output", { structured: false }],
] as const)("post-call memory skips the provider when %s", async (reason, options) => {
  const fixture = await voiceMemoryFixture(options);
  if (reason === "no microphone speech") {
    await fixture.say(fixture.speaker.user, "Can you remember my job?");
    await waitForVoiceTurn(fixture.session);
  } else await fixture.speak();
  await fixture.control(leave);
  await fixture.finish();
  expect(fixture.request).not.toHaveBeenCalled();
});

test.each([
  PrivacyLevel.PARTIAL,
  PrivacyLevel.FULL,
])("privacy level %s keeps the speaker out of the request and saves", async (level) => {
  const fixture = await voiceMemoryFixture();
  const second = await fixture.addSpeaker("444444444444444445", "Bau");
  fixture.privacy.mockImplementation(async (id) => (id === second.id ? level : PrivacyLevel.MINIMAL));
  await fixture.speak("Mirri, I start work on Monday!");
  await fixture.speak("Mirri, I live on a sailboat!", second.id);
  await fixture.control(leave);
  await fixture.finish();

  expect(fixture.request).toHaveBeenCalledTimes(1);
  const prompt = fixture.request.mock.calls[0]?.[0].userPrompt;
  expect(prompt).toContain("I start work on Monday!");
  expect(prompt).not.toContain("I live on a sailboat!");
  expect(prompt).not.toContain("speaker_2");
  expect(personalMemoryRepository.loadForUserLineage).not.toHaveBeenCalledWith(8, expect.any(Number));
  expect(fixture.savePersonal).toHaveBeenCalledTimes(1);
  expect(fixture.savePersonal.mock.calls[0]?.[0]).toBe(7);
  expect(fixture.sendLog).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
});

test("an invalid post-call result is reported and saves nothing", async () => {
  const fixture = await voiceMemoryFixture({
    logs: true,
    output: {
      memories: [
        { scope: "personal", speaker: "speaker_1", memory: "{user} starts work on Monday." },
        { scope: "global", speaker: "speaker_1", memory: "Invalid scope." },
      ],
    },
  });
  await fixture.speak();
  await fixture.control(leave);
  await fixture.finish();
  expect(fixture.failure).toHaveBeenCalledWith(
    expect.objectContaining({ dimensions: { provider: "google", failure: "malformed" } }),
  );
  expect(fixture.savePersonal).not.toHaveBeenCalled();
  expect(fixture.saveServer).not.toHaveBeenCalled();
  expect(fixture.sendLog).not.toHaveBeenCalled();
});

test("the personal memory setting prevents post-call personal reads and writes", async () => {
  const fixture = await voiceMemoryFixture({ personalMemories: false });
  await fixture.speak();
  await fixture.control(leave);
  await fixture.finish();
  expect(fixture.request).toHaveBeenCalledTimes(1);
  expect(personalMemoryRepository.loadForUserLineage).not.toHaveBeenCalled();
  expect(fixture.savePersonal).not.toHaveBeenCalled();
  expect(fixture.saveServer).toHaveBeenCalledTimes(1);
});

test.each([
  "default",
  "minimal",
] as const)("unnamed group speech and follow-ups can stay silent without publishing or retrying in %s", async (mode) => {
  const f = await textInCallFixture({ mode });
  const { session, speaker, second, transport, stream, caption } = f;
  const clock = turnHoldClock(1000);
  const say = async (userId: string, text: string) => {
    transport.mockResolvedValueOnce(Response.json({ text }));
    await session.onSegment?.({ userId, ...voiceSegmentAudio() });
    await waitForVoiceTurn(session);
  };
  const aside = "Neri, have you met Mirri?";
  await say(speaker.id, aside);
  expect(stream).not.toHaveBeenCalled();
  expect(caption).not.toHaveBeenCalled();
  expect(session.history.at(-1)?.content).toBe(aside);
  expect(session.memoryTranscript.take()).toHaveLength(0);

  await say(speaker.id, "Mirri, what did Neri say?");
  expect(stream).toHaveBeenCalledTimes(1);
  expect(session.history.at(-1)?.authorType).toBe("persona");
  expect(f.promptText()).toContain(aside);
  expect(f.promptText()).not.toContain("<listen>");
  session.memoryTranscript.take();
  caption.mockClear();
  transport.mockClear();
  const decline = async (userId: string, text: string) => {
    stream.mockClear().mockImplementationOnce(async (...args) => {
      const spoken = args[10]?.spokenTurn;
      expect(spoken?.textTap("Mirri: <li")).toBe("");
      expect(spoken?.textTap("sten>")).toBe("");
      expect(spoken?.textTap("", true)).toBe("");
      return { status: "completed", accumulatedText: "" };
    });
    await say(userId, text);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(stream.mock.calls[0]?.[10]?.spokenTurn).toMatchObject({ toolNames: [], mcpTools: false });
    expect(f.promptText()).toContain("<listen>");
    expect(session.history.at(-1)).toMatchObject({ authorType: "user", content: text });
    expect(session.memoryTranscript.take()).toHaveLength(0);
    expect(caption).not.toHaveBeenCalled();
  };
  await decline(second.id, "Where were we?");
  clock.advance(4_000);
  await decline(speaker.id, "What time was it?");
  expect(transport.mock.calls.every(([url]) => String(url).endsWith("/transcriptions"))).toBe(true);
  const reply = "え、わたしがお姉さん？";
  stream.mockImplementationOnce(async (...args) => {
    const spoken = args[10]?.spokenTurn;
    const accumulatedText = ["<li", "sten>", "\n", reply].map((chunk) => spoken?.textTap(chunk)).join("");
    spoken?.textTap("", true);
    expect(accumulatedText.trim()).toBe(reply);
    return { status: "completed", accumulatedText };
  });
  await say(speaker.id, "And then?");
  expect(stream).toHaveBeenCalledTimes(2);
  expect(session.history.at(-1)).toMatchObject({ authorType: "persona", content: reply });
  expect(f.hasSpeechPackets()).toBe(true);
});

test("group addresses use spoken spellings, honorifics and the joined transcript without changing text triggers", async () => {
  const f = await joinFromTextChannel({
    clipOutput: () => ({ aliases: ["ミリ", "美里", "Miri"], en: [], ja: [] }),
  });
  const { session, transport, speaker } = f;
  await waitForStt(() => !!session.clips.aliasSource);
  const clock = turnHoldClock(1000);
  const other = await f.addSpeaker("444444444444444445", "Neri");
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    return "run";
  });
  const speak = async (text: string) => {
    transport.mockResolvedValueOnce(Response.json({ text }));
    await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
    await waitForVoiceTurn(session);
  };
  await speak("Neri, have you met Mirri?");
  expect(generate).not.toHaveBeenCalled();
  const mentions = [
    "Where did Mirri go?",
    "ミリの話を聞いた？",
    "Miriam?",
    "Should we continue the game?",
    "She told everyone about lunch.",
  ];
  for (const text of mentions) await speak(text);
  clock.advance(700);
  await waitForVoiceTurn(session);
  expect(generate.mock.calls.map(([input]) => input.message.content)).toEqual(mentions);
  for (const [input] of generate.mock.calls) {
    expect(input.manualStreamingContextOverrides?.spokenTurn?.finishListening).toBeDefined();
  }
  generate.mockClear();
  const calls = ["みりちゃん、聞こえる？", "美里さん、どう思う？", "Hey Miri, are you there?", "Can you check, Mirri?"];
  for (const text of calls) await speak(text);
  expect(generate.mock.calls.map(([input]) => input.message.content)).toEqual(calls);
  for (const [input] of generate.mock.calls) {
    expect(input.manualStreamingContextOverrides?.spokenTurn?.finishListening).toBeUndefined();
  }
  expect(f.persona.trigger_words).toEqual([]);
  await speak("I was wondering if");
  clock.advance(250);
  await speak("you could help, Mirri?");
  expect(generate.mock.calls.at(-1)?.[0].message.content).toBe("I was wondering if you could help, Mirri?");
  await f.moveSpeaker(other, null);
  await speak("Are you there?");
  expect(generate.mock.calls.at(-1)?.[0].message.content).toBe("Are you there?");
});

test("one human and a selected bot can resume after the peer limit without a name or a nudge", async () => {
  const peer = { id: "444444444444444445", bot: true };
  const f = await joinFromTextChannel({ peer, nudges: false, mode: "minimal" });
  const clock = turnHoldClock(1000);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const spoken = input.manualStreamingContextOverrides?.spokenTurn;
    spoken?.textTap("It was the cloud.", true);
    return "run";
  });
  const say = async (userId: string, text: string) => {
    f.transport.mockResolvedValueOnce(Response.json({ text }));
    await f.session.onSegment?.({ userId, ...voiceSegmentAudio() });
    await waitForVoiceTurn(f.session);
    clock.advance(10_000);
  };
  f.transport.mockResolvedValueOnce(Response.json({ text: "Give me a second." }));
  await f.session.onSegment?.({ userId: f.speaker.id, ...voiceSegmentAudio() });
  clock.advance(10_000);
  await waitForVoiceTurn(f.session);
  await f.addSpeaker(peer.id, "Neri", { bot: true });
  generate.mockClear();
  for (let i = 0; i < 5; i++) await say(peer.id, "Who do you blame?");
  expect(generate).toHaveBeenCalledTimes(4);
  generate.mockClear();
  const question = "ミリーちゃんの気分はどう？";
  await say(f.speaker.id, question);
  const request = generate.mock.calls[0]?.[0];
  expect(request?.message.content).toBe(question);
  expect(request?.manualStreamingContextOverrides?.spokenTurn?.finishListening).toBeDefined();
  expect(f.session.history.at(-1)?.authorType).toBe("persona");
  await say(peer.id, "Why me?");
  expect(generate).toHaveBeenCalledTimes(2);
  const instruction = () =>
    generate.mock.calls
      .at(-1)?.[0]
      .injectedContextItems?.find((item) => item.metadataTag === ContextItemTag.SPOKEN_REPLY_INSTRUCTION)?.parts;
  await say(f.speaker.id, "Whose fault is it?");
  expect(generate.mock.calls.at(-1)?.[0].message.author.id).toBe(f.speaker.id);
  const withPeer = instruction();
  const other = await f.addSpeaker("444444444444444446", "Jade");
  await say(f.speaker.id, "Whose fault is it?");
  expect(instruction()).not.toEqual(withPeer);
  await f.moveSpeaker(other, null);
  await say(f.speaker.id, "Whose fault is it?");
  expect(instruction()).toEqual(withPeer);
});

test("an invited bot gets a bounded exchange, yields to a human and waits through the other bot's answer", async () => {
  const peer = { id: "444444444444444450", bot: true };
  const f = await joinFromTextChannel({ peer });
  const { session, speaker, transport } = f;
  await f.addSpeaker(peer.id, "Neri", { bot: true });
  const clock = turnHoldClock();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const spoken = input.manualStreamingContextOverrides?.spokenTurn;
    if (input.message.author.id === peer.id) expect(spoken).toMatchObject({ toolNames: [], mcpTools: false });
    await spoken?.admit();
    return "run";
  });
  const say = async (userId: string, text: string) => {
    clock.advance(1_000);
    transport.mockResolvedValueOnce(Response.json({ text }));
    await session.onSegment?.({ userId, ...voiceSegmentAudio() });
    await waitForVoiceTurn(session);
  };
  for (let i = 0; i < 6; i++) await say(peer.id, "Can I make a point?");
  expect(generate).toHaveBeenCalledTimes(4);
  await say(speaker.id, "Mirri, really?");
  await say(peer.id, "What about me?");
  expect(generate).toHaveBeenCalledTimes(6);
  await say(speaker.id, "Neri, what do you think?");
  await say(peer.id, "You sure you want to know?");
  expect(generate).toHaveBeenCalledTimes(6);
  await say(speaker.id, "Guys, stop talking.");
  await say(peer.id, "Mirri, one last thing?");
  expect(generate).toHaveBeenCalledTimes(6);
  await say(speaker.id, "続けて？");
  expect(generate).toHaveBeenCalledTimes(7);
  await say(speaker.id, "2人とも待って。");
  await f.say(speaker.user, "Go on.");
  await waitForVoiceTurn(session);
  await say(peer.id, "Mirri, how about now?");
  expect(generate).toHaveBeenCalledTimes(9);
});

test("a group question extends only its speaker's follow-up and a closing ends it", async () => {
  const peer = { id: "444444444444444446", bot: true };
  const f = await joinFromTextChannel({ peer, diagnostics: true });
  const diagnostics = f.session.room.diagnostics;
  if (!diagnostics) throw new Error("Expected voice diagnostics");
  const group = spyOn(diagnostics, "recordGroupTurn");
  const clock = turnHoldClock(1000);
  const other = await f.addSpeaker("444444444444444445", "Neri");
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  let reply = "Will you be there?";
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    if (input.message.author.id === other.id) return "run";
    input.manualStreamingContextOverrides?.spokenTurn?.textTap(reply, true);
    return "run";
  });
  const say = async (text: string, userId = f.speaker.id) => {
    f.transport.mockResolvedValueOnce(Response.json({ text }));
    await f.session.onSegment?.({ userId, ...voiceSegmentAudio() });
    await waitForVoiceTurn(f.session);
  };
  await say("Mirri, can you ask me something?");
  clock.advance(7_000);
  await say("Where?", other.id);
  expect(group).toHaveBeenLastCalledWith("undirected");
  reply = "Over there.";
  await say("Which day?");
  expect(group).toHaveBeenLastCalledWith("followup");
  clock.advance(7_000);
  await say("Where?");
  expect(group).toHaveBeenLastCalledWith("undirected");
  await say("Mirri, where?");
  await say("Thanks!");
  clock.advance(700);
  expect(group).toHaveBeenLastCalledWith("listen");
  await say("When?");
  expect(group).toHaveBeenLastCalledWith("undirected");

  await f.addSpeaker(peer.id, "Bau", { bot: true });
  await say("What do you both think?");
  expect(group).toHaveBeenLastCalledWith("listen");
  clock.advance(1_000);
  await say("Thanks!", peer.id);
  clock.advance(1_000);
  expect(f.session.history.at(-1)?.authorId).toBe(peer.id);
  await say("2人とも、どう思う？");
  expect(group).toHaveBeenLastCalledWith("direct");
  await say("Everyone, any other ideas?");
  expect(group).toHaveBeenLastCalledWith("listen");
  await say("Mirri, how about you?");
  expect(group).toHaveBeenLastCalledWith("direct");
});

test("a busy group keeps two speakers in order, replaces their own requests and drops stale turns", async () => {
  const f = await joinFromTextChannel();
  const clock = turnHoldClock(1000);
  const second = await f.addSpeaker("444444444444444445", "Neri");
  const third = await f.addSpeaker("444444444444444446", "Bau");
  const fourth = await f.addSpeaker("444444444444444447", "Pip");
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  let hold = Promise.withResolvers<void>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    if (input.message.author.id === f.speaker.id) await hold.promise;
    return "run";
  });
  const speak = async (id: string, text: string) => {
    f.transport.mockResolvedValueOnce(Response.json({ text }));
    await f.session.onSegment?.({ userId: id, ...voiceSegmentAudio() });
  };
  const start = async () => {
    await speak(f.speaker.id, "Mirri, are we still on?");
    await waitForStt(() => f.session.history.at(-1)?.authorId === f.speaker.id);
    clock.advance(2_000);
  };
  try {
    await start();
    await speak(second.id, "Mirri, where?");
    await speak(third.id, "Mirri, can we walk?");
    await speak(fourth.id, "Mirri, is it far?");
    clock.advance(2_000);
    await speak(second.id, "Mirri, which street?");
    hold.resolve();
    await waitForVoiceTurn(f.session);
    expect(generate.mock.calls.map(([input]) => input.message.content)).toEqual([
      "Mirri, are we still on?",
      "Mirri, which street?",
      "Mirri, can we walk?",
    ]);
    hold = Promise.withResolvers<void>();
    await start();
    await speak(second.id, "Mirri, are you there?");
    clock.advance(16_000);
    hold.resolve();
    await waitForVoiceTurn(f.session);
    expect(generate).toHaveBeenCalledTimes(4);

    hold = Promise.withResolvers<void>();
    await start();
    const active = f.session.activeTurn?.controller.signal;
    await speak(second.id, "Mirri, can we go?");
    await speak(third.id, "Pip, have you got the keys?");
    expect(active?.aborted).toBe(false);
    await speak(fourth.id, "Bau, do you want them?");
    expect(active?.aborted).toBe(true);
    hold.resolve();
    await waitForVoiceTurn(f.session);
    expect(generate).toHaveBeenCalledTimes(5);
  } finally {
    hold.resolve();
  }
});

test.each([
  "pending",
  "queue",
  "peer",
  "stop",
  "expire",
] as const)("a bot that missed two turns can interject briefly (%s)", async (outcome) => {
  const peer = { id: "444444444444444445", bot: true };
  const f = await joinFromTextChannel({ peer, nudges: false, mode: "minimal" });
  const { session, speaker, transport } = f;
  await f.addSpeaker(peer.id, "Neri", { bot: true });
  const clock = turnHoldClock(1000);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
  const lines = ["Neri, do you have a lantern?", "I have one spare.", "Which trail should we take?"];
  const next = outcome === "stop" ? "Guys, stop!" : "Mirri, is that safe?";
  transport.mockImplementation(async (url) =>
    String(url).endsWith("/transcriptions")
      ? Response.json({ text: lines.shift() ?? next })
      : new Response(new Uint8Array(createSpeechWav(0.5)), { headers: { "content-type": "audio/wav" } }),
  );
  const release = Promise.withResolvers<void>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const spoken = input.manualStreamingContextOverrides?.spokenTurn;
    if (outcome === "pending") await release.promise;
    spoken?.textTap("Take the east trail.", true);
    if (input.message.content !== next) await release.promise;
    return "run";
  });
  const packets = spyOn(session.connection, "prepareAudioPacket");
  try {
    for (const userId of [speaker.id, peer.id, speaker.id]) {
      clock.advance(1_000);
      await session.onSegment?.({ userId, ...voiceSegmentAudio() });
      clock.advance(700);
    }
    if (outcome === "pending") await waitForStt(() => generate.mock.calls.length > 0);
    else await waitForStt(() => packets.mock.calls.some(([frame]) => !frame.equals(Buffer.from([0xf8, 0xff, 0xfe]))));
    const signal = generate.mock.calls[0]?.[0].manualStreamingContextOverrides?.abortSignal;
    expect(generate).toHaveBeenCalledTimes(1);
    if (outcome === "expire") clock.advance(3_001);
    const userId = outcome === "peer" ? peer.id : speaker.id;
    const audio = voiceSegmentAudio(35);
    if (outcome === "peer") emitMicrophonePackets(session, userId, audio.frames);
    await session.onSegment?.({ userId, ...audio });
    clock.advance(700);
    expect(signal?.aborted).toBe(outcome === "expire" || outcome === "stop");
  } finally {
    release.resolve();
  }
  await waitForVoiceTurn(session);
  expect(generate).toHaveBeenCalledTimes(outcome === "stop" || outcome === "peer" ? 1 : 2);
  if (outcome === "pending" || outcome === "queue") expect(generate.mock.calls[1]?.[0].message.content).toBe(next);
});

test("a peer can hear a short reaction during ongoing speech and a human can silence the exchange", async () => {
  const peer = { id: "444444444444444445", bot: true };
  const f = await joinFromTextChannel({ peer, clipOutput: () => ({ en: ["mm"], ja: [] }) });
  await f.addSpeaker(peer.id, "Neri", { bot: true });
  const { session, speaker, transport } = f;
  await waitForStt(() => session.clips.preparation.kept === 1);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
  spyOn(Math, "random").mockReturnValue(0.1);
  const started = Promise.withResolvers<AbortSignal>();
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const context = input.manualStreamingContextOverrides;
    if (!context?.abortSignal) throw new Error("Missing cancellation signal");
    context.spokenTurn?.textTap("Let me explain.", true);
    started.resolve(context.abortSignal);
    await once(context.abortSignal, "abort");
    return "run";
  });
  const packets = spyOn(session.connection, "prepareAudioPacket");
  emitMicrophonePackets(session, peer.id, voiceSegmentAudio(95).frames);
  await waitForStt(() => packets.mock.calls.some(([packet]) => !packet.equals(Buffer.from([0xf8, 0xff, 0xfe]))));
  expect(session.history).toHaveLength(0);
  expect(generate).not.toHaveBeenCalled();
  const lines = ["Are you listening?", "Guys, stop!"];
  transport.mockImplementation(async (url) =>
    String(url).endsWith("/transcriptions")
      ? Response.json({ text: lines.shift() })
      : new Response(new Uint8Array(createSpeechWav(1)), { headers: { "content-type": "audio/wav" } }),
  );
  session.connection.receiver.speaking.emit("end", peer.id);
  const signal = await started.promise;
  packets.mockClear();
  await waitForStt(() => packets.mock.calls.some(([packet]) => !packet.equals(Buffer.from([0xf8, 0xff, 0xfe]))));
  await session.onSegment?.({ userId: speaker.id, ...voiceSegmentAudio() });
  await waitForVoiceTurn(session);
  expect(signal.aborted).toBe(true);
  expect(generate).toHaveBeenCalledTimes(1);
});

test.each([false, true])("only the selected peer can speak to the bot (already in room: %p)", async (present) => {
  const peer = { id: "444444444444444445", bot: true };
  const clock = voiceRoomClock();
  const fixture = await voiceJoinFixture({ peer });
  if (present) await fixture.addSpeaker(peer.id, "Neri", { bot: true });
  await fixture.run();
  const session = getVoiceSession(guildId);
  if (!session) throw new Error("Expected an active session");
  if (!present) await fixture.addSpeaker(peer.id, "Neri", { bot: true });
  const other = await fixture.addSpeaker("444444444444444446", "Bau", { bot: true });
  const self = fixture.client.user;
  if (!self) throw new Error("Expected a connected client");
  for (const id of [other.id, self.id]) {
    session.connection.receiver.speaking.emit("start", id);
    expect(session.connection.receiver.subscriptions.has(id)).toBe(false);
  }
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
  const line = "Did someone invite me?";
  fixture.transport.mockResolvedValueOnce(Response.json({ text: line }));
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    return "run";
  });
  microphoneTurn(session, peer.id);
  await waitForStt(() => generate.mock.calls.length > 0);
  await waitForVoiceTurn(session);
  expect(session.history.at(-1)).toMatchObject({ authorId: peer.id, content: line });
  await fixture.moveRoom(null);
  clock.advance(300_000);
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test("a silent member keeps the call open and returning resets the empty-room countdown", async () => {
  const clock = voiceRoomClock();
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
  const clock = voiceRoomClock();
  const fixture = await joinFromTextChannel();
  await fixture.moveRoom(null);
  clock.advance(240_000);
  await fixture.moveBot(fixture.destination);
  clock.advance(299_999);
  expect(getVoiceSession(guildId)).toBe(fixture.session);
  clock.advance(1);
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test.each(["default", "minimal"] as const)("stay keeps an empty %s call open until /voice leave", async (mode) => {
  const clock = voiceRoomClock();
  const fixture = await joinFromTextChannel({ mode, stay: true });
  await fixture.moveRoom(null);
  clock.advance(24 * 60 * 60_000);
  expect(getVoiceSession(guildId)).toBe(fixture.session);
  expect(clock.nextExpiry()).toBe(Infinity);

  await fixture.moveRoom(fixture.room);
  await fixture.control(leave);
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test.each([
  ["keeps stay when the option is omitted", undefined],
  ["restores the timeout with stay:false", false],
] as const)("moving a call %s", async (_description, stay) => {
  const clock = voiceRoomClock();
  const fixture = await joinFromTextChannel({ stay: true });
  await fixture.control(join, fixture.speaker, fixture.destination, { stay });
  expect(fixture.session.channelId).toBe(fixture.destination.id);

  clock.advance(300_000);
  expect(getVoiceSession(guildId)).toBe(stay === false ? undefined : fixture.session);
});

test.each(["default", "minimal"] as const)("voice refresh interrupts a %s call and starts empty", async (mode) => {
  const fixture = await joinFromTextChannel({ mode });
  const { session, speaker } = fixture;
  const clear = spyOn(stm, "deleteChannelShortTermMemory").mockResolvedValue(true);
  const outsider = await fixture.addSpeaker("444444444444444445", "Bau", {
    room: fixture.destination,
    moderator: true,
  });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const active = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const chatTurn = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    active.resolve();
    await release.promise;
    return "run";
  });
  try {
    await fixture.say(speaker.user, "First question");
    await active.promise;
    await fixture.say(speaker.user, "Queued question");
    const refused = await fixture.control(refresh, outsider);
    expect(refused[0]).toMatchObject({ method: "reply", args: [{ flags: MessageFlags.Ephemeral }] });
    expect(clear).not.toHaveBeenCalled();
    expect(session.history.at(-1)?.content).toBe("First question");
    expect(session.pendingTurn?.transcript).toBe("Queued question");
    const signal = session.activeTurn?.controller.signal;
    const receipt = await fixture.control(refresh);
    expect(receipt[0]).toMatchObject({ method: "deferReply", args: [] });
    expect(clear.mock.calls).toEqual([[fixture.room.id]]);
    expect(chatTurn.mock.calls[0][0].manualStreamingContextOverrides?.spokenTurn?.stmWriteSignal.aborted).toBe(true);
    expect(JSON.stringify(receipt)).toContain(localizedCopy("en-US", "commands.voice.refresh.title"));
    expect(signal?.aborted).toBe(true);
    expect(session.pendingTurn).toBeNull();
    expect(session.history).toBeEmpty();
    expect(session.memoryTranscript.take()).toBeEmpty();
    expect(isVoiceRoomReady(session)).toBe(true);
  } finally {
    release.resolve();
  }
  await fixture.say(speaker.user, "Fresh question");
  await waitForVoiceTurn(session);
  expect(chatTurn.mock.calls.map(([input]) => input.message.content)).toEqual(["First question", "Fresh question"]);
  const history = chatTurn.mock.calls.at(-1)?.[0].manualStreamingContextOverrides?.spokenTurn?.history;
  expect(history?.map((entry) => entry.content)).toEqual(["Fresh question"]);
});

test("voice refresh reports a failed STM deletion and allows a retry", async () => {
  const fixture = await joinFromTextChannel();
  const clear = spyOn(stm, "deleteChannelShortTermMemory").mockResolvedValueOnce(false).mockResolvedValue(true);
  const failed = await fixture.control(refresh);
  expect(JSON.stringify(failed)).toContain(localizedCopy("en-US", "commands.voice.refresh.stm_failed"));
  expect(isVoiceRoomReady(fixture.session)).toBe(true);
  const retried = await fixture.control(refresh);
  expect(JSON.stringify(retried)).toContain(localizedCopy("en-US", "commands.voice.refresh.title"));
  expect(clear.mock.calls).toEqual([[fixture.room.id], [fixture.room.id]]);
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
  expect(JSON.stringify(failedWarmup)).toContain(
    localizedCopy("en-US", "genai.stream.provider_overloaded_description"),
  );
  expect(isVoiceRoomReady(session)).toBe(true);
  expect(session.channelId).toBe(fixture.room.id);
  expect(sendPayload).not.toHaveBeenCalled();
  expect(sendDestination).not.toHaveBeenCalled();

  await control(join, fixture.speaker, destination);
  expect(getVoiceSession(guildId)).toBe(session);
  expect(session.channelId).toBe(destination.id);
  expect(isVoiceRoomReady(session)).toBe(true);
  expect(sendDestination).not.toHaveBeenCalled();

  const moderator = await fixture.addSpeaker("444444444444444446", "Mirri", { room: fixture.room, moderator: true });
  await control(join, moderator);
  expect(session.channelId).toBe(fixture.room.id);
  await fixture.moveRoom(null);
  const stopped = await control(leave, moderator);
  expect(JSON.stringify(stopped)).toContain(localizedCopy("en-US", "commands.voice.leave.success_title"));
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test("a slash move uses the selected mode in the destination room", async () => {
  const fixture = await joinFromTextChannel({ mode: "minimal" });
  const { session, speaker, room, destination } = fixture;
  const notice = localizedCopy("en-US", "commands.voice.join.minimal_notice");

  const keptMinimal = await fixture.control(join, speaker, destination, { mode: "minimal" });
  expect(session.channelId).toBe(destination.id);
  expect(session.room.minimal).toBe(true);
  expect(JSON.stringify(keptMinimal.at(-1))).toContain(notice);
  await fixture.moveRoom(destination);

  const switchedToDefault = await fixture.control(join, speaker, room, { mode: "default" });
  expect(session.channelId).toBe(room.id);
  expect(session.room.minimal).toBe(false);
  expect(JSON.stringify(switchedToDefault.at(-1))).not.toContain(notice);
  await fixture.moveRoom(room);

  const switchedToMinimal = await fixture.control(join, speaker, destination, { mode: "minimal" });
  expect(session.channelId).toBe(destination.id);
  expect(session.room.minimal).toBe(true);
  expect(JSON.stringify(switchedToMinimal.at(-1))).toContain(notice);
});

test("a slash move that fails at the gateway restores the call after the origin reconnects", async () => {
  const fixture = await joinFromTextChannel({ diagnostics: true, mode: "minimal", stay: true });
  const { session, persona, room, destination, speaker, send, sendPayload } = fixture;
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    return "run";
  });
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  await fixture.say(speaker.user, "One question before the move");
  await waitForVoiceTurn(session);
  const history = [...session.history];
  expect(history[0]?.content).toBe("One question before the move");
  const diagnostics = session.room.diagnostics;
  expect(diagnostics).toBeDefined();
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
    { ...persona, config: { ...persona.config, voice_transcript_chat_mode: true } },
  ]);
  invalidateTomoriStateCache(guildId);
  const restoring = Promise.withResolvers<void>();
  sendPayload
    .mockImplementationOnce(() => false)
    .mockImplementationOnce(() => {
      restoring.resolve();
      return true;
    });
  sendPayload.mockClear();
  const moving = fixture.control(join, speaker, destination, { diagnostics: false, mode: "default", stay: false });
  try {
    expect(await Promise.race([restoring.promise.then(() => true), Bun.sleep(3000).then(() => false)])).toBe(true);
    expect(isVoiceRoomReady(session)).toBe(false);
    await fixture.say(speaker.user, "A question before reconnecting");
    expect(generate).toHaveBeenCalledTimes(1);
    expect(send.mock.calls.some(([payload]) => !!payload.files)).toBe(false);
    fixture.confirmBotRoom(room.id);
    const receipts = await moving;
    expect(JSON.stringify(receipts)).toContain(localizedCopy("en-US", "commands.voice.join.move_restored"));
    expect(sendPayload.mock.calls.map(([payload]) => payload.d.channel_id)).toEqual([destination.id, room.id]);
    expect(send).not.toHaveBeenCalled();
    expect(getVoiceSession(guildId)).toBe(session);
    expect(isVoiceRoomReady(session)).toBe(true);
    expect(session.channelId).toBe(room.id);
    expect(session.history).toEqual(history);
    expect(session.room.diagnostics).toBe(diagnostics);
    expect(session.room.minimal).toBe(true);
    expect(session.room.stay).toBe(true);

    await fixture.say(speaker.user, "Another question after reconnecting");
    await waitForVoiceTurn(session);
    expect(session.history.at(-1)?.content).toBe("Another question after reconnecting");
    expect(caption).not.toHaveBeenCalled();
  } finally {
    fixture.confirmBotRoom(room.id);
  }
});

test("a slash move closes the session if the gateway also refuses the return to the origin", async () => {
  const fixture = await joinFromTextChannel();
  const { session, sendPayload, destination, speaker } = fixture;
  sendPayload.mockImplementationOnce(() => false).mockImplementationOnce(() => false);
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
  expect(fixture.send).not.toHaveBeenCalled();
});

test.each([
  "permissions",
  "policy",
  "stage",
] as const)("a Discord move closes the old call when the destination fails %s", async (reason) => {
  const fixture = await joinFromTextChannel();
  const destroy = spyOn(fixture.session.connection, "destroy");
  if (reason === "permissions") fixture.deniedPermissions.add(PermissionFlagsBits.Speak);
  if (reason === "policy") {
    fixture.persona.config.always_reply_enabled = true;
    fixture.roomAccess.mockResolvedValueOnce({
      ...(await fixture.roomAccess(guildId, fixture.destination.id)),
      hasActiveWhitelist: true,
      hasActiveChannelWhitelist: true,
      isTriggerAllowed: false,
      blockReason: "channel",
    });
  }
  const destination =
    reason === "stage"
      ? ({ ...fixture.destination, type: ChannelType.GuildStageVoice } as unknown as VoiceBasedChannel)
      : fixture.destination;
  await fixture.moveBot(destination);
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(fixture.session.history).toEqual([]);
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.sendDestination).not.toHaveBeenCalled();
});

test("a delayed eligibility check for a superseded move leaves the newer room active", async () => {
  const fixture = await joinFromTextChannel();
  const { session, destination, room } = fixture;
  const checking = Promise.withResolvers<void>();
  const access = await fixture.roomAccess(guildId, destination.id);
  const pending = Promise.withResolvers<typeof access>();
  fixture.roomAccess.mockImplementationOnce(async () => {
    checking.resolve();
    return pending.promise;
  });
  const earlierMove = fixture.moveBot(destination);
  await checking.promise;
  expect(isVoiceRoomReady(session)).toBe(false);
  await fixture.moveBot(room);
  expect(isVoiceRoomReady(session)).toBe(true);
  pending.resolve(access);
  await earlierMove;
  expect(getVoiceSession(guildId)).toBe(session);
  expect(session.channelId).toBe(room.id);
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.sendDestination).not.toHaveBeenCalled();
});

function loseVoiceGateway(fixture: Awaited<ReturnType<typeof joinFromTextChannel>>): void {
  fixture.room.guild.shard.status = Status.Reconnecting;
  fixture.sendPayload.mockReturnValueOnce(false);
  expect(fixture.session.connection.rejoin()).toBe(false);
  fixture.sendPayload.mockClear();
}

test.each([false, true])("an occupied call with stay:%s resumes listening after a gateway outage", async (stay) => {
  const clock = voiceRoomClock([5_000, 10_000, 20_000, 30_000]);
  const fixture = await joinFromTextChannel({ stay, mode: stay ? "minimal" : "default" });
  const { session, room, speaker, sendPayload } = fixture;
  loseVoiceGateway(fixture);
  for (const ms of [5_000, 10_000, 20_000]) {
    clock.advance(ms);
    await Bun.sleep(0);
    expect(sendPayload).not.toHaveBeenCalled();
    expect(getVoiceSession(guildId)).toBe(session);
  }
  const privacy = Promise.withResolvers<Map<string, PrivacyLevel>>();
  const check = spyOn(userRepository, "getPrivacyLevels").mockReturnValueOnce(privacy.promise);
  check.mockClear();
  room.guild.shard.status = Status.Ready;
  sendPayload.mockReturnValueOnce(false);
  clock.advance(30_000);
  await Bun.sleep(0);
  expect(isVoiceRoomReady(session)).toBe(false);
  clock.advance(30_000);
  await waitForStt(
    () => check.mock.calls.length > 0 && session.connection.state.status === VoiceConnectionStatus.Ready,
  );
  expect(isVoiceRoomReady(session)).toBe(false);
  session.connection.receiver.speaking.emit("start", speaker.id);
  expect(session.connection.receiver.subscriptions.has(speaker.id)).toBe(false);
  privacy.resolve(new Map([[speaker.id, PrivacyLevel.MINIMAL]]));
  await waitForStt(() => isVoiceRoomReady(session));
  session.connection.receiver.speaking.emit("start", speaker.id);
  expect(session.connection.receiver.subscriptions.has(speaker.id)).toBe(true);
  expect(sendPayload.mock.calls.map(([payload]) => payload.d.channel_id)).toEqual([room.id, room.id]);
});

test.each(["leave", "kick", "privacy"] as const)("voice recovery respects %s during an outage", async (reason) => {
  const clock = voiceRoomClock([5_000, 10_000, 20_000, 30_000]);
  const fixture = await joinFromTextChannel({ stay: true });
  loseVoiceGateway(fixture);
  fixture.room.guild.shard.status = Status.Ready;
  if (reason === "leave") await fixture.control(leave);
  if (reason === "kick") await fixture.moveBot(null);
  if (reason === "privacy") spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.FULL);
  clock.advance(5_000);
  await waitForStt(() => !getVoiceSession(guildId));
  if (reason !== "privacy")
    expect(fixture.sendPayload.mock.calls.every(([payload]) => !payload.d.channel_id)).toBe(true);
  fixture.sendPayload.mockClear();
  clock.advance(60_000);
  await Bun.sleep(0);
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test.each([
  false,
  true,
])("an expired empty-room timer checks the resumed roster (listener returned: %s)", async (returned) => {
  const clock = voiceRoomClock([5_000, 300_000]);
  const fixture = await joinFromTextChannel();
  await fixture.moveRoom(null);
  clock.advance(299_000);
  loseVoiceGateway(fixture);
  clock.advance(1_000);
  expect(getVoiceSession(guildId)).toBe(fixture.session);
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  if (returned) await fixture.moveRoom(fixture.room);
  fixture.room.guild.shard.status = Status.Ready;
  clock.advance(5_000);
  await Bun.sleep(0);
  if (returned) await waitForStt(() => isVoiceRoomReady(fixture.session));
  else expect(getVoiceSession(guildId)).toBeUndefined();
  expect(fixture.sendPayload.mock.calls.map(([payload]) => payload.d.channel_id)).toEqual([
    returned ? fixture.room.id : null,
  ]);
});

test("a voice reconnect keeps the empty-room countdown and a gateway kick only ends its guild's call", async () => {
  const clock = voiceRoomClock();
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
  await waitForStt(() => isVoiceRoomReady(first.session));
  expect(first.send).not.toHaveBeenCalled();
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
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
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
  const outsideSpeaker = await fixture.addSpeaker("444444444444444445", "Bau", { room: fixture.destination });
  const blockedSpeaker = await fixture.addSpeaker("444444444444444446", "Tavi");
  const delayedSpeaker = await fixture.addSpeaker("444444444444444447", "Neri");
  const firstReply = Promise.withResolvers<void>();
  const active = Promise.withResolvers<void>();
  const lateBlock = Promise.withResolvers<boolean>();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(async (_guild, id) =>
    id === delayedSpeaker.id ? lateBlock.promise : id === blockedSpeaker.id,
  );
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const generation = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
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
    await session.onSegment?.({ userId: outsideSpeaker.id, ...audio });
    await session.onSegment?.({ userId: blockedSpeaker.id, ...audio });
    lateBlock.resolve(true);
    await late;
    expect(session.pendingTurn).toMatchObject({ userId: speaker.id, transcript: "Waiting question" });
  } finally {
    firstReply.resolve();
    lateBlock.resolve(true);
  }
  await waitForVoiceTurn(session);
  const turns = ["First question", "Waiting question"];
  expect(generation.mock.calls.map(([input]) => input.message.content)).toEqual(turns);
  expect(caption.mock.calls.map(([, , , transcript]) => transcript)).toEqual(turns);
  expect(transport).not.toHaveBeenCalled();
});

test("diagnostics attach one timing-only report to each voice room after it closes", async () => {
  process.env.VOICE_TURN_DETECTOR_BASE_URL = "http://127.0.0.1:8023";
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
  stubGlobalFetch(() => Response.json({ probability: 0.75, model: "fixture-turn-model" }));
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook");
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const ctx = input.manualStreamingContextOverrides;
    expect(await ctx?.spokenTurn?.admit()).toBe(true);
    ctx?.spokenTurn?.textTap(reply, true);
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

  expect(JSON.stringify(fixture.calls.at(-1))).toContain(
    localizedCopy("en-US", "commands.voice.diagnostics.join_notice"),
  );
  const micPlayed = once(session.player, AudioPlayerStatus.Idle);
  const segment = voiceSegmentAudio();
  const trailingSilenceMs = 107;
  await session.onSegment?.({
    ...segment,
    userId: speaker.id,
    firstPacketAt: segment.firstPacketAt - trailingSilenceMs,
    lastSpeechPacketAt: segment.lastPacketAt - trailingSilenceMs,
    trailingSilenceFrames: 5,
  });
  await micPlayed;
  await waitForVoiceTurn(session);
  expect(send).not.toHaveBeenCalled();

  await fixture.moveBot(destination);
  await fixture.moveRoom(destination);
  expect(sendDestination).not.toHaveBeenCalled();
  const typedPlayed = once(session.player, AudioPlayerStatus.Idle);
  await fixture.say(speaker.user, typed);
  await typedPlayed;
  await waitForVoiceTurn(session);
  session.room.diagnostics?.recordReminder("fallback", "recipient_left");
  session.room.diagnostics?.recordChannelLook({ status: "private_to_call" });
  expect(sendDestination).not.toHaveBeenCalled();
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
    const highlightsHeading = `## ${localizedCopy("en-US", "commands.voice.diagnostics.highlights_heading")}`;
    const modelHeading = `## ${localizedCopy("en-US", "commands.voice.diagnostics.models_heading")}`;
    const performanceHeading = `## ${localizedCopy("en-US", "commands.voice.diagnostics.performance_heading")}`;
    const notesHeading = `## ${localizedCopy("en-US", "commands.voice.diagnostics.notes_heading")}`;
    const highlightsStart = markdown.indexOf(highlightsHeading);
    const modelStart = markdown.indexOf(modelHeading);
    const performanceStart = markdown.indexOf(performanceHeading);
    const notesStart = markdown.indexOf(notesHeading);
    expect(highlightsStart).toBeGreaterThan(0);
    expect(modelStart).toBeGreaterThan(highlightsStart);
    expect(performanceStart).toBeGreaterThan(modelStart);
    expect(notesStart).toBeGreaterThan(performanceStart);
    const primary = kind === "microphone" ? "mic_to_packet" : "typed_to_packet";
    expect(markdown.slice(highlightsStart, modelStart)).toContain(
      `| **${localizedCopy("en-US", `commands.voice.diagnostics.metric.${primary}`)}** |`,
    );
    const modelTable = markdown.slice(modelStart, performanceStart).replaceAll("\\", "");
    expect(markdown.slice(notesStart)).toContain(
      `- ${localizedCopy("en-US", "commands.voice.diagnostics.timing_origin")}`,
    );
    expect(markdown.slice(0, notesStart)).not.toContain(
      localizedCopy("en-US", "commands.voice.diagnostics.timing_origin"),
    );
    expect(modelTable).toContain("| local-voice | - |");
    const rows = markdown.split("\n").filter((line) => /^\| \d+ \|/.test(line));
    expect(rows).toHaveLength(1);
    const [, input, ...cells] = rows[0]
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    expect(input).toBe(localizedCopy("en-US", `commands.voice.diagnostics.${kind}`));
    const offsets = cells.slice(0, 10);
    const [hold, joins, restarts, saved] = cells.slice(10);
    const speechMetric = localizedCopy("en-US", "commands.voice.diagnostics.metric.speech_to_packet");
    if (kind === "typed") {
      expect(markdown.slice(highlightsStart, modelStart)).not.toContain(speechMetric);
      expect(cells.at(-1)).toBe("-");
      expect([hold, joins, restarts, saved]).toEqual(["-", "-", "-", "-"]);
      for (const [summary, label] of [
        ["reminder_fallbacks", "reminder_reason.recipient_left"],
        ["channel_look_refusals", "channel_look_reason.private_to_call"],
      ]) {
        expect(markdown).toContain(
          localizedCopy("en-US", `commands.voice.diagnostics.${summary}`, {
            reasons: `${localizedCopy("en-US", `commands.voice.diagnostics.${label}`)} (1)`,
          }),
        );
      }
    } else {
      expect(markdown.slice(highlightsStart, modelStart)).toContain(speechMetric);
      expect(Number(cells.at(-1))).toBe(Number(offsets[9]) + trailingSilenceMs);
      expect(modelTable).toContain("fixture-warmup-model");
      expect(modelTable).toContain("| whisperx | fixture-whisper |");
      expect(modelTable).toContain("fixture-turn-model");
      expect(hold).toBe(localizedCopy("en-US", "commands.voice.diagnostics.hold_complete"));
      expect(markdown).toContain(localizedCopy("en-US", "commands.voice.diagnostics.segment_table_header_with_model"));
      expect(markdown).toContain(
        localizedCopy("en-US", "commands.voice.diagnostics.turn_model_summary", { complete: 1, incomplete: 0 }),
      );
      expect([joins, restarts, saved]).toEqual(["0", "0", "0"]);
      const attempts = markdown.split("\n").find((line) => line.startsWith("| - | 5 |"));
      expect(attempts).toMatch(
        localizedProse("en-US", "commands.voice.diagnostics.stt_batch", {
          provider: "whisperx",
        }),
      );
      expect(attempts).toMatch(/\| \d+ \|$/);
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

test("the diagnostics summary reports observed averages, percentiles and throughput", async () => {
  const { room, send } = await voiceJoinFixture();
  const diagnostics = new VoiceRoomDiagnostics(room, "en-US", 0, false);
  diagnostics.recordModel("tts", "custom", "fixture|voice\nmodel");
  diagnostics.recordModel("tts", "custom", "fixture|voice\nmodel");
  rememberCustomProviderLabel("custom:14001", "kobold");
  diagnostics.recordModel("text", "custom:14001", "gemaa4");
  diagnostics.recordModel("tts", "openrouter", "fish-audio/s2.1-pro");
  for (const [input, delay] of [
    ["mic", 20],
    ["typed", 40],
    ["typed", 90],
  ] as const) {
    diagnostics.record({
      input,
      inputAt: 0,
      lastSpeechPacketAt: input === "mic" ? 0 : undefined,
      queuedAt: 0,
      startedAt: 0,
      replyStartedAt: 0,
      firstReplyTextAt: delay,
      replyDoneAt: 100,
      ttsStartedAt: 100,
      firstTtsAudioAt: 150,
      firstPacketAt: delay + 300,
      outputTokens: 10,
      ttsCharacters: 12,
      ttsSynthesisMs: 200,
      voiceUdpPing: 15,
    });
  }
  diagnostics.recordSegment({
    audioMs: 1_000,
    trailingSilenceFrames: 0,
    stt: [{ provider: "custom", route: "batch", elapsedMs: 200 }],
  });
  await diagnostics.postReport();
  const file = send.mock.calls[0]?.[0].files?.[0];
  if (
    typeof file !== "object" ||
    !file ||
    file instanceof Attachment ||
    !("attachment" in file) ||
    !Buffer.isBuffer(file.attachment)
  ) {
    throw new Error("Expected a Markdown attachment");
  }
  const lines = file.attachment.toString("utf8").split("\n");
  const highlights = lines.slice(
    0,
    lines.indexOf(`## ${localizedCopy("en-US", "commands.voice.diagnostics.models_heading")}`),
  );
  expect(highlights).toContain(localizedCopy("en-US", "commands.voice.diagnostics.highlights_header"));
  const microphone = localizedCopy("en-US", "commands.voice.diagnostics.metric.mic_to_packet");
  const typed = localizedCopy("en-US", "commands.voice.diagnostics.metric.typed_to_packet");
  const ttft = localizedCopy("en-US", "commands.voice.diagnostics.metric.llm_first_text");
  const tts = localizedCopy("en-US", "commands.voice.diagnostics.metric.tts_first_audio");
  expect(highlights).toContain(`| **${microphone}** | 320 | 320 | 1 |`);
  expect(highlights).toContain(`| ${typed} | 365 | 390 | 2 |`);
  expect(highlights).toContain(`| ${ttft} | 50 | 90 | 3 |`);
  expect(highlights).toContain(`| ${tts} | 50 | 50 | 3 |`);
  expect(lines).toContain(localizedCopy("en-US", "commands.voice.diagnostics.performance_header"));
  for (const [metric, unit, cells] of [
    ["speech_to_packet", "ms", "320 | 320 | 320 | 1"],
    ["llm_first_text", "ms", "50 | 40 | 90 | 3"],
    ["llm_rate", "tokens_per_second", "100 | 100 | 100 | 3"],
    ["tts_rate", "characters_per_second", "60 | 60 | 60 | 3"],
    ["stt_rate", "audio_seconds_per_second", "5 | 5 | 5 | 1"],
    ["voice_udp", "ms", "15 | 15 | 15 | 3"],
  ]) {
    const label = localizedCopy("en-US", `commands.voice.diagnostics.metric.${metric}`);
    const unitLabel = localizedCopy("en-US", `commands.voice.diagnostics.metric_unit.${unit}`);
    expect(lines).toContain(`| ${label} | ${unitLabel} | ${cells} |`);
  }
  expect(
    lines.some((line) => line.includes(localizedCopy("en-US", "commands.voice.diagnostics.metric.voice_ws"))),
  ).toBe(false);
  expect(lines).toContain(
    `| ${localizedCopy("en-US", "commands.voice.diagnostics.model_stage.text")} | kobold | gemaa4 |`,
  );
  expect(lines.map((line) => line.replaceAll("\\", ""))).toContain(
    `| ${localizedCopy("en-US", "commands.voice.diagnostics.model_stage.tts")} | OpenRouter | fish-audio/s2.1-pro |`,
  );
  expect(lines.filter((line) => line.includes("fixture\\|voice model"))).toHaveLength(1);
  expect(lines.filter(Boolean).every((line) => /^(#|\||\s*- )/.test(line))).toBe(true);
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
  expect(fixture.send).not.toHaveBeenCalled();
});

test("a voice call can join without Embed Links in the voice channel", async () => {
  const fixture = await voiceJoinFixture();
  fixture.deniedPermissions.add(PermissionFlagsBits.EmbedLinks);
  await fixture.run();
  const session = getVoiceSession(guildId);
  expect(session && isVoiceRoomReady(session)).toBe(true);
  expect(fixture.send).not.toHaveBeenCalled();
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
    expect(await input.manualStreamingContextOverrides?.spokenTurn?.admit()).toBe(true);
    input.manualStreamingContextOverrides?.spokenTurn?.textTap("First phrase. A pending second clause.", true);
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
    expect(fixture.sendDestination).not.toHaveBeenCalled();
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
    if (!spoken || !(await spoken.spokenTurn?.admit())) throw new Error("Expected to admit the original speaker");
    spoken.spokenTurn?.textTap(first);
    await firstPacket.promise;
    if (policy === "blacklist") blacklist.mockResolvedValue(true);
    else if (policy === "privacy") {
      spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.FULL);
      await fixture.addSpeaker("444444444444444445", "Neri");
    } else {
      spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
        createPersona({ config: { voice_message_enabled: false } }),
      ]);
      invalidateTomoriStateCache(guildId);
    }
    spoken.spokenTurn?.textTap(` ${second}`, true);
    return "run";
  });

  microphoneTurn(session, speaker.id);
  expect(await Promise.race([firstPacket.promise.then(() => true), Bun.sleep(3000).then(() => false)])).toBe(true);
  await waitForVoiceTurn(session);
  expect(syntheses).toEqual([first]);
  if (policy === "privacy") expect(getVoiceSession(guildId)).toBeUndefined();
  else expect(session.history.at(-1)?.content).toBe(first);
});

test.each([
  "default",
  "minimal",
] as const)("Full privacy prevents connection and ends a live %s call on entry", async (mode) => {
  const f = await voiceJoinFixture({ mode });
  const visitor = await f.addSpeaker("444444444444444445", "Neri", { room: f.room });
  let level = PrivacyLevel.FULL;
  const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
    id === visitor.id ? level : PrivacyLevel.MINIMAL,
  );
  await f.run();
  expect(noticeText(f.calls.at(-1)?.args[0] as MessageCreateOptions)).toBe(
    `- ${localizedCopy("en-US", "commands.voice.join.room_privacy")}`,
  );
  expect(f.sendPayload).not.toHaveBeenCalled();
  expect(f.transport).not.toHaveBeenCalled();

  level = PrivacyLevel.PARTIAL;
  await f.run();
  const session = getVoiceSession(guildId);
  expect(session?.room.members.get(visitor.id)).toBe(PrivacyLevel.PARTIAL);
  const write = spyOn(userRepository, "setPrivacyLevel").mockResolvedValue(createUserRow());
  const edit = () =>
    personalConfigOperations.setPrivacyLevel({ userId: 1, userDiscId: visitor.id, level: PrivacyLevel.FULL });
  expect((await edit()).status).toBe("voice-call");
  expect(write).not.toHaveBeenCalled();
  await f.moveSpeaker(visitor, f.destination);
  expect((await edit()).status).toBe("success");
  level = PrivacyLevel.FULL;
  const rejectedMove = await f.control(join, f.speaker, f.destination);
  expect(JSON.stringify(rejectedMove)).toContain(localizedCopy("en-US", "commands.voice.join.room_privacy"));
  expect(getVoiceSession(guildId)).toBe(session);
  privacy.mockClear();
  await f.moveSpeaker(visitor, f.room);
  expect(privacy.mock.calls).toEqual([[visitor.id]]);
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test("a pending privacy check admits no audio and a result from an earlier visit cannot end the call", async () => {
  const f = await joinFromTextChannel({ realtimeStt: true });
  const visitor = await f.addSpeaker("444444444444444445", "Neri", { room: f.destination });
  const lookup = Promise.withResolvers<PrivacyLevel>();
  const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockReturnValueOnce(lookup.promise);
  const firstVisit = f.moveSpeaker(visitor, f.room);
  f.session.connection.receiver.speaking.emit("start", visitor.id);
  expect(f.session.connection.receiver.subscriptions.has(visitor.id)).toBe(false);
  await f.moveSpeaker(visitor, f.destination);
  privacy.mockResolvedValue(PrivacyLevel.PARTIAL);
  await f.moveSpeaker(visitor, f.room);
  lookup.resolve(PrivacyLevel.FULL);
  await firstVisit;
  expect(getVoiceSession(guildId)).toBe(f.session);
  expect(f.session.room.members.get(visitor.id)).toBe(PrivacyLevel.PARTIAL);
  spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.FULL);
  voicePrivacyChanged(visitor.id);
  await waitForStt(() => !getVoiceSession(guildId));
});

test("an admitted entrant can continue a phrase that started while their privacy check was pending", async () => {
  const f = await joinFromTextChannel();
  const visitor = await f.addSpeaker("444444444444444445", "Neri", { room: f.destination });
  const lookup = Promise.withResolvers<PrivacyLevel>();
  spyOn(userRepository, "getPrivacyLevel").mockReturnValueOnce(lookup.promise);
  const arrival = f.moveSpeaker(visitor, f.room);
  const { receiver } = f.session.connection;
  receiver.speaking.onPacket(visitor.id);
  expect(receiver.subscriptions.has(visitor.id)).toBe(false);
  lookup.resolve(PrivacyLevel.PARTIAL);
  await arrival;
  expect(receiver.subscriptions.has(visitor.id)).toBe(true);
});

test("a failed lookup on entry holds the visitor's audio without disconnecting the call", async () => {
  const f = await joinFromTextChannel();
  spyOn(userRepository, "getPrivacyLevel").mockRejectedValueOnce(new Error("unavailable"));
  const visitor = await f.addSpeaker("444444444444444445", "Neri");
  f.session.connection.receiver.speaking.emit("start", visitor.id);
  expect(getVoiceSession(guildId)).toBe(f.session);
  expect(f.session.connection.receiver.subscriptions.has(visitor.id)).toBe(false);
});

test("a Full privacy arrival during warm-up prevents the gateway connection", async () => {
  const f = await voiceJoinFixture();
  const id = "444444444444444445";
  f.stream.mockImplementationOnce(async () => {
    await f.addSpeaker(id, "Neri");
    spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (user) =>
      user === id ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
    );
    return { status: "completed" };
  });
  await f.run();
  expect(JSON.stringify(f.calls)).toContain(localizedCopy("en-US", "commands.voice.join.room_privacy"));
  expect(f.sendPayload).not.toHaveBeenCalled();
});

test("a restored guild screens the new Discord voice snapshot before resuming", async () => {
  const f = await joinFromTextChannel();
  const visitor = await f.addSpeaker("444444444444444445", "Neri", { room: f.destination });
  const cached = f.room.guild.voiceStates.cache.get(visitor.id);
  if (!cached) throw new Error("Missing visitor voice state");
  Object.assign(cached, { channelId: f.room.id });
  spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
    id === visitor.id ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
  );
  await restoreVoiceRoomMembers(f.client, f.room.guild);
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test("a native bot move screens silent destination occupants before accepting audio", async () => {
  const f = await joinFromTextChannel();
  const visitor = await f.addSpeaker("444444444444444445", "Neri", { room: f.destination });
  spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
    id === visitor.id ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
  );
  await f.moveBot(f.destination);
  expect(getVoiceSession(guildId)).toBeUndefined();
});

test.each([
  "empty",
  "bot",
  "human",
] as const)("remote join prepares a greeting only for a human listener (%s)", async (occupant) => {
  const fixture = await voiceJoinFixture();
  await fixture.moveRoom(null);
  if (occupant !== "empty") {
    await fixture.addSpeaker("444444444444444448", "Bau", { room: fixture.destination, bot: occupant === "bot" });
  }
  await fixture.control(join, fixture.speaker, fixture.destination, { mode: "minimal" });
  expect(getVoiceSession(guildId)?.channelId).toBe(fixture.destination.id);
  const probe = fixture.stream.mock.calls[0][10]?.providerProbe;
  expect(probe).toBeDefined();
  expect(typeof probe?.onText === "function").toBe(occupant === "human");
});

test("joining the selected channel during warm-up keeps the destination", async () => {
  const fixture = await voiceJoinFixture();
  fixture.stream.mockImplementationOnce(async () => {
    await fixture.moveRoom(fixture.destination);
    return { status: "completed" };
  });
  await fixture.control(join, fixture.speaker, fixture.destination);
  expect(getVoiceSession(guildId)?.channelId).toBe(fixture.destination.id);
});

test("cold join defers privately, completes all probes, and confirms readiness in the same reply", async () => {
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
    "gateway-confirmed",
  ]);
  expect(fixture.order.indexOf("edit")).toBeLessThan(fixture.order.indexOf("text"));
  expect(fixture.stream.mock.calls[0][3].maxOutputTokens).toBeUndefined();
  expect(fixture.stream.mock.calls[0]?.[10]).toMatchObject({
    providerProbe: { onText: expect.any(Function) },
    disableAllTools: true,
  });
  expect(fixture.calls.at(-1)?.method).toBe("editReply");
  expect(JSON.stringify(fixture.calls.at(-1))).toContain(
    localizedCopy("en-US", "commands.voice.join.success_description", { room: `<#${fixture.room.id}>` }),
  );
  expect(JSON.stringify(fixture.calls.at(-1))).toContain(localizedCopy("en-US", "commands.voice.join.leave_hint"));
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.channel.send).not.toHaveBeenCalled();
  expect(getVoiceSession(guildId)?.history).toEqual([]);
});

test.each([
  [PrivacyLevel.MINIMAL, true, true, true],
  [PrivacyLevel.PARTIAL, true, true, false],
  [PrivacyLevel.MINIMAL, false, true, false],
  [PrivacyLevel.MINIMAL, true, false, false],
] as const)("greeting uses the inviter's activity with privacy %s, presence intent %s and Spotify %s", async (level, presenceIntent, spotify, visible) => {
  const fixture = await voiceJoinFixture({ presenceIntent });
  spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(level);
  Object.assign(fixture.speaker, {
    presence: {
      status: "online",
      activities: [
        { type: ActivityType.Custom, name: "Custom Status", state: " \u200b " },
        ...(spotify
          ? [{ type: ActivityType.Listening, name: "Spotify", details: "Lantern Song", state: "The Ferries" }]
          : []),
      ],
    },
  });
  await fixture.run();
  const instruction = fixture.stream.mock.calls[0][4].at(-1)?.parts.at(-1);
  const prompt = instruction?.type === "text" ? instruction.text : "";
  expect(prompt.startsWith("[System: ")).toBe(true);
  expect(prompt.endsWith("]")).toBe(true);
  expect(prompt.includes("Discord activity")).toBe(visible);
  expect(prompt).not.toContain("Custom status");
  expect(prompt.includes("Lantern Song")).toBe(visible);
  expect(prompt.includes("The Ferries")).toBe(visible);
});

test.each([
  "complete",
  "interrupted",
  "interrupted-stream",
  "undispatched",
  "refreshed",
  "denied",
] as const)("the first conversation turn uses the audible greeting since the last refresh (%s)", async (mode) => {
  const trait = "Mirri speaks like a lighthouse keeper.";
  const personaPrompt = "Mirri calls the people in her crew lantern keepers.";
  const serverPrompt = "Use nautical language in this server.";
  const channelPrompt = "Keep greetings brief in the lounge.";
  const persona = createPersona({
    persona_llm: createLlmRow({ llm_id: 14, llm_codename: "fixture-warmup-model" }),
    attribute_list: [trait],
    trigger_words: ["ミリ"],
    persona_prompt: personaPrompt,
    config: { system_prompt: serverPrompt, llm_max_output_tokens: 2048 },
    speech_voice_design_prompt: "A gentle voice",
  });
  const fixture = await voiceJoinFixture({ persona });
  spyOn(channelPromptCache, "getCachedChannelPrompt").mockResolvedValue({ mode: "append", prompt: channelPrompt });
  fixture.speaker.displayName = 'Captain "Juniper"';
  const interrupted = mode === "interrupted" || mode === "interrupted-stream";
  const greeting = interrupted
    ? `Ahoy, ${"the tide is turning and the lanterns are bright. ".repeat(12)}Welcome aboard, keepers!`
    : "Ahoy, lantern keepers!";
  fixture.stream.mockImplementationOnce(async (...[, , , , context, , , , , , overrides]) => {
    const prompt = context
      .flatMap(({ parts }) => parts)
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("\n");
    expect(prompt).toContain(trait);
    expect(prompt).toContain(personaPrompt);
    expect(prompt).toContain(serverPrompt);
    expect(prompt).toContain(channelPrompt);
    const instruction = context.at(-1)?.parts.at(-1);
    expect(instruction?.type === "text" && instruction.text).toContain(JSON.stringify(fixture.speaker.displayName));
    expect(overrides?.disableAllTools).toBe(true);
    overrides?.providerProbe?.onText?.("Mirri: **ミリ：** ");
    overrides?.providerProbe?.onText?.(greeting);
    return { status: "completed" };
  });
  const probes: string[] = [];
  fixture.transport.mockImplementation(async (input, init) => {
    if (String(input).endsWith("/transcriptions")) return Response.json({ text: "" });
    probes.push((JSON.parse(String(init?.body)) as { text: string }).text);
    const duration = interrupted ? 20 : 0.8;
    if (mode === "interrupted-stream") {
      return new Response(new Uint8Array(await createSpeechMp3(duration)), {
        headers: { "content-type": "audio/mpeg" },
      });
    }
    return new Response(new Uint8Array(createSpeechWav(duration)), { headers: { "content-type": "audio/wav" } });
  });
  const connecting = Promise.withResolvers<void>();
  const speechPackets: Buffer[] = [];
  fixture.sendPayload.mockImplementationOnce(() => {
    connecting.resolve();
    return true;
  });

  const joining = fixture.run();
  try {
    await Promise.race([
      connecting.promise,
      joining.then(() => {
        throw new Error("Join ended before requesting a connection");
      }),
    ]);
    const connection = getVoiceConnection(guildId);
    if (!connection) throw new Error("Expected a voice connection");
    spyOn(connection, "prepareAudioPacket").mockImplementation((packet) => {
      if (!packet.equals(Buffer.from([0xf8, 0xff, 0xfe]))) speechPackets.push(packet);
      return packet;
    });
    spyOn(connection, "dispatchAudio").mockImplementation(() => mode !== "undispatched");
    expect(probes).toEqual([greeting]);
    expect(speechPackets).toHaveLength(0);
    if (mode === "denied") fixture.deniedPermissions.add(PermissionFlagsBits.Speak);
  } finally {
    fixture.confirmBotRoom(fixture.room.id);
  }
  await joining;
  expect(fixture.stream.mock.calls[0][3].maxOutputTokens).toBe(2048);
  if (mode === "denied") {
    expect(getVoiceSession(guildId)).toBeUndefined();
    expect(speechPackets).toHaveLength(0);
    expect(JSON.stringify(fixture.calls.at(-1))).toContain(
      localizedCopy("en-US", "commands.voice.join.failed_description"),
    );
    return;
  }
  const session = getVoiceSession(guildId);
  if (!session) throw new Error("Expected the joined session");
  await waitForStt(() => speechPackets.length >= 14);
  if (!interrupted) await waitForStt(() => session.player.state.status === AudioPlayerStatus.Idle);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: fixture.speaker.id }));
  const chatTurn = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    await input.manualStreamingContextOverrides?.spokenTurn?.admit();
    return "run";
  });
  if (mode === "refreshed") {
    expect(session.history.at(-1)?.content).toBe(greeting);
    spyOn(stm, "deleteChannelShortTermMemory").mockResolvedValue(true);
    await fixture.control(refresh);
    expect(probes).toEqual([greeting]);
  }
  const question = "What did you just call us?";
  await fixture.say(fixture.speaker.user, question);
  await waitForVoiceTurn(session);
  const history = chatTurn.mock.calls[0]?.[0].manualStreamingContextOverrides?.spokenTurn?.history;
  expect(history?.at(-1)?.content).toBe(question);
  if (mode === "undispatched" || mode === "refreshed") {
    expect(history?.some((entry) => entry.authorType === "persona")).toBe(false);
  } else {
    expect(history?.[0]).toMatchObject({
      authorType: "persona",
      authorPersonaId: persona.persona_id,
      authorName: persona.persona_nickname,
    });
    expect(history?.filter((entry) => entry.authorType === "persona")).toHaveLength(1);
    expect(history?.[0]?.content).toBe(session.history[0].content);
    if (mode === "complete") expect(history?.[0]?.content).toBe(greeting);
    else {
      expect(history?.[0]?.content).toContain("Ahoy");
      expect(history?.[0]?.content).not.toContain("keepers");
    }
  }
});

test.each([
  { mode: "default", blockReason: "channel" },
  { mode: "minimal", blockReason: "role" },
  { mode: "live", blockReason: "channel_and_role" },
] as const)("voice join in $mode mode explains the trigger restriction before warm-up", async ({
  mode,
  blockReason,
}) => {
  const fixture = await voiceJoinFixture({ mode });
  fixture.persona.config.always_reply_enabled = true;
  const whitelistStatus = {
    ...(await fixture.roomAccess(guildId, fixture.room.id)),
    hasActiveWhitelist: true,
    hasActiveChannelWhitelist: blockReason !== "role",
    hasActiveRoleWhitelist: blockReason !== "channel",
    isTriggerAllowed: false,
    blockReason,
  };
  fixture.roomAccess.mockResolvedValue(whitelistStatus);
  await fixture.run();
  expect(noticeText(fixture.calls.at(-1)?.args[0] as MessageCreateOptions)).toBe(
    `- ${localizedCopy("en-US", `commands.voice.join.${blockReason}_restricted`)}`,
  );
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test.each([
  { restriction: "blacklist", issues: ["caller_blacklisted"] },
  { restriction: "lookup failure", issues: ["access_unavailable"] },
  { restriction: "mute", issues: ["persona_blocked"] },
  { restriction: "block", issues: ["persona_blocked"] },
  { restriction: "persona list", issues: ["persona_restricted"] },
  { restriction: "combined lists", issues: ["channel_and_role_restricted", "persona_restricted"] },
] as const)("voice join explains $restriction before checking missing models", async ({ restriction, issues }) => {
  const personaId = 7;
  const fixture = await voiceJoinFixture({ withRoutes: false, persona: createPersona({ persona_id: personaId }) });
  const blacklist = spyOn(userCache, "getCachedBlacklistStatusOrThrow");
  if (restriction === "lookup failure") blacklist.mockRejectedValue(new Error("unavailable"));
  else blacklist.mockResolvedValue(restriction === "blacklist");
  spyOn(personaBlocks, "getCachedActiveBlocksForUser").mockResolvedValue(
    restriction === "mute" || restriction === "block"
      ? [
          {
            server_id: fixture.persona.server_id,
            persona_id: personaId,
            user_disc_id: fixture.speaker.id,
            block_type: restriction,
            reason: "",
            expires_at: new Date(Date.now() + 60_000),
          },
        ]
      : [],
  );
  const serverRestricted = restriction !== "persona list";
  fixture.roomAccess.mockResolvedValue({
    ...(await fixture.roomAccess(guildId, fixture.room.id)),
    hasActiveWhitelist: true,
    hasActiveChannelWhitelist: serverRestricted,
    hasActiveRoleWhitelist: serverRestricted,
    isTriggerAllowed: !serverRestricted,
    blockReason: serverRestricted ? "channel_and_role" : undefined,
    hasActivePersonaWhitelist: true,
    restrictedPersonaIds: [personaId],
    whitelistedPersonaIds: [],
  });
  await fixture.run();
  expect(noticeText(fixture.calls.at(-1)?.args[0] as MessageCreateOptions)).toBe(
    issues.map((issue) => `- ${localizedCopy("en-US", `commands.voice.join.${issue}`)}`).join("\n"),
  );
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test.each([
  {
    mode: "default",
    issue: "role_restricted",
    result: {
      blockedByWhitelist: true,
      whitelistBlockReason: "role",
      cooldownType: CooldownType.OFF,
      remainingSeconds: 0,
    },
  },
  {
    mode: "minimal",
    issue: "caller_cooldown",
    result: { cooldownType: CooldownType.PER_USER, remainingSeconds: 5, expiresAt: Date.now() + 5_000 },
  },
  {
    mode: "live",
    issue: "caller_cooldown",
    result: { cooldownType: CooldownType.PER_CHANNEL, remainingSeconds: 17, expiresAt: Date.now() + 17_000 },
  },
] as const)("voice join reports $issue when the server route blocks $mode", async ({ mode, issue, result }) => {
  const fixture = await voiceJoinFixture({ mode });
  if (mode === "live") {
    spyOn(geminiLive, "resolveLiveCredential").mockResolvedValue({
      apiKey: "fixture",
      ciphertext: Buffer.from("fixture"),
      source: "server",
      serverId: fixture.persona.server_id,
      userId: 1,
    });
  }
  fixture.persona.config.always_reply_enabled = true;
  spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValue({
    isOnCooldown: true,
    ...result,
  });
  await fixture.run();
  expect(noticeText(fixture.calls.at(-1)?.args[0] as MessageCreateOptions)).toBe(
    `- ${localizedCopy("en-US", `commands.voice.join.${issue}`, { seconds: result.remainingSeconds })}`,
  );
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.sockets).toHaveLength(0);
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test("missing settings and caption permissions are listed together with no provider requests", async () => {
  const fixture = await voiceJoinFixture({ transcripts: true, withRoutes: false, captionsAllowed: false });
  spyOn(geminiLive, "hasLiveCredential").mockResolvedValue(false);
  await fixture.dispatchJoin();
  const reply = JSON.stringify(fixture.calls);
  for (const issue of ["bot_caption_permissions", "text_model", "stt_model", "speech_model"]) {
    expect(reply).toContain(JSON.stringify(localizedCopy("en-US", `commands.voice.join.${issue}`)).slice(1, -1));
  }
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test.each([
  { situation: "solo with Google", mode: "default", key: true, expected: "setup_live_try" },
  { situation: "solo without Google", mode: "minimal", key: false, expected: "live_key" },
  { situation: "group", mode: "default", key: true, expected: "setup_live_solo" },
  { situation: "missing room permission", mode: "minimal", key: true, expected: "bot_voice_permissions" },
] as const)("voice setup advice accounts for $situation", async ({ situation, mode, key, expected }) => {
  const fixture = await voiceJoinFixture({ mode, withRoutes: false, persona: createPersona() });
  const liveCredential = spyOn(geminiLive, "hasLiveCredential").mockResolvedValue(key);
  if (situation === "group") await fixture.addSpeaker("444444444444444445", "Mirri");
  if (situation === "missing room permission") fixture.deniedPermissions.add(PermissionFlagsBits.Speak);

  await fixture.run();

  const reply = JSON.stringify(fixture.calls.at(-1));
  for (const issue of ["setup_title", "setup_pipeline_heading", "speech_voice", expected]) {
    expect(reply).toMatch(localizedProse("en-US", `commands.voice.join.${issue}`));
  }
  if (situation === "missing room permission") {
    expect(reply).not.toMatch(localizedProse("en-US", "commands.voice.join.setup_live_heading"));
    expect(liveCredential).not.toHaveBeenCalled();
  } else {
    expect(reply).toMatch(localizedProse("en-US", "commands.voice.join.setup_live_heading"));
    expect(reply).toMatch(localizedProse("en-US", "commands.voice.join.setup_live_voice"));
  }
  if (expected !== "setup_live_try") {
    expect(reply).not.toMatch(localizedProse("en-US", "commands.voice.join.setup_live_try"));
  }
  expect(fixture.sockets).toHaveLength(0);
});

test("every locale resolves the voice setup warning and has its own shared setting labels", () => {
  const warning = "commands.voice.join.bot_caption_permissions";
  expectForEveryLocale((locale) => {
    const expectedLocale = hasLocaleKey(locale, warning) ? locale : "en-US";
    expect(localizer(locale, warning)).toBe(localizedCopy(expectedLocale, warning));
    for (const key of [
      "setup_title",
      "setup_live_heading",
      "setup_live_try",
      "setup_live_solo",
      "setup_live_voice",
      "setup_pipeline_heading",
      "persona_description",
      "persona_restricted",
      "persona_blocked",
      "speech_voice",
    ]) {
      expect(localizedCopy(locale, `commands.voice.join.${key}`)).toBeTruthy();
    }
    const joined = localizedCopy(locale, "commands.voice.join.alter_joined", { persona: "Bau", room: "<#123>" });
    expect(joined).toContain("Bau");
    expect(joined).toContain("<#123>");
    expect(localizedCopy(locale, "commands.config.panel.live_voice_scope")).toBeTruthy();
    expect(localizedCopy(locale, "commands.config.panel.live_voice_browser")).toContain("/voice join mode:live");
    expect(localizedCopy(locale, "commands.capabilities.manage.voicemessage_option")).toBeTruthy();
    expect(localizedCopy(locale, "commands.config.panel.speech_transcripts_description")).toBeTruthy();
  });
});

test.each([false, true])("rechecks credential changes after warming (key rotated: %s)", async (rotated) => {
  const fixture = await voiceJoinFixture();
  const credential = await credentials.resolveCapabilityCredentials(1, "text");
  const savedConfig = credential.savedConfig;
  if (!savedConfig) throw new Error("Expected a saved text credential");
  fixture.stream.mockImplementation(async () => {
    fixture.textCredentials.mockResolvedValue({
      ...credential,
      apiKey: rotated ? "fixture-rotated-key" : credential.apiKey,
      savedConfig: {
        ...savedConfig,
        credential_revision: rotated ? 2 : savedConfig.credential_revision,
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
    const session = getVoiceSession(guildId);
    expect(session && isVoiceRoomReady(session)).toBe(true);
  }
});

test("a failed quota check stops warm-up without suggesting more credit", async () => {
  const fixture = await voiceJoinFixture();
  fixture.quota.mockRejectedValue(new QuotaUnavailableError());
  await fixture.run();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.text_quota_unavailable"));
  expect(fixture.stream).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test.each([
  ["text", 401, "text_access_denied"],
  ["text", 429, "text_limit"],
  ["text", 503, "text_unavailable"],
  ["stt", 401, "stt_access_denied"],
  ["stt", 429, "stt_limit"],
] as const)("the %s probe reports HTTP %i privately before connecting", async (stage, status, key) => {
  const fixture = await voiceJoinFixture();
  const diagnostic = "private probe detail";
  if (stage === "text") {
    fixture.stream.mockResolvedValue({
      status: "error",
      data: { type: "api_error", code: String(status), message: diagnostic, retryable: status !== 401 },
      providerFailureReported: true,
    });
  } else fixture.transport.mockResolvedValue(new Response(diagnostic, { status }));
  await fixture.run();
  const payload = JSON.stringify(fixture.calls.at(-1)?.args[0]);
  expect(payload).toContain(localizedCopy("en-US", `commands.voice.join.${key}`));
  if (stage === "stt")
    expect(payload).toContain(
      localizedCopy("en-US", "genai.stream.error_footer_server_provider", { provider: "whisperx" }),
    );
  expect(payload).not.toContain(diagnostic);
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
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
  ["persona_jailed", { persona: createPersona({ jailed_until: new Date(Date.now() + 3_600_000) }) }],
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

test.each(["before warm-up", "during text warm-up"])("a known send block stops spending %s", async (when) => {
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

test.each([
  { transcripts: false, mode: "minimal", diagnostics: true, nudges: false },
  { transcripts: true, mode: "default", diagnostics: false, nudges: undefined },
] as const)("the private Listening reply lists the applicable call notices (%o)", async (options) => {
  const { transcripts, mode, diagnostics } = options;
  const fixture = await voiceJoinFixture({
    ...options,
    captionsAllowed: transcripts,
  });
  await fixture.run();
  const notices = [transcriptsNotice(transcripts), localizedCopy("en-US", "commands.voice.join.solo_notice")];
  if (mode === "minimal") notices.push(localizedCopy("en-US", "commands.voice.join.minimal_notice"));
  if (options.nudges !== false) notices.push(localizedCopy("en-US", "commands.voice.join.nudges_notice"));
  if (diagnostics) notices.push(localizedCopy("en-US", "commands.voice.diagnostics.join_notice"));
  const reply = noticeText(fixture.calls.at(-1)?.args[0] as MessageCreateOptions | undefined);
  const joined = localizedCopy("en-US", "commands.voice.join.success_description", { room: `<#${fixture.room.id}>` });
  const leaveHint = localizedCopy("en-US", "commands.voice.join.leave_hint");
  expect(reply).toBe(`${joined} ${leaveHint}\n\n${notices.map((notice) => `- ${notice}`).join("\n")}`);
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.channel.send).not.toHaveBeenCalled();
});

test.each([
  [401, "commands.generate.voice-message.authentication_failed"],
  [429, "commands.generate.voice-message.speech_limit"],
  [503, "genai.stream.provider_overloaded_description"],
] as const)("a speech HTTP %i leaves the room untouched and the warning private", async (status, key) => {
  const fixture = await voiceJoinFixture();
  const diagnostic = "private speech diagnostic";
  fixture.transport.mockImplementation(async (input) =>
    String(input).endsWith("/transcriptions") ? Response.json({ text: "" }) : new Response(diagnostic, { status }),
  );
  await fixture.run();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
  const payload = JSON.stringify(fixture.calls.at(-1)?.args[0]);
  expect(payload).toContain(localizedCopy("en-US", key));
  expect(payload).toContain(
    localizedCopy("en-US", "genai.stream.error_footer_server_provider", { provider: "local-voice" }),
  );
  expect(payload).toContain("error_full_detail");
  expect(payload).toContain("error_tip_details");
  expect(payload).not.toContain(diagnostic);
});

test("voice warm-up explains a blocked design and gates the final server provider's response", async () => {
  const fixture = await voiceJoinFixture();
  const collector = spyOn(textDisplayModal, "attachTextDisplayModalCollector").mockImplementation(() => {});
  const providerDetail = "HTTP 400: private diagnostic";
  spyOn(voiceSynthesis, "synthesizeVoiceMessage").mockResolvedValue({
    success: false,
    backendKey: "google-speech",
    errorKind: "content_blocked",
    providerStatus: 400,
    providerCode: "SAFETY",
    providerDetail,
    usedServerFallback: true,
    effectiveSource: "design",
    attempts: [
      {
        provider: "google",
        managedProvider: null,
        model: "gemini-3.8-flash-tts",
        source: "design",
        owner: { kind: "personal", ownerId: 2 },
        synthesisSuccess: false,
        errorKind: "quota",
        operations: [{ operation: "synthesize", success: false, status: 429 }],
      },
      {
        provider: "google",
        managedProvider: null,
        model: "gemini-3.8-flash-tts",
        source: "design",
        owner: { kind: "server", ownerId: 1 },
        synthesisSuccess: false,
        errorKind: "content_blocked",
        operations: [{ operation: "create", success: false, status: 400 }],
      },
    ],
  });
  await fixture.run();
  const payload = JSON.stringify(fixture.calls.at(-1)?.args[0]);
  expect(payload).toContain(localizedCopy("en-US", "commands.generate.voice-message.design_blocked_description"));
  expect(payload).toContain(
    localizedCopy("en-US", "genai.stream.error_footer_server_provider", { provider: "Google Gemini" }),
  );
  expect(payload).not.toContain(providerDetail);
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
  const tips = collector.mock.calls.find(([options]) => options.customId === "error_tip_details")?.[0];
  const detail = collector.mock.calls.find(([options]) => options.customId === "error_full_detail")?.[0];
  const viewer = (manager: boolean) =>
    ({
      inGuild: () => true,
      memberPermissions: new PermissionsBitField(manager ? PermissionFlagsBits.ManageGuild : 0n),
    }) as ButtonInteraction;
  const tipContent = tips?.render("en-US", viewer(false)).content;
  expect(tipContent).toContain(localizedCopy("en-US", "genai.tips.edit_voice_description"));
  expect(tipContent).toContain(localizedCopy("en-US", "genai.tips.switch_model_provider"));
  expect(tipContent).not.toContain(localizedCopy("en-US", "genai.tips.test_voice_description"));
  expect(detail?.access?.canOpen(viewer(false))).toBe(false);
  expect(detail?.access?.canOpen(viewer(true))).toBe(true);
  expect(detail?.render("en-US", viewer(true)).content).toContain(providerDetail);
});

test("unplayable buffered speech logs a conversion failure and attributes the private notice to TomoriBot", async () => {
  const fixture = await voiceJoinFixture();
  const errors = spyOn(log, "error").mockResolvedValue(undefined);
  fixture.transport.mockImplementation(async (input) =>
    String(input).endsWith("/transcriptions")
      ? Response.json({ text: "" })
      : new Response("broken WAV", { headers: { "Content-Type": "audio/wav" } }),
  );
  await fixture.run();
  const payload = JSON.stringify(fixture.calls.at(-1)?.args[0]);
  expect(payload).toContain(localizedCopy("en-US", "commands.voice.join.speech_conversion_failed"));
  expect(payload).toContain(localizedCopy("en-US", "genai.stream.error_footer_tomoribot"));
  expect(payload).not.toContain("error_full_detail");
  expect(
    errors.mock.calls.some(
      ([, error, context]) => error instanceof Error && context?.errorType === "VoiceWarmupAudioConversionFailed",
    ),
  ).toBe(true);
  expect(fixture.sendPayload).not.toHaveBeenCalled();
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

test.each([
  "elevenlabs",
  "design",
  "speech",
  "playback",
] as const)("an in-call %s failure reaches the right recipient", async (stage) => {
  const persona = createPersona({
    speech_voice_design_prompt: "A gentle voice",
    config: { voice_transcript_chat_mode: false },
  });
  const { session, speaker, send, say } = await joinFromTextChannel({ persona, captionsAllowed: false });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow());
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const ctx = input.manualStreamingContextOverrides;
    expect(await ctx?.spokenTurn?.admit()).toBe(true);
    ctx?.spokenTurn?.textTap("A reply that cannot be spoken.", true);
    return "run";
  });
  const personal = stage === "design";
  const dm = mock(async (_payload: MessageCreateOptions) => ({ delete: mock(async () => {}) }));
  spyOn(speaker.user, "createDM").mockResolvedValue({
    id: "777777777777777777",
    client: session.client,
    send: dm,
  } as unknown as DMChannel);
  if (stage === "playback")
    spyOn(voiceSession, "playVoiceAudioFrames").mockRejectedValue(new Error("Playback stopped"));
  else if (stage === "elevenlabs") spyOn(voiceSynthesis, "synthesizeVoiceMessage").mockResolvedValue(cloneRefusal);
  else
    spyOn(voiceSynthesis, "synthesizeVoiceMessage").mockResolvedValue({
      success: false,
      backendKey: "google-speech",
      errorKind: "content_blocked",
      providerDetail: "private refusal",
      providerStatus: 400,
      attempts: [
        {
          provider: "google",
          model: "gemini-3.8-flash-tts",
          managedProvider: null,
          source: "design",
          owner: { kind: personal ? "personal" : "server", ownerId: 1 },
          synthesisSuccess: false,
          errorKind: "content_blocked",
          operations: [{ operation: stage === "design" ? "create" : "synthesize", success: false, status: 400 }],
        },
      ],
    });
  await say(speaker.user, "Say something");
  await waitForVoiceTurn(session);
  const notices = personal ? dm : send;
  expect(personal ? send : dm).not.toHaveBeenCalled();
  expect(notices).toHaveBeenCalledTimes(1);
  const payload = notices.mock.calls[0]?.[0];
  const description =
    stage === "elevenlabs"
      ? cloneRefusalCopy()
      : stage === "playback"
        ? localizedCopy("en-US", "commands.voice.turn.playback_failed")
        : localizedCopy("en-US", `commands.generate.voice-message.${stage}_blocked_description`);
  expect(noticeText(payload)).toBe(description);
  expect(JSON.stringify(payload)).not.toContain("private refusal");
  if (stage === "playback")
    expect(JSON.stringify(payload)).toContain(localizedCopy("en-US", "genai.stream.error_footer_tomoribot"));
  else if (stage !== "elevenlabs")
    expect(JSON.stringify(payload)).toContain(
      localizedCopy(
        "en-US",
        personal ? "genai.stream.error_footer_personal_provider" : "genai.stream.error_footer_server_provider",
        { provider: "Google Gemini" },
      ),
    );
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

async function zonosJoinFixture() {
  const persona = createPersona({ speech_voice_sample_id: 3, voice_source_priority: "clone" });
  const fixture = await voiceJoinFixture({ persona });
  const route = spyOn(speechRepo, "loadActiveEndpoint");
  const original = route.getMockImplementation();
  const endpoint = customEndpointSchema.parse({
    connection_id: 3,
    server_id: persona.server_id,
    label: "Zonos",
    capability: "speech",
    api_style: "openai-compatible-tts",
    endpoint_url: "https://1.1.1.1:4803",
    requires_auth: false,
    model_name: "zonos3",
    behavior: { zonos_model: "zonos3", zonos_reference_helper: true },
  });
  route.mockImplementation(async (...args) => (args[1] === "clone" ? endpoint : (original?.(...args) ?? null)));
  spyOn(speechRepo, "loadVoiceSampleById").mockResolvedValue({
    sample_id: 3,
    server_id: persona.server_id,
    name: "Reference",
    file_path: `data/voice-samples/${persona.server_id}/3.wav`,
    duration_ms: 200,
  });
  spyOn(voiceSampleStorage, "readZonosReference").mockResolvedValue(null);
  spyOn(voiceSampleStorage, "loadStoredVoiceSampleBuffer").mockResolvedValue(createSpeechWav());
  return fixture;
}

test("the Zonos preparation deadline reports a speech timeout before connecting", async () => {
  const fixture = await zonosJoinFixture();
  const timers: AbortController[] = [];
  const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
  spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    if (ms !== ZONOS_PREPARATION_MS) return nativeTimeout(ms);
    const timer = new AbortController();
    timers.push(timer);
    return timer.signal;
  });
  const started = Promise.withResolvers<AbortSignal>();
  const original = fixture.transport.getMockImplementation();
  fixture.transport.mockImplementation(async (input, init, policy) => {
    if (!String(input).endsWith("/references")) {
      if (!original) throw new Error("Missing voice transport");
      return original(input, init, policy);
    }
    const signal = init?.signal;
    if (!signal) throw new Error("Missing reference request signal");
    const aborted = Promise.withResolvers<Response>();
    signal.addEventListener("abort", () => aborted.reject(signal.reason), { once: true });
    started.resolve(signal);
    return aborted.promise;
  });

  const join = fixture.run();
  const preparationSignal = await Promise.race([
    started.promise,
    join.then(() => {
      throw new Error("Join finished before contacting Zonos");
    }),
  ]);
  timers[0]?.abort(new DOMException("Timed out", "TimeoutError"));
  expect(preparationSignal.aborted).toBe(true);
  await join;
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.speech_timeout"));
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test("a failed Zonos preparation notice still allows synthesis and connection", async () => {
  const fixture = await zonosJoinFixture();
  const edit = fixture.interaction.editReply;
  const notice = localizedCopy("en-US", "commands.voice.join.preparing_reference");
  const editReply = spyOn(fixture.interaction, "editReply").mockImplementation((...args) => {
    if (JSON.stringify(args).includes(notice)) return Promise.reject(new Error("Interaction reply unavailable"));
    return edit(...args);
  });
  spyOn(speechRepo, "saveZonosReference").mockResolvedValue(true);
  const job = "a".repeat(64);
  const original = fixture.transport.getMockImplementation();
  fixture.transport.mockImplementation(async (input, init, policy) => {
    const route = new URL(String(input)).pathname;
    if (route.endsWith("/references")) return Response.json({ job }, { status: 202 });
    if (route.endsWith(job)) return Response.json({ codes: [Array(10).fill(0)] });
    if (!original) throw new Error("Missing voice transport");
    return original(input, init, policy);
  });

  await fixture.run();
  expect(JSON.stringify(editReply.mock.calls)).toContain(notice);
  expect(fixture.transport.mock.calls.some(([url]) => String(url).endsWith("/audio/speech"))).toBe(true);
  expect(fixture.sendPayload).toHaveBeenCalled();
});

test("reference preparation suspends the speech deadline and restores it for the greeting", async () => {
  const fixture = await voiceJoinFixture();
  const speechTimers: AbortController[] = [];
  const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
  spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    if (ms !== 60_000) return nativeTimeout(ms);
    const timer = new AbortController();
    speechTimers.push(timer);
    return timer.signal;
  });
  spyOn(voiceSynthesis, "synthesizeVoiceMessage").mockImplementationOnce(async (request) => {
    const original = speechTimers.at(-1);
    if (!original || !request.onReferencePreparation) throw new Error("Missing warm-up deadline");
    await request.onReferencePreparation(true);
    original.abort();
    expect(request.abortSignal?.aborted).toBe(false);
    await request.onReferencePreparation(false);
    speechTimers.at(-1)?.abort();
    expect(request.abortSignal?.aborted).toBe(true);
    return { success: false, backendKey: "openai-compatible-tts", errorKind: "timeout" };
  });
  await fixture.run();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.preparing_reference"));
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.speech_timeout"));
  expect(fixture.sendPayload).not.toHaveBeenCalled();
});

test("an expired text warm-up aborts the request before transcription or connection", async () => {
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

test("replacing the selected Alter during warm-up prevents later probes and connection", async () => {
  const persona = createPersona({
    persona_id: 2,
    persona_lineage_id: 200,
    is_alter: true,
    speech_voice_design_prompt: "A gentle voice",
  });
  const fixture = await voiceJoinFixture({ persona });
  fixture.stream.mockImplementation(async () => {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
      createPersona(),
      { ...persona, persona_lineage_id: 300 },
    ]);
    invalidateTomoriStateCache(guildId);
    return { status: "completed" };
  });
  await fixture.run();
  expect(fixture.transport).not.toHaveBeenCalled();
  expect(fixture.sendPayload).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.calls)).toContain(localizedCopy("en-US", "commands.voice.join.setup_changed"));
});

test.each([
  ["default", "jailed"],
  ["live", "removed"],
] as const)("a %s call with nudges off cannot activate if the speaker is %s during connection", async (mode, change) => {
  const f = await voiceJoinFixture({
    mode,
    nudges: false,
    persona: createPersona({ persona_id: 2, is_alter: true, speech_voice_design_prompt: "A crisp voice" }),
  });
  const live = mode === "live" ? stubLiveConversation(f.persona.server_id) : undefined;
  f.sendPayload.mockImplementationOnce(() => {
    const remaining = [createPersona()];
    if (change === "jailed") remaining.push({ ...f.persona, jailed_until: new Date(Date.now() + 60_000) });
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue(remaining);
    invalidateTomoriStateCache(guildId);
    queueMicrotask(() => f.confirmBotRoom(f.room.id));
    return true;
  });
  await f.run();
  expect(f.order).toContain("gateway-confirmed");
  expect(getVoiceSession(guildId)).toBeUndefined();
  expect(JSON.stringify(f.calls)).toContain(localizedCopy("en-US", "commands.voice.join.failed_description"));
  if (live) expect(live.close).toHaveBeenCalled();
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

test.each(["commit", "continue", "peer"] as const)("queued spoken text waits for the hold (%s)", async (outcome) => {
  const peer = outcome === "peer" ? { id: "444444444444444445", bot: true } : undefined;
  const fixture = await joinFromTextChannel({ transcripts: true, peer });
  const { session, room, sendPayload, client, quota } = fixture;
  const speaker = peer ? await fixture.addSpeaker(peer.id, "Neri", { bot: true }) : fixture.speaker;
  const reservation = { quotaDate: "2026-01-01", userCounted: true, serverwidePeriodStart: null };
  quota.mockResolvedValueOnce({ allowed: true, reservation });
  const releaseQuota = spyOn(textQuota, "releaseTextQuota").mockResolvedValue(undefined);
  expect(sendPayload).toHaveBeenCalledWith(
    expect.objectContaining({
      d: expect.objectContaining({ channel_id: room.id, self_deaf: false }),
    }),
  );
  const user = createUserRow({ user_id: 28, user_disc_id: speaker.user.id });
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(user);
  spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
  spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
  clearTomoriStateCache();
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
  const design = endpoint(2, "speech", { voice_mode: "voice-design", script_markup: "emoji" });
  const clone = endpoint(3, "speech", { voice_mode: "clone" });
  spyOn(speechRepo, "loadActiveEndpoint").mockImplementation(async (_server, capability) =>
    capability === "transcription" ? stt : capability === "design" ? design : clone,
  );
  const clock = turnHoldClock();
  const transcript = "Coffee in the lounge.";
  const renderedReply = Promise.withResolvers<void>();
  const providerRequest = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (input) => {
    if (String(input).endsWith("/transcriptions")) return Response.json({ text: transcript });
    return new Response(new Uint8Array(encodeWavMono(new Int16Array(3200), 16000)), {
      headers: { "Content-Type": "audio/wav" },
    });
  });
  providerRequest.mockClear();
  const caption = spyOn(webhooks, "sendUserTranscriptViaWebhook").mockResolvedValue(null);
  const sql = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
  Object.assign(sql, {
    array: (values: unknown[]) => values,
    begin: (transaction: (tx: typeof dbClient.sql) => Promise<unknown>) => transaction(dbClient.sql),
  });
  spyOn(lorebookRepository, "loadEnabledForScope").mockResolvedValue([]);
  spyOn(stm, "preWarmStmEntry").mockResolvedValue(undefined);
  const store = spyOn(stm, "storeShortTermMemory").mockResolvedValue(undefined);
  const increment = spyOn(stm, "incrementStmTurnCounter").mockResolvedValue(1);
  const reply = "Meet me in the lounge.";
  const voicedReply = `🤭 ${reply}`;
  const runChat = chat.tomoriChat;
  const activeStarted = Promise.withResolvers<void>();
  const releaseActive = Promise.withResolvers<void>();
  const queued = Promise.withResolvers<SpokenTurn | undefined>();
  spyOn(planner, "planChatTurns").mockImplementationOnce(async (lockedTurn) => {
    activeStarted.resolve();
    await releaseActive.promise;
    return { lockedTurn, turns: [] };
  });
  const active = runChat({
    client,
    message: createLocalTurnAnchor(room, speaker.user, "An earlier turn"),
    isFromQueue: false,
    isManuallyTriggered: true,
  });
  const generate = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const disposition = await runChat(input);
    if (!input.isFromQueue) {
      if (disposition === "queued") queued.resolve(input.manualStreamingContextOverrides?.spokenTurn);
      else queued.reject(new Error("Spoken turn did not enter the channel queue"));
    }
    return disposition;
  });
  const generateReply = spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
    const original = await queued.promise;
    const replayed = context.streamingContext.spokenTurn;
    expect(context.turn.lockedTurn.admission.incoming.isFromQueue).toBe(true);
    expect(replayed).toBe(original);
    if (!original || !replayed) throw new Error("Expected a spoken turn in generation");
    expect(replayed.waitForCommit).toBe(original.waitForCommit);
    expect(replayed.admit).toBe(original.admit);
    expect(replayed.canPublishText).toBe(original.canPublishText);
    expect(replayed.textTap).toBe(original.textTap);
    const instructions = context.contextItems.find(
      (item) => item.metadataTag === ContextItemTag.SPOKEN_REPLY_INSTRUCTION,
    );
    const instructionText = instructions?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
    expect(instructionText).toContain("🤭");
    expect(instructionText).not.toContain("[delivery:");
    const { textTap } = replayed;
    const captionText = [textTap("[deli"), textTap(`very: softly] ${voicedReply}`), textTap("", true)].join("").trim();
    expect(captionText).toBe(reply);
    renderedReply.resolve();
    return {
      status: "completed",
      personaResponses: [{ text: captionText, personaName: "Mirri", personaId: persona.persona_id }],
      streamResults: [],
    };
  });
  const played = once(session.player, AudioPlayerStatus.Idle);
  const userId = speaker.user.id;
  const receiver = session.connection.receiver;
  try {
    await Promise.race([activeStarted.promise, active]);
    expect(isChannelProcessingLocked(room.id)).toBe(true);
    receiver.speaking.emit("start", userId);
    const stream = receiver.subscriptions.get(userId);
    if (!stream) throw new Error("Missing speaker subscription");
    for (const frame of voiceSegmentAudio().frames) stream.push(frame);
    await Bun.sleep(0);
    receiver.speaking.emit("end", userId);
    expect(await queued.promise).toBeDefined();
    expect(generateReply).not.toHaveBeenCalled();
    expect(caption).not.toHaveBeenCalled();
  } finally {
    releaseActive.resolve();
    await active;
  }
  await renderedReply.promise;
  await Bun.sleep(0);
  expect(caption).not.toHaveBeenCalled();
  expect(session.history).toHaveLength(0);
  expect(providerRequest).toHaveBeenCalledTimes(1);
  expect(isChannelProcessingLocked(room.id)).toBe(true);
  expect(releaseQuota).not.toHaveBeenCalled();
  if (outcome === "continue") {
    emitMicrophonePackets(session, userId, voiceSegmentAudio().frames);
    await waitForStt(() => !isChannelProcessingLocked(room.id));
    expect(releaseQuota).toHaveBeenCalledWith(persona.server_id, userId, reservation);
    expect(caption).not.toHaveBeenCalled();
    expect(session.history).toHaveLength(0);
    expect(providerRequest).toHaveBeenCalledTimes(1);
    expect(await (await queued.promise)?.replyHeard).toBeNull();
    expect(store).not.toHaveBeenCalled();
    expect(increment).not.toHaveBeenCalled();
    return;
  }
  clock.advance(700);
  await played;
  expect(generateReply).toHaveBeenCalledTimes(1);
  expect(releaseQuota).not.toHaveBeenCalled();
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
    text: voicedReply,
    instruct: `${persona.speech_voice_design_prompt}\n\nFor this message only: softly`,
  });
  await waitForVoiceTurn(session);
  expect(session.history.at(-1)?.content).toBe(voicedReply);
  expect(await (await queued.promise)?.replyHeard).toBe(voicedReply);
});

test("a thrown spoken turn settles the heard reply with no playback", async () => {
  const fixture = await joinFromTextChannel();
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(createUserRow({ user_disc_id: fixture.speaker.id }));
  const started = Promise.withResolvers<SpokenTurn>();
  spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
    const spoken = input.manualStreamingContextOverrides?.spokenTurn;
    if (!spoken) throw new Error("Expected spoken turn");
    started.resolve(spoken);
    throw new Error("Fixture turn failed before playback");
  });

  await fixture.say(fixture.speaker.user, "Tell me about the moon.");
  const spoken = await started.promise;
  expect(await spoken.replyHeard).toBeNull();
  expect(fixture.session.history.filter(({ authorType }) => authorType === "persona")).toEqual([]);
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
  expect(send).not.toHaveBeenCalled();
  expect(session.history).toEqual([]);
});

test.each([true, false])("voice turns use only the call chat with transcripts=%p", async (transcripts) => {
  const persona = createPersona({
    persona_nickname: "Mirri",
    persona_llm: createLlmRow({ llm_id: 14, llm_codename: "fixture-warmup-model" }),
    speech_voice_design_prompt: "A gentle voice",
    config: {
      api_key: Buffer.from("fixture-key"),
      voice_transcript_chat_mode: transcripts,
      short_term_memory_enabled: false,
    },
  });
  const fixture = await joinFromTextChannel({ persona, captionsAllowed: transcripts }, true);
  const { session, speaker, stream, transport, send, room, channel } = fixture;
  const second = await fixture.addSpeaker("444444444444444445", "Bau", { room: fixture.destination });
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
  let firstSpeakerBlocked = false;
  spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(
    async (_guild, id) => id === speaker.id && firstSpeakerBlocked,
  );
  const existingSummary = "Juno chose the riverside path.";
  spyOn(shortTermMemoryRepository, "getStmConfig").mockResolvedValue(
    serverStmConfigSchema.parse({ server_id: persona.server_id, content_injection_depth: 30 }),
  );
  spyOn(shortTermMemoryRepository, "getStmCategories").mockResolvedValue([]);
  spyOn(stm, "preWarmServerStmEntries").mockResolvedValue(undefined);
  spyOn(stm, "preWarmStmEntry").mockResolvedValue(undefined);
  spyOn(stm, "getShortTermMemoryForServerChannel").mockImplementation((serverId, channelId, personaId) =>
    serverId === guildId && channelId === room.id && personaId === persona.persona_id
      ? { serverId, channelId, messages: [], summary: existingSummary, lastUpdated: Date.now() - 7_200_000 }
      : undefined,
  );
  const store = spyOn(stm, "storeShortTermMemory").mockResolvedValue(undefined);
  const increment = spyOn(stm, "incrementStmTurnCounter").mockResolvedValue(1);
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
  let revokeDuringSynthesis = false;
  let holdText = false;
  const lateText = Promise.withResolvers<{ signal?: AbortSignal; replyHeard?: Promise<string | null> }>();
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
    if (revokeDuringSynthesis) firstSpeakerBlocked = true;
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
      expect(streamingContext?.deliberateToolAllowedNames).toEqual([
        "web_search",
        "fetch_url",
        "manage_task",
        "interact_with_channel",
        "hang_up",
      ]);
      prompts.push(JSON.stringify(contextItems));
      const first = prompts.length === 1;
      const delayed = holdText;
      const source: StreamProvider = {
        async *startStream() {
          const raw = (chunk: ProcessedChunk) => ({ provider: "fixture", data: chunk });
          if (delayed) {
            lateText.resolve({
              signal: streamingContext?.abortSignal,
              replyHeard: streamingContext?.spokenTurn?.replyHeard,
            });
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
    expect(fixture.sendDestination).not.toHaveBeenCalled();
    const receipts = await fixture.say(second.user, followUp);
    expect(receipts[0]).toEqual({ method: "deferReply", args: [{ flags: MessageFlags.Ephemeral }] });
    await waitForVoiceTurn(session);

    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(packetRooms).toEqual(new Set([room.id, fixture.destination.id]));
    expect(prompts[0]).not.toContain(existingSummary);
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
    expect(store).toHaveBeenCalledTimes(2);
    expect(store.mock.calls[1]?.[1]).toBe(fixture.destination.id);
    expect(store.mock.calls[1]?.[8]).toBe(true);
    expect(store.mock.calls[0]?.[1]).toBe(room.id);
    expect(store.mock.calls[0]?.[2].map(({ content }) => content)).toEqual([utterance, `${opening} ${ending}`]);
    expect(increment.mock.calls).toEqual([
      [room.id, guildId, null, persona.persona_id],
      [fixture.destination.id, guildId, null, persona.persona_id],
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
    expect(send).not.toHaveBeenCalled();
    expect(channel.send).not.toHaveBeenCalled();

    if (transcripts) {
      fixture.quota.mockResolvedValueOnce({ allowed: false, reservation: null, reason: "user_quota_exceeded" });
      await fixture.say(speaker.user, "This request is over quota.");
      await waitForVoiceTurn(session);
      expect(caption).toHaveBeenCalledTimes(2);
      expect(prompts).toHaveLength(2);
      expect(session.history).toHaveLength(4);
      expect(send).not.toHaveBeenCalled();
    } else {
      transcribe.mockResolvedValueOnce(Response.json({ text: "" }));
      await session.onSegment?.({ userId: speaker.id, ...audio });
      await waitForVoiceTurn(session);
      expect(send).not.toHaveBeenCalled();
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
      replyUnavailable = false;
      const unheardInput = "Please read the shipping label.";
      transport.mockResolvedValueOnce(new Response(null, { status: 429 }));
      await fixture.say(speaker.user, unheardInput);
      await waitForVoiceTurn(session);
      expect(noticeText(fixture.sendDestination.mock.calls.at(-1)?.[0])).toBe(
        localizedCopy("en-US", "commands.voice.turn.speech_quota"),
      );
      expect(store).toHaveBeenCalledTimes(2);
      const privateInput = "This reply was interrupted by a moderation change.";
      revokeDuringSynthesis = true;
      await fixture.say(speaker.user, privateInput);
      await waitForVoiceTurn(session);
      expect(firstSpeakerBlocked).toBe(true);
      expect(store).toHaveBeenCalledTimes(2);
      revokeDuringSynthesis = false;
      firstSpeakerBlocked = false;
      const audibleInput = "Which lantern should I bring?";
      await fixture.say(speaker.user, audibleInput);
      await waitForVoiceTurn(session);
      const saved = store.mock.calls.at(-1)?.[2].map(({ content }) => content);
      expect(saved).toContain(audibleInput);
      expect(saved).not.toContain(unheardInput);
      expect(saved).not.toContain(privateInput);
      expect(saved).toContain(followUp);
    }

    replyUnavailable = false;
    holdText = true;
    const writesBeforeLeave = store.mock.calls.length;
    const deliveredBefore = delivered.mock.calls.length;
    const synthesisBefore = synthesis.length;
    await fixture.say(speaker.user, "Hold this reply until I leave.");
    const { signal, replyHeard } = await lateText.promise;
    expect(signal?.aborted).toBe(false);
    await fixture.control(leave);
    expect(signal?.aborted).toBe(true);
    expect(session.history).toEqual([]);
    releaseLateText.resolve();
    await lateResult.promise;
    expect(await replyHeard).toBeNull();
    expect(delivered.mock.calls).toHaveLength(deliveredBefore);
    expect(synthesis).toHaveLength(synthesisBefore);
    expect(store).toHaveBeenCalledTimes(writesBeforeLeave);
    expect(increment).toHaveBeenCalledTimes(writesBeforeLeave);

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
  const frames = await encodeVoicePcmToOpusFrames(pcm);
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

test("a tool wait clip takes precedence over a staged reply packet", async () => {
  const { session } = await joinFromTextChannel();
  const audio = (period: number) =>
    encodeVoicePcmToOpusFrames(
      Int16Array.from({ length: 960 * 2 * 6 }, (_, index) => Math.round(8000 * Math.sin(index / period))),
    );
  const replyFrames = await audio(40);
  const waitFrames = await audio(30);
  const playback = createSpokenReplyPlayback(
    async () => ({ frames: replyFrames, audible: { start: 0, end: replyFrames.length } }),
    2000,
  );
  const started = mock(() => {});
  const dispatched: Buffer[] = [];
  const silence = Buffer.from([0xf8, 0xff, 0xfe]);
  let staged: Buffer | undefined;
  let scheduled = false;
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    staged = packet;
    if (!scheduled && packet.equals(replyFrames[0])) {
      scheduled = true;
      queueMicrotask(() => {
        expect(playback.queueLeadIn(waitFrames, started)).toBe(true);
        playback.end();
      });
    }
    return packet;
  });
  spyOn(session.connection, "dispatchAudio").mockImplementation(() => {
    if (!staged) return false;
    if (!staged.equals(silence)) dispatched.push(staged);
    staged = undefined;
    return true;
  });
  playback.push("They won the match.", true);
  await playVoiceAudioFrames(session, playback, undefined, { playback, canStart: () => true });
  expect(started).toHaveBeenCalledTimes(1);
  expect(dispatched).toEqual([...waitFrames, ...replyFrames]);
  expect(playback.spokenText).toBe("They won the match.");
});

test("speech that starts after the first Opus packet is staged can still hold it", async () => {
  const { session } = await joinFromTextChannel();
  const pcm = Int16Array.from({ length: 960 * 2 * 8 }, (_, i) => Math.round(8000 * Math.sin(i / 40)));
  const frames = await encodeVoicePcmToOpusFrames(pcm);
  const playback = createSpokenReplyPlayback(async () => ({ frames, audible: { start: 0, end: frames.length } }), 2000);
  playback.push("First take the map.", true);
  playback.end();
  let staged: Buffer | undefined;
  let waiting = false;
  let sawFirstPacket = false;
  const dispatched: Buffer[] = [];
  spyOn(session.connection, "prepareAudioPacket").mockImplementation((packet) => {
    if (!packet.equals(Buffer.from([0xf8, 0xff, 0xfe])) && !sawFirstPacket) {
      sawFirstPacket = true;
      waiting = true;
    }
    staged = packet;
    return packet;
  });
  spyOn(session.connection, "dispatchAudio").mockImplementation(() => {
    if (!staged) return false;
    if (!staged.equals(Buffer.from([0xf8, 0xff, 0xfe]))) dispatched.push(staged);
    staged = undefined;
    return true;
  });
  const playing = playVoiceAudioFrames(session, playback, undefined, { playback, canStart: () => !waiting });
  await waitForStt(() => waiting);
  await Bun.sleep(65);
  expect(dispatched).toEqual([]);
  expect(playback.firstPacketAt).toBeUndefined();
  waiting = false;
  await playing;
  expect(dispatched).toEqual(frames);
});

test.each([
  "after starting with transcripts off",
  "during transcription",
  "before Discord posts",
])("live transcript changes protect both sides of the call %s", async (when) => {
  const enabledAtStart = when !== "after starting with transcripts off";
  const persona = createPersona({
    speech_voice_design_prompt: "A gentle voice",
    config: { voice_transcript_chat_mode: enabledAtStart },
  });
  const fixture = await joinFromTextChannel({ persona });
  const { session, room, speaker, client, transport } = fixture;
  const setTranscripts = (enabled: boolean) => {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
      { ...persona, config: { ...persona.config, voice_transcript_chat_mode: enabled } },
    ]);
    invalidateTomoriStateCache(guildId);
  };
  if (!enabledAtStart) setTranscripts(true);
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
    if (!spoken || !(await spoken.spokenTurn?.admit())) throw new Error("Expected to admit the voice turn");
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
    spoken.spokenTurn?.textTap(reply, true);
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
    const playing = playVoiceAudioFrames(session, playback, controller.signal, { playback });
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
