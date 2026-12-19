import { getCachedUserRow } from "@/utils/cache/userCache";
import type { TomoriState } from "@/types/db/schema";
import type { SpokenTurn } from "@/types/tool/interfaces";
import type { ChatTurn, GenerationTurnResult } from "@/utils/chat/types";
import { statRepository } from "@/utils/db/repositories/StatRepository";
import { log } from "@/utils/misc/logger";
import { buildReunionNote } from "@/utils/text/context/timeAwareness";

const REUNION_CLAIM_TTL_MS = 4 * 60_000;

function reunionKey(lineageId: number, userId: number): string {
  return `${lineageId}:${userId}`;
}

export interface ReunionClaimHandle {
  key: string;
  token: symbol;
}

interface ReunionClaimEntry {
  token: symbol;
  expiryTimer: ReturnType<typeof setTimeout>;
}

// Process-wide reunion claim registry whose TTL expiry prevents a turn interrupted before post-turn cleanup from
// suppressing future reunion notes.
export class ReunionClaimRegistry {
  private readonly claims = new Map<string, ReunionClaimEntry>();

  constructor(private readonly ttlMs = REUNION_CLAIM_TTL_MS) {}

  tryClaim(lineageId: number, userId: number): ReunionClaimHandle | null {
    const key = reunionKey(lineageId, userId);
    if (this.claims.has(key)) return null;

    const token = Symbol(key);
    const expiryTimer = setTimeout(() => {
      const current = this.claims.get(key);
      if (current?.token === token) this.claims.delete(key);
    }, this.ttlMs);
    expiryTimer.unref?.();
    this.claims.set(key, { token, expiryTimer });
    return { key, token };
  }

  owns(handle: ReunionClaimHandle): boolean {
    return this.claims.get(handle.key)?.token === handle.token;
  }

  release(handle: ReunionClaimHandle): void {
    const current = this.claims.get(handle.key);
    if (current?.token !== handle.token) return;
    clearTimeout(current.expiryTimer);
    this.claims.delete(handle.key);
  }
}

type ReunionPresenceBase = {
  serverId: number;
  lineageId: number;
  userId: number;
  spokenTurn?: SpokenTurn;
};

export type ReunionPresenceScope =
  | (ReunionPresenceBase & { mode: "record" })
  | (ReunionPresenceBase & { mode: "claimed"; claim: ReunionClaimHandle })
  | (ReunionPresenceBase & { mode: "deferred" });

const reunionClaims = new ReunionClaimRegistry();

export interface ReunionPresenceStore {
  readonly isTrackingEnabled: boolean;
  getUserPersonaReunionInfo: typeof statRepository.getUserPersonaReunionInfo;
  recordPresenceSeen: typeof statRepository.recordPresenceSeen;
  loadUserRow?: typeof getCachedUserRow;
}

// Explicitly binds statRepository members because prototype getters and methods do not survive an object spread.
const defaultPresenceStore: ReunionPresenceStore = {
  isTrackingEnabled: statRepository.isTrackingEnabled,
  getUserPersonaReunionInfo: (userId, lineageId) => statRepository.getUserPersonaReunionInfo(userId, lineageId),
  recordPresenceSeen: (presence) => statRepository.recordPresenceSeen(presence),
  loadUserRow: getCachedUserRow,
};

export async function readReunionNote(
  args: {
    userId: number | undefined;
    effectivePersona: TomoriState;
    triggererName: string;
    personalOffset: number | null;
    proxiedIdentityName?: string | null;
  },
  presenceStore: ReunionPresenceStore = defaultPresenceStore,
): Promise<{ note: string | null } | null> {
  const { userId, effectivePersona, triggererName, personalOffset, proxiedIdentityName = null } = args;
  const lineageId = effectivePersona.persona_lineage_id;
  if (userId == null || effectivePersona.config.time_awareness_enabled === false || !presenceStore.isTrackingEnabled)
    return null;
  const reunionInfo = await presenceStore.getUserPersonaReunionInfo(userId, lineageId);
  if (!reunionInfo) return null;
  const note = buildReunionNote({
    ...reunionInfo,
    // The speaker's own offset, so a member's reunion day boundary is its own setting
    // rather than the host's until the member sets one.
    personalOffset,
    serverOffset: effectivePersona.config.timezone_offset,
    displayName: proxiedIdentityName ?? triggererName,
    isSharedAccount: proxiedIdentityName !== null,
  });
  return { note };
}

// Reunion clocks follow the verified proxied speaker rather than the host account so system members sharing one
// account meet and return independently.
export async function resolveReunionNote(
  args: {
    turn: ChatTurn;
    effectivePersona: TomoriState;
    spokenTurn?: SpokenTurn;
    isUserImpersonation: boolean;
    isPersonaSpeaker: boolean;
    proxiedIdentityName?: string | null;
    proxiedIdentityUserDiscId?: string | null;
  },
  presenceStore: ReunionPresenceStore = defaultPresenceStore,
): Promise<{
  note: string | null;
  presence: ReunionPresenceScope | null;
}> {
  const { turn, effectivePersona } = args;
  const lineageId = effectivePersona.persona_lineage_id;
  const serverId = effectivePersona.server_id;
  const hostUserId = turn.userRow.user_id;
  const proxiedIdentityUserDiscId = args.proxiedIdentityUserDiscId?.trim() || null;

  if (
    effectivePersona.config.time_awareness_enabled === false ||
    args.isUserImpersonation ||
    args.isPersonaSpeaker ||
    !presenceStore.isTrackingEnabled ||
    typeof lineageId !== "number" ||
    !Number.isInteger(lineageId) ||
    lineageId < 0 ||
    typeof serverId !== "number" ||
    !Number.isInteger(serverId) ||
    typeof hostUserId !== "number" ||
    !Number.isInteger(hostUserId)
  ) {
    return { note: null, presence: null };
  }

  const speakerUserRow = proxiedIdentityUserDiscId
    ? ((await presenceStore.loadUserRow?.(proxiedIdentityUserDiscId)) ?? null)
    : turn.userRow;
  const userId = speakerUserRow?.user_id;
  if (typeof userId !== "number" || !Number.isInteger(userId)) {
    // A proxied identity without its synthetic users row cannot carry a clock, and
    // recording against the host would give the member the host's first meeting.
    return { note: null, presence: null };
  }

  const basePresence: ReunionPresenceBase = { serverId, lineageId, userId, spokenTurn: args.spokenTurn };
  const claim = reunionClaims.tryClaim(lineageId, userId);
  if (!claim) {
    // Claim before reading so a query that started before another channel's
    // commit cannot resume afterward and reopen the stale reunion state.
    return { note: null, presence: { ...basePresence, mode: "deferred" } };
  }

  if (args.spokenTurn?.reunionSpeakers.has(claim.key)) {
    reunionClaims.release(claim);
    return { note: null, presence: { ...basePresence, mode: "record" } };
  }

  const reunion = await readReunionNote(
    {
      userId,
      effectivePersona,
      triggererName: turn.triggererName,
      proxiedIdentityName: args.proxiedIdentityName?.trim() || null,
      personalOffset: speakerUserRow?.timezone_offset ?? null,
    },
    presenceStore,
  );
  if (!reunion) {
    reunionClaims.release(claim);
    return { note: null, presence: null };
  }
  const { note } = reunion;
  if (!note) {
    reunionClaims.release(claim);
    return { note: null, presence: { ...basePresence, mode: "record" } };
  }

  if (!reunionClaims.owns(claim)) {
    return { note: null, presence: { ...basePresence, mode: "deferred" } };
  }

  return { note, presence: { ...basePresence, mode: "claimed", claim } };
}

export async function recordReunionPresence(
  presence: ReunionPresenceScope | null,
  result: GenerationTurnResult,
  presenceStore: ReunionPresenceStore = defaultPresenceStore,
): Promise<void> {
  if (!presence || presence.mode === "deferred") return;
  const { serverId, userId, lineageId, spokenTurn } = presence;
  const settle = async (delivered: boolean) => {
    if (presence.mode === "claimed" && !reunionClaims.owns(presence.claim)) return;
    try {
      if (delivered) {
        spokenTurn?.reunionSpeakers.add(reunionKey(lineageId, userId));
        await presenceStore.recordPresenceSeen({ serverId, userId, lineageId });
      }
    } finally {
      if (presence.mode === "claimed") reunionClaims.release(presence.claim);
    }
  };

  if (spokenTurn && (spokenTurn.replyStarted() || result.personaResponses.length > 0)) {
    // The voice runner finishes playback after chat returns.
    void spokenTurn.replyHeard
      .then((heard) => settle(!!heard))
      .catch((error: unknown) => {
        log.warn("Failed to settle voice reunion presence", error);
      });
    return;
  }
  await settle(!spokenTurn && (result.personaResponses.length > 0 || result.toolResponseDelivered === true));
}
