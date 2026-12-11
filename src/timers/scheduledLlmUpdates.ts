import { scheduledLlmChangeDays } from "@/db/seed/catalog/models";
import { isPrimaryProcess } from "@/utils/cluster/shardLeases";
import { getShardTopology } from "@/utils/discord/shardOwnership";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";
import { log } from "@/utils/misc/logger";
import { isDraining } from "@/utils/misc/shutdownState";

const RECONCILE_INTERVAL_MS = 60_000;

export function startScheduledLlmUpdates(): () => void {
  if (scheduledLlmChangeDays.length === 0 || !getShardTopology().selectsShardZero()) return () => {};
  let running = false;
  let appliedThrough: string | undefined;
  const reconcile = async (): Promise<void> => {
    if (running || isDraining() || !isPrimaryProcess()) return;
    const today = new Date().toISOString().slice(0, 10);
    const due = scheduledLlmChangeDays.findLast((day) => day <= today);
    if (!due || due === appliedThrough) return;
    running = true;
    try {
      const updated = await llmModelRepo.applyScheduledLlmChanges(today);
      if (updated > 0) {
        log.metric("llm_catalog_scheduled_changes_applied", { effectiveThrough: due, updated });
      }
      appliedThrough = due;
      if (due === scheduledLlmChangeDays.at(-1)) clearInterval(interval);
    } catch (error) {
      log.error("Scheduled LLM catalog updates failed", error, { metadata: { effectiveThrough: due } });
    } finally {
      running = false;
    }
  };
  const interval = setInterval(() => void reconcile(), RECONCILE_INTERVAL_MS);
  interval.unref();
  void reconcile();
  return () => clearInterval(interval);
}
