import { describe, expect, it, mock, spyOn } from "bun:test";
import { PrivacyLevel } from "@/types/db/schema";
import * as userCache from "@/utils/cache/userCache";
import { log } from "@/utils/misc/logger";
import { attachVoiceTurnRunner } from "@/utils/voice/voiceTurnRunner";
import type { VoiceSession, VoiceTurn } from "@/utils/voice/voiceSession";

const GUILD_ID = "111111111111111111";
const USER_ID = "400000000000000001";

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
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let busy = false;
      const session = {
        guildId: GUILD_ID,
        client: { guilds: { cache: new Map([[GUILD_ID, { members: { fetch: fetchMember } }]]) } },
        destroyed: false,
        pendingTurn: null,
        turnSeq: 0,
        history: [],
        get busy() {
          return busy;
        },
        set busy(value: boolean) {
          busy = value;
          if (!value) finish();
        },
      } as unknown as VoiceSession;
      const blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(blacklisted);
      const level = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(privacy);
      const info = spyOn(log, "info").mockImplementation(() => {});
      try {
        attachVoiceTurnRunner(session);
        const turn: VoiceTurn = typed
          ? { userId: USER_ID, transcript: "A spoken question", durationMs: 0 }
          : { userId: USER_ID, frames: [Buffer.from([0xf8, 0xff, 0xfe])], durationMs: 300, mouthStopMs: Date.now() };
        session.onTurn?.(turn);
        await finished;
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
