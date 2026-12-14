import type { Client } from "discord.js";
import {
  initializeSupporterBilling,
  isSupporterBillingEnabled,
  registerSupporterProviderExtensions,
} from "@/modules/supporter-billing";
import type { PatreonReconcileJobHandle } from "@/modules/supporter-billing/patreon/reconcile";
import { registerTopggStatsReporter } from "@/modules/topgg/statsReporter";
import type { AppEnvironment } from "@/types/config";
import { log } from "@/utils/misc/logger";

export async function initReleaseFeatures(environment: AppEnvironment, client?: Client): Promise<() => void> {
  const reconcileJob = await initSupporterBilling(environment, client);
  const unregisterTopgg = environment === "production" ? registerTopggStatsReporter() : () => {};
  return () => {
    reconcileJob?.stop();
    unregisterTopgg();
  };
}

// Billing startup failures must propagate so shutdown releases shard leases.
async function initSupporterBilling(
  environment: AppEnvironment,
  client?: Client,
): Promise<PatreonReconcileJobHandle | null> {
  registerSupporterProviderExtensions();
  if (!isSupporterBillingEnabled(environment)) {
    return null;
  }

  log.section("Initializing Supporter Billing...");
  const result = await initializeSupporterBilling({ environment, client });
  if (!result.enabled) return null;
  log.success("Supporter billing config validated and billing schema initialized");
  return result.reconcileJob;
}
