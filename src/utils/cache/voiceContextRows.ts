import { z } from "zod";
import type { UserPersonaNamingPreference } from "@/types/personaNaming";
import type { LorebookEntryRow } from "@/modules/lorebooks/db/types";
import type { PersonalMemoryRow } from "@/types/db/schema";
import { broadcastInvalidation, invalidationDatabaseId, registerInvalidation } from "@/utils/cache/invalidationBus";

const MAX_OWNERS = 128;
const TTL_MS = 5 * 60_000;

class VoiceContextCache<T> {
  private readonly rows = new Map<number, { lineage: number | null; expires: number; value: Promise<T> }>();

  constructor(private readonly kind: string) {
    registerInvalidation(
      kind,
      z.tuple([invalidationDatabaseId]),
      ([id]) => this.rows.delete(id),
      () => this.rows.clear(),
    );
  }

  async read(owner: number, lineage: number | null, load: () => Promise<T>): Promise<T> {
    const cached = this.rows.get(owner);
    const now = Date.now();
    if (cached && cached.lineage === lineage && cached.expires > now) return cached.value;
    if (!cached && this.rows.size >= MAX_OWNERS) {
      const oldest = this.rows.keys().next();
      if (!oldest.done) this.rows.delete(oldest.value);
    }
    const value = load();
    this.rows.set(owner, { lineage, expires: now + TTL_MS, value });
    try {
      return await value;
    } catch (error) {
      if (this.rows.get(owner)?.value === value) this.rows.delete(owner);
      throw error;
    }
  }

  invalidate(owner: number): void {
    this.invalidateMany([owner]);
  }

  invalidateMany(owners: Iterable<number>): void {
    const keys = Array.from(owners, (owner) => {
      this.rows.delete(owner);
      return [String(owner)];
    });
    broadcastInvalidation(this.kind, keys);
  }
}

export const voicePersonalMemoryRows = new VoiceContextCache<PersonalMemoryRow[]>("voicePersonalMemories");
export const voiceLorebookRows = new VoiceContextCache<LorebookEntryRow[]>("voiceLorebooks");
export const voiceNamingPreferences = new VoiceContextCache<Map<string, UserPersonaNamingPreference>>(
  "voiceNamingPreferences",
);
