import { describe, expect, it, spyOn } from "bun:test";
import {
  Client,
  Collection,
  type GuildMember,
  type ImageURLOptions,
  type Message,
  type VoiceChannel,
  type Webhook,
} from "discord.js";
import { answersQueuedTriggerMessage } from "@/utils/chat/contextDirectives";
import { createLocalTurnAnchor, isLocalTurnAnchor } from "@/utils/discord/turnAnchor";
import * as webhookCore from "@/utils/discord/webhook/webhookCore";
import * as webhookManager from "@/utils/discord/webhookManager";
import * as singleAttempt from "@/utils/discord/webhook/singleAttemptMessage";
import { log } from "@/utils/misc/logger";
import { postVoiceTurnCaption } from "@/utils/voice/voiceTurnCaption";

async function fixture(guildAvatar?: string) {
  const client = new Client({ intents: [] });
  const get = spyOn(client.rest, "get").mockResolvedValue({
    id: "400000000000000001",
    username: "Juno",
    discriminator: "0",
    avatar: null,
    bot: false,
  });
  const user = await client.users.fetch("400000000000000001");
  get.mockRestore();
  const channel = {
    id: "444444444444444444",
    guildId: "111111111111111111",
    client,
    messages: { cache: new Collection<string, Message>() },
    isDMBased: () => false,
    isTextBased: () => true,
    isThread: () => false,
  } as unknown as VoiceChannel;
  client.channels.cache.set(channel.id, channel);
  const speaker = {
    user,
    displayName: "Juno",
    displayAvatarURL: (options?: ImageURLOptions) => guildAvatar ?? user.displayAvatarURL(options),
  } as GuildMember;
  return { client, channel, speaker };
}

describe("voice turn caption", () => {
  it("sends long quotes in order with the same speaker and stops after room cancellation", async () => {
    const guildAvatar =
      "https://cdn.discordapp.com/guilds/111111111111111111/users/400000000000000001/avatars/0123456789abcdef0123456789abcdef.png?size=64";
    const { client, channel, speaker } = await fixture(guildAvatar);
    const webhook = { id: "666666666666666666" } as Webhook;
    const lookup = spyOn(webhookManager, "getOrCreateWebhook").mockResolvedValue({ webhook });
    const dispatch = spyOn(webhookCore, "dispatchWebhookWithIdentity").mockImplementation(
      async (hook, identity, run) => {
        const selection = { webhook: hook, webhookId: hook.id, identity: identity ?? {} };
        return { ...selection, result: await run(selection) };
      },
    );
    const posted = { id: "555555555555555555" } as Message;
    const send = spyOn(singleAttempt, "sendSelectedWebhookMessageOnce").mockResolvedValue(posted);
    try {
      for (const transcript of ["x".repeat(2000), `${"x".repeat(1997)}🌿\n${"Line\n".repeat(900)}End`]) {
        send.mockClear();
        const trigger = createLocalTurnAnchor(channel, speaker.user, transcript);
        expect(await postVoiceTurnCaption(channel, speaker, trigger, new AbortController().signal)).toBe(posted);
        expect(send.mock.calls.length).toBeGreaterThan(1);
        const reconstructed = send.mock.calls.map(([selected, payload]) => {
          expect(selected.identity.username).toBe(speaker.displayName);
          expect(selected.identity.avatarUrl).toBe(guildAvatar);
          expect(payload.allowedMentions).toEqual({ parse: [] });
          expect(payload.content).toMatch(/^> /);
          expect(payload.content?.length).toBeLessThanOrEqual(2000);
          expect(payload.content).not.toMatch(/[\uD800-\uDBFF]$/u);
          return payload.content?.slice(2).replace(/\n> /g, "\n");
        });
        expect(reconstructed.join("")).toBe(transcript);
      }

      const controller = new AbortController();
      send.mockClear();
      send.mockImplementationOnce(async () => {
        controller.abort();
        return posted;
      });
      const trigger = createLocalTurnAnchor(channel, speaker.user, "x".repeat(2000));
      await postVoiceTurnCaption(channel, speaker, trigger, controller.signal);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      lookup.mockRestore();
      dispatch.mockRestore();
      send.mockRestore();
      await client.destroy();
    }
  });

  it("provides an uncached local trigger while the caption is still pending", async () => {
    const { client, channel, speaker } = await fixture();
    const posted = { id: "555555555555555555" } as Message;
    let finishCaption!: (message: Message) => void;
    const pending = new Promise<Message>((resolve) => {
      finishCaption = resolve;
    });
    const send = spyOn(webhookCore, "sendUserTranscriptViaWebhook").mockReturnValue(pending);
    try {
      const trigger = createLocalTurnAnchor(channel, speaker.user, "A spoken question");
      const caption = postVoiceTurnCaption(channel, speaker, trigger);
      expect(trigger.content.length).toBeGreaterThan(0);
      expect(trigger.author.id).toBe(speaker.user.id);
      expect(trigger.channel).toBe(channel);
      expect(trigger.channelId).toBe(channel.id);
      expect(trigger.guildId).toBe(channel.guildId);
      expect(trigger.webhookId).toBeNull();
      expect(isLocalTurnAnchor(trigger)).toBe(true);
      expect(channel.messages.cache.has(trigger.id)).toBe(false);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]?.[2]).toBe(speaker.user.displayAvatarURL({ size: 64, extension: "png" }));
      let captionReady = false;
      void caption.then(() => {
        captionReady = true;
      });
      await Promise.resolve();
      expect(captionReady).toBe(false);
      expect(answersQueuedTriggerMessage({ message: trigger, isFromQueue: true, textQuotaSource: "user" })).toBe(false);
      finishCaption(posted);
      expect(await caption).toBe(posted);
      expect(trigger.id).not.toBe(posted.id);
    } finally {
      send.mockRestore();
      await client.destroy();
    }
  });

  it("keeps the trigger usable when caption posting returns null or rejects", async () => {
    const { client, channel, speaker } = await fixture();
    const send = spyOn(webhookCore, "sendUserTranscriptViaWebhook");
    const warn = spyOn(log, "warn").mockImplementation(() => {});
    try {
      const ids = new Set<string>();
      for (const rejected of [false, true]) {
        if (rejected) send.mockRejectedValueOnce(new Error("caption unavailable"));
        else send.mockResolvedValueOnce(null);
        const trigger = createLocalTurnAnchor(channel, speaker.user, "A spoken question");
        const caption = postVoiceTurnCaption(channel, speaker, trigger);
        ids.add(trigger.id);
        expect(await caption).toBeNull();
        expect(isLocalTurnAnchor(trigger)).toBe(true);
        expect(trigger.author.id).toBe(speaker.user.id);
        expect(answersQueuedTriggerMessage({ message: trigger, isFromQueue: true, textQuotaSource: "user" })).toBe(
          false,
        );
      }
      expect(ids.size).toBe(2);
    } finally {
      send.mockRestore();
      warn.mockRestore();
      await client.destroy();
    }
  });
});
