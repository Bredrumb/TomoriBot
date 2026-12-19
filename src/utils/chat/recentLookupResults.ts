import { LimitedCollection, type Message } from "discord.js";
import { PrivacyLevel, type PersonaUserBlockRow } from "@/types/db/schema";
import { getCachedBlacklistStatus, getCachedPrivacyLevel } from "@/utils/cache/userCache";
import { getSupersededMessageProxyOriginalMessageIds } from "@/utils/messageProxy/proxyExpectation";
import { redactLogString } from "@/utils/misc/logger";

const FOLLOWUP_TRIGGERS = 5;
const MAX_LOOKUPS = 3;
const MAX_CHANNELS = 256;
const RESULT_CHARACTERS = 4_000;

export interface LookupSource {
  id: string;
  authorId: string;
  editedTimestamp?: number | null;
}

interface Lookup {
  sources: readonly LookupSource[];
  triggers: Set<string>;
  tool: string;
  excerpt: string;
}

interface LookupAccess {
  guildId: string | null;
  blocks: readonly PersonaUserBlockRow[];
  textHistory?: {
    channel: Message["channel"];
    messages: readonly Message[];
    resetMessageId?: string;
  };
}

async function canReadSource(source: LookupSource, { guildId, blocks, textHistory }: LookupAccess): Promise<boolean> {
  if (blocks.some((block) => block.block_type === "block" && block.user_disc_id === source.authorId)) return false;
  if ((await getCachedPrivacyLevel(source.authorId)) === PrivacyLevel.FULL) return false;
  if (guildId && (await getCachedBlacklistStatus(guildId, source.authorId))) return false;
  if (!textHistory) return true;
  const { channel, messages, resetMessageId } = textHistory;
  if (resetMessageId && BigInt(source.id) <= BigInt(resetMessageId)) return false;
  if (getSupersededMessageProxyOriginalMessageIds(channel.id).has(source.id)) return false;
  const original =
    messages.find((entry) => entry.id === source.id) ??
    (await channel.messages.fetch({ message: source.id, force: true, cache: false }).catch(() => null));
  return !!original && original.editedTimestamp === source.editedTimestamp;
}

export class RecentLookupResults {
  private readonly personas = new Map<number, Lookup[]>();

  clear(): void {
    this.personas.clear();
  }

  advance(personaId: number, triggerId: string): void {
    const entries = this.personas.get(personaId);
    if (!entries) return;
    const live = entries.filter(({ triggers }) => triggers.add(triggerId).size <= FOLLOWUP_TRIGGERS + 1);
    if (live.length) this.personas.set(personaId, live);
    else this.personas.delete(personaId);
  }

  record(personaId: number, triggerId: string, sources: readonly LookupSource[], tool: string, text: string): void {
    const safe = redactLogString(text);
    const excerpt = safe.length > RESULT_CHARACTERS ? `${safe.slice(0, RESULT_CHARACTERS - 1)}…` : safe;
    const entries = this.personas.get(personaId) ?? [];
    const duplicate = entries.find(
      (entry) => entry.sources.at(-1)?.id === triggerId && entry.tool === tool && entry.excerpt === excerpt,
    );
    if (duplicate) {
      duplicate.sources = sources;
      return;
    }
    this.personas.set(
      personaId,
      [...entries, { sources, triggers: new Set([triggerId]), tool, excerpt }].slice(-MAX_LOOKUPS),
    );
  }

  async forPrompt(personaId: number, triggerId: string | undefined, access: LookupAccess): Promise<string | undefined> {
    const entries = this.personas
      .get(personaId)
      ?.filter(
        ({ triggers }) => (triggerId !== undefined && triggers.has(triggerId)) || triggers.size <= FOLLOWUP_TRIGGERS,
      );
    if (!entries?.length) return undefined;
    const sources = new Set(entries.flatMap((entry) => entry.sources));
    const allowed = new Map(
      await Promise.all([...sources].map(async (source) => [source, await canReadSource(source, access)] as const)),
    );
    const live = this.personas.get(personaId);
    const lines = entries
      .filter((entry) => live?.includes(entry) && entry.sources.every((source) => allowed.get(source)))
      .map(({ tool, excerpt }) => `${tool}: ${JSON.stringify(excerpt)}`);
    return lines.length ? lines.join("\n") : undefined;
  }
}

const textChannels = new LimitedCollection<string, RecentLookupResults>({ maxSize: MAX_CHANNELS });

export function peekTextLookupResults(channelId: string): RecentLookupResults | undefined {
  return textChannels.get(channelId);
}

export function getTextLookupResults(channelId: string): RecentLookupResults {
  const results = textChannels.get(channelId) ?? new RecentLookupResults();
  textChannels.delete(channelId);
  textChannels.set(channelId, results);
  return results;
}

export function clearTextLookupResults(channelId?: string): void {
  if (channelId !== undefined) {
    textChannels.get(channelId)?.clear();
    textChannels.delete(channelId);
    return;
  }
  for (const results of textChannels.values()) results.clear();
  textChannels.clear();
}
