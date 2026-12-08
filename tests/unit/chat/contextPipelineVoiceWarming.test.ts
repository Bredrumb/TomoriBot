import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { Collection, type Message } from "discord.js";
import { buildChatTurnContext } from "@/utils/chat/contextPipeline";
import { normalizeChatInvocation } from "@/utils/chat/admission";
import type { ChatTurn } from "@/utils/chat/types";
import { PrivacyLevel } from "@/types/db/schema";
import * as audioTranscription from "@/utils/audio/audioAttachmentTranscription";
import { clearVoiceTranscriptCache } from "@/utils/audio/voiceTranscriptCache";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as userCache from "@/utils/cache/userCache";
import * as dbClient from "@/utils/db/client";
import * as contextBuilder from "@/utils/text/contextBuilder";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { createPersona, createUserRow } from "../../helpers/fixtures";

const PRIVATE_AUTHOR = "full-privacy-user";
const MEMBER_AUTHOR = "registered-member";
const MEMBER_USER_ID = 42;

function buildTurn(): ChatTurn {
  const persona = createPersona({
    persona_id: 1,
    config: {
      time_awareness_enabled: false,
      personal_memories_enabled: false,
      emoji_usage_enabled: false,
      sticker_usage_enabled: false,
    },
  });
  const client = {
    user: { id: "fixture-bot", username: "Tomori" },
    guilds: { cache: new Map() },
    users: { fetch: async (id: string) => ({ id, username: id }) },
  };
  const channel = {
    id: "fixture-channel",
    isThread: () => false,
    messages: { cache: new Map(), fetch: async () => new Map(messages.map((message) => [message.id, message])) },
  };
  const base = {
    guildId: "fixture-guild",
    channelId: channel.id,
    webhookId: null,
    channel,
    client,
    reference: null,
    embeds: [],
    components: [],
    stickers: new Map(),
    reactions: { cache: new Map() },
    createdTimestamp: 1700000000000,
    type: 0,
    content: "",
  };
  const voiceAttachments = () =>
    new Collection([["audio", { contentType: "audio/ogg", name: "voice-message.ogg", url: "https://cdn.test/a.ogg" }]]);
  const messages = [
    { ...base, id: "private-voice", author: { id: PRIVATE_AUTHOR, bot: false }, attachments: voiceAttachments() },
    { ...base, id: "member-voice", author: { id: MEMBER_AUTHOR, bot: false }, attachments: voiceAttachments() },
    {
      ...base,
      id: "trigger",
      author: { id: "fixture-user", bot: false },
      attachments: new Collection(),
      content: "hi",
    },
  ] as unknown as Message[];
  const trigger = messages[2];
  const incoming = normalizeChatInvocation({ client: trigger.client, message: trigger, isFromQueue: false });
  return {
    persona,
    tomoriState: persona,
    mainPersona: persona,
    allPersonas: [persona],
    userRow: createUserRow(),
    userDiscId: "fixture-user",
    serverDiscId: "fixture-guild",
    isDMChannel: false,
    guild: null,
    triggeredPersonaIds: [persona.persona_id],
    requestSnapshot: { tomoriState: persona },
    lockedTurn: { channelId: channel.id, admission: { incoming, client, message: trigger, channel, locale: "en-US" } },
  } as unknown as ChatTurn;
}

describe("history voice transcription", () => {
  afterEach(clearVoiceTranscriptCache);

  it("skips full-privacy audio, routes through the author's key, and does not retry an empty transcript", async () => {
    const spies = [
      spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql),
      spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) =>
        id === MEMBER_AUTHOR ? createUserRow({ user_id: MEMBER_USER_ID, user_disc_id: id }) : null,
      ),
      spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
        id === PRIVATE_AUTHOR ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
      ),
      spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false),
      spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]),
      spyOn(contextBuilder, "buildContext").mockResolvedValue({
        contextItems: [],
        tailDirectives: [],
        lowerPriorityTailDirectives: [],
        messageIdMap: new MessageIdMap(),
      }),
    ];
    const transcribe = spyOn(audioTranscription, "transcribeMessageAudioAttachment").mockResolvedValue({
      hasAudio: true,
      transcriptText: null,
      attachmentName: "voice-message.ogg",
      mimeType: "audio/ogg",
      failureReason: "empty_transcript",
    });
    try {
      const turn = buildTurn();
      await buildChatTurnContext(turn);
      await buildChatTurnContext(turn);

      expect(transcribe.mock.calls.map(([message, serverId, userId]) => [message.id, serverId, userId])).toEqual([
        ["member-voice", turn.persona.server_id, MEMBER_USER_ID],
      ]);
    } finally {
      for (const spy of [...spies, transcribe]) spy.mockRestore();
    }
  });
});
