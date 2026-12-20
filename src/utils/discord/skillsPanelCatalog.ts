import { createHash } from "node:crypto";
import type { ServerSkill, ServerSkillInput } from "@/types/serverSkill";
import { buildInteractionRouteId, type ParsedInteractionRoute } from "@/utils/discord/interactions/routeRegistry";
import { parseNonNegativeInt, parseNonce, parsePositiveId } from "@/utils/discord/panelRouteCodec";
import { parseLocale } from "@/utils/discord/panelRouteTokens";

export const SKILLS_ROUTE_NAMESPACE = "skills";
export const SKILLS_ROUTE_VERSION = "v1";

type SkillsPanelRoute =
  | { action: "view"; locale: string; skillId: number; page: number }
  | { action: "select"; locale: string; page: number }
  | { action: "edit" | "remove" | "confirm"; locale: string; skillId: number; fp: string }
  | { action: "save"; locale: string; skillId: number; fp: string; nonce: string };

export function skillFingerprint(serverId: number, actorId: string, skill?: ServerSkill): string {
  return createHash("sha256")
    .update(JSON.stringify([serverId, actorId, skill?.skill_id, skill?.name, skill?.purpose, skill?.prompt]))
    .digest("base64url")
    .slice(0, 12);
}

export function skillFieldId(nonce: string, field: keyof ServerSkillInput): string {
  return `skill_${field}_${nonce}`;
}

export function skillsViewSegments(locale: string, skillId: number, page: number): string[] {
  return ["view", locale, String(skillId), String(page)];
}

export function buildSkillsRouteId(route: SkillsPanelRoute): string {
  const segments =
    route.action === "view"
      ? skillsViewSegments(route.locale, route.skillId, route.page)
      : route.action === "select"
        ? [route.action, route.locale, String(route.page)]
        : [
            route.action,
            route.locale,
            String(route.skillId),
            route.fp,
            ...(route.action === "save" ? [route.nonce] : []),
          ];
  return buildInteractionRouteId(SKILLS_ROUTE_NAMESPACE, SKILLS_ROUTE_VERSION, ...segments);
}

export function parseSkillsPanelRoute(parsed: ParsedInteractionRoute): SkillsPanelRoute | null {
  if (parsed.namespace !== SKILLS_ROUTE_NAMESPACE || parsed.version !== SKILLS_ROUTE_VERSION) return null;
  const [action, rawLocale, target, extra, rawNonce] = parsed.segments;
  const locale = parseLocale(rawLocale);
  if (!locale) return null;
  const size = parsed.segments.length;
  if (action === "select" && size === 3) {
    const page = parseNonNegativeInt(target);
    return page === null ? null : { action, locale, page };
  }
  if (action === "view" && size === 4) {
    const skillId = parseNonNegativeInt(target);
    const page = parseNonNegativeInt(extra);
    return skillId === null || page === null ? null : { action, locale, skillId, page };
  }
  const fp = parseNonce(extra);
  if (!fp) return null;
  if (action === "save" && size === 5) {
    const skillId = parseNonNegativeInt(target);
    const nonce = parseNonce(rawNonce);
    return skillId === null || !nonce ? null : { action, locale, skillId, fp, nonce };
  }
  if ((action === "edit" || action === "remove" || action === "confirm") && size === 4) {
    const skillId = parsePositiveId(target);
    return skillId === null ? null : { action, locale, skillId, fp };
  }
  return null;
}
