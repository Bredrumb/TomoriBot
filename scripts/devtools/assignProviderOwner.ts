import { parseArgs } from "node:util";
import { loadInitializedKeyManager } from "../lib/keyManagerBootstrap";

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    server: { type: "string" },
    user: { type: "string" },
    all: { type: "boolean" },
    apply: { type: "boolean" },
    help: { type: "boolean" },
  },
});
const snowflake = /^[1-9]\d{16,19}$/;
if (values.help || !values.user || !values.server || !snowflake.test(values.user) || !snowflake.test(values.server)) {
  console.log("bun run assign-provider-owner --server <Discord server ID> --user <Discord user ID> [--all] [--apply]");
  console.log(
    "Preview unassigned server providers, backup and optional keys, and endpoints. Use --all to include other owners and --apply to save.",
  );
  if (!values.help) process.exitCode = 1;
} else {
  try {
    await loadInitializedKeyManager();
    const { sql } = await import("@/utils/db/client");
    const { assignProviderOwner } = await import("@/utils/db/repositories/ProviderOwnershipRepository");
    try {
      const counts = await assignProviderOwner(values.server, values.user, {
        all: !!values.all,
        apply: !!values.apply,
      });
      const total = counts.providers + counts.backups + counts.optional + counts.endpoints;
      console.log(`${values.apply ? "APPLY" : "PREVIEW"}  Server ${values.server}  User ${values.user}`);
      console.table(counts);
      console.log(
        `${values.apply ? "Assigned" : "Would assign"} ${total} ${total === 1 ? "entry" : "entries"}, including ${counts.reassigned} from other owners.`,
      );
      if (!values.apply) console.log("No changes made. Add --apply to save.");
    } finally {
      await sql.close();
    }
  } catch (error) {
    console.error(
      error instanceof Error && error.message === "Unknown server or user"
        ? "Unknown Discord server or user. Both must already exist in TomoriBot."
        : "Could not assign ownership. Check the database connection, schema and permissions.",
    );
    process.exitCode = 1;
  }
}
