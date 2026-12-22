import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import {
  type ChatInputCommandInteraction,
  ComponentType,
  MessageReferenceType,
  MessageType,
  type TextBasedChannel,
} from "discord.js";
import { fetchAndFormatMessages, resolveLearnerScope } from "@/commands/learn/history";
import { PrivacyLevel } from "@/types/db/schema";
import { clearVoiceTranscriptCache, setCachedVoiceTranscript } from "@/utils/audio/voiceTranscriptCache";
import * as userCache from "@/utils/cache/userCache";
import { minimalNoticeRefRepository } from "@/utils/db/repositories/MinimalNoticeRefRepository";
import { serverRepository } from "@/utils/db/repositories/ServerRepository";
import * as attribution from "@/utils/messageProxy/historyAttribution";
import { initializeLocalizer, localizer } from "@/utils/text/localizer";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createPersona } from "../../helpers/fixtures";
import { expectForEveryLocale, localizedCopy } from "../../helpers/localeCases";

beforeAll(async () => {
  await initializeLocalizer();
}, 30000);

describe("/learn history learner", () => {
  it("filters hosts before loading media and keeps the raw cursor while learning only visible dialogue", async () => {
    const guildId = "fixture-guild";
    const client = { user: { id: "bot", username: "Mirri", bot: true } };
    const { interaction } = makeFakeInteraction({ guildId, deferred: true });
    const audio = new Map([["speech", { name: "speech.ogg", contentType: "audio/ogg" }]]);
    const proxy = { webhookId: "proxy", author: { id: "proxy", bot: true, username: "Webhook" } };
    const rows = [
      { id: "private", attachments: audio, content: "hidden" },
      { id: "banned", content: "hidden" },
      { id: "private-proxy", ...proxy, content: "hidden" },
      { id: "member", ...proxy, components: [{ type: ComponentType.TextDisplay, content: "member post" }] },
      { id: "spoken", attachments: audio, author: client.user },
      { id: "upload", attachments: audio },
      { id: "captioned", attachments: audio, content: "already shown" },
      {
        id: "image",
        type: MessageType.ChatInputCommand,
        interactionMetadata: { user: { id: "member" } },
        embeds: [{ title: localizedCopy("en-US", "commands.novelai.generate.image.success_title") }],
        attachments: new Map([["file", { name: "image.png", contentType: "image/png" }]]),
        author: client.user,
      },
      {
        id: "forward",
        reference: { type: MessageReferenceType.Forward },
        messageSnapshots: new Map([["source", { content: "forwarded post", attachments: new Map() }]]),
      },
      { id: "join", type: MessageType.UserJoin },
      ...[
        "commands.compact.summary_title",
        "genai.empty_response_title",
        "genai.self_teach.server_memory_learned_title",
      ].map((key) => ({
        id: key,
        author: client.user,
        embeds: [{ title: localizedCopy("en-US", key, { persona_nickname: "Mirri" }) }],
      })),
      { id: "banned-proxy", ...proxy, content: "hidden" },
    ];
    const messages = rows.map((row, index) => ({
      type: MessageType.Default,
      content: "",
      guildId,
      channelId: "channel",
      channel: { isThread: () => false },
      createdTimestamp: index,
      createdAt: new Date(index),
      author: { id: row.id, username: "Juno" },
      attachments: new Map(),
      embeds: [],
      components: [],
      ...row,
    }));
    const channel = { client, messages: { fetch: async () => new Map(messages.map((msg) => [msg.id, msg])) } };
    const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
      id === "private" ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
    );
    const blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(
      async (guild, id) => guild === guildId && id === "banned",
    );
    const trust = spyOn(serverRepository, "loadManagedWebhookByChannelAndWebhookId").mockResolvedValue(null);
    const identities = spyOn(attribution, "resolveMessageProxyMessageIdentitiesForHistory").mockResolvedValue(
      new Map(
        ["private", "banned", "member"].map((senderDiscId, index) => [
          senderDiscId === "member" ? "member" : `${senderDiscId}-proxy`,
          { senderDiscId, displayName: "Iris", userDiscId: `pb:${index + 1}`, serviceId: "pluralbuddy" },
        ]),
      ),
    );
    const base = { ref_id: null, memory_content: null, memory_tags: null, reminder_purpose: null };
    const media = spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockResolvedValue(
      new Map([
        [
          "spoken",
          {
            ...base,
            message_disc_id: "spoken",
            ref_kind: "voice",
            generation_source: null,
            generation_prompt: "stored speech",
          },
        ],
        [
          "image",
          {
            ...base,
            message_disc_id: "image",
            ref_kind: "generation",
            generation_source: { provider: "google", model: "imagen" },
            generation_prompt: "a silver tree",
          },
        ],
      ]),
    );
    setCachedVoiceTranscript("upload", "user speech", "user_stt");
    setCachedVoiceTranscript("captioned", "already shown", "user_stt");
    try {
      const result = await fetchAndFormatMessages({
        channel: channel as unknown as TextBasedChannel,
        startMessageId: "start",
        endMessageId: null,
        limit: 100,
        allPersonas: [createPersona()],
        replyInteraction: interaction as unknown as ChatInputCommandInteraction,
        locale: "en-US",
      });
      expect(result?.firstMessage.id).toBe("private");
      expect(result?.lastMessage.id).toBe("banned-proxy");
      expect(media.mock.calls[0]?.[0]).not.toContain("private");
      expect(media.mock.calls[0]?.[0]).toContain("image");
      const text = result?.formattedResult.text ?? "";
      for (const value of ["Iris: member post", "stored speech", "user speech", "a silver tree", "forwarded post"]) {
        expect(text).toContain(value);
      }
      expect(text.match(/already shown/g)).toHaveLength(1);
      expect(text).not.toContain("hidden");
      expect(result?.formattedResult.messageCount).toBe(6);
    } finally {
      clearVoiceTranscriptCache();
      for (const spy of [privacy, blacklist, trust, identities, media]) spy.mockRestore();
    }
  });

  it("routes a typed scope name in any locale to its scope, as the user reads it before the parenthesis", () => {
    expectForEveryLocale((locale) => {
      for (const scope of ["automatic", "global"] as const) {
        const label = localizer(locale, `commands.learn.history.learner_choice_${scope}`);
        const typedName = label.split(/[(（]/)[0].trim().toUpperCase();
        expect(resolveLearnerScope(typedName)).toBe(scope);
      }
    });
  });

  it("treats a blank learner or any other text as persona scope", () => {
    expect(resolveLearnerScope(null)).toBe("persona");
    expect(resolveLearnerScope("Mirri")).toBe("persona");
  });
});
