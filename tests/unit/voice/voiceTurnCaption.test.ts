import { describe, expect, it, spyOn } from "bun:test";
import { Client, Collection, type TextChannel, type GuildMember, type Message } from "discord.js";
import { answersQueuedTriggerMessage } from "@/utils/chat/contextDirectives";
import { isLocalTurnAnchor } from "@/utils/discord/turnAnchor";
import * as webhookCore from "@/utils/discord/webhook/webhookCore";
import { log } from "@/utils/misc/logger";
import { startVoiceTurnCaption } from "@/utils/voice/voiceTurnCaption";

async function fixture() {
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
  } as unknown as TextChannel;
  client.channels.cache.set(channel.id, channel);
  const speaker = { user, displayName: "Juno" } as GuildMember;
  return { client, channel, speaker };
}

describe("voice turn caption", () => {
  it("provides an uncached local trigger while the caption is still pending", async () => {
    const { client, channel, speaker } = await fixture();
    const posted = { id: "555555555555555555" } as Message;
    let finishCaption!: (message: Message) => void;
    const pending = new Promise<Message>((resolve) => {
      finishCaption = resolve;
    });
    const send = spyOn(webhookCore, "sendUserTranscriptViaWebhook").mockReturnValue(pending);
    try {
      const { trigger, caption } = startVoiceTurnCaption(channel, speaker, "A spoken question");
      expect(trigger.content.length).toBeGreaterThan(0);
      expect(trigger.author.id).toBe(speaker.user.id);
      expect(trigger.channel).toBe(channel);
      expect(trigger.channelId).toBe(channel.id);
      expect(trigger.guildId).toBe(channel.guildId);
      expect(trigger.webhookId).toBeNull();
      expect(isLocalTurnAnchor(trigger)).toBe(true);
      expect(channel.messages.cache.has(trigger.id)).toBe(false);
      expect(send).toHaveBeenCalledTimes(1);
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
        const { trigger, caption } = startVoiceTurnCaption(channel, speaker, "A spoken question");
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
