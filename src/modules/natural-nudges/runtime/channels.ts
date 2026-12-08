import {
  ChannelType,
  PermissionFlagsBits,
  SnowflakeUtil,
  type Client,
  type GuildTextBasedChannel,
  type Message,
} from "discord.js";
import { getCachedBlacklistStatus, getCachedPrivacyLevel } from "@/utils/cache/userCache";
import { PrivacyLevel } from "@/types/db/schema";
import { isMatrixBridgeWebhookUsername } from "@/utils/bridges";
import { getCachedImpersonatedUserIdForWebhook, verifyMessageWebhook } from "@/utils/chat/webhookIdentity";
import { classifySendFailure, getBlockedSendReason, noteSendFailure } from "@/utils/discord/stream/sendFailureCache";
import { log } from "@/utils/misc/logger";
import { resolveMessageProxyMessageIdentitiesForHistory } from "@/utils/messageProxy/historyAttribution";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import type { ServerNaturalNudgeConfig } from "@/modules/natural-nudges/db/types";
import { automaticChannelWindowStart } from "@/modules/natural-nudges/runtime/meters";
import { HANGING_MAX_AGE_MS, HANGING_MIN_HUMAN_MESSAGES } from "@/modules/natural-nudges/runtime/tuning";

const TRANSCRIPT_MESSAGE_MAX_CHARS = 300;
const PLANNER_TRANSCRIPT_MAX_CHARS = 1_500;
const PLANNER_TRANSCRIPT_MIN_FRAGMENT_CHARS = 50;
const REPLY_SCAN_LIMIT = 50;

export interface NudgeChannel {
  channel: GuildTextBasedChannel;
  quietSinceMs: number | null;
}

export async function resolveEffectiveChannelIds(
  serverId: number,
  config: Pick<ServerNaturalNudgeConfig, "channel_disc_ids">,
  now: Date,
): Promise<string[]> {
  if (config.channel_disc_ids.length > 0) return config.channel_disc_ids;
  return naturalNudgeRepository.loadAutomaticChannelIds(serverId, automaticChannelWindowStart(now));
}

// Skips blocked channels before fetching because Phase A re-reads every minute and deleted or inaccessible channels
// would otherwise cost a REST fetch per tick.
async function fetchUncachedChannel(client: Client, channelId: string) {
  if (getBlockedSendReason(channelId)) return null;
  try {
    return await client.channels.fetch(channelId);
  } catch (error) {
    const reason = classifySendFailure(error);
    if (reason) noteSendFailure(channelId, reason);
    return null;
  }
}

export async function resolveAllowedChannels(client: Client, channelIds: readonly string[]): Promise<NudgeChannel[]> {
  const channels: NudgeChannel[] = [];
  for (const channelId of channelIds) {
    const channel = client.channels.cache.get(channelId) ?? (await fetchUncachedChannel(client, channelId));
    if (!channel || channel.type !== ChannelType.GuildText) continue;
    const me = channel.guild.members.me;
    if (
      !me ||
      !channel
        .permissionsFor(me)
        ?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.SendMessages,
        ])
    )
      continue;
    const lastMessageId = channel.lastMessageId ?? null;
    channels.push({
      channel,
      quietSinceMs: lastMessageId ? SnowflakeUtil.timestampFrom(lastMessageId) : null,
    });
  }
  return channels;
}

export async function fetchRecentMessages(channel: GuildTextBasedChannel, limit: number): Promise<Message[] | null> {
  try {
    const fetched = await channel.messages.fetch({ limit });
    return [...fetched.values()].sort((left, right) => left.createdTimestamp - right.createdTimestamp);
  } catch (error) {
    log.warn(`Natural Nudges: failed to read history for channel ${channel.id}`, error);
    return null;
  }
}

// PluralKit-style proxied messages arrive as webhooks and read as non-human because webhooks are intentionally
// excluded.
export function isHumanMessage(message: Message): boolean {
  return !message.author.bot && !message.webhookId && !message.system;
}

export async function isPersonaMessage(message: Message, clientUserId: string | undefined): Promise<boolean> {
  if (message.system) return false;
  if (!message.webhookId) return clientUserId !== undefined && message.author.id === clientUserId;
  if (
    getCachedImpersonatedUserIdForWebhook(message.webhookId) ||
    isMatrixBridgeWebhookUsername(message.author.username)
  )
    return false;
  return verifyMessageWebhook(message);
}

export function isHangingConversation(messages: readonly Message[], now: Date): boolean {
  const newest = messages.at(-1);
  if (!newest || now.getTime() - newest.createdTimestamp > HANGING_MAX_AGE_MS) return false;
  return isHumanMessage(newest) && messages.filter(isHumanMessage).length >= HANGING_MIN_HUMAN_MESSAGES;
}

async function includesMemberMessage(messages: readonly Message[]): Promise<boolean> {
  if (messages.some(isHumanMessage)) return true;
  const webhooks = messages.filter((message) => message.webhookId && !message.system);
  return webhooks.length > 0 && (await resolveMessageProxyMessageIdentitiesForHistory(webhooks)).size > 0;
}

export async function hasHumanReplyAfter(channel: GuildTextBasedChannel, openerMessageId: string): Promise<boolean> {
  if (!channel.lastMessageId || BigInt(channel.lastMessageId) <= BigInt(openerMessageId)) return false;
  try {
    const following = [...(await channel.messages.fetch({ after: openerMessageId, limit: REPLY_SCAN_LIMIT })).values()];
    if (await includesMemberMessage(following)) return true;
    if (following.length < REPLY_SCAN_LIMIT) return false;
    // Discord's `after` paginates forward from the opener, so a full page of bot messages would hide later replies.
    return includesMemberMessage([...(await channel.messages.fetch({ limit: REPLY_SCAN_LIMIT })).values()]);
  } catch (error) {
    log.warn(`Natural Nudges: failed to read replies in channel ${channel.id}`, error);
    return false;
  }
}

// Escapes XML delimiters on member-written text so user input cannot close its enclosing data block or inject new
// tags.
export function escapeDataText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function sliceAtCodePointBoundary(text: string, end: number): string {
  if (text.length <= end) return text;
  const last = text.charCodeAt(end - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end);
}

export function clipAtBoundary(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (limit <= 0) return "";
  const prefix = sliceAtCodePointBoundary(text, Math.floor(limit));
  let sentenceEnd = 0;
  for (const match of text.matchAll(/[.!?](?= )|[。！？]|\n/g)) {
    const boundary = match.index + match[0].length;
    if (boundary > prefix.length) break;
    if (boundary > limit / 2) sentenceEnd = boundary;
  }
  if (sentenceEnd > 0) return prefix.slice(0, sentenceEnd).trimEnd();
  const space = prefix.lastIndexOf(" ");
  return (space > limit / 2 ? prefix.slice(0, space) : prefix).trimEnd();
}

function relativeAge(createdTimestamp: number, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - createdTimestamp) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

interface TranscriptEntry {
  message: Message;
  author: string;
  text: string;
}

// Drops PrivacyLevel.FULL and server-blacklisted authors to match main context privacy so background models never
// read hidden messages.
async function readableEntries(messages: readonly Message[], guildId: string): Promise<TranscriptEntry[]> {
  const entries: TranscriptEntry[] = [];
  for (const message of messages) {
    if (!message.webhookId && !message.author.bot) {
      if ((await getCachedPrivacyLevel(message.author.id)) === PrivacyLevel.FULL) continue;
      if (await getCachedBlacklistStatus(guildId, message.author.id)) continue;
    }
    const content = sliceAtCodePointBoundary(message.content.trim().replace(/\s+/g, " "), TRANSCRIPT_MESSAGE_MAX_CHARS);
    const attachments = message.attachments.size > 0 ? ` [${message.attachments.size} attachment(s)]` : "";
    if (!content && !attachments) continue;
    const author = message.member?.displayName ?? message.author.displayName ?? message.author.username;
    entries.push({ message, author, text: `${content}${attachments}` });
  }
  return entries;
}

export async function buildPlannerTranscript(
  messages: readonly Message[],
  guildId: string,
  now: Date,
): Promise<string> {
  const entries = await readableEntries(messages, guildId);
  const lines: string[] = [];
  let remaining = PLANNER_TRANSCRIPT_MAX_CHARS;
  for (const entry of entries.toReversed()) {
    const prefix = `[${relativeAge(entry.message.createdTimestamp, now)}] ${escapeDataText(entry.author)}: `;
    const available = remaining - prefix.length - (lines.length > 0 ? 1 : 0);
    let text = escapeDataText(entry.text);
    const partial = text.length > available;
    if (partial) {
      if (available < PLANNER_TRANSCRIPT_MIN_FRAGMENT_CHARS) break;
      let rawLimit = 0;
      let escapedLength = 0;
      // Budget raw code points by their escaped length so clipping cannot split an entity.
      for (const character of entry.text) {
        escapedLength += escapeDataText(character).length;
        if (escapedLength > available) break;
        rawLimit += character.length;
      }
      const fragment = clipAtBoundary(entry.text, rawLimit);
      if (fragment.length < PLANNER_TRANSCRIPT_MIN_FRAGMENT_CHARS) break;
      text = escapeDataText(fragment);
    }
    const line = `${prefix}${text}`;
    remaining -= line.length + (lines.length > 0 ? 1 : 0);
    lines.push(line);
    if (partial) break;
  }
  return lines.reverse().join("\n");
}

// Uses plain "Name: text" lines because that is the exact format the Active Nudge matcher was evaluated on.
export async function buildMatcherEvidence(messages: readonly Message[], guildId: string): Promise<string> {
  return (await readableEntries(messages, guildId)).map((entry) => `${entry.author}: ${entry.text}`).join("\n");
}
