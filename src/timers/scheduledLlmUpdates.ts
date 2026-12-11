import { scheduledLlmChangeDays } from "@/db/seed/catalog/models";
import { isPrimaryProcess } from "@/utils/cluster/shardLeases";
import { getShardTopology } from "@/utils/discord/shardOwnership";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";
import { log } from "@/utils/misc/logger";
import { isDraining } from "@/utils/misc/shutdownState";

const RETRY_DELAY_MS = 60_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

export function startScheduledLlmUpdates(): () => void {
  if (scheduledLlmChangeDays.length === 0 || !getShardTopology().selectsShardZero()) return () => {};
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let appliedThrough: string | undefined;
  const armWake = (delayMs: number): void => {
    if (stopped || isDraining()) return;
    timeout = setTimeout(() => void reconcile(), Math.max(1, Math.min(delayMs, MAX_TIMEOUT_MS)));
    timeout.unref();
  };
  const reconcile = async (): Promise<void> => {
    if (stopped || isDraining()) return;
    const today = new Date().toISOString().slice(0, 10);
    const due = scheduledLlmChangeDays.findLast((day) => day <= today);
    if (due && (!appliedThrough || due > appliedThrough)) {
      if (!isPrimaryProcess()) {
        armWake(RETRY_DELAY_MS);
        return;
      }
      try {
        const updated = await llmModelRepo.applyScheduledLlmChanges(today);
        if (updated > 0) {
          log.metric("llm_catalog_scheduled_changes_applied", { effectiveThrough: due, updated });
        }
        appliedThrough = due;
      } catch (error) {
        log.error("Scheduled LLM catalog updates failed", error, { metadata: { effectiveThrough: due } });
        armWake(RETRY_DELAY_MS);
        return;
      }
    }
    const next = scheduledLlmChangeDays.find((day) => day > (appliedThrough ?? today));
    if (next) armWake(Date.parse(next) - Date.now());
  };
  void reconcile();
  return () => {
    stopped = true;
    clearTimeout(timeout);
  };
}
