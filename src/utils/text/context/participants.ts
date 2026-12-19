import type { MemoryRecallCollector } from "@/utils/text/context/memoryRecall";
import type { Client } from "discord.js";
import { getCurrentTimeWithOffset, formatUTCOffset, getTimeOfDayPhrase } from "@/utils/text/timezoneHelper";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import type { AssembledServerConfig, TomoriState, UserRow } from "@/types/db/schema";
import type { MentionConverter } from "./templates";
import type { MessageProxyConversationUser, PublicPersonaProfile, SimplifiedMessageForContext } from "./types";
import { serializeParticipantKey, type ParticipantSeed } from "@/utils/text/participants/identity";
import {
  hydrateParticipantProfiles,
  hydratePersonalMemoryEntries,
  type PersonalMemoryContext,
} from "@/utils/text/participants/hydration";
import { renderParticipantPrompt } from "@/utils/text/participants/renderer";
import type { ParticipantProfileEnricherRegistry } from "@/utils/text/participants/profileEnrichers";
import type { ParticipantRequestScope } from "@/utils/text/participants/preparation";
import { personalMemoryRepository } from "@/utils/db/repositories/PersonalMemoryRepository";

export async function buildVoiceParticipantContextItems(
  params: PersonalMemoryContext & {
    simplifiedMessageHistory: SimplifiedMessageForContext[];
    personaLineageId: number;
    speaker?: UserRow | null;
    triggererFormattedName: string;
  },
): Promise<StructuredContextItem[]> {
  const offset = params.tomoriConfig.timezone_offset ?? 0;
  const roomAndTime: StructuredContextItem = {
    role: "user",
    metadataTag: ContextItemTag.KNOWLEDGE_CURRENT_CONTEXT,
    parts: [
      {
        type: "text",
        text: `[System: Voice call in #${params.channelName}. ${getCurrentTimeWithOffset(offset)} (${formatUTCOffset(offset)}).]`,
      },
    ],
  };
  const speaker = params.speaker;
  if (
    !params.tomoriConfig.personal_memories_enabled ||
    !speaker ||
    !params.simplifiedMessageHistory.some(
      (entry) => entry.authorType === "user" && !entry.isSystemNotice && entry.authorId === speaker.user_disc_id,
    )
  )
    return [roomAndTime];
  const name = params.triggererFormattedName;
  const entries = await hydratePersonalMemoryEntries(
    speaker,
    name,
    params,
    params.personaLineageId,
    (userId, lineage) => personalMemoryRepository.loadForUserLineage(userId, lineage, true, "voice"),
  );
  if (!entries.length) return [roomAndTime];
  const text = entries.map((entry) => entry.text).join("\n");
  return [
    {
      role: "user",
      metadataTag: ContextItemTag.KNOWLEDGE_USERS_IN_CONVERSATION,
      parts: [{ type: "text", text: `Memories about ${name}:\n${text}` }],
      personalMemoryItems: [
        {
          role: "system",
          metadataTag: ContextItemTag.KNOWLEDGE_USER_MEMORIES,
          parts: [{ type: "text", text }],
          memoryEntries: entries.map(({ formattedText: _, ...entry }) => entry),
        },
      ],
    },
    roomAndTime,
  ];
}

export { formatPendingReminderForContext } from "@/utils/text/participants/hydration";

export async function buildParticipantContextItems(params: {
  client: Client;
  memoryRecall?: MemoryRecallCollector;
  guildId: string;
  channelName: string;
  channelId: string;
  participantSeeds: readonly ParticipantSeed[];
  triggererName: string;
  botName: string;
  personaLineageId?: number;
  tomoriState: TomoriState | null;
  tomoriConfig: AssembledServerConfig;
  isDMChannel: boolean;
  isUserImpersonation: boolean;
  impersonatedUserId?: string;
  impersonatedIdentityName: string | null;
  matrixUsers?: ReadonlyMap<string, string>;
  syntheticUsers?: ReadonlyMap<string, { displayName: string; type: "persona" | "webhook" }>;
  messageProxyUsers?: ReadonlyMap<string, MessageProxyConversationUser>;
  publicPersonaProfiles?: readonly PublicPersonaProfile[];
  preloadedReferencedUserRows?: ReadonlyMap<string, UserRow>;
  referencedUserIds?: ReadonlySet<string>;
  toolPromptMacroResolver: { expand(text: string): Promise<string> };
  conversationCorpus: string | null;
  snapshot?: import("@/types/misc/context").RequestSnapshot;
  convertMentions: MentionConverter;
  profileEnricherRegistry?: ParticipantProfileEnricherRegistry;
  requestScope?: ParticipantRequestScope;
}): Promise<StructuredContextItem[]> {
  const typedKeys = new Set<string>();
  for (const seed of params.participantSeeds) {
    const serializedKey = serializeParticipantKey(seed.key);
    if (typedKeys.has(serializedKey)) {
      throw new Error(`Prepared participant seeds contain duplicate identity ${serializedKey}`);
    }
    typedKeys.add(serializedKey);
  }
  if (params.participantSeeds.length === 0) {
    return [];
  }

  const hydrated = await hydrateParticipantProfiles({
    memoryRecall: params.memoryRecall,
    client: params.client,
    guildId: params.guildId,
    channelName: params.channelName,
    participantSeeds: params.participantSeeds,
    activePersonaScope: {
      personaId: params.tomoriState?.persona_id,
      lineageId:
        params.personaLineageId ??
        params.snapshot?.tomoriState?.persona_lineage_id ??
        params.tomoriState?.persona_lineage_id,
      isMainPersona: !params.tomoriState?.is_alter,
      isUserImpersonation: params.isUserImpersonation,
      impersonatedUserId: params.impersonatedUserId,
    },
    tomoriState: params.tomoriState,
    tomoriConfig: params.tomoriConfig,
    isDMChannel: params.isDMChannel,
    impersonatedIdentityName: params.impersonatedIdentityName,
    matrixUsers: params.matrixUsers,
    syntheticUsers: params.syntheticUsers,
    messageProxyUsers: params.messageProxyUsers,
    publicPersonaProfiles: params.publicPersonaProfiles,
    preloadedReferencedUserRows: params.preloadedReferencedUserRows,
    referencedUserIds: params.referencedUserIds,
    toolPromptMacroResolver: params.toolPromptMacroResolver,
    conversationCorpus: params.conversationCorpus,
    snapshot: params.snapshot,
    convertMentions: params.convertMentions,
    botName: params.botName,
    profileEnricherRegistry: params.profileEnricherRegistry,
    requestScope: params.requestScope,
  });
  const timezoneOffset = params.tomoriConfig.timezone_offset ?? 0;
  const rendered = renderParticipantPrompt({
    profiles: hydrated.profiles,
    personaTaskLines: hydrated.personaTaskLines,
    messageProxyNamespaces: hydrated.messageProxyNamespaces,
    isUserImpersonation: params.isUserImpersonation,
    botName: params.botName,
    isDMChannel: params.isDMChannel,
    channelName: params.channelName,
    channelId: params.channelId,
    currentTime: getCurrentTimeWithOffset(timezoneOffset),
    timezoneLabel: formatUTCOffset(timezoneOffset),
    timeOfDayPhrase: getTimeOfDayPhrase(timezoneOffset),
  });

  const profileItem: StructuredContextItem = {
    role: "user",
    parts: [
      {
        type: "text",
        text: await params.convertMentions(
          rendered.text,
          params.client,
          params.guildId,
          params.triggererName,
          params.botName,
          params.tomoriConfig.personal_memories_enabled,
        ),
      },
    ],
    metadataTag: ContextItemTag.KNOWLEDGE_USERS_IN_CONVERSATION,
    personalMemoryItems: await Promise.all(
      hydrated.profiles.flatMap((profile) => {
        const entries = profile.fields
          .filter((field) => field.kind === "personal_memories" && field.visibility.visible)
          .flatMap((field) => field.memoryEntries ?? []);
        return entries.length === 0
          ? []
          : [
              Promise.all(
                entries.map(async (entry) => ({
                  ...entry,
                  text: await params.convertMentions(
                    entry.text,
                    params.client,
                    params.guildId,
                    params.triggererName,
                    params.botName,
                    params.tomoriConfig.personal_memories_enabled,
                  ),
                })),
              ).then((memoryEntries) => ({
                role: "system" as const,
                metadataTag: ContextItemTag.KNOWLEDGE_USER_MEMORIES,
                parts: [{ type: "text" as const, text: memoryEntries.map((entry) => entry.text).join("\n") }],
                memoryEntries,
              })),
            ];
      }),
    ),
    participantReviewEvidence: {
      participants: hydrated.profiles.map((profile) => ({
        name: profile.displayName,
        fields: profile.fields.filter((field) => field.visibility.visible).flatMap((field) => [...field.lines]),
      })),
      channel: params.isDMChannel ? "DM" : params.channelName,
      currentTime: getCurrentTimeWithOffset(timezoneOffset),
      timezone: formatUTCOffset(timezoneOffset),
    },
    conversationUsers: rendered.conversationUsers,
    participantTargetIndex: rendered.targetIndex,
  };
  const items = [profileItem];
  for (const [metadataTag, text] of [
    [ContextItemTag.KNOWLEDGE_USER_STATUS, rendered.statusText ? `[System: ${rendered.statusText}\n]` : ""],
    [ContextItemTag.KNOWLEDGE_CURRENT_CONTEXT, rendered.currentContextText],
  ] as const) {
    if (!text) continue;
    items.push({
      role: "user",
      metadataTag,
      parts: [
        {
          type: "text",
          text: await params.convertMentions(
            text,
            params.client,
            params.guildId,
            params.triggererName,
            params.botName,
            params.tomoriConfig.personal_memories_enabled,
          ),
        },
      ],
    });
  }
  return items;
}
