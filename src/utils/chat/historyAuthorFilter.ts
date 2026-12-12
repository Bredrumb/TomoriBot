import type { Message } from "discord.js";
import { PrivacyLevel, type PersonaUserBlockRow, type TomoriState } from "@/types/db/schema";
import { getCachedActiveBlocksForPersona } from "@/utils/cache/personaUserBlockCache";
import { getCachedPrivacyLevel, getCachedUserRow } from "@/utils/cache/userCache";
import {
  getCachedImpersonatedUserIdForWebhook,
  isManagedWebhookMessage,
  verifyMessageWebhook,
} from "@/utils/chat/webhookIdentity";
import {
  type MessageProxyHistoryIdentity,
  resolveMessageProxyMessageIdentitiesForHistory,
} from "@/utils/messageProxy/historyAttribution";
import { resolveBlacklistedAuthorIds } from "@/utils/moderation/serverBlacklist";

export async function loadActivePersonaUserBlocks(
  persona: TomoriState,
  guildId: string | null,
): Promise<PersonaUserBlockRow[]> {
  if (!guildId || !persona.server_id || typeof persona.persona_id !== "number") return [];
  return getCachedActiveBlocksForPersona(persona.server_id, persona.persona_id);
}

export function getBlockComparableAuthorId(
  msg: Message,
  identities: ReadonlyMap<string, MessageProxyHistoryIdentity>,
): string {
  return (
    identities.get(msg.id)?.senderDiscId ??
    (isManagedWebhookMessage(msg) ? getCachedImpersonatedUserIdForWebhook(msg.webhookId) : null) ??
    (msg.author.bot ? msg.interactionMetadata?.user.id : null) ??
    msg.author.id
  );
}

export async function filterHistoryAuthors(
  messages: Message[],
  guildId: string | null,
  activeUserBlocks: readonly PersonaUserBlockRow[] = [],
) {
  const [messageProxyIdentitiesByMessageId] = await Promise.all([
    resolveMessageProxyMessageIdentitiesForHistory(messages),
    Promise.all(messages.map(verifyMessageWebhook)),
  ]);
  const authored = messages.map((msg) => ({
    msg,
    authorId: getBlockComparableAuthorId(msg, messageProxyIdentitiesByMessageId),
  }));
  const authorIds = new Set(authored.map(({ authorId }) => authorId));
  const excluded = guildId ? await resolveBlacklistedAuthorIds(guildId, authorIds) : new Set<string>();
  await Promise.all(
    Array.from(authorIds, async (id) => {
      if ((await getCachedPrivacyLevel(id)) === PrivacyLevel.FULL) excluded.add(id);
    }),
  );

  const blocks = new Map(
    activeUserBlocks.filter((block) => block.block_type === "block").map((block) => [block.user_disc_id, block]),
  );
  const visibleRawMessages: Message[] = [];
  const entries: { msg: Message; block?: PersonaUserBlockRow }[] = [];
  for (const { msg, authorId } of authored) {
    if (excluded.has(authorId)) continue;
    const block = blocks.get(authorId);
    entries.push({ msg, block });
    if (!block) visibleRawMessages.push(msg);
  }
  return { visibleRawMessages, entries, messageProxyIdentitiesByMessageId };
}

export async function resolveBlockedAuthorLabel(
  msg: Message,
  comparableId: string,
  proxy: MessageProxyHistoryIdentity | undefined,
): Promise<string> {
  if (proxy) return proxy.displayName;
  const row = await getCachedUserRow(comparableId);
  if (row?.user_nickname) return row.user_nickname;
  if (comparableId === msg.author.id) return msg.member?.displayName || msg.author.globalName || msg.author.username;
  return `<@${comparableId}>`;
}
