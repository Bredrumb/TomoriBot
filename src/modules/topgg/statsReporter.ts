import { registerServerCountReporter, type ServerCountReporter } from "@/utils/discord/serverCountReporters";
import { log } from "@/utils/misc/logger";

const TOPGG_REQUEST_TIMEOUT_MS = 10_000;
const TOPGG_REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export function createTopggStatsReporter(token: string): ServerCountReporter {
  let nextPostAt = 0;
  const logOptions = { retain: true, redactValues: [token] };

  return async ({ botUserId, serverCount }) => {
    if (Date.now() < nextPostAt) return;
    try {
      const response = await fetch(`https://top.gg/api/bots/${botUserId}/stats`, {
        method: "POST",
        headers: { Authorization: token, "Content-Type": "application/json" },
        body: JSON.stringify({ server_count: serverCount }),
        signal: AbortSignal.timeout(TOPGG_REQUEST_TIMEOUT_MS),
      });
      if (response.ok) {
        nextPostAt = Date.now() + TOPGG_REFRESH_INTERVAL_MS;
        log.info(`Top.gg stats updated: ${serverCount} server(s)`);
        return;
      }
      const retrying = isRetryableStatus(response.status);
      if (!retrying) nextPostAt = Date.now() + TOPGG_REFRESH_INTERVAL_MS;
      log.warn(
        `Top.gg stats update failed: HTTP ${response.status}`,
        undefined,
        { errorType: "TopggApiError", metadata: { status: response.status, botUserId, serverCount, retrying } },
        logOptions,
      );
    } catch (error) {
      log.warn("Top.gg stats update failed", error, { errorType: "TopggNetworkError" }, logOptions);
    }
  };
}

export function registerTopggStatsReporter(): () => void {
  const token = process.env.TOPGG_TOKEN;
  if (!token) return () => {};
  return registerServerCountReporter(createTopggStatsReporter(token));
}
