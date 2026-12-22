import { executeTestSqlFile } from "./testDb";

// Only `release` lists files here, which keeps every suite that replays migrations identical on both branches.
const DEPLOYMENT_MIGRATIONS: readonly string[] = [
  // 903 replaces every function that 901 creates, and 902 is a one-time backfill that must not replay.
  "903_subscription_credential_retention.sql",
];

export async function replayDeploymentMigrations(): Promise<void> {
  for (const name of DEPLOYMENT_MIGRATIONS) await executeTestSqlFile(`src/db/migrations/${name}`);
}
