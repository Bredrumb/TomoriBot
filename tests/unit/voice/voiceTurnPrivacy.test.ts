import { describe, expect, it, mock, spyOn } from "bun:test";
import { VoiceConnectionStatus } from "@discordjs/voice";
import { PrivacyLevel } from "@/types/db/schema";
import * as userCache from "@/utils/cache/userCache";
import { log } from "@/utils/misc/logger";
import { attachVoiceTurnRunner } from "@/utils/voice/voiceTurnRunner";
import { encodeVoicePcmToOpusFrames } from "@/utils/voice/audio";
import type { VoiceSession } from "@/utils/voice/voiceSession";

const GUILD_ID = "111111111111111111";
const USER_ID = "400000000000000001";
const ROOM_ID = "500000000000000001";

describe("voice turn privacy admission", () => {
  it("rejects blacklisted turns and passive full-privacy audio before external work", async () => {
    for (const { typed, blacklisted, privacy, accepted } of [
      { typed: false, blacklisted: true, privacy: PrivacyLevel.MINIMAL, accepted: false },
      { typed: true, blacklisted: true, privacy: PrivacyLevel.MINIMAL, accepted: false },
      { typed: false, blacklisted: false, privacy: PrivacyLevel.FULL, accepted: false },
      { typed: true, blacklisted: false, privacy: PrivacyLevel.FULL, accepted: true },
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
                  members: { fetch: fetchMember },
                  voiceStates: { cache: new Map([[USER_ID, { channelId: ROOM_ID }]]) },
                },
              ],
            ]),
          },
        },
        connection: { state: { status: VoiceConnectionStatus.Ready } },
        room: { disclosed: true, channelId: ROOM_ID },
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
            frames: encodeVoicePcmToOpusFrames(new Int16Array(960 * 2 * 15)),
            durationMs: 300,
            firstPacketAt,
            lastPacketAt: firstPacketAt + 280,
            trailingSilenceFrames: 0,
          });
        }
        for (let count = 0; session.activeTurn && count < 100; count++) await Bun.sleep(1);
        expect(session.activeTurn).toBeUndefined();
        expect(fetchMember).toHaveBeenCalledTimes(accepted ? 1 : 0);
        expect(blacklist).toHaveBeenCalledWith(GUILD_ID, USER_ID);
      } finally {
        blacklist.mockRestore();
        level.mockRestore();
        info.mockRestore();
      }
    }
  });
});
