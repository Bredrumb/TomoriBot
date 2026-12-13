import { createHash } from "node:crypto";
import { z } from "zod";
import { broadcastInvalidation, invalidationDatabaseId, registerInvalidation } from "@/utils/cache/invalidationBus";

export interface ParameterScope {
  provider: string;
  model: string;
  apiKey: string;
  endpoint?: string;
  connectionId?: number | null;
}

export type ParameterChange = "omit" | "max_completion_tokens" | "disable_reasoning_with_tools";

const MAX_ENTRIES = 1024;
const TTL_MS = 60 * 60_000;
const ROUTER_TTL_MS = 10 * 60_000;

interface Entry {
  connectionId?: number | null;
  expiresAt: number;
  changes: Map<string, ParameterChange>;
}

const entries = new Map<string, Entry>();

export function invalidateConnectionParameters(connectionId: number): void {
  for (const [key, entry] of entries) {
    if (entry.connectionId === connectionId) entries.delete(key);
  }
  broadcastInvalidation("connectionParameters", [[String(connectionId)]]);
}

registerInvalidation(
  "connectionParameters",
  z.tuple([invalidationDatabaseId]),
  ([connectionId]) => invalidateConnectionParameters(connectionId),
  () => entries.clear(),
);

export function parameterMemory({ provider, model, apiKey, endpoint, connectionId }: ParameterScope) {
  const key = createHash("sha256")
    .update(JSON.stringify([provider, model, endpoint, connectionId, apiKey]))
    .digest("hex");
  const read = () => {
    const entry = entries.get(key);
    if (entry && entry.expiresAt <= Date.now()) {
      entries.delete(key);
      return undefined;
    }
    return entry;
  };
  const remember = (changes: ReadonlyMap<string, ParameterChange>) => {
    if (!changes.size) return;
    let entry = read();
    if (!entry) {
      if (entries.size >= MAX_ENTRIES) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entry = {
        connectionId,
        expiresAt: Date.now() + (provider === "openrouter" ? ROUTER_TTL_MS : TTL_MS),
        changes: new Map(),
      };
      entries.set(key, entry);
    }
    for (const [name, change] of changes) entry.changes.set(name, change);
  };
  return { changes: read()?.changes, remember };
}
