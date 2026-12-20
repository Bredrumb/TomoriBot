import { describe, expect, it } from "bun:test";
import { ActivityType, type Activity } from "discord.js";
import { formatPresenceActivity } from "@/utils/text/context/history";

describe("presence activity formatting", () => {
  it("reports time elapsed in a playing Spotify track, not the track's full length", () => {
    const start = new Date(Date.now() - 60_000);
    const spotify = (end: Date | null) =>
      ({
        type: ActivityType.Listening,
        name: "Spotify",
        details: "Track",
        state: "Artist",
        timestamps: { start, end },
      }) as unknown as Activity;

    expect(formatPresenceActivity(spotify(new Date(Date.now() + 180_000)))).toBe(formatPresenceActivity(spotify(null)));
  });
});
