import { describe, expect, it, mock, spyOn } from "bun:test";
import { createAudioPlayer, VoiceConnectionStatus } from "@discordjs/voice";
import { PrivacyLevel } from "@/types/db/schema";
import * as userCache from "@/utils/cache/userCache";
import { clusterLeaseRepository } from "@/utils/db/repositories/ClusterLeaseRepository";
import { personalConfigOperations } from "@/utils/discord/interactions/personalConfigOperations";
import { userRepository } from "@/utils/db/repositories/UserRepository";
import { startVoicePrivacyProbes, stopVoicePrivacyProbes } from "@/utils/voice/voicePrivacyGuard";
import { log } from "@/utils/misc/logger";
import { attachVoiceTurnRunner } from "@/utils/voice/voiceTurnRunner";
import { encodeVoicePcmToOpusFrames } from "@/utils/voice/audio";
import type { VoiceSession } from "@/utils/voice/voiceSession";

const GUILD_ID = "111111111111111111";
const USER_ID = "400000000000000001";
const ROOM_ID = "500000000000000001";

describe("voice turn privacy admission", () => {
  it("requires every live peer to clear a privacy change and refuses if any reports membership", async () => {
    const peers = [crypto.randomUUID(), crypto.randomUUID()];
    const holders = spyOn(clusterLeaseRepository, "activeShardHolders").mockResolvedValue(peers);
    const stored = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const write = spyOn(userRepository, "setPrivacyLevel").mockResolvedValue(null);
    let receive!: (payload: string) => void;
    let present: boolean | undefined = true;
    await startVoicePrivacyProbes({
      listen: async (_channel, callback) => {
        receive = callback;
        return { unlisten: async () => {} };
      },
      notify: async (_channel, payload) => {
        const { request } = JSON.parse(payload);
        const reply = (holder: string, inCall: boolean) =>
          receive(JSON.stringify({ type: "reply", request, holder, present: inCall }));
        reply(peers[0], false);
        reply(peers[0], false);
        if (present !== undefined) reply(peers[1], present);
      },
    });
    const edit = () =>
      personalConfigOperations.setPrivacyLevel({ userId: 1, userDiscId: USER_ID, level: PrivacyLevel.PARTIAL });
    try {
      expect((await edit()).status).toBe("voice-call");
      expect(write).not.toHaveBeenCalled();
      present = undefined;
      expect((await edit()).status).toBe("write-failed");
      expect(write).not.toHaveBeenCalled();
      present = false;
      await edit();
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      await stopVoicePrivacyProbes();
      stored.mockRestore();
      holders.mockRestore();
      write.mockRestore();
    }
  });

  it("rejects blacklisted and unadmitted speakers before external work", async () => {
    for (const { typed, blacklisted, privacy, accepted } of [
      { typed: false, blacklisted: true, privacy: PrivacyLevel.MINIMAL, accepted: false },
      { typed: true, blacklisted: true, privacy: PrivacyLevel.MINIMAL, accepted: false },
      { typed: false, blacklisted: false, privacy: PrivacyLevel.FULL, accepted: false },
      { typed: true, blacklisted: false, privacy: PrivacyLevel.FULL, accepted: false },
      { typed: false, blacklisted: false, privacy: PrivacyLevel.MINIMAL, accepted: true },
    ]) {
      const fetchMember = mock(async () => null);
      const session = {
        guildId: GUILD_ID,
        client: {
          guilds: {
            cache: new Map([
              [
                GUILD_ID,
                {
                  members: { cache: new Map(), fetch: fetchMember },
                  voiceStates: { cache: new Map([[USER_ID, { channelId: ROOM_ID }]]) },
                },
              ],
            ]),
          },
        },
        connection: { state: { status: VoiceConnectionStatus.Ready } },
        player: createAudioPlayer(),
        room: {
          activated: true,
          channelId: ROOM_ID,
          members: new Map(privacy === PrivacyLevel.FULL ? [] : [[USER_ID, privacy]]),
        },
        destroyed: false,
        pendingTurn: null,
        turnSeq: 0,
        history: [],
      } as unknown as VoiceSession;
      const blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(blacklisted);
      const level = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(privacy);
      const info = spyOn(log, "info").mockImplementation(() => {});
      try {
        attachVoiceTurnRunner(session);
        if (typed) {
          await session.onTurn?.({ userId: USER_ID, transcript: "A spoken question", durationMs: 0 });
        } else {
          const firstPacketAt = performance.now() - 280;
          await session.onSegment?.({
            userId: USER_ID,
            frames: await encodeVoicePcmToOpusFrames(new Int16Array(960 * 2 * 15)),
            durationMs: 300,
            firstPacketAt,
            lastPacketAt: firstPacketAt + 280,
            lastSpeechPacketAt: firstPacketAt + 280,
            trailingSilenceFrames: 0,
          });
        }
        for (let count = 0; session.activeTurn && count < 100; count++) await Bun.sleep(1);
        expect(session.activeTurn).toBeUndefined();
        expect(fetchMember).toHaveBeenCalledTimes(accepted ? 1 : 0);
        expect(level).not.toHaveBeenCalled();
        if (privacy !== PrivacyLevel.FULL) expect(blacklist).toHaveBeenCalledWith(GUILD_ID, USER_ID);
      } finally {
        blacklist.mockRestore();
        level.mockRestore();
        info.mockRestore();
      }
    }
  });
});
