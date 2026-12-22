import {
  ChannelType,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  Status,
  type Client,
  type GatewayDispatchPayload,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
  type Message,
  type PrivateThreadChannel,
} from "discord.js";
import { PrivacyLevel, type TomoriState } from "@/types/db/schema";
import type { ContextPart } from "@/types/misc/context";
import type { SpokenToolTurn } from "@/types/tool/interfaces";
import { getRelativeTimestamp } from "@/utils/cache/shortTermMemoryCache";
import { getCachedBlacklistStatus, getCachedPrivacyLevel } from "@/utils/cache/userCache";
import {
  appendComponentMediaFromMessage,
  appendStickersFromMessage,
  appendSupportedMediaFromMessage,
  appendYouTubeVideosFromContent,
} from "@/utils/chat/contextMedia";
import { getCachedImpersonatedUserIdForWebhook, verifyMessageWebhook } from "@/utils/chat/webhookIdentity";
import { personaUserBlockRepository } from "@/utils/db/repositories";
import { getChannelPrivacyReason } from "@/utils/discord/channelPrivacy";
import { getChannelReadPermissions } from "@/utils/discord/channelReadAccess";
import { resolveContextAuthorLabel } from "@/utils/discord/contextAuthorLabel";
import { processLinkEmbed } from "@/utils/discord/embedClassifier";
import { truncateHistoryAtRefreshMarker } from "@/utils/discord/refreshMarkerHistory";
import { resolveMessageProxyMessageIdentitiesForHistory } from "@/utils/messageProxy/historyAttribution";
import { truncateDiscordText } from "@/utils/text/discordTextLimits";
import { convertMentions } from "@/utils/text/contextBuilder";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import type { ChannelLookRefusal } from "@/utils/voice/voiceDiagnostics";

const CHANNEL_LOOK_MESSAGE_LIMIT = 10;
const HANDOFF_POST_CHAR_LIMIT = 500;
const CHANNEL_LOOK_IMAGE_LIMIT = 4;
const CHANNEL_LOOK_VIDEO_LIMIT = 1;

interface AudienceGatewayWatch {
  guildId: string;
  shardId: number;
  handlePacket: (packet: GatewayDispatchPayload) => void;
  connected: boolean;
}

const audienceGatewayWatches = new WeakMap<Client, Set<AudienceGatewayWatch>>();

export async function hasPrivateThreadAccess(channel: GuildTextBasedChannel, member: GuildMember): Promise<boolean> {
  if (channel.type !== ChannelType.PrivateThread) return true;
  if (channel.permissionsFor(member)?.has(PermissionFlagsBits.ManageThreads)) return true;
  // Check membership separately because Discord's thread permissions only describe the parent.
  return Boolean(await channel.members.fetch({ member: member.id, force: true, cache: false }).catch(() => null));
}

function watchAudienceGateway(client: Client, guild: Guild, handlePacket: (packet: GatewayDispatchPayload) => void) {
  let watches = audienceGatewayWatches.get(client);
  if (!watches) {
    const activeWatches = new Set<AudienceGatewayWatch>();
    const disconnect = (shardId: number) => {
      for (const watch of activeWatches) {
        if (watch.shardId === shardId) watch.connected = false;
      }
    };
    client.on(Events.ShardDisconnect, (_event, shardId) => disconnect(shardId));
    client.on(Events.ShardReconnecting, disconnect);
    client.on(Events.Raw, (packet: GatewayDispatchPayload) => {
      for (const watch of activeWatches) {
        if (packet.t === "GUILD_DELETE" && packet.d.id === watch.guildId) watch.connected = false;
        if (watch.connected) watch.handlePacket(packet);
      }
    });
    watches = activeWatches;
    audienceGatewayWatches.set(client, watches);
  }
  const watch: AudienceGatewayWatch = {
    guildId: guild.id,
    shardId: guild.shardId,
    handlePacket,
    connected: guild.available && guild.shard?.status === Status.Ready,
  };
  watches.add(watch);
  return {
    isConnected: () => watch.connected,
    dispose: () => {
      watch.connected = false;
      watches.delete(watch);
    },
  };
}

function watchPublicChannelAccess(
  client: Client,
  channel: GuildTextBasedChannel,
  privateChannelIds: readonly string[],
) {
  const { guild } = channel;
  const audienceId = channel.isThread() ? channel.parentId : channel.id;
  let valid = true;
  let needsCheck = true;
  const gateway = watchAudienceGateway(client, guild, (packet) => {
    if (
      (packet.t === "CHANNEL_DELETE" && packet.d.id === audienceId) ||
      (packet.t === "THREAD_DELETE" && packet.d.id === channel.id)
    ) {
      valid = false;
    }
    if (
      (packet.t === "CHANNEL_UPDATE" && packet.d.id === audienceId) ||
      (packet.t === "GUILD_ROLE_UPDATE" && packet.d.role.id === guild.id)
    ) {
      needsCheck = true;
    }
  });
  return {
    canTrust: () => {
      if (valid && needsCheck) {
        needsCheck = false;
        valid = !getChannelPrivacyReason(channel, privateChannelIds, {
          includeMemberDenials: true,
          requireHistory: true,
        });
      }
      return valid && gateway.isConnected();
    },
    dispose: gateway.dispose,
  };
}

function watchPrivateThreadAccess(thread: PrivateThreadChannel, bot: GuildMember) {
  const { client, guild } = thread;
  const removed = new Set<string>();
  const botCanManage = thread.permissionsFor(bot)?.has(PermissionFlagsBits.ManageThreads) === true;
  let valid = client.options.intents.has(GatewayIntentBits.GuildMembers);
  // Observe raw events because discord.js omits uncached member removals during the REST check.
  const gateway = watchAudienceGateway(client, guild, (packet) => {
    if (packet.t === "THREAD_MEMBERS_UPDATE" && packet.d.id === thread.id) {
      for (const id of packet.d.removed_member_ids ?? []) removed.add(id);
    }
    if (
      (packet.t === "THREAD_DELETE" && packet.d.id === thread.id) ||
      (packet.t === "THREAD_UPDATE" && packet.d.id === thread.id && packet.d.thread_metadata?.archived) ||
      (packet.t === "THREAD_LIST_SYNC" &&
        packet.d.guild_id === guild.id &&
        (!packet.d.channel_ids || (thread.parentId && packet.d.channel_ids.includes(thread.parentId))))
    ) {
      valid = false;
    }
  });
  return {
    canTrust: () => {
      if (
        !valid ||
        !gateway.isConnected() ||
        !guild.available ||
        guild.shard?.status !== Status.Ready ||
        thread.archived !== false ||
        guild.channels.cache.get(thread.id) !== thread
      ) {
        return false;
      }
      const access = getChannelReadPermissions(thread, bot);
      return (
        access.canView &&
        access.canReadHistory &&
        (access.permissions?.has(PermissionFlagsBits.ManageThreads) === true || (!botCanManage && !removed.has(bot.id)))
      );
    },
    wasRemoved: (memberId: string) => removed.has(memberId),
    dispose: gateway.dispose,
  };
}

async function authorizeCallAudience(
  channel: GuildTextBasedChannel,
  roomId: string,
  peerBotId: string | undefined,
  privateChannelIds: readonly string[],
  threadAccess?: ReturnType<typeof watchPrivateThreadAccess>,
): Promise<boolean | (() => boolean)> {
  const reason = getChannelPrivacyReason(channel, privateChannelIds, {
    includeMemberDenials: true,
    requireHistory: true,
  });
  if (!reason) return true;
  if (reason === "unknown") return false;

  function* listeners() {
    for (const state of channel.guild.voiceStates.cache.values()) {
      if (state.channelId !== roomId) continue;
      const member = state.member;
      if (!member?.user.bot || member.id === peerBotId) yield member;
    }
  }

  const verifiedMembers = new Set<string>();
  if (threadAccess && !threadAccess.canTrust()) return false;
  for (const member of [...listeners()]) {
    if (!member) return false;
    const access = getChannelReadPermissions(channel, member);
    if (!access.canView || !access.canReadHistory) return false;
    if (channel.type === ChannelType.PrivateThread && !access.permissions?.has(PermissionFlagsBits.ManageThreads)) {
      if (!(await hasPrivateThreadAccess(channel, member))) return false;
      verifiedMembers.add(member.id);
    }
  }
  const allowsListeners = () => {
    if (threadAccess && !threadAccess.canTrust()) return false;
    for (const member of listeners()) {
      if (!member) return false;
      const access = getChannelReadPermissions(channel, member);
      if (!access.canView || !access.canReadHistory) return false;
      if (
        channel.type === ChannelType.PrivateThread &&
        !access.permissions?.has(PermissionFlagsBits.ManageThreads) &&
        (!verifiedMembers.has(member.id) || threadAccess?.wasRemoved(member.id))
      ) {
        return false;
      }
    }
    return true;
  };
  return allowsListeners() && allowsListeners;
}

function collectMessageMedia(message: Message) {
  const images: SimplifiedMessageForContext["imageAttachments"] = [];
  const videos: SimplifiedMessageForContext["videoAttachments"] = [];
  const { imageCount } = appendSupportedMediaFromMessage(message, images, videos);
  const hasCommandImage =
    imageCount > 0 && message.author.id === message.client.user.id && !!message.interactionMetadata;
  appendComponentMediaFromMessage(message, images, videos);
  appendStickersFromMessage(message, images);
  appendYouTubeVideosFromContent(message.content, videos);
  for (const embed of message.embeds) {
    const preview = processLinkEmbed(embed);
    if (preview.imageInfo) images.push(preview.imageInfo);
    if (preview.thumbnailInfo && !hasCommandImage) images.push(preview.thumbnailInfo);
  }
  return { images, videos };
}

async function buildChannelTranscript(
  messages: Message[],
  client: Client,
  persona: TomoriState,
  guildId: string,
  textOnly: boolean,
) {
  const { persona_id: personaId, server_id: serverId, config } = persona;
  if (!messages.length) return [];
  const [proxies, blocks] = await Promise.all([
    resolveMessageProxyMessageIdentitiesForHistory(messages),
    personaId ? personaUserBlockRepository.loadActiveBlocksForPersona(serverId, personaId) : [],
  ]);
  const blockedIds = new Set(blocks.filter((block) => block.block_type === "block").map((block) => block.user_disc_id));

  const posts = await Promise.all(
    messages.toReversed().map(async (message) => {
      const isManagedWebhook = message.webhookId && (await verifyMessageWebhook(message));
      const authorId =
        proxies.get(message.id)?.senderDiscId ??
        (isManagedWebhook ? getCachedImpersonatedUserIdForWebhook(message.webhookId) : null) ??
        message.interactionMetadata?.user.id ??
        message.author.id;
      if (
        blockedIds.has(authorId) ||
        (await getCachedPrivacyLevel(authorId)) === PrivacyLevel.FULL ||
        (await getCachedBlacklistStatus(guildId, authorId))
      ) {
        return null;
      }
      const media = textOnly ? { images: [], videos: [] } : collectMessageMedia(message);
      if (!message.content.trim() && !media.images.length && !media.videos.length) return null;
      const [author, text] = await Promise.all([
        resolveContextAuthorLabel(message, { guildId, personalMemoriesEnabled: config.personal_memories_enabled }),
        convertMentions(
          textOnly ? truncateDiscordText(message.content, HANDOFF_POST_CHAR_LIMIT) : message.content,
          client,
          guildId,
          undefined,
          persona.persona_nickname,
          config.personal_memories_enabled,
        ),
      ]);
      return { author, time: getRelativeTimestamp(message.createdTimestamp), text, ...media };
    }),
  );

  let remainingImages = CHANNEL_LOOK_IMAGE_LIMIT;
  let remainingVideos = CHANNEL_LOOK_VIDEO_LIMIT;
  const imageUrls = new Set<string>();
  const videoUrls = new Set<string>();
  return posts
    .filter((post) => post !== null)
    .map(({ author, time, text, images, videos }) => {
      const parts: ContextPart[] = [{ type: "text", text: JSON.stringify({ author, time, text }) }];
      for (const image of images) {
        if (!remainingImages || !image.mimeType || imageUrls.has(image.proxyUrl)) continue;
        imageUrls.add(image.proxyUrl);
        remainingImages--;
        parts.push({ type: "image", uri: image.proxyUrl, mimeType: image.mimeType, fallbackUri: image.url });
      }
      for (const video of videos) {
        const uri = video.isYouTubeLink ? video.url : video.proxyUrl;
        if (!remainingVideos || !video.mimeType || videoUrls.has(uri)) continue;
        videoUrls.add(uri);
        remainingVideos--;
        parts.push({ type: "video", uri, mimeType: video.mimeType, isYouTubeLink: video.isYouTubeLink });
      }
      return parts;
    })
    .reverse()
    .flat();
}

export function isVoiceChannelHistoryBlocked(channel: GuildTextBasedChannel, persona: TomoriState): boolean {
  const blocked = persona.config.crosschannel_blocklist_ids ?? [];
  return (
    blocked.includes(channel.id) ||
    (channel.isThread() && channel.parentId !== null && blocked.includes(channel.parentId))
  );
}

export async function readVoiceChannelHistory({
  target,
  roomId,
  client,
  persona,
  invokingMember,
  botMember,
  spokenTurn,
  assertActive,
  source,
}: {
  target: GuildTextBasedChannel;
  roomId: string;
  client: Client;
  persona: TomoriState;
  invokingMember: GuildMember;
  botMember: GuildMember | null;
  spokenTurn: SpokenToolTurn;
  assertActive: () => void;
  source?: Message;
}): Promise<{ parts: ContextPart[] } | { refusal: ChannelLookRefusal }> {
  const privateChannelIds = persona.config.private_channel_ids ?? [];
  const speakerAccess = getChannelReadPermissions(target, invokingMember);
  if (
    !speakerAccess.canView ||
    !speakerAccess.canReadHistory ||
    !(await hasPrivateThreadAccess(target, invokingMember))
  ) {
    return { refusal: "speaker_no_permission" };
  }
  if (!botMember) return { refusal: "bot_no_permission" };
  if (!spokenTurn.registerChannelLookAudience) return { refusal: "private_to_call" };
  const threadAccess =
    target.type === ChannelType.PrivateThread ? watchPrivateThreadAccess(target, botMember) : undefined;
  let keepWatch = false;
  try {
    const botAccess = getChannelReadPermissions(target, botMember);
    if (!botAccess.canView || !botAccess.canReadHistory || !(await hasPrivateThreadAccess(target, botMember))) {
      return { refusal: "bot_no_permission" };
    }
    let audience = await authorizeCallAudience(target, roomId, spokenTurn.peerBotId, privateChannelIds, threadAccess);
    if (!audience) return { refusal: "private_to_call" };

    assertActive();
    let parts: ContextPart[] = [];
    if (!source || !spokenTurn.minimal) {
      const history = await target.messages.fetch({
        limit: CHANNEL_LOOK_MESSAGE_LIMIT,
        before: source?.id,
        cache: false,
      });
      assertActive();
      const messages = truncateHistoryAtRefreshMarker(
        [...history.values()].sort(
          (left, right) => right.id.length - left.id.length || right.id.localeCompare(left.id),
        ),
        "Voice channel look hit a refresh marker",
      );
      const posts = source ? messages.filter((message) => message.id !== source.reference?.messageId) : messages;
      parts = await buildChannelTranscript(posts, client, persona, target.guild.id, !!source);
      if (!parts.length && !(source && target.parentId)) return { refusal: "nothing_recent" };
      audience = await authorizeCallAudience(target, roomId, spokenTurn.peerBotId, privateChannelIds, threadAccess);
      if (!audience) return { refusal: "private_to_call" };
    }

    assertActive();
    if (typeof audience === "function") {
      spokenTurn.registerChannelLookAudience(audience, true);
      if (threadAccess) {
        void spokenTurn.replyHeard.then(threadAccess.dispose, threadAccess.dispose);
        keepWatch = true;
      }
    } else {
      const publicAccess = watchPublicChannelAccess(client, target, privateChannelIds);
      if (!publicAccess.canTrust()) {
        publicAccess.dispose();
        return { refusal: "private_to_call" };
      }
      void spokenTurn.replyHeard.then(publicAccess.dispose, publicAccess.dispose);
      spokenTurn.registerChannelLookAudience(publicAccess.canTrust, false);
    }
    return { parts };
  } catch {
    assertActive();
    return { refusal: "history_unavailable" };
  } finally {
    if (!keepWatch) threadAccess?.dispose();
  }
}
