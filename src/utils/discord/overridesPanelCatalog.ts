import { createHash } from "node:crypto";
import type { OverrideTarget, ServerOverride, ServerOverrides } from "@/utils/db/repositories/ServerOverrideRepository";
import { resolveRangeSelection } from "@/utils/discord/interactions/panelController";
import { buildInteractionRouteId, type ParsedInteractionRoute } from "@/utils/discord/interactions/routeRegistry";
import { parseNonNegativeInt, parseNonce, parsePositiveId, parseSnowflake } from "@/utils/discord/panelRouteCodec";
import { parseLocale } from "@/utils/discord/panelRouteTokens";
import { DISCORD_CHECKBOX_GROUP_OPTIONS_MAX } from "@/utils/discord/ui/componentsV2Limits";

export const OVERRIDES_NAMESPACE = "overrides";
export const OVERRIDES_VERSION = "v1";
export const OVERRIDE_PAGES = ["overview", "models", "prompts", "notes", "behavior"] as const;
export type OverridePage = (typeof OVERRIDE_PAGES)[number];
export const OVERRIDE_PAGE_LABELS: Record<OverridePage, string> = {
  overview: "commands.overrides.overview",
  models: "commands.config.panel.category_models",
  prompts: "commands.overrides.prompts",
  notes: "commands.overrides.notes",
  behavior: "commands.config.panel.category_behavior",
};

const PAGE_BY_KIND: Record<ServerOverride["kind"], OverridePage> = {
  model: "models",
  prompt: "prompts",
  note: "notes",
  auto: "behavior",
  cooldown: "behavior",
  style: "behavior",
};

export type OverrideLocation = { locale: string; page: OverridePage; range: number };
export type OverrideRoute = OverrideLocation &
  ({ action: "tab" | "page" | "pick" | "models" } | { action: "view" | "ask" | "confirm" | "submit"; key: string });

export function overrideSegments(route: OverrideRoute): string[] {
  const segments = [route.action, route.locale, route.page, String(route.range)];
  if ("key" in route) segments.push(route.key);
  return segments;
}

export function overrideId(route: OverrideRoute): string {
  return buildInteractionRouteId(OVERRIDES_NAMESPACE, OVERRIDES_VERSION, ...overrideSegments(route));
}

export function parseOverrideRoute(parsed: ParsedInteractionRoute): OverrideRoute | null {
  if (parsed.namespace !== OVERRIDES_NAMESPACE || parsed.version !== OVERRIDES_VERSION) return null;
  const [action, rawLocale, rawPage, rawRange, key] = parsed.segments;
  const locale = parseLocale(rawLocale);
  const page = OVERRIDE_PAGES.find((id) => id === rawPage);
  const range = parseNonNegativeInt(rawRange);
  if (!locale || !page || range === null || parsed.segments.length > 5) return null;
  const base = { locale, page, range };
  if ((action === "page" || action === "tab") && !key) return { ...base, action };
  if (page === "overview") return null;
  if (page === "models") {
    if (action === "models" && !key) return { ...base, action };
    return action === "submit" && key && parseNonce(key) ? { ...base, action, key } : null;
  }
  if (action === "pick" && !key) return { ...base, action };
  if (!key) return null;
  if (
    action === "view" &&
    (key[0] === "c" ? parseSnowflake(key.slice(1)) : key[0] === "p" && parsePositiveId(key.slice(1)))
  ) {
    return { ...base, action, key };
  }
  return (action === "ask" || action === "confirm") && parseNonce(key) ? { ...base, action, key } : null;
}

export function overrideTargetKey(target: OverrideTarget): string {
  return (target.scope === "channel" ? "c" : "p") + target.id;
}

export function overrideFingerprint(state: ServerOverrides, entry: ServerOverride): string {
  return createHash("sha256")
    .update(JSON.stringify([state.serverId, entry]))
    .digest("base64url")
    .slice(0, 16);
}

export interface OverrideGroup {
  target: OverrideTarget;
  entries: ServerOverride[];
}

const TARGET_PAGE_SIZE = 7;

export function selectOverrideGroups(state: ServerOverrides, page: OverridePage, range: number) {
  const groups = new Map<string, OverrideGroup>();
  for (const entry of state.entries) {
    if (PAGE_BY_KIND[entry.kind] !== page) continue;
    const key = overrideTargetKey(entry.target);
    const group = groups.get(key);
    if (group) group.entries.push(entry);
    else groups.set(key, { target: entry.target, entries: [entry] });
  }
  const sorted = [...groups.values()].sort(({ target: a }, { target: b }) => {
    if (a.scope === "channel") return b.scope === "channel" ? a.id.localeCompare(b.id) : -1;
    return b.scope === "channel" ? 1 : a.name.localeCompare(b.name) || a.id - b.id;
  });
  return resolveRangeSelection(
    sorted,
    range,
    page === "models" ? DISCORD_CHECKBOX_GROUP_OPTIONS_MAX : TARGET_PAGE_SIZE,
  );
}
