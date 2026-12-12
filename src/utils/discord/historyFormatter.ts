import { isManagedWebhookMessage } from "@/utils/chat/webhookIdentity";

import type { Message } from "discord.js";
import { MessageReferenceType, MessageType } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { extractTextDisplayContent } from "@/utils/discord/componentNoticeReader";
import { classifyProtocolEmbed } from "@/utils/discord/embedProtocol";
import { resolveForwardChain } from "@/utils/discord/forwardChain";
import type { MinimalNoticeBody } from "@/utils/discord/minimalNoticeBodies";
import type { MessageProxyHistoryIdentity } from "@/utils/messageProxy/historyAttribution";
import { isMatrixBridgeWebhookUsername, stripBridgePrefix } from "@/utils/bridges";
import { isAudioAttachment } from "@/utils/audio/audioAttachmentTranscription";
import { getCachedVoiceTranscript } from "@/utils/audio/voiceTranscriptCache";
import { getCachedRenderedMarkdownTable } from "@/utils/text/markdownTableCache";
import { normalizeRenderModifierName, parseRenderModifierWebhookName } from "@/utils/discord/renderModifierParser";

export interface FormattedHistoryResult {
  text: string;

  detectedPersonaTomoriIds: number[];

  messageCount: number;
}

const SKIPPED_MESSAGE_TYPES = new Set([
  MessageType.UserJoin,
  MessageType.GuildBoost,
  MessageType.GuildBoostTier1,
  MessageType.GuildBoostTier2,
  MessageType.GuildBoostTier3,
  MessageType.ChannelPinnedMessage,
  MessageType.RecipientAdd,
  MessageType.RecipientRemove,
  MessageType.Call,
  MessageType.ChannelNameChange,
  MessageType.ChannelIconChange,
  MessageType.ThreadCreated,
  MessageType.ThreadStarterMessage,
  MessageType.GuildInviteReminder,
  MessageType.AutoModerationAction,
]);

function resolveMentions(content: string, msg: Message): string {
  let resolved = content;

  resolved = resolved.replace(/<@!?(\d+)>/g, (_match, userId: string) => {
    const member = msg.guild?.members.cache.get(userId);
    if (member) return `@${member.displayName}`;
    // Read the message's own mentions first because the orphan-user sweeper evicts non-members from the client cache.
    const user = msg.mentions.users.get(userId) ?? msg.client.users.cache.get(userId);
    if (user) return `@${user.username}`;
    return `@UnknownUser`;
  });

  resolved = resolved.replace(/<#(\d+)>/g, (_match, channelId: string) => {
    const channel = msg.guild?.channels.cache.get(channelId);
    if (channel) return `#${channel.name}`;
    return `#unknown-channel`;
  });

  resolved = resolved.replace(/<@&(\d+)>/g, (_match, roleId: string) => {
    const role = msg.guild?.roles.cache.get(roleId);
    if (role) return `@${role.name}`;
    return `@unknown-role`;
  });

  return resolved;
}

export async function formatMessagesForExtraction(
  messages: Message[],
  serverPersonas: TomoriState[],
  metadata: {
    messageProxyIdentitiesByMessageId: ReadonlyMap<string, MessageProxyHistoryIdentity>;
    minimalNoticeBodies: ReadonlyMap<string, MinimalNoticeBody>;
  },
  clientUserId?: string,
): Promise<FormattedHistoryResult> {
  const lines: string[] = [];
  const detectedTomoriIds = new Set<number>();

  const nicknameToTomoriId = new Map<string, number>();
  for (const persona of serverPersonas) {
    if (persona.persona_id !== undefined) {
      nicknameToTomoriId.set(normalizeRenderModifierName(persona.persona_nickname), persona.persona_id);
    }
  }

  // Main-persona messages fall back to the bot account when webhooks are unavailable, so detect non-webhook
  // bot turns too.
  const mainPersonaId = serverPersonas.find((persona) => !persona.is_alter)?.persona_id;

  for (const msg of messages) {
    if (SKIPPED_MESSAGE_TYPES.has(msg.type)) continue;

    const proxy = metadata.messageProxyIdentitiesByMessageId.get(msg.id);
    const body = metadata.minimalNoticeBodies.get(msg.id);
    const text = msg.content || (proxy?.serviceId === "pluralbuddy" ? extractTextDisplayContent(msg.components) : "");
    let content = resolveMentions(text, msg);
    if (body?.generationPrompt) content += ` [Generation prompt: ${body.generationPrompt}]`;
    if (msg.reference?.type === MessageReferenceType.Forward) {
      const { snapshots } = await resolveForwardChain(msg);
      for (const snapshot of snapshots) {
        const forwarded = [
          snapshot.content?.trim(),
          ...Array.from(snapshot.attachments.values(), (attachment) => attachment.name),
        ]
          .filter(Boolean)
          .join(" ");
        if (forwarded) content += ` [Forwarded: ${resolveMentions(forwarded, msg)}]`;
      }
    }
    const cachedRenderedTable = getCachedRenderedMarkdownTable(msg.id);
    if (cachedRenderedTable) {
      content += ` [Rendered markdown table]\n${cachedRenderedTable}`;
    }

    let audioTranscriptAppended = false;
    for (const attachment of msg.attachments.values()) {
      if (cachedRenderedTable) continue;

      if (isAudioAttachment(attachment)) {
        const cached = getCachedVoiceTranscript(msg.id);
        const transcript = body?.spokenText ?? (cached?.source === "user_stt" ? cached.transcript : undefined);
        if (transcript || cached?.source === "tts") {
          if (transcript && !audioTranscriptAppended && !text.includes(transcript)) {
            content += ` [Voice message: ${resolveMentions(transcript, msg)}]`;
            audioTranscriptAppended = true;
          }
          continue;
        }
      }
      content += ` [Attachment: ${attachment.name ?? "file"}]`;
    }

    if (msg.author.id !== clientUserId && !isManagedWebhookMessage(msg)) {
      for (const embed of msg.embeds) {
        if (embed.title && !classifyProtocolEmbed(embed)) content += ` [Embed: ${embed.title}]`;
      }
    }

    content = content.trim();
    if (!content) continue;

    const timestamp = msg.createdAt.toISOString();

    const rawAuthorName = msg.member?.displayName ?? msg.author?.username ?? "Unknown";
    const authorName =
      proxy?.displayName ??
      (msg.webhookId && !isManagedWebhookMessage(msg) ? rawAuthorName : stripBridgePrefix(rawAuthorName));

    lines.push(`[${timestamp}] ${authorName}: ${content}`);

    // Check both decorated name parts because copied identities put the persona in parens while legacy sprites put
    // it first.
    if (isManagedWebhookMessage(msg) && msg.author) {
      // Matrix bridge messages also arrive as webhooks; a bridged user whose display name
      // happens to match a persona nickname must not register as that persona.
      if (isMatrixBridgeWebhookUsername(msg.author.username)) continue;

      const renderModifierName = parseRenderModifierWebhookName(msg.author.username);
      const authorKeys = renderModifierName
        ? [renderModifierName.modifier, renderModifierName.sourceName]
        : [msg.author.username];
      for (const authorKey of authorKeys) {
        const matchedTomoriId = nicknameToTomoriId.get(normalizeRenderModifierName(authorKey));
        if (matchedTomoriId !== undefined) {
          detectedTomoriIds.add(matchedTomoriId);
          break;
        }
      }
      continue;
    }

    if (mainPersonaId !== undefined && clientUserId && msg.author?.id === clientUserId) {
      detectedTomoriIds.add(mainPersonaId);
    }
  }

  return {
    text: lines.join("\n"),
    detectedPersonaTomoriIds: [...detectedTomoriIds],
    messageCount: lines.length,
  };
}
