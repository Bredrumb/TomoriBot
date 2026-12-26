import { CooldownType } from "@/types/db/schema";
import { ChannelType } from "discord.js";
import { buildInteractionRouteId, type ParsedInteractionRoute } from "@/utils/discord/interactions/routeRegistry";
import {
  buildRouteSegments,
  decodeRouteSegments,
  indexCodecsByWireToken,
  parseNonNegativeInt,
  parseNonce,
  parsePositiveId,
  personaPageFields,
  type PersonaPageTarget,
  parseSnowflake,
  type RouteCodec,
  type RouteFieldCodec,
} from "@/utils/discord/panelRouteCodec";
import { parseLocale } from "@/utils/discord/panelRouteTokens";

export const MODERATION_ROUTE_NAMESPACE = "moderation";
export const MODERATION_ROUTE_VERSION = "v2";

export const COOLDOWN_TYPE_KEYS: Record<CooldownType, string> = {
  [CooldownType.COMMAND_CATEGORY]: "commands.config.cooldown.type.choice_off",
  [CooldownType.OFF]: "commands.config.cooldown.type.choice_off",
  [CooldownType.PER_USER]: "commands.config.cooldown.type.choice_per_user",
  [CooldownType.PER_CHANNEL]: "commands.config.cooldown.type.choice_per_channel",
  [CooldownType.SERVER_WIDE]: "commands.config.cooldown.type.choice_server_wide",
  [CooldownType.STRICT_SERVER_WIDE]: "commands.config.cooldown.type.choice_strict_server_wide",
};

export const MODERATION_CATEGORIES = ["member-access", "user-blacklist", "quotas"] as const;
export type ModerationCategory = (typeof MODERATION_CATEGORIES)[number] | "whitelist";

const WHITELIST_PAGES = ["channels", "persona-channels", "roles"] as const;
export type WhitelistPage = (typeof WHITELIST_PAGES)[number];
export const PERSONA_WHITELIST_CHANNEL_TYPES: readonly ChannelType[] = [ChannelType.GuildText, ChannelType.GuildVoice];

const QUOTA_TYPES = ["image", "text", "video"] as const;
export type QuotaType = (typeof QUOTA_TYPES)[number];

export type ModerationRemovalList = "user-blacklist" | "whitelist-channel" | "whitelist-role" | "persona-channel";

// Capacity is 50 because a Discord removal modal holds up to five checkbox groups of ten entries each.
export const MODERATION_REMOVAL_MODAL_CAPACITY = 50;

export type UserBlacklistRemovalTarget =
  | { source: "personalization"; userId: string }
  | { source: "persona-block"; personaId: number; userId: string };

export type ModerationPanelRoute =
  | { action: "category"; locale: string; category: ModerationCategory }
  | { action: "select-page"; locale: string }
  | { action: "page"; locale: string; page: WhitelistPage }
  | {
      action: "range";
      locale: string;
      category: ModerationCategory;
      page: WhitelistPage | "none";
      rangeIndex: number;
    }
  | {
      action: "retry";
      locale: string;
      category: ModerationCategory;
      page: WhitelistPage | "none";
    }
  | { action: "member-access-open"; locale: string }
  | { action: "member-access-submit"; locale: string; nonce: string }
  | { action: "model-access-set"; locale: string; allowServerModels: boolean }
  | { action: "user-blacklist-add-open"; locale: string }
  | { action: "user-blacklist-add-submit"; locale: string; nonce: string }
  | { action: "user-blacklist-remove-open"; locale: string; rangeIndex: number }
  | { action: "user-blacklist-remove-submit"; locale: string; nonce: string }
  | { action: "user-blacklist-remove-prompt"; locale: string; target: UserBlacklistRemovalTarget }
  | { action: "user-blacklist-remove-confirm"; locale: string; target: UserBlacklistRemovalTarget }
  | { action: "user-blacklist-remove-cancel"; locale: string }
  | { action: "whitelist-channel-add-open"; locale: string }
  | { action: "whitelist-channel-add-submit"; locale: string; nonce: string }
  | { action: "whitelist-channel-remove-open"; locale: string; rangeIndex: number }
  | { action: "whitelist-channel-remove-submit"; locale: string; nonce: string }
  | { action: "whitelist-channel-remove-prompt"; locale: string; channelId: string }
  | { action: "whitelist-channel-remove-confirm"; locale: string; channelId: string }
  | { action: "whitelist-channel-remove-cancel"; locale: string }
  | { action: "whitelist-role-add-open"; locale: string }
  | { action: "whitelist-role-add-submit"; locale: string; nonce: string }
  | { action: "whitelist-role-remove-open"; locale: string; rangeIndex: number }
  | { action: "whitelist-role-remove-submit"; locale: string; nonce: string }
  | { action: "whitelist-role-remove-prompt"; locale: string; roleId: string }
  | { action: "whitelist-role-remove-confirm"; locale: string; roleId: string }
  | { action: "whitelist-role-remove-cancel"; locale: string }
  | { action: "persona-channel-add-open"; locale: string }
  | ({ action: "persona-channel-add-page"; locale: string } & PersonaPageTarget)
  | { action: "persona-channel-add-submit"; locale: string; nonce: string }
  | { action: "persona-channel-remove-open"; locale: string; rangeIndex: number }
  | { action: "persona-channel-remove-submit"; locale: string; nonce: string }
  | { action: "quota-edit-open"; locale: string; quotaType: QuotaType }
  | { action: "quota-edit-submit"; locale: string; quotaType: QuotaType; nonce: string };

type ModerationAction = ModerationPanelRoute["action"];

type ModerationFixedAction = Exclude<
  ModerationAction,
  "user-blacklist-remove-prompt" | "user-blacklist-remove-confirm"
>;

type ModerationRouteForAction<A extends ModerationFixedAction> = ModerationPanelRoute extends infer R
  ? R extends { action: string }
    ? A extends R["action"]
      ? R & { action: A }
      : never
    : never
  : never;

export type ModerationRouteCodecs = {
  [A in ModerationFixedAction]: RouteCodec<ModerationRouteForAction<A>>;
};

export function buildQuotaModalFieldId(
  nonce: string,
  field: "daily_user_quota" | "serverwide_quota" | "serverwide_quota_resets_in",
): string {
  return `quota_edit_${field}_${nonce}`;
}

function parseQuotaType(value: string | undefined): QuotaType | null {
  return QUOTA_TYPES.find((candidate) => candidate === value) ?? null;
}

export function buildMemberAccessModalFieldId(nonce: string): string {
  return `memberaccess_checkbox_${nonce}`;
}

export function buildUserBlacklistAddModalFieldId(nonce: string): string {
  return `userblacklist_add_user_${nonce}`;
}

export function buildWhitelistChannelAddModalFieldId(nonce: string, field: "channel" | "type" | "length"): string {
  return `whitelist_channel_add_${field}_${nonce}`;
}

export function buildWhitelistRoleAddModalFieldId(nonce: string): string {
  return `whitelist_role_add_role_${nonce}`;
}

export function buildModerationRemoveModalFieldId(nonce: string, index: number): string {
  return `moderation_remove_${index}_${nonce}`;
}

export function buildPersonaChannelAddModalFieldId(nonce: string, field: "persona" | "channel"): string {
  return `persona_channel_add_${field}_${nonce}`;
}

function parseCategory(value: string | undefined): ModerationCategory | null {
  if (value === "whitelist") return value;
  return MODERATION_CATEGORIES.find((candidate) => candidate === value) ?? null;
}

export function parseWhitelistPage(value: string | undefined): WhitelistPage | null {
  return WHITELIST_PAGES.find((candidate) => candidate === value) ?? null;
}

const categoryField: RouteFieldCodec<"category", ModerationCategory> = {
  key: "category",
  encode: (v) => String(v),
  decode: (v) => parseCategory(v),
};

const whitelistPageField: RouteFieldCodec<"page", WhitelistPage> = {
  key: "page",
  encode: (v) => String(v),
  decode: (v) => parseWhitelistPage(v),
};

const pageField: RouteFieldCodec<"page", WhitelistPage | "none"> = {
  key: "page",
  encode: (v) => String(v),
  decode: (v, r) => (r.category === "whitelist" ? parseWhitelistPage(v) : v === "none" ? "none" : null),
};

const rangeIndexField: RouteFieldCodec<"rangeIndex", number> = {
  key: "rangeIndex",
  encode: (v) => String(v),
  decode: (v) => parseNonNegativeInt(v),
};

const allowServerModelsField: RouteFieldCodec<"allowServerModels", boolean> = {
  key: "allowServerModels",
  encode: (v) => (v ? "allow" : "require-personal"),
  decode: (v) => (v === "allow" ? true : v === "require-personal" ? false : null),
};

const nonceField: RouteFieldCodec<"nonce", string> = {
  key: "nonce",
  encode: (v) => String(v),
  decode: (v) => parseNonce(v),
};

const channelIdField: RouteFieldCodec<"channelId", string> = {
  key: "channelId",
  encode: (v) => String(v),
  decode: (v) => parseSnowflake(v),
};

const roleIdField: RouteFieldCodec<"roleId", string> = {
  key: "roleId",
  encode: (v) => String(v),
  decode: (v) => parseSnowflake(v),
};

const quotaTypeField: RouteFieldCodec<"quotaType", QuotaType> = {
  key: "quotaType",
  encode: (v) => String(v),
  decode: (v) => parseQuotaType(v),
};

// Field order and wire tokens must preserve the v1 wire format so existing moderation panel components remain
// routable.
export const MODERATION_ROUTE_CODECS: ModerationRouteCodecs = {
  category: {
    wireToken: "category",
    fields: [categoryField],
  },
  "select-page": {
    wireToken: "select-page",
    fields: [],
  },
  page: {
    wireToken: "page",
    fields: [whitelistPageField],
  },
  range: {
    wireToken: "range",
    fields: [categoryField, pageField, rangeIndexField],
  },
  retry: {
    wireToken: "retry",
    fields: [categoryField, pageField],
  },
  "member-access-open": {
    wireToken: "member-access-open",
    fields: [],
  },
  "member-access-submit": {
    wireToken: "member-access-submit",
    fields: [nonceField],
  },
  "model-access-set": {
    wireToken: "model-access-set",
    fields: [allowServerModelsField],
  },
  "user-blacklist-add-open": {
    wireToken: "user-blacklist-add-open",
    fields: [],
  },
  "user-blacklist-add-submit": {
    wireToken: "user-blacklist-add-submit",
    fields: [nonceField],
  },
  "user-blacklist-remove-open": {
    wireToken: "user-blacklist-remove-open",
    fields: [rangeIndexField],
  },
  "user-blacklist-remove-submit": {
    wireToken: "user-blacklist-remove-submit",
    fields: [nonceField],
  },
  "user-blacklist-remove-cancel": {
    wireToken: "user-blacklist-remove-cancel",
    fields: [],
  },
  "whitelist-channel-add-open": {
    wireToken: "whitelist-channel-add-open",
    fields: [],
  },
  "whitelist-channel-add-submit": {
    wireToken: "whitelist-channel-add-submit",
    fields: [nonceField],
  },
  "whitelist-channel-remove-open": {
    wireToken: "whitelist-channel-remove-open",
    fields: [rangeIndexField],
  },
  "whitelist-channel-remove-submit": {
    wireToken: "whitelist-channel-remove-submit",
    fields: [nonceField],
  },
  "whitelist-channel-remove-prompt": {
    wireToken: "whitelist-channel-remove-prompt",
    fields: [channelIdField],
  },
  "whitelist-channel-remove-confirm": {
    wireToken: "whitelist-channel-remove-confirm",
    fields: [channelIdField],
  },
  "whitelist-channel-remove-cancel": {
    wireToken: "whitelist-channel-remove-cancel",
    fields: [],
  },
  "whitelist-role-add-open": {
    wireToken: "whitelist-role-add-open",
    fields: [],
  },
  "whitelist-role-add-submit": {
    wireToken: "whitelist-role-add-submit",
    fields: [nonceField],
  },
  "whitelist-role-remove-open": {
    wireToken: "whitelist-role-remove-open",
    fields: [rangeIndexField],
  },
  "whitelist-role-remove-submit": {
    wireToken: "whitelist-role-remove-submit",
    fields: [nonceField],
  },
  "whitelist-role-remove-prompt": {
    wireToken: "whitelist-role-remove-prompt",
    fields: [roleIdField],
  },
  "whitelist-role-remove-confirm": {
    wireToken: "whitelist-role-remove-confirm",
    fields: [roleIdField],
  },
  "whitelist-role-remove-cancel": {
    wireToken: "whitelist-role-remove-cancel",
    fields: [],
  },
  "persona-channel-add-page": { wireToken: "persona-channel-add-page", fields: personaPageFields },
  "persona-channel-add-open": {
    wireToken: "persona-channel-add-open",
    fields: [],
  },
  "persona-channel-add-submit": {
    wireToken: "persona-channel-add-submit",
    fields: [nonceField],
  },
  "persona-channel-remove-open": {
    wireToken: "persona-channel-remove-open",
    fields: [rangeIndexField],
  },
  "persona-channel-remove-submit": {
    wireToken: "persona-channel-remove-submit",
    fields: [nonceField],
  },
  "quota-edit-open": {
    wireToken: "quota-edit-open",
    fields: [quotaTypeField],
  },
  "quota-edit-submit": {
    wireToken: "quota-edit-submit",
    fields: [quotaTypeField, nonceField],
  },
};

type ModerationFixedRoute = Extract<ModerationPanelRoute, { action: ModerationFixedAction }>;

const CODECS_BY_WIRE_TOKEN = indexCodecsByWireToken<ModerationFixedAction, ModerationFixedRoute>(
  MODERATION_ROUTE_CODECS,
);

export function buildModerationRouteSegments(route: ModerationPanelRoute): string[] {
  if (route.action === "user-blacklist-remove-prompt" || route.action === "user-blacklist-remove-confirm") {
    if (route.target.source === "personalization") {
      return [route.action, route.locale, "personalization", route.target.userId];
    }
    return [route.action, route.locale, "persona-block", String(route.target.personaId), route.target.userId];
  }
  return buildRouteSegments(MODERATION_ROUTE_CODECS[route.action], route);
}

export function buildModerationRouteId(route: ModerationPanelRoute): string {
  return buildInteractionRouteId(
    MODERATION_ROUTE_NAMESPACE,
    MODERATION_ROUTE_VERSION,
    ...buildModerationRouteSegments(route),
  );
}

function decodeUserBlacklistRemovalRoute(
  action: "user-blacklist-remove-prompt" | "user-blacklist-remove-confirm",
  locale: string,
  tail: readonly string[],
): ModerationPanelRoute | null {
  if (tail.length === 2 && tail[0] === "personalization") {
    const userId = parseSnowflake(tail[1]);
    if (!userId) return null;
    return { action, locale, target: { source: "personalization", userId } };
  }
  if (tail.length === 3 && tail[0] === "persona-block") {
    const personaId = parsePositiveId(tail[1]);
    const userId = parseSnowflake(tail[2]);
    if (!personaId || !userId) return null;
    return { action, locale, target: { source: "persona-block", personaId, userId } };
  }
  return null;
}

export function parseModerationPanelRoute(route: ParsedInteractionRoute): ModerationPanelRoute | null {
  if (route.namespace !== MODERATION_ROUTE_NAMESPACE || route.version !== MODERATION_ROUTE_VERSION) {
    return null;
  }

  const [rawWireToken, rawLocale, ...tail] = route.segments;
  if (!rawWireToken || !rawLocale) return null;

  const locale = parseLocale(rawLocale);
  if (!locale) return null;

  if (rawWireToken === "user-blacklist-remove-prompt" || rawWireToken === "user-blacklist-remove-confirm") {
    return decodeUserBlacklistRemovalRoute(rawWireToken, locale, tail);
  }

  const entry = CODECS_BY_WIRE_TOKEN.get(rawWireToken);
  if (!entry) return null;

  return decodeRouteSegments<ModerationPanelRoute>(entry.codec, entry.action, locale, tail);
}
