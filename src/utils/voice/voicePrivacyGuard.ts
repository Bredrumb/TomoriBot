import type { PrivacyLevel } from "@/types/db/schema";
import { userRepository } from "@/utils/db/repositories/UserRepository";
import { getCachedPrivacyLevel } from "@/utils/cache/userCache";
import type { SQL } from "bun";
import { z } from "zod";
import {
  broadcastInvalidation,
  invalidationKey,
  registerInvalidation,
  type InvalidationTransport,
} from "@/utils/cache/invalidationBus";
import { clusterHolderId } from "@/utils/cluster/shardLeases";
import { clusterLeaseRepository } from "@/utils/db/repositories/ClusterLeaseRepository";
import { log } from "@/utils/misc/logger";

interface VoicePrivacyRoom {
  contains(id: string): boolean;
  changed(id: string): void;
  level(id: string): PrivacyLevel | undefined;
  users(): Iterable<string>;
}

export const voicePrivacyRooms = new Map<string, VoicePrivacyRoom>();
const PROBE_CHANNEL = "tomori_voice_privacy";
const peerProbe = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ask"), request: z.uuid(), user: invalidationKey }),
  z.object({ type: z.literal("reply"), request: z.uuid(), holder: z.uuid(), present: z.boolean() }),
]);
const pending = new Map<string, (holder: string, present: boolean) => void>();
let peers: InvalidationTransport | undefined;
let subscription: Awaited<ReturnType<InvalidationTransport["listen"]>> | undefined;

export function voiceHistoryPrivacy(guildId: string, id: string): PrivacyLevel | Promise<PrivacyLevel> {
  return voicePrivacyRooms.get(guildId)?.level(id) ?? getCachedPrivacyLevel(id);
}

function inLocalCall(id: string): boolean {
  return Array.from(voicePrivacyRooms.values()).some((room) => room.contains(id));
}

export async function startVoicePrivacyProbes(db: SQL | InvalidationTransport): Promise<void> {
  const transport = db as InvalidationTransport;
  subscription = await transport.listen(
    PROBE_CHANNEL,
    (payload) => {
      try {
        const message = peerProbe.parse(JSON.parse(payload));
        if (message.type === "reply") pending.get(message.request)?.(message.holder, message.present);
        else
          void transport
            .notify(
              PROBE_CHANNEL,
              JSON.stringify({
                type: "reply",
                request: message.request,
                holder: clusterHolderId,
                present: inLocalCall(message.user),
              }),
            )
            .catch((error) => log.warn("Voice privacy probe reply failed", error));
      } catch (error) {
        log.warn("Invalid voice privacy probe", error);
      }
    },
    () => {},
  );
  peers = transport;
}

export async function stopVoicePrivacyProbes(): Promise<void> {
  peers = undefined;
  await subscription?.unlisten();
  subscription = undefined;
}

export async function blocksVoicePrivacyChange(userId: string, level: PrivacyLevel): Promise<boolean> {
  return (await sharesVoiceCall(userId)) && (await userRepository.getPrivacyLevel(userId)) !== level;
}

async function sharesVoiceCall(userId: string): Promise<boolean> {
  if (inLocalCall(userId)) return true;
  const transport = peers;
  if (!transport) return false;
  const remaining = new Set(await clusterLeaseRepository.activeShardHolders());
  remaining.delete(clusterHolderId);
  if (!remaining.size) return inLocalCall(userId);
  const request = crypto.randomUUID();
  const result = Promise.withResolvers<boolean>();
  pending.set(request, (holder, present) => {
    if (!remaining.delete(holder)) return;
    if (present || !remaining.size) result.resolve(present || inLocalCall(userId));
  });
  const timer = setTimeout(() => result.reject(new Error("Voice privacy check timed out")), 2_000);
  try {
    const [, present] = await Promise.all([
      transport.notify(PROBE_CHANNEL, JSON.stringify({ type: "ask", request, user: userId })),
      result.promise,
    ]);
    return present;
  } finally {
    clearTimeout(timer);
    pending.delete(request);
  }
}

function refreshVoicePrivacy(id: string): void {
  for (const room of voicePrivacyRooms.values()) if (room.contains(id)) room.changed(id);
}

export function voicePrivacyChanged(id: string): void {
  refreshVoicePrivacy(id);
  broadcastInvalidation("voicePrivacy", [[id]]);
}

registerInvalidation(
  "voicePrivacy",
  z.tuple([invalidationKey]),
  ([id]) => refreshVoicePrivacy(id),
  () => {
    for (const room of voicePrivacyRooms.values()) for (const id of [...room.users()]) room.changed(id);
  },
);
