import type { ConditioningType } from "@/types/db/schema";

const REWARD_ACTION_KEYS = ["headpat", "hug", "kiss", "tickle", "feed", "pardon"] as const;
const PUNISH_ACTION_KEYS = ["spank", "pinch", "bite", "squeeze", "bonk", "jail"] as const;

type RewardActionKey = (typeof REWARD_ACTION_KEYS)[number];
type PunishActionKey = (typeof PUNISH_ACTION_KEYS)[number];
export type ConditioningActionKey = RewardActionKey | PunishActionKey;

export interface ConditioningInteraction {
  actorType: "user" | "persona";
  type: ConditioningType;
  action: ConditioningActionKey;
  textOnly?: boolean;
}

export const CONDITIONING_ACTION_TYPES = Object.fromEntries([
  ...REWARD_ACTION_KEYS.map((action) => [action, "reward"]),
  ...PUNISH_ACTION_KEYS.map((action) => [action, "punish"]),
]) as Record<ConditioningActionKey, ConditioningType>;
export const CONDITIONING_ACTION_LOCALE_KEYS: Record<
  ConditioningActionKey,
  {
    description: string;
    persona_description: string;
    user_description: string;
    generate_image_description: string;
    style_snippet_description: string;
    reason_description: string;
    embed_title: string;
    embed_titles: readonly string[];
    embed_description: string;
    embed_description_with_reason: string;
    ignored_description: string;
    history_label: string;
    history_label_plural: string;
  }
> = {
  pardon: {
    description: "commands.reward.pardon.description",
    persona_description: "commands.reward.pardon.persona_description",
    user_description: "commands.reward.pardon.user_description",
    generate_image_description: "commands.reward.pardon.generate_image_description",
    style_snippet_description: "commands.reward.pardon.style_snippet_description",
    reason_description: "commands.reward.pardon.reason_description",
    embed_title: "commands.reward.pardon.embed_title",
    embed_titles: [
      "commands.reward.pardon.embed_title",
      "commands.reward.pardon.embed_title_playful",
      "commands.reward.pardon.embed_title_extra",
    ],
    embed_description: "commands.reward.pardon.embed_description",
    embed_description_with_reason: "commands.reward.pardon.embed_description_with_reason",
    ignored_description: "commands.reward.pardon.ignored_description",
    history_label: "commands.reward.pardon.history_label",
    history_label_plural: "commands.reward.pardon.history_label_plural",
  },
  headpat: {
    description: "commands.reward.headpat.description",
    persona_description: "commands.reward.headpat.persona_description",
    user_description: "commands.reward.headpat.user_description",
    generate_image_description: "commands.reward.headpat.generate_image_description",
    style_snippet_description: "commands.reward.headpat.style_snippet_description",
    reason_description: "commands.reward.headpat.reason_description",
    embed_title: "commands.reward.headpat.embed_title",
    embed_titles: [
      "commands.reward.headpat.embed_title",
      "commands.reward.headpat.embed_title_playful",
      "commands.reward.headpat.embed_title_extra",
      "commands.reward.headpat.embed_title_4",
      "commands.reward.headpat.embed_title_5",
    ],
    embed_description: "commands.reward.headpat.embed_description",
    embed_description_with_reason: "commands.reward.headpat.embed_description_with_reason",
    ignored_description: "commands.reward.headpat.ignored_description",
    history_label: "commands.reward.headpat.history_label",
    history_label_plural: "commands.reward.headpat.history_label_plural",
  },
  hug: {
    description: "commands.reward.hug.description",
    persona_description: "commands.reward.hug.persona_description",
    user_description: "commands.reward.hug.user_description",
    generate_image_description: "commands.reward.hug.generate_image_description",
    style_snippet_description: "commands.reward.hug.style_snippet_description",
    reason_description: "commands.reward.hug.reason_description",
    embed_title: "commands.reward.hug.embed_title",
    embed_titles: [
      "commands.reward.hug.embed_title",
      "commands.reward.hug.embed_title_playful",
      "commands.reward.hug.embed_title_extra",
      "commands.reward.hug.embed_title_4",
      "commands.reward.hug.embed_title_5",
    ],
    embed_description: "commands.reward.hug.embed_description",
    embed_description_with_reason: "commands.reward.hug.embed_description_with_reason",
    ignored_description: "commands.reward.hug.ignored_description",
    history_label: "commands.reward.hug.history_label",
    history_label_plural: "commands.reward.hug.history_label_plural",
  },
  kiss: {
    description: "commands.reward.kiss.description",
    persona_description: "commands.reward.kiss.persona_description",
    user_description: "commands.reward.kiss.user_description",
    generate_image_description: "commands.reward.kiss.generate_image_description",
    style_snippet_description: "commands.reward.kiss.style_snippet_description",
    reason_description: "commands.reward.kiss.reason_description",
    embed_title: "commands.reward.kiss.embed_title",
    embed_titles: [
      "commands.reward.kiss.embed_title",
      "commands.reward.kiss.embed_title_playful",
      "commands.reward.kiss.embed_title_extra",
      "commands.reward.kiss.embed_title_4",
      "commands.reward.kiss.embed_title_5",
    ],
    embed_description: "commands.reward.kiss.embed_description",
    embed_description_with_reason: "commands.reward.kiss.embed_description_with_reason",
    ignored_description: "commands.reward.kiss.ignored_description",
    history_label: "commands.reward.kiss.history_label",
    history_label_plural: "commands.reward.kiss.history_label_plural",
  },
  tickle: {
    description: "commands.reward.tickle.description",
    persona_description: "commands.reward.tickle.persona_description",
    user_description: "commands.reward.tickle.user_description",
    generate_image_description: "commands.reward.tickle.generate_image_description",
    style_snippet_description: "commands.reward.tickle.style_snippet_description",
    reason_description: "commands.reward.tickle.reason_description",
    embed_title: "commands.reward.tickle.embed_title",
    embed_titles: [
      "commands.reward.tickle.embed_title",
      "commands.reward.tickle.embed_title_playful",
      "commands.reward.tickle.embed_title_extra",
    ],
    embed_description: "commands.reward.tickle.embed_description",
    embed_description_with_reason: "commands.reward.tickle.embed_description_with_reason",
    ignored_description: "commands.reward.tickle.ignored_description",
    history_label: "commands.reward.tickle.history_label",
    history_label_plural: "commands.reward.tickle.history_label_plural",
  },
  feed: {
    description: "commands.reward.feed.description",
    persona_description: "commands.reward.feed.persona_description",
    user_description: "commands.reward.feed.user_description",
    generate_image_description: "commands.reward.feed.generate_image_description",
    style_snippet_description: "commands.reward.feed.style_snippet_description",
    reason_description: "commands.reward.feed.reason_description",
    embed_title: "commands.reward.feed.embed_title",
    embed_titles: [
      "commands.reward.feed.embed_title",
      "commands.reward.feed.embed_title_playful",
      "commands.reward.feed.embed_title_extra",
      "commands.reward.feed.embed_title_4",
      "commands.reward.feed.embed_title_5",
    ],
    embed_description: "commands.reward.feed.embed_description",
    embed_description_with_reason: "commands.reward.feed.embed_description_with_reason",
    ignored_description: "commands.reward.feed.ignored_description",
    history_label: "commands.reward.feed.history_label",
    history_label_plural: "commands.reward.feed.history_label_plural",
  },
  spank: {
    description: "commands.punish.spank.description",
    persona_description: "commands.punish.spank.persona_description",
    user_description: "commands.punish.spank.user_description",
    generate_image_description: "commands.punish.spank.generate_image_description",
    style_snippet_description: "commands.punish.spank.style_snippet_description",
    reason_description: "commands.punish.spank.reason_description",
    embed_title: "commands.punish.spank.embed_title",
    embed_titles: [
      "commands.punish.spank.embed_title",
      "commands.punish.spank.embed_title_playful",
      "commands.punish.spank.embed_title_extra",
    ],
    embed_description: "commands.punish.spank.embed_description",
    embed_description_with_reason: "commands.punish.spank.embed_description_with_reason",
    ignored_description: "commands.punish.spank.ignored_description",
    history_label: "commands.punish.spank.history_label",
    history_label_plural: "commands.punish.spank.history_label_plural",
  },
  pinch: {
    description: "commands.punish.pinch.description",
    persona_description: "commands.punish.pinch.persona_description",
    user_description: "commands.punish.pinch.user_description",
    generate_image_description: "commands.punish.pinch.generate_image_description",
    style_snippet_description: "commands.punish.pinch.style_snippet_description",
    reason_description: "commands.punish.pinch.reason_description",
    embed_title: "commands.punish.pinch.embed_title",
    embed_titles: [
      "commands.punish.pinch.embed_title",
      "commands.punish.pinch.embed_title_playful",
      "commands.punish.pinch.embed_title_extra",
    ],
    embed_description: "commands.punish.pinch.embed_description",
    embed_description_with_reason: "commands.punish.pinch.embed_description_with_reason",
    ignored_description: "commands.punish.pinch.ignored_description",
    history_label: "commands.punish.pinch.history_label",
    history_label_plural: "commands.punish.pinch.history_label_plural",
  },
  bite: {
    description: "commands.punish.bite.description",
    persona_description: "commands.punish.bite.persona_description",
    user_description: "commands.punish.bite.user_description",
    generate_image_description: "commands.punish.bite.generate_image_description",
    style_snippet_description: "commands.punish.bite.style_snippet_description",
    reason_description: "commands.punish.bite.reason_description",
    embed_title: "commands.punish.bite.embed_title",
    embed_titles: [
      "commands.punish.bite.embed_title",
      "commands.punish.bite.embed_title_playful",
      "commands.punish.bite.embed_title_extra",
      "commands.punish.bite.embed_title_4",
      "commands.punish.bite.embed_title_5",
    ],
    embed_description: "commands.punish.bite.embed_description",
    embed_description_with_reason: "commands.punish.bite.embed_description_with_reason",
    ignored_description: "commands.punish.bite.ignored_description",
    history_label: "commands.punish.bite.history_label",
    history_label_plural: "commands.punish.bite.history_label_plural",
  },
  squeeze: {
    description: "commands.punish.squeeze.description",
    persona_description: "commands.punish.squeeze.persona_description",
    user_description: "commands.punish.squeeze.user_description",
    generate_image_description: "commands.punish.squeeze.generate_image_description",
    style_snippet_description: "commands.punish.squeeze.style_snippet_description",
    reason_description: "commands.punish.squeeze.reason_description",
    embed_title: "commands.punish.squeeze.embed_title",
    embed_titles: [
      "commands.punish.squeeze.embed_title",
      "commands.punish.squeeze.embed_title_playful",
      "commands.punish.squeeze.embed_title_extra",
      "commands.punish.squeeze.embed_title_4",
    ],
    embed_description: "commands.punish.squeeze.embed_description",
    embed_description_with_reason: "commands.punish.squeeze.embed_description_with_reason",
    ignored_description: "commands.punish.squeeze.ignored_description",
    history_label: "commands.punish.squeeze.history_label",
    history_label_plural: "commands.punish.squeeze.history_label_plural",
  },
  jail: {
    description: "commands.punish.jail.description",
    persona_description: "commands.punish.jail.persona_description",
    user_description: "commands.punish.jail.user_description",
    generate_image_description: "commands.punish.jail.generate_image_description",
    style_snippet_description: "commands.punish.jail.style_snippet_description",
    reason_description: "commands.punish.jail.reason_description",
    embed_title: "commands.punish.jail.embed_title",
    embed_titles: [
      "commands.punish.jail.embed_title",
      "commands.punish.jail.embed_title_playful",
      "commands.punish.jail.embed_title_extra",
    ],
    embed_description: "commands.punish.jail.embed_description",
    embed_description_with_reason: "commands.punish.jail.embed_description_with_reason",
    ignored_description: "commands.punish.jail.ignored_description",
    history_label: "commands.punish.jail.history_label",
    history_label_plural: "commands.punish.jail.history_label_plural",
  },
  bonk: {
    description: "commands.punish.bonk.description",
    persona_description: "commands.punish.bonk.persona_description",
    user_description: "commands.punish.bonk.user_description",
    generate_image_description: "commands.punish.bonk.generate_image_description",
    style_snippet_description: "commands.punish.bonk.style_snippet_description",
    reason_description: "commands.punish.bonk.reason_description",
    embed_title: "commands.punish.bonk.embed_title",
    embed_titles: [
      "commands.punish.bonk.embed_title",
      "commands.punish.bonk.embed_title_playful",
      "commands.punish.bonk.embed_title_extra",
      "commands.punish.bonk.embed_title_4",
      "commands.punish.bonk.embed_title_5",
    ],
    embed_description: "commands.punish.bonk.embed_description",
    embed_description_with_reason: "commands.punish.bonk.embed_description_with_reason",
    ignored_description: "commands.punish.bonk.ignored_description",
    history_label: "commands.punish.bonk.history_label",
    history_label_plural: "commands.punish.bonk.history_label_plural",
  },
};

export const CONDITIONING_MARKER_LOCALE_KEYS: Record<ConditioningType, string> = {
  reward: "commands.conditioning.shared.marker_reward",
  punish: "commands.conditioning.shared.marker_punish",
};

export const CONDITIONING_FOOTER_LOCALE_KEYS: Record<ConditioningType, string> = {
  reward: "commands.conditioning.shared.reward_footer",
  punish: "commands.conditioning.shared.punish_footer",
};

const CONTEXT_PAST_PARTICIPLES: Record<ConditioningType, Record<ConditioningActionKey, string>> = {
  reward: {
    pardon: "pardoned",
    headpat: "headpatted",
    hug: "hugged",
    kiss: "kissed",
    tickle: "tickled",
    feed: "fed",
    spank: "spanked",
    pinch: "pinched",
    bite: "bitten",
    squeeze: "squeezed",
    jail: "jailed",
    bonk: "bonked",
  },
  punish: {
    pardon: "pardoned",
    headpat: "headpatted",
    hug: "hugged",
    kiss: "kissed",
    tickle: "tickled",
    feed: "fed",
    spank: "spanked",
    pinch: "pinched",
    bite: "bitten",
    squeeze: "squeezed",
    jail: "jailed",
    bonk: "bonked",
  },
};

// Capped at 250 characters rather than free-form because conditioning reasons are displayed in the conditioning
// panel.
export const CONDITIONING_REASON_MAX_LENGTH = 250;
export const CONDITIONING_CONTEXT_MAX_GROUPS_PER_TYPE = 10;

export function normalizeConditioningReason(reason: string | null | undefined): string {
  return (reason ?? "").trim().replace(/\s+/g, " ");
}

export function normalizeConditioningReasonKey(reason: string | null | undefined): string {
  return normalizeConditioningReason(reason).toLowerCase();
}

export function getConditioningContextPastParticiple(
  type: ConditioningType,
  actionKey: ConditioningActionKey | string,
): string {
  const actionMap = CONTEXT_PAST_PARTICIPLES[type];
  return actionMap[actionKey as ConditioningActionKey] ?? actionKey;
}
