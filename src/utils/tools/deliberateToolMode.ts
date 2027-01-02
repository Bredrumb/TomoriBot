import { getGuildMcpManager, guildMcpRouteMode } from "@/utils/mcp/guildMcpManager";
import { isManagedWebhookMessage } from "@/utils/chat/webhookIdentity";
import type { TomoriState } from "@/types/db/schema";
import { StickerTool } from "@/tools/functionCalls/stickerTool";
import type { Message } from "discord.js";
import { isAudioAttachment } from "@/utils/audio/audioAttachmentTranscription";
import { appendComponentMediaFromMessage, appendSupportedMediaFromMessage } from "@/utils/chat/contextMedia";
import { log } from "@/utils/misc/logger";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { DELIBERATE_TOOL_PACK_KEYS, getIntentPackUnion } from "@/utils/text/localeIntentPacks";
import { isUnspacedScriptText } from "@/utils/text/processors/regexUtils";
import { getActionSelector } from "@/utils/tools/toolActions";

export const PERSONAL_DELIBERATE_TOOL_MODES = ["off", "follow", "on"] as const;
export type PersonalDeliberateToolMode = (typeof PERSONAL_DELIBERATE_TOOL_MODES)[number];
export type DeliberateToolTrigger =
  | string
  | {
      type: "literal" | "regex";
      value: string;
    };
export type DeliberateToolTriggerMap = Record<string, DeliberateToolTrigger[]>;

export type DeliberateToolIntentMatchSource = "built-in" | "custom" | "follow-up";

export interface DeliberateToolIntentMatch {
  toolName: string;
  trigger: string;
  source: DeliberateToolIntentMatchSource;
}

export interface DeliberateToolIntentResult {
  allowedToolNames: string[];
  matches: DeliberateToolIntentMatch[];
}

const DEFAULT_TOOL_CONTEXT_TURNS = 4;
const MAX_TOOL_CONTEXT_TURNS = 10;

const URL_PATTERN = /\bhttps?:\/\/\S+/i;
const DICE_ROLL_REQUEST_PATTERN = /\b(?:roll(?:ing)?|dice|\d*d\d+)\b/i;
const SKILL_REQUEST_PATTERN = /\b(?:use|run|invoke)\b.{0,80}\bskill\b/i;
// Anchored to a scheme, start of string, or whitespace so a lookalike subdomain cannot spoof a Danbooru post link.
const DANBOORU_POST_LINK_PATTERN = /(?:https?:\/\/|^|\s)danbooru\.donmai\.us\/posts\/\d+/i;
const EXISTING_ART_REQUEST_PATTERN =
  /\b(?:show|send|post|find|share|get)\b.{0,40}\b(?:art|arts|fanarts?|pics?|pictures?|images?|illustrations?)\s+(?:of|from)\b/i;
const DANBOORU_NAME_PATTERN = /\b(?:danbooru|booru)\b/i;

const RELATIVE_TIME_PATTERN =
  /\b(?:in|for|after)\s+(?:about\s+|around\s+|like\s+|another\s+|a\s+)?\d+\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?)\b/i;
const SCHEDULE_TIME_PATTERN =
  /\b(?:tomorrow|tonight|today|later|next\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|month)|at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?|from\s+now)\b/i;
const SPOKEN_TASK_REQUEST_PATTERN =
  /^(?:in|after)\s+(?:about\s+)?\d+\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)\b[, ]+\s*(?:please\s+)?(?:tell|say|ask|read|sing|give|share|play|announce|post|send|show)\b/i;
const REMINDER_DIRECT_REQUEST_PATTERN =
  /\b(?:remind|ping|notify|poke|nudge)\s+(?:me|us|them|him|her|[A-Za-z0-9_@{}.-]+)\b/i;
const REMINDER_WAKE_REQUEST_PATTERN =
  /\b(?:wake\s+(?:me|us|them|him|her|[A-Za-z0-9_@{}.-]+)\s+up|get\s+(?:me|us|them|him|her|[A-Za-z0-9_@{}.-]+)\s+up)\b/i;
const REMINDER_CREATE_PATTERN =
  /\b(?:set|create|make|start|schedule|add)\b.{0,80}\b(?:reminder|timer|alarm|task|scheduled\s+task|task\s+reminder)\b/i;
const REMINDER_ANAPHORA_PATTERN =
  /\b(?:set|create|make|start|schedule|add|try|do)\b.{0,80}\b(?:one|another|it|that|the\s+same)\b.{0,80}\b(?:from\s+now|for\s+(?:a\s+)?(?:longer\s+)?time|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?)\b/i;
const REMINDER_TOOL_CORRECTION_PATTERN =
  /\b(?:didn'?t|did\s+not|forgot|failed|should(?:'ve|\s+have))\b.{0,100}\b(?:reminder|timer|alarm|create_task|scheduling?)\s+(?:tool|protocol)?\b/i;
const REMINDER_UPDATE_PATTERN =
  /\b(?:edit|update|change|modify|reschedule|move|delay|postpone|cancel|delete|remove|clear|stop)\b.{0,100}\b(?:reminder|timer|alarm|task|scheduled\s+task|task\s+reminder)\b/i;
const REMINDER_UPDATE_REVERSE_PATTERN =
  /\b(?:reminder|timer|alarm|task|scheduled\s+task|task\s+reminder)\b.{0,100}\b(?:edit|update|change|modify|reschedule|move|delay|postpone|cancel|delete|remove|clear|stop)\b/i;

function hasReminderCreationIntent(text: string): boolean {
  return (
    REMINDER_DIRECT_REQUEST_PATTERN.test(text) ||
    REMINDER_WAKE_REQUEST_PATTERN.test(text) ||
    REMINDER_CREATE_PATTERN.test(text) ||
    (REMINDER_ANAPHORA_PATTERN.test(text) && (RELATIVE_TIME_PATTERN.test(text) || SCHEDULE_TIME_PATTERN.test(text))) ||
    (REMINDER_TOOL_CORRECTION_PATTERN.test(text) &&
      (RELATIVE_TIME_PATTERN.test(text) || SCHEDULE_TIME_PATTERN.test(text)))
  );
}

function hasReminderUpdateIntent(text: string): boolean {
  return REMINDER_UPDATE_PATTERN.test(text) || REMINDER_UPDATE_REVERSE_PATTERN.test(text);
}

const TOOL_INTENT_PATTERNS: RegExp[] = [
  DICE_ROLL_REQUEST_PATTERN,
  SKILL_REQUEST_PATTERN,
  /\b(search|web\s*search|look\s+up|browse|google|fetch|read\s+this\s+(?:url|link|page)|open\s+this\s+(?:url|link|page))\b/i,
  /\b(latest|today|current|currently|up[- ]?to[- ]?date|news|recent)\b/i,
  /\b(remember|save\s+(?:this|that|it)|forget|(?:delete|update)\s+(?:(?:this|that|your|my|the)\s+)?memory|store\s+(?:this|that|it))\b/i,
  /\b(look\s+at|analy[sz]e|inspect|describe|what(?:'s| is)\s+in)\b.*\b(image|picture|photo|pic|img|pfp|avatar|profile\s+picture|gif|video|youtube|attachment)\b/i,
  /\b(image|picture|photo|pic|img|pfp|avatar|profile\s+picture|gif|video|youtube|attachment)\b.*\b(look\s+at|analy[sz]e|inspect|describe|summari[sz]e)\b/i,
  /\b(generate|create|make|draw)\b.*\b(image|picture|photo|pic|img|pfp|video|voice|audio|speech|thread)\b/i,
  /\b(react|reply\s+to|delete|pin|unpin|edit|manage)\b.*\b(message|post|that|it)\b/i,
  /\b(create|make|start|open)\b.*\b(thread)\b/i,
];

const IMAGE_GENERATION_REQUEST_PATTERNS: RegExp[] = [
  /\b(?:can|could|may)\s+(?:i|we)\s+(?:have|get)\b.{0,80}\b(?:image|picture|photo|pic|img)\b/i,
  /\b(?:send|give)\s+(?:me|us)\b.{0,80}\b(?:image|picture|photo|pic|img)\b/i,
  /\b(?:i|we)\s+(?:want|would\s+like|need|could\s+use)\b.{0,80}\b(?:image|picture|photo|pic|img)\b/i,
];

const VIDEO_GENERATION_REQUEST_PATTERNS: RegExp[] = [
  /\b(?:can|could|may)\s+(?:i|we)\s+(?:have|get)\b.{0,80}\bvideo\b/i,
  /\b(?:send|give)\s+(?:me|us)\b.{0,80}\bvideo\b/i,
  /\b(?:i|we)\s+(?:want|would\s+like|need|could\s+use)\b.{0,80}\bvideo\b/i,
];

const VOICE_MESSAGE_INTENT_PATTERNS: RegExp[] = [
  /\b(?:voice|audio|spoken)\s+message\b/i,
  /\b(?:send|say|speak|record|deliver|do|make|generate|create)\b.{0,80}\b(?:voice|audio|spoken)\s+message\b/i,
  /\b(?:send|say|speak|record|deliver|make|generate|create)\b.{0,80}\bvoice\b/i,
  /\bvoice\b.{0,80}\b(?:please|instead|again|too|also|version|delivery)\b/i,
  /\b(?:supposed|meant|asked|prefer(?:red|ably)?|should(?:'ve| have)?)\b.{0,120}\b(?:voice|audio|spoken)\s+message\b/i,
  /\b(?:supposed|meant|asked|prefer(?:red|ably)?|should(?:'ve| have)?)\b.{0,120}\bvoice\b/i,
  /\b(?:as|via|through|with)\s+(?:a\s+)?(?:voice|audio|spoken)(?:\s+message)?\b/i,
];

const URL_TOOL_INTENT_PATTERNS: RegExp[] = [
  /\b(summari[sz]e|read|inspect|analy[sz]e|fetch|open|browse|check|look\s+at)\b/i,
  /\b(what(?:'s| is)\s+(?:this|on|in)|tell\s+me\s+about\s+this)\b/i,
];

const SELF_DIAGNOSTIC_INTENT_PATTERNS: RegExp[] = [
  /\b(?:capabilities|what\s+can\s+you\s+do|available\s+(?:tools|commands|settings)|review\s+(?:your\s+)?(?:capabilities|settings))\b/i,
  /\b(?:what|which)\b.{0,50}\b(?:model|provider|tools?|commands?|settings?|configuration|config)\b.{0,80}\b(?:you|your|tomoribot)\b/i,
  /\b(?:you|your|tomoribot)\b.{0,80}\b(?:model|provider|tools?|commands?|settings?|configuration|config)\b/i,
  /\b(?:is|are)\b.{0,80}\b(?:web\s+search|memory|image\s+generation|video\s+generation|voice|tools?|feature)\b.{0,80}\b(?:enabled|available|configured|supported|working)\b/i,
  /\bwhy\b.{0,100}\b(?:can(?:not|'t)|could(?:\s+not|n't)|did(?:\s+not|n't)|won't|failed\s+to)\b.{0,80}\b(?:you|tomoribot)\b/i,
  /\bwhy\b.{0,40}\b(?:do|does)\b.{0,40}\b(?:you|tomoribot)\b.{0,80}\b(?:forget|remember|search|generate|respond|behave)\b/i,
  /\bhow\s+(?:does|do)\s+(?:your|tomoribot(?:'s)?)\b.{0,100}\b(?:work|behave|remember|forget|search|generate|respond)\b/i,
];

function hasSelfDiagnosticIntent(text: string): boolean {
  return SELF_DIAGNOSTIC_INTENT_PATTERNS.some((pattern) => pattern.test(text));
}

const CROSS_CHANNEL_INTENT_PATTERNS: RegExp[] = [
  /\bcross[-_\s]?channel\b.{0,80}\b(?:message|send|post|peek|check|boomerang|tool|function)\b/i,
  /\b(?:send|post|say|tell|ask|message|write)\b.{0,120}\b(?:in|to|into|over\s+in)\s+(?:<#\d+>|#[^\s]+|`[^`]+`)/iu,
  /\b(?:go|hop|move|jump)\b.{0,80}\b(?:to|into|over\s+to)\s+(?:<#\d+>|#[^\s]+|`[^`]+`).{0,160}\b(?:send|post|say|tell|ask|message|write)\b/iu,
  /\b(?:go|hop|move|jump)\b.{0,80}\b(?:to|into|over\s+to)\s+(?:the\s+)?(?:channel|thread)\s+(?:named|called)?\s*(?:<#\d+>|#[^\s]+|`[^`]+`|[A-Za-z0-9_-]+)\b.{0,160}\b(?:send|post|say|tell|ask|message|write)\b/iu,
  /\b(?:send|post|say|tell|ask|message|write)\b.{0,120}\b(?:another|other|different|specific|target)\s+(?:channel|thread)\b/i,
  /\b(?:go|hop|peek|check|read|look)\b.{0,100}\b(?:another|other|different|specific|target|that|the)\s+(?:channel|thread)\b/i,
  /\b(?:peek|check|read|look)\b.{0,100}(?:<#\d+>|#[^\s]+|`[^`]+`)\b/iu,
  /\b(?:boomerang|report\s+back)\b.{0,120}\b(?:channel|thread|<#\d+>|#[^\s]+|`[^`]+`)\b/iu,
];

const SPOKEN_CHANNEL_INTENT_PATTERNS = [
  /\b(?:send|post|write)\s+(?:a\s+)?(?:message|greeting)\s+(?:to|in)\s+\S/iu,
  /(?:チャンネル|スレッド).{0,60}(?:送って|投稿して|書いて)/u,
  /\b(?:look|peek|check|read|summari[sz]e|what(?:'s| is)\s+in)\b.{0,100}(?:\b(?:channel|thread)\b|<#\d+>|#[^\s]+|`[^`]+`)/iu,
  /\b(?:read|look\s+at|check|summari[sz]e)\s+(?:(?:the|my)\s+)?(?:(?:latest|recent|last)\s+)?(?:posts?|messages?)\s+(?:in|from)\s+\S/iu,
  /\b(?:look\s+at|check|read|show\s+me)\b.{0,40}\b(?:where\s+i\s+(?:last\s+)?posted|what\s+i\s+(?:just\s+|last\s+)?posted|my\s+(?:latest|last)\s+post)\b/i,
  /(?:チャンネル|スレッド).{0,40}(?:見て|読んで|確認して|まとめて|何がある)/u,
  /(?:最後|さっき|今)(?:に)?(?:投稿した|書いた).{0,30}(?:見て|読んで|確認して)/u,
];
const SPOKEN_CHANNEL_NAME_PATTERNS = [
  /\b(?:look\s+at|check|read)\s+(.{1,100}?)(?:,\s*|\s+and\s+)(?:and\s+)?(?:see|tell|check)\b/iu,
  /\b(?:post|say|write|send)\b.{0,100}\b(?:in|to)\s+(.{1,100}?)(?:,\s*|\s+(?:saying|that\s+says)\b|\s*[.!?]*$)/iu,
  /\b(?:look\s+at|peek\s+(?:at|in)|check|read)\s+(?:the\s+)?(.{1,100}?)(?:,?\s+please)?\s*[.!?]*$/iu,
  /^(?:ねえ[、,\s]*)?(.{1,100}?)(?:の(?:(?:最新|最近)の?)?(?:投稿|メッセージ))?を?(?:見て|読んで|確認して)(?:くれる|ください|ほしい)?[。！？?]*$/u,
];

const MESSAGE_METADATA_INTENT_PATTERNS: RegExp[] = [
  /\b(?:metadata|message\s+id|message\s+link|timestamp|jump\s+link)\b/i,
  /\b(?:when|what\s+time)\b.{0,80}\b(?:was|did)\b.{0,80}\b(?:sent|posted|say|write)\b/i,
  /\b(?:who|which\s+user)\b.{0,80}\b(?:sent|posted|said|wrote)\b/i,
];

const USER_BLOCK_INTENT_PATTERNS: RegExp[] = [
  /\b(?:block|mute)\b.{0,100}\b(?:user|member|person|them|him|her|someone|@[A-Za-z0-9_.-]+|<@\d+>|[A-Za-z0-9_.-]{2,})\b/i,
  /\b(?:stop|prevent)\b.{0,100}\b(?:from\s+)?(?:triggering|calling|pinging|talking\s+to)\b.{0,80}\b(?:you|this\s+persona|the\s+persona)\b/i,
  /\b(?:hide|do\s+not|don't)\b.{0,100}\b(?:their|his|her|that\s+user'?s|the\s+user'?s)\b.{0,80}\b(?:messages|media|context)\b/i,
];

const USER_UNBLOCK_INTENT_PATTERNS: RegExp[] = [
  /\b(?:unblock|unmute)\b.{0,100}\b(?:user|member|person|them|him|her|someone|@[A-Za-z0-9_.-]+|<@\d+>|[A-Za-z0-9_.-]{2,})\b/i,
  /\b(?:remove|clear|delete)\b.{0,100}\b(?:user\s+)?(?:block|mute)\b/i,
];

const USER_INFO_INTENT_PATTERNS: RegExp[] = [
  /\b(?:call|address|refer\s+to)\s+(?:me|them|him|her|@[A-Za-z0-9_.-]+|<@\d+>)(?:\s+(?:as|by))?\s+[A-Za-z0-9_.-]+\b/i,
  /\b(?:my|their|his|her)\s+(?:nickname|name|pronouns?|gender|title|honorific|prefix|suffix|timezone|utc\s*offset)\b/i,
  /\b(?:change|set|update|clear|forget|use)\b.{0,100}\b(?:nickname|pronouns?|gender|addressing\s+style|title|honorific|prefix|suffix|timezone|utc\s*offset)\b/i,
];

const TOOL_FOLLOW_UP_PATTERNS: RegExp[] = [
  /\b(?:do|try|make|send|say|generate|run|repeat|redo)\b.{0,80}\b(?:that|it|this|one|again|same)\b/i,
  /\buse\s+(?:that|it|this|one|the\s+same)\b/i,
  /\b(?:that|it|this|one)\b.{0,60}\b(?:but|with|except)\b/i,
  /\bagain\b.{0,60}\b(?:but|with|except|more|less)\b/i,
  /\b(?:same\s+thing|like\s+that)\b/i,
  /\b(?:pretty\s+please|please\??|pls|plz)\b/i,
];

const WEB_TOOL_NAMES = [
  "web_search",
  "web-search",
  "brave_web_search",
  "brave_image_search",
  "brave_video_search",
  "brave_news_search",
  "brave_local_search",
  "brave_summarizer",
  "fetch_url",
  "fetch",
  "url-metadata",
];
const URL_READING_TOOL_NAMES = ["fetch_url", "fetch", "fetch-url", "url-metadata"];
const REMINDER_TOOL_NAMES = ["create_task", "update_task"];
const MEMORY_TOOL_NAMES = ["create_long_term_memory", "update_long_term_memory"];
const IMAGE_GENERATION_TOOL_NAMES = ["generate_image"];
// Paired with danbooru_search_tags alongside image generators so drawings of existing characters can resolve
// canonical tags first.
const IMAGE_REQUEST_TOOL_NAMES = [...IMAGE_GENERATION_TOOL_NAMES, "danbooru_search_tags"];
const DANBOORU_ART_TOOL_NAMES = ["danbooru_search_tags", "danbooru_search_posts"];
const VIDEO_GENERATION_TOOL_NAMES = ["generate_video"];
const VOICE_GENERATION_TOOL_NAMES = ["generate_voice_message"];
const MEDIA_ANALYSIS_TOOL_NAMES = [
  "analyze_image",
  "peek_profile_picture",
  "process_gif",
  "process_youtube_video",
  "read_file",
];
const MESSAGE_ACTION_TOOL_NAMES = ["interact_with_recent_message", "manage_message", "reveal_message_metadata"];
const CAPABILITY_TOOL_NAMES = ["review_capabilities"];
const USER_BLOCKING_TOOL_NAMES = ["block_user", "unblock_user"];
const USER_INFO_TOOL_NAMES = ["update_user_info"];

// Grouped here because their backend jobs can outlive a killed turn and still incur billing.
export const MEDIA_GENERATION_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...IMAGE_GENERATION_TOOL_NAMES,
  ...VIDEO_GENERATION_TOOL_NAMES,
  ...VOICE_GENERATION_TOOL_NAMES,
  "relay_to_vc",
]);

export const DELIBERATE_TOOL_TRIGGER_TARGETS = [
  {
    value: "dice",
    labelKey: "commands.config.panel.tool_target_dice",
    label: "Dice rolling",
    toolNames: ["roll_dice"],
  },
  {
    value: "skill",
    labelKey: "commands.config.panel.tool_target_skill",
    label: "Server skills",
    toolNames: ["use_skill"],
  },
  {
    value: "image",
    labelKey: "commands.config.panel.tool_target_image",
    label: "Image generation",
    toolNames: IMAGE_REQUEST_TOOL_NAMES,
  },
  {
    value: "video",
    labelKey: "commands.config.panel.tool_target_video",
    label: "Video generation",
    toolNames: VIDEO_GENERATION_TOOL_NAMES,
  },
  {
    value: "voice",
    labelKey: "commands.config.panel.tool_target_voice",
    label: "Voice message",
    toolNames: VOICE_GENERATION_TOOL_NAMES,
  },
  {
    value: "reminder",
    labelKey: "commands.config.panel.tool_target_reminder",
    label: "Reminder/task",
    toolNames: REMINDER_TOOL_NAMES,
  },
  {
    value: "cross-channel",
    labelKey: "commands.config.panel.tool_target_cross-channel",
    label: "Cross-channel message",
    toolNames: ["cross_channel_message"],
  },
  {
    value: "search",
    labelKey: "commands.config.panel.tool_target_search",
    label: "Web search/fetch",
    toolNames: WEB_TOOL_NAMES,
  },
  {
    value: "memory",
    labelKey: "commands.config.panel.tool_target_memory",
    label: "Memory",
    toolNames: MEMORY_TOOL_NAMES,
  },
  {
    value: "media-analysis",
    labelKey: "commands.config.panel.tool_target_media-analysis",
    label: "Media analysis",
    toolNames: MEDIA_ANALYSIS_TOOL_NAMES,
  },
  {
    value: "message-action",
    labelKey: "commands.config.panel.tool_target_message-action",
    label: "Message actions",
    toolNames: MESSAGE_ACTION_TOOL_NAMES,
  },
  {
    value: "user-blocking",
    labelKey: "commands.config.panel.tool_target_user-blocking",
    label: "Persona user blocking",
    toolNames: USER_BLOCKING_TOOL_NAMES,
  },
  {
    value: "user-info",
    labelKey: "commands.config.panel.tool_target_user-info",
    label: "User info updates",
    toolNames: USER_INFO_TOOL_NAMES,
  },
  {
    value: "thread",
    labelKey: "commands.config.panel.tool_target_thread",
    label: "Thread creation",
    toolNames: ["create_thread"],
  },
  {
    value: "capabilities",
    labelKey: "commands.config.panel.tool_target_capabilities",
    label: "Capability review",
    toolNames: CAPABILITY_TOOL_NAMES,
  },
] as const;

export type DeliberateToolTriggerTarget = (typeof DELIBERATE_TOOL_TRIGGER_TARGETS)[number]["value"];

const TOOL_NAMES_BY_TRIGGER_TARGET = new Map<string, string[]>(
  DELIBERATE_TOOL_TRIGGER_TARGETS.map((target) => [target.value, [...target.toolNames]]),
);

function uniqueToolNames(toolNames: string[]): string[] {
  return Array.from(new Set(toolNames));
}

function uniqueMatches(matches: DeliberateToolIntentMatch[]): DeliberateToolIntentMatch[] {
  const seen = new Set<string>();
  return matches.filter((match) => {
    const key = `${match.toolName}\0${match.source}\0${match.trigger}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function resolveDeliberateToolContextTurns(configuredTurns: number | null | undefined): number {
  if (typeof configuredTurns === "number" && Number.isFinite(configuredTurns)) {
    return Math.min(Math.max(Math.trunc(configuredTurns), 0), MAX_TOOL_CONTEXT_TURNS);
  }

  return DEFAULT_TOOL_CONTEXT_TURNS;
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeDeliberateToolTrigger(trigger: string | null | undefined): string {
  return (trigger ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function normalizeDeliberateToolRegexTrigger(trigger: string | null | undefined): string {
  return (trigger ?? "").trim();
}

// Han, kana, and Hangul literals match as substrings rather than at letter boundaries because unspaced scripts and
// attached particles would fail.
function literalTriggerMatches(text: string, trigger: string): boolean {
  const normalizedTrigger = normalizeDeliberateToolTrigger(trigger);
  const isStem = normalizedTrigger.length > 1 && normalizedTrigger.endsWith("*");
  const literal = isStem ? normalizedTrigger.slice(0, -1) : normalizedTrigger;
  if (!literal) return false;

  const escaped = escapeRegExpLiteral(literal).replace(/\s+/g, "\\s+");
  if (isUnspacedScriptText(literal) || !/^[\p{L}\p{N}_-]+$/u.test(literal)) {
    return new RegExp(escaped, "iu").test(text);
  }
  const trailingBoundary = isStem ? "" : "($|[^\\p{L}\\p{N}_-])";
  return new RegExp(`(^|[^\\p{L}\\p{N}_-])${escaped}${trailingBoundary}`, "iu").test(text);
}

function regexTriggerMatches(text: string, trigger: string): boolean {
  const normalizedTrigger = normalizeDeliberateToolRegexTrigger(trigger);
  if (!normalizedTrigger) return false;

  try {
    return new RegExp(normalizedTrigger, "iu").test(text);
  } catch (error) {
    log.warn(`Invalid custom deliberate tool regex trigger ignored: ${normalizedTrigger}`, error);
    return false;
  }
}

function getCustomTriggerValue(trigger: DeliberateToolTrigger): string {
  return typeof trigger === "string" ? trigger : trigger.value;
}

export function getDeliberateToolTriggerTargetLabel(targetValue: string): string {
  return DELIBERATE_TOOL_TRIGGER_TARGETS.find((target) => target.value === targetValue)?.label ?? targetValue;
}

export function getToolNamesForDeliberateTriggerTarget(targetValue: string): string[] {
  return TOOL_NAMES_BY_TRIGGER_TARGET.get(targetValue) ?? [];
}

function addToolMatches(
  allowedToolNames: string[],
  matches: DeliberateToolIntentMatch[],
  toolNames: string[],
  trigger: string,
  source: DeliberateToolIntentMatchSource,
): void {
  allowedToolNames.push(...toolNames);
  for (const toolName of toolNames) {
    matches.push({ toolName, trigger, source });
  }
}

function getRegexTrigger(text: string, pattern: RegExp, fallback: string): string {
  const match = text.match(pattern);
  return match?.[1]?.trim().toLowerCase() || fallback;
}

function hasToolFollowUpIntent(text: string): boolean {
  return TOOL_FOLLOW_UP_PATTERNS.some((pattern) => pattern.test(text));
}

export function hasDeliberateToolIntent(
  content: string | null | undefined,
  customTriggers?: DeliberateToolTriggerMap | null,
): boolean {
  const text = content?.trim() ?? "";

  if (getCustomDeliberateToolIntentResult(text, customTriggers).allowedToolNames.length > 0) {
    return true;
  }

  if (!text) return false;

  if (getCustomDeliberateToolIntentResult(text, getLocalePackTriggerMap(), "built-in").allowedToolNames.length > 0) {
    return true;
  }

  if (hasReminderCreationIntent(text)) {
    return true;
  }

  if (hasReminderUpdateIntent(text)) {
    return true;
  }

  if (CROSS_CHANNEL_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }

  if (VOICE_MESSAGE_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }

  if (TOOL_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }

  if (IMAGE_GENERATION_REQUEST_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }

  if (VIDEO_GENERATION_REQUEST_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }

  if (MESSAGE_METADATA_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }

  if (hasSelfDiagnosticIntent(text)) {
    return true;
  }

  if (
    USER_BLOCK_INTENT_PATTERNS.some((pattern) => pattern.test(text)) ||
    USER_UNBLOCK_INTENT_PATTERNS.some((pattern) => pattern.test(text))
  ) {
    return true;
  }

  return URL_PATTERN.test(text) && URL_TOOL_INTENT_PATTERNS.some((pattern) => pattern.test(text));
}

// English ships empty keyword packs intentionally because it relies on the built-in regex patterns above, while other
// locales reuse this trigger map.
function getLocalePackTriggerMap(): DeliberateToolTriggerMap {
  return Object.fromEntries(
    DELIBERATE_TOOL_TRIGGER_TARGETS.map((target) => [
      target.value,
      getIntentPackUnion(DELIBERATE_TOOL_PACK_KEYS[target.value]),
    ]),
  );
}

export function matchesLocaleDeliberateToolPack(targetValue: DeliberateToolTriggerTarget, text: string): boolean {
  return getIntentPackUnion(DELIBERATE_TOOL_PACK_KEYS[targetValue]).some((entry) => literalTriggerMatches(text, entry));
}

function getCustomDeliberateToolIntentResult(
  text: string,
  customTriggers: DeliberateToolTriggerMap | null | undefined,
  source: DeliberateToolIntentMatchSource = "custom",
): DeliberateToolIntentResult {
  const allowedToolNames: string[] = [];
  const matches: DeliberateToolIntentMatch[] = [];
  if (!customTriggers) return { allowedToolNames, matches };

  for (const [targetValue, triggers] of Object.entries(customTriggers)) {
    const toolNames = getToolNamesForDeliberateTriggerTarget(targetValue);
    if (toolNames.length === 0 || !Array.isArray(triggers)) continue;

    for (const trigger of triggers) {
      if (typeof trigger === "string" || trigger.type === "literal") {
        const normalizedTrigger = normalizeDeliberateToolTrigger(getCustomTriggerValue(trigger));
        if (!normalizedTrigger) continue;
        // "^" is the deliberate-tool wildcard: expose this target on every turn.
        if (normalizedTrigger !== "^" && !literalTriggerMatches(text, normalizedTrigger)) continue;
        addToolMatches(allowedToolNames, matches, toolNames, normalizedTrigger, source);
        continue;
      }

      if (trigger.type === "regex") {
        const normalizedTrigger = normalizeDeliberateToolRegexTrigger(trigger.value);
        if (!normalizedTrigger || !regexTriggerMatches(text, normalizedTrigger)) continue;
        addToolMatches(allowedToolNames, matches, toolNames, `/${normalizedTrigger}/`, source);
      }
    }
  }

  return {
    allowedToolNames: uniqueToolNames(allowedToolNames),
    matches: uniqueMatches(matches),
  };
}

export function getDeliberateToolIntentResult(
  content: string | null | undefined,
  customTriggers?: DeliberateToolTriggerMap | null,
  spoken = false,
  isSpokenChannelName?: (name: string) => boolean,
): DeliberateToolIntentResult {
  const text = content?.trim() ?? "";

  const allowedToolNames: string[] = [];
  const matches: DeliberateToolIntentMatch[] = [];

  const customResult = getCustomDeliberateToolIntentResult(text, customTriggers);
  allowedToolNames.push(...customResult.allowedToolNames);
  matches.push(...customResult.matches);

  if (!text) {
    return {
      allowedToolNames: uniqueToolNames(allowedToolNames),
      matches: uniqueMatches(matches),
    };
  }

  const localePackResult = getCustomDeliberateToolIntentResult(text, getLocalePackTriggerMap(), "built-in");
  allowedToolNames.push(...localePackResult.allowedToolNames);
  matches.push(...localePackResult.matches);

  if (DICE_ROLL_REQUEST_PATTERN.test(text)) {
    addToolMatches(allowedToolNames, matches, ["roll_dice"], "dice roll request", "built-in");
  }

  if (SKILL_REQUEST_PATTERN.test(text)) {
    addToolMatches(allowedToolNames, matches, ["use_skill"], "server skill request", "built-in");
  }

  if (hasReminderCreationIntent(text) || (spoken && SPOKEN_TASK_REQUEST_PATTERN.test(text))) {
    addToolMatches(allowedToolNames, matches, ["create_task"], "reminder/timer request", "built-in");
  }

  if (hasReminderUpdateIntent(text)) {
    addToolMatches(allowedToolNames, matches, ["update_task"], "reminder/task update request", "built-in");
  }

  if (
    (!hasSelfDiagnosticIntent(text) &&
      /\b(search|web\s*search|look\s+up|browse|google|fetch|latest|today|current|currently|up[- ]?to[- ]?date|news|recent)\b/i.test(
        text,
      )) ||
    (URL_PATTERN.test(text) && URL_TOOL_INTENT_PATTERNS.some((pattern) => pattern.test(text)))
  ) {
    addToolMatches(
      allowedToolNames,
      matches,
      WEB_TOOL_NAMES,
      getRegexTrigger(
        text,
        /\b(search|web\s*search|look\s+up|browse|google|fetch|latest|today|current|currently|up[- ]?to[- ]?date|news|recent)\b/i,
        "url/web request",
      ),
      "built-in",
    );
  }

  if (DANBOORU_POST_LINK_PATTERN.test(text)) {
    addToolMatches(allowedToolNames, matches, ["danbooru_get_post"], "Danbooru post link", "built-in");
  }

  if (EXISTING_ART_REQUEST_PATTERN.test(text) || DANBOORU_NAME_PATTERN.test(text)) {
    addToolMatches(allowedToolNames, matches, DANBOORU_ART_TOOL_NAMES, "existing art request", "built-in");
  }

  if (
    /\b(remember|save\s+(?:this|that|it)|forget|delete\s+(?:that\s+)?memory|update\s+(?:your\s+)?memory|store\s+(?:this|that|it))\b/i.test(
      text,
    )
  ) {
    addToolMatches(
      allowedToolNames,
      matches,
      MEMORY_TOOL_NAMES,
      getRegexTrigger(
        text,
        /\b(remember|forget|delete\s+(?:that\s+)?memory|update\s+(?:your\s+)?memory|store)\b/i,
        "memory request",
      ),
      "built-in",
    );
  }

  if (
    /\b(look\s+at|analy[sz]e|inspect|describe|what(?:'s| is)\s+in)\b.*\b(image|picture|photo|pic|img|pfp|avatar|profile\s+picture|gif|video|youtube|attachment|file|document|pdf)\b/i.test(
      text,
    ) ||
    /\b(image|picture|photo|pic|img|pfp|avatar|profile\s+picture|gif|video|youtube|attachment|file|document|pdf)\b.*\b(look\s+at|analy[sz]e|inspect|describe|summari[sz]e|read)\b/i.test(
      text,
    )
  ) {
    addToolMatches(allowedToolNames, matches, MEDIA_ANALYSIS_TOOL_NAMES, "media analysis request", "built-in");
  }

  if (VOICE_MESSAGE_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    addToolMatches(allowedToolNames, matches, VOICE_GENERATION_TOOL_NAMES, "voice message", "built-in");
  }

  if (IMAGE_GENERATION_REQUEST_PATTERNS.some((pattern) => pattern.test(text))) {
    addToolMatches(
      allowedToolNames,
      matches,
      IMAGE_REQUEST_TOOL_NAMES,
      getRegexTrigger(text, /\b(image|picture|photo|pic|img)\b/i, "image request"),
      "built-in",
    );
  }

  if (VIDEO_GENERATION_REQUEST_PATTERNS.some((pattern) => pattern.test(text))) {
    addToolMatches(
      allowedToolNames,
      matches,
      VIDEO_GENERATION_TOOL_NAMES,
      getRegexTrigger(text, /\b(video)\b/i, "video request"),
      "built-in",
    );
  }

  const generationTargetMatch = text.match(
    /\b(?:generate|create|make|draw)\b.*\b(image|picture|photo|pic|img|pfp|video|voice|audio|speech)\b/i,
  );
  if (generationTargetMatch) {
    const target = generationTargetMatch[1]?.toLowerCase();
    const generationToolNames =
      target === "video"
        ? VIDEO_GENERATION_TOOL_NAMES
        : target === "voice" || target === "audio" || target === "speech"
          ? VOICE_GENERATION_TOOL_NAMES
          : IMAGE_REQUEST_TOOL_NAMES;
    addToolMatches(allowedToolNames, matches, generationToolNames, target || "generation request", "built-in");
  }

  if (/\b(react|reply\s+to|delete|pin|unpin|edit|manage)\b.*\b(message|post|that|it)\b/i.test(text)) {
    addToolMatches(allowedToolNames, matches, MESSAGE_ACTION_TOOL_NAMES, "message action request", "built-in");
  }

  if (MESSAGE_METADATA_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    addToolMatches(allowedToolNames, matches, ["reveal_message_metadata"], "message metadata request", "built-in");
  }

  if (USER_BLOCK_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    addToolMatches(allowedToolNames, matches, ["block_user"], "persona user block request", "built-in");
  }

  if (USER_UNBLOCK_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    addToolMatches(allowedToolNames, matches, ["unblock_user"], "persona user unblock request", "built-in");
  }

  if (USER_INFO_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    addToolMatches(allowedToolNames, matches, USER_INFO_TOOL_NAMES, "structured user info request", "built-in");
  }

  if (CROSS_CHANNEL_INTENT_PATTERNS.some((pattern) => pattern.test(text))) {
    addToolMatches(
      allowedToolNames,
      matches,
      spoken ? ["interact_with_channel"] : ["cross_channel_message"],
      "cross-channel request",
      "built-in",
    );
  }

  if (
    !spoken &&
    /\b(?:tell|say|relay|announce|pass)\b/iu.test(text) &&
    /\b(?:vc|voice (?:chat|channel|call)|call)\b/iu.test(text)
  ) {
    addToolMatches(allowedToolNames, matches, ["relay_to_vc"], "voice relay request", "built-in");
  }

  if (spoken) {
    if (
      /\b(?:hang\s+up|(?:leave|end|disconnect\s+from)\s+(?:the|this|our)\s+(?:call|voice\s+(?:call|channel)))\b/iu.test(
        text,
      ) ||
      /(?:通話|電話)(?:を?(?:切って|終了して)|から抜けて)/u.test(text)
    ) {
      addToolMatches(allowedToolNames, matches, ["hang_up"], "end voice call request", "built-in");
    }
    for (const match of [...customResult.matches, ...localePackResult.matches]) {
      if (match.toolName === "cross_channel_message") {
        addToolMatches(allowedToolNames, matches, ["interact_with_channel"], match.trigger, match.source);
      }
    }
    if (
      SPOKEN_CHANNEL_INTENT_PATTERNS.some((pattern) => pattern.test(text)) ||
      (isSpokenChannelName &&
        SPOKEN_CHANNEL_NAME_PATTERNS.some((pattern) => {
          const name = text.match(pattern)?.[1];
          return name !== undefined && isSpokenChannelName(name);
        }))
    ) {
      addToolMatches(allowedToolNames, matches, ["interact_with_channel"], "channel interaction request", "built-in");
    }
  }

  if (/\b(create|make|start|open)\b.*\b(thread)\b/i.test(text)) {
    addToolMatches(allowedToolNames, matches, ["create_thread"], "thread request", "built-in");
  }

  if (hasSelfDiagnosticIntent(text)) {
    addToolMatches(
      allowedToolNames,
      matches,
      [...CAPABILITY_TOOL_NAMES, ...URL_READING_TOOL_NAMES],
      "self-diagnostic request",
      "built-in",
    );
  }

  return {
    allowedToolNames: uniqueToolNames(allowedToolNames),
    matches: uniqueMatches(matches),
  };
}

export function getDeliberateToolAllowedNames(
  content: string | null | undefined,
  customTriggers?: DeliberateToolTriggerMap | null,
): string[] {
  return getDeliberateToolIntentResult(content, customTriggers).allowedToolNames;
}

export function getFollowUpToolAllowedNames(
  content: string | null | undefined,
  recentToolNames: string[] | null | undefined,
): string[] {
  return getFollowUpToolIntentResult(content, recentToolNames).allowedToolNames;
}

export function getFollowUpToolIntentResult(
  content: string | null | undefined,
  recentToolNames: string[] | null | undefined,
): DeliberateToolIntentResult {
  const text = content?.trim();
  if (!text || !recentToolNames?.length || !hasToolFollowUpIntent(text)) {
    return { allowedToolNames: [], matches: [] };
  }
  const allowedToolNames = uniqueToolNames(recentToolNames);
  return {
    allowedToolNames,
    matches: allowedToolNames.map((toolName) => ({
      toolName,
      trigger: "recent tool follow-up",
      source: "follow-up",
    })),
  };
}

export function filterDeliberateToolNames(
  toolNames: string[],
  allowedToolNames: string[] | null | undefined,
): string[] {
  if (!allowedToolNames?.length) return toolNames;
  const allowedSet = new Set(allowedToolNames);
  return toolNames.filter((toolName) => allowedSet.has(toolName));
}

export function isToolAllowedByDeliberateMode(
  toolName: string,
  allowedToolNames: string[] | null | undefined,
): boolean {
  return (
    !allowedToolNames?.length ||
    allowedToolNames.some((name) => name === toolName || getActionSelector(name)?.name === toolName)
  );
}

export function expandDeliberateToolAllowedNames(
  allowedToolNames: readonly string[] | null | undefined,
  families: Record<string, string> = {},
): string[] | null | undefined {
  if (!allowedToolNames?.length) return allowedToolNames ? [...allowedToolNames] : allowedToolNames;
  const names = new Set(allowedToolNames);
  for (const [name, family] of Object.entries(families)) {
    if ((family === "web_search" && names.has("web_search")) || (family === "url_fetcher" && names.has("fetch_url")))
      names.add(name);
  }
  return [...names];
}

export function applyDeliberateToolAllowlist<T extends { name: string }>(params: {
  providerLabel: string;
  builtInTools: T[];
  mcpFunctionNames: string[];
  allowedToolNames?: string[] | null;
  mcpToolFamilies?: Record<string, string>;
}): { builtInTools: T[]; mcpFunctionNames: string[] } {
  const { providerLabel, builtInTools, mcpFunctionNames } = params;
  const allowedToolNames = expandDeliberateToolAllowedNames(params.allowedToolNames, params.mcpToolFamilies);
  if (!allowedToolNames?.length) {
    return { builtInTools, mcpFunctionNames };
  }

  const filteredBuiltInTools = builtInTools.filter((tool) =>
    isToolAllowedByDeliberateMode(tool.name, allowedToolNames),
  );
  const filteredMcpFunctionNames = filterDeliberateToolNames(mcpFunctionNames, allowedToolNames);

  log.info(
    `${providerLabel}: Applied deliberate tool allowlist: ${builtInTools.length} -> ${filteredBuiltInTools.length} built-in, ${mcpFunctionNames.length} -> ${filteredMcpFunctionNames.length} MCP tools`,
  );

  return {
    builtInTools: filteredBuiltInTools,
    mcpFunctionNames: filteredMcpFunctionNames,
  };
}

export function resolveDeliberateToolMode(
  serverDeliberateToolMode: boolean | null | undefined,
  personalMode: PersonalDeliberateToolMode | null | undefined,
): boolean {
  if (personalMode === "on") return true;
  if (personalMode === "off") return false;
  return Boolean(serverDeliberateToolMode);
}

export function getRecentToolAffordanceNames(
  recentMessages: Message[],
  currentMessageId: string,
  customTriggers?: DeliberateToolTriggerMap | null,
  clientUserId?: string | null,
): string[] {
  const toolNames: string[] = [];

  const lookbackMessages = recentMessages
    .filter((recentMessage) => recentMessage.id !== currentMessageId)
    .slice(-8)
    .reverse();

  for (const msg of lookbackMessages) {
    const isPersonaOutput = isManagedWebhookMessage(msg) || (Boolean(clientUserId) && msg.author.id === clientUserId);

    if (!isPersonaOutput) {
      const recentIntentResult = getDeliberateToolIntentResult(msg.content, customTriggers);
      toolNames.push(...recentIntentResult.allowedToolNames);
      if (toolNames.length > 0) break;
      continue;
    }

    const attachments = [...msg.attachments.values()];

    if (attachments.some(isAudioAttachment)) {
      toolNames.push("generate_voice_message");
    }

    const direct = appendSupportedMediaFromMessage(msg, [], []);
    const media = appendComponentMediaFromMessage(msg, [], []);
    if (media.imageCount || direct.imageCount) {
      toolNames.push("generate_image");
    }

    if (media.videoCount || direct.videoCount) {
      toolNames.push("generate_video");
    }

    if (toolNames.length > 0) break;
  }

  return Array.from(new Set(toolNames));
}

export function getRecentTriggeredToolIntentResult(
  recentMessages: Message[],
  currentMessageId: string,
  customTriggers: DeliberateToolTriggerMap | null | undefined,
  lookbackMessageCount: number,
  clientUserId?: string | null,
): DeliberateToolIntentResult {
  if (lookbackMessageCount <= 0) {
    return { allowedToolNames: [], matches: [] };
  }

  const allowedToolNames: string[] = [];
  const matches: DeliberateToolIntentMatch[] = [];
  const lookbackMessages = recentMessages
    .filter((recentMessage) => recentMessage.id !== currentMessageId)
    .slice(-lookbackMessageCount);

  for (const msg of lookbackMessages) {
    const isPersonaOutput = isManagedWebhookMessage(msg) || (Boolean(clientUserId) && msg.author.id === clientUserId);
    if (msg.author.bot || isPersonaOutput) continue;

    const recentIntentResult = getDeliberateToolIntentResult(msg.content, customTriggers);
    allowedToolNames.push(...recentIntentResult.allowedToolNames);
    matches.push(
      ...recentIntentResult.matches.map((match) => ({
        ...match,
        trigger: `recent message: ${match.trigger}`,
        source: "follow-up" as const,
      })),
    );
  }

  return {
    allowedToolNames: Array.from(new Set(allowedToolNames)),
    matches: Array.from(
      new Map(matches.map((match) => [`${match.toolName}\0${match.trigger}\0${match.source}`, match])).values(),
    ),
  };
}

// Only the triggering message admits media-reading tools because scanning history would let one old GIF keep those
// tools exposed on every later turn.
export function getAttachmentDeliberateToolIntentResult(
  message:
    | Pick<SimplifiedMessageForContext, "imageAttachments" | "videoAttachments" | "documentAttachments">
    | undefined,
): DeliberateToolIntentResult {
  const allowedToolNames: string[] = [];
  const matches: DeliberateToolIntentMatch[] = [];
  if (!message) return { allowedToolNames, matches };

  const images = message.imageAttachments.filter((attachment) => !attachment.isEmoji);
  if ((message.documentAttachments?.length ?? 0) > 0) {
    addToolMatches(allowedToolNames, matches, ["read_file"], "attached file", "built-in");
  }
  if (images.length > 0) {
    addToolMatches(allowedToolNames, matches, ["analyze_image"], "attached image", "built-in");
  }
  if (
    images.some((attachment) => attachment.mimeType?.startsWith("image/gif")) ||
    message.videoAttachments.some((attachment) => !attachment.isYouTubeLink)
  ) {
    addToolMatches(allowedToolNames, matches, ["process_gif"], "attached GIF or video", "built-in");
  }
  if (message.videoAttachments.some((attachment) => attachment.isYouTubeLink)) {
    addToolMatches(allowedToolNames, matches, ["process_youtube_video"], "YouTube link", "built-in");
  }

  return { allowedToolNames, matches };
}

export function getAutonomousDeliberateToolNames(state: TomoriState): string[] {
  const stickerTool = new StickerTool();
  if (!state.llm.has_tools || state.config.tool_use_enabled === false) return [];
  return [
    ...(state.config.sticker_usage_enabled && stickerTool.isAvailableFor(state.llm.llm_provider)
      ? [stickerTool.name]
      : []),
    ...(state.config.conditioning_interactions_enabled ? ["interact_with_target"] : []),
  ];
}

export async function resolveDeliberateToolScope(args: {
  persona: TomoriState;
  messages: Message[];
  simplifiedMessages: SimplifiedMessageForContext[];
  trigger: Message | undefined;
  clientUserId?: string;
  active: boolean;
  isDMChannel: boolean;
  isRpChannel: boolean;
  isUserImpersonation?: boolean;
  intentText?: string;
  spoken?: boolean;
  mcpTools?: boolean;
  isSpokenChannelName?: (name: string) => boolean;
  endTurnAfterTools?: string[];
}): Promise<DeliberateToolIntentResult> {
  const { persona, messages, trigger, clientUserId, active } = args;
  const triggers = persona.config.deliberate_tool_triggers;
  const content = args.intentText ?? trigger?.content;
  const intent = getDeliberateToolIntentResult(content, triggers, args.spoken, args.isSpokenChannelName);
  const attachment = getAttachmentDeliberateToolIntentResult(
    trigger && args.simplifiedMessages.find((entry) => entry.id === trigger.id),
  );
  const allowedToolNames = [...intent.allowedToolNames, ...attachment.allowedToolNames];
  const matches = [...intent.matches, ...attachment.matches];
  if (allowedToolNames.includes("fetch_url") || allowedToolNames.includes("web_search")) {
    const serverId = Number(persona.server_id);
    if (Number.isFinite(serverId)) {
      try {
        const { routes } = await getGuildMcpManager().getGuildMCPRouting(
          serverId,
          guildMcpRouteMode(args.spoken ? { mcpTools: args.mcpTools } : undefined),
        );
        const families = Object.fromEntries(
          [...routes].map(([name, route]) => [name, route.config.server_type ?? "general"]),
        );
        for (const toolName of expandDeliberateToolAllowedNames(allowedToolNames, families) ?? []) {
          if (allowedToolNames.includes(toolName)) continue;
          const canonical = families[toolName] === "url_fetcher" ? "fetch_url" : "web_search";
          const match = matches.find((entry) => entry.toolName === canonical);
          allowedToolNames.push(toolName);
          if (match) matches.push({ ...match, toolName });
        }
      } catch {
        // Keep the local allowlist because dispatch refuses unresolved remote tools.
      }
    }
  }

  if (trigger) {
    const followUp = getFollowUpToolIntentResult(
      content,
      getRecentToolAffordanceNames(messages, trigger.id, triggers, clientUserId),
    );
    allowedToolNames.push(...followUp.allowedToolNames, ...(args.endTurnAfterTools ?? []));
    matches.push(...followUp.matches);
    if (active) {
      const recent = getRecentTriggeredToolIntentResult(
        messages,
        trigger.id,
        triggers,
        resolveDeliberateToolContextTurns(persona.config.deliberate_tool_context_turns),
        clientUserId,
      );
      allowedToolNames.push(...recent.allowedToolNames);
      matches.push(...recent.matches);
    }
  }
  if (active && !args.isDMChannel && !args.isRpChannel && !args.isUserImpersonation) {
    allowedToolNames.push(...getAutonomousDeliberateToolNames(persona));
  }
  return { allowedToolNames: uniqueToolNames(allowedToolNames), matches };
}
