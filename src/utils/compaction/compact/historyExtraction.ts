import type { Message, TextBasedChannel } from "discord.js";
import { processEmbedsFromMessage } from "@/utils/chat/contextEmbeds";
import {
  appendDirectMediaFromMessage,
  appendStickersFromMessage,
  buildForwardContext,
  extractEmojiImageAttachments,
} from "@/utils/chat/contextMedia";
import { filterHistoryAuthors } from "@/utils/chat/historyAuthorFilter";
import { isManagedWebhookMessage } from "@/utils/chat/webhookIdentity";
import { extractTextDisplayContent } from "@/utils/discord/componentNoticeReader";
import { checkTargetEmbed } from "@/utils/discord/embedClassifier";
import { sliceMessagesAtResetMarker } from "@/utils/discord/embedDetection";
import { classifyProtocolEmbed } from "@/utils/discord/embedProtocol";
import { MAX_MESSAGE_FETCH_LIMIT } from "@/utils/discord/messageFetchLimit";
import { resolveMinimalNoticeBodies } from "@/utils/discord/minimalNoticeBodies";
import type { SimplifiedMessageForContext } from "@/utils/text/contextBuilder";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import type { ConversationContext, ImageReference } from "./types";

export async function buildConversationContext(
  channel: TextBasedChannel,
  includeImages: boolean,
  tomoriNickname: string,
  voiceTranscriptChatMode: boolean,
): Promise<ConversationContext> {
  const fetchedMessages = await channel.messages.fetch({ limit: MAX_MESSAGE_FETCH_LIMIT });
  const { sliced } = sliceMessagesAtResetMarker(Array.from(fetchedMessages.values()).reverse());
  const guildId = "guildId" in channel ? channel.guildId : null;
  const { visibleRawMessages, messageProxyIdentitiesByMessageId } = await filterHistoryAuthors(sliced, guildId);
  const clientUserId = channel.client.user.id;
  const { messages, existingSummary } = afterLatestSummary(visibleRawMessages, clientUserId);
  const minimalNoticeBodies = await resolveMinimalNoticeBodies(messages);
  const conversationLines: string[] = [];
  const imageReferences: ImageReference[] = [];
  const userIdSet = new Set<string>();
  const messageIdMap = new MessageIdMap();

  for (const msg of messages) {
    const proxy = messageProxyIdentitiesByMessageId.get(msg.id);
    if (proxy) userIdSet.add(proxy.userDiscId);
    else if (!msg.author.bot && !msg.webhookId) userIdSet.add(msg.author.id);
    const authorName = proxy?.displayName || msg.member?.displayName || msg.author.username;
    const content =
      msg.content.trim() || (proxy?.serviceId === "pluralbuddy" ? extractTextDisplayContent(msg.components) : "");
    const forward = await buildForwardContext({
      message: msg,
      content,
      imageAttachments: [],
      videoAttachments: [],
      messageIdMap,
      forwarderName: authorName,
      clientUserId,
      tomoriNickname,
      selfDebugEnabled: false,
    });
    const body = minimalNoticeBodies.get(msg.id);
    const notice = processEmbedsFromMessage({
      embeds: msg.embeds.filter((embed) => checkTargetEmbed(embed).isTarget),
      components: msg.components,
      minimalNoticeBody: body?.text,
      generationPrompt: body?.generationPrompt,
      content: forward.content,
      imageAttachments: [],
      isTomoriAuthoredMessage: msg.author.id === clientUserId || isManagedWebhookMessage(msg),
      tomoriNickname,
      selfDebugEnabled: false,
    });
    const parts = [notice.content, notice.mediaDetails && `[System: ${notice.mediaDetails}]`];
    const images: SimplifiedMessageForContext["imageAttachments"] = [];
    appendDirectMediaFromMessage({
      message: msg,
      imageAttachments: images,
      videoAttachments: [],
      documentAttachments: [],
      voiceTranscriptChatMode,
      spokenText: body?.spokenText,
      appendTextHint: (hint) => parts.push(hint),
    });
    const labels: string[] = [];
    if (includeImages) {
      images.push(...extractEmojiImageAttachments(msg.content));
      appendStickersFromMessage(msg, images);
      for (const image of images) {
        const label = `Image ${imageReferences.length + 1}`;
        const kind = image.isEmoji ? "emoji" : image.stickerName ? "sticker" : "attachment";
        labels.push(label);
        imageReferences.push({
          label,
          url: image.url,
          mimeType: image.mimeType ?? undefined,
          source: `${authorName} ${kind} (${image.stickerName ?? image.filename})`,
        });
      }
    }
    const text = parts.filter(Boolean).join("\n") || "(no text)";
    conversationLines.push(`${authorName}: ${text}${labels.length ? ` [${labels.join(", ")}]` : ""}`);
  }

  return {
    existingSummary,
    conversationText: conversationLines.join("\n"),
    imageReferences,
    userIds: Array.from(userIdSet),
  };
}

function afterLatestSummary(
  messages: Message[],
  clientUserId: string,
): { messages: Message[]; existingSummary?: string } {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.author.id !== clientUserId) continue;
    for (const embed of message.embeds) {
      const kind = classifyProtocolEmbed(embed);
      if ((kind === "compact_summary" || kind === "compact_refresh") && embed.description?.trim()) {
        return { messages: messages.slice(index + 1), existingSummary: embed.description.trim() };
      }
    }
  }
  return { messages };
}
