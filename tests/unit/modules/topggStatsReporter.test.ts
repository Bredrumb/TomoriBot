import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createTopggStatsReporter } from "@/modules/topgg/statsReporter";

const BOT_USER_ID = "1200000000000000001";
const CYCLE_MS = 60_000;
const REFRESH_MS = 12 * 60 * 60 * 1000;

let now = 1_000_000;

function useClock(): void {
  now = 1_000_000;
  spyOn(Date, "now").mockImplementation(() => now);
}

afterEach(() => {
  mock.restore();
});

describe("Top.gg stats reporter", () => {
  test("retries a failed post on the next cycle and refreshes only after the interval", async () => {
    useClock();
    const post = spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("network unreachable"))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 200 }));
    const report = createTopggStatsReporter("fixture-token");

    await report({ botUserId: BOT_USER_ID, serverCount: 1750 });
    now += CYCLE_MS;
    await report({ botUserId: BOT_USER_ID, serverCount: 1750 });
    now += CYCLE_MS;
    await report({ botUserId: BOT_USER_ID, serverCount: 1750 });
    expect(post).toHaveBeenCalledTimes(3);

    now += CYCLE_MS;
    await report({ botUserId: BOT_USER_ID, serverCount: 1750 });
    expect(post).toHaveBeenCalledTimes(3);

    now += REFRESH_MS;
    await report({ botUserId: BOT_USER_ID, serverCount: 1800 });
    expect(post).toHaveBeenCalledTimes(4);
    const [url, init] = post.mock.calls[3];
    expect(String(url)).toBe(`https://top.gg/api/bots/${BOT_USER_ID}/stats`);
    expect(new Headers(init?.headers).get("Authorization")).toBe("fixture-token");
    expect(JSON.parse(String(init?.body))).toEqual({ server_count: 1800 });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test("a rejected post waits for the refresh interval instead of retrying every cycle", async () => {
    useClock();
    const post = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 401 }));
    const report = createTopggStatsReporter("fixture-token");

    await report({ botUserId: BOT_USER_ID, serverCount: 1750 });
    now += CYCLE_MS;
    await report({ botUserId: BOT_USER_ID, serverCount: 1750 });
    expect(post).toHaveBeenCalledTimes(1);

    now += REFRESH_MS;
    await report({ botUserId: BOT_USER_ID, serverCount: 1750 });
    expect(post).toHaveBeenCalledTimes(2);
  });
});
