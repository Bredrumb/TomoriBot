import {
  CHATTERBOX_TURBO_TAGS,
  directionOverridesReferenceTranscript,
  isChatterboxEndpoint,
  isIrodoriTtsEndpoint,
} from "@/providers/custom/styles/ttsCloningAdapter";
import { elevenLabsScriptMarkup } from "@/utils/audio/elevenLabsShared";
import { isElevenLabsTarget } from "@/utils/provider/speechEndpointResolver";
import type { VoiceMessageSynthesisRequest } from "@/utils/speech/voiceMessageSynthesis";

const FISH_TAGS = new Set(["happy", "sad", "angry", "excited", "calm", "nervous", "whisper", "laugh", "sigh"]);
const ELEVEN_V3_TAGS = new Set(["whispers", "laughs", "sighs", "excited", "sarcastic", "curious"]);
const KNOWN_TAGS = new Set([...CHATTERBOX_TURBO_TAGS, ...FISH_TAGS, ...ELEVEN_V3_TAGS, "pause"]);
const BRACKET_TEXT = /\[([^[\]\r\n]+)\]/g;
const SPEECH_EMOJI = /\p{RGI_Emoji}|\p{Extended_Pictographic}[\uFE0E\uFE0F]?/gv;

type SpokenExpression = {
  tags?: ReadonlySet<string>;
  emoji?: boolean;
  direction?: boolean;
};

type SpeechSelection = Pick<VoiceMessageSynthesisRequest, "source" | "target" | "chatterbox">;

export function resolveSpokenExpression(
  { source, target, chatterbox }: SpeechSelection,
  hasReferenceTranscript = false,
): SpokenExpression {
  if (isElevenLabsTarget(target)) {
    return { tags: elevenLabsScriptMarkup(target.model.codename) === "bracket-tags" ? ELEVEN_V3_TAGS : undefined };
  }
  if (target?.kind === "hosted-model") {
    return source.kind === "design" ? { direction: true } : { tags: FISH_TAGS, direction: true };
  }
  const endpoint = target?.endpoint;
  if (!endpoint || source.kind === "server-voice") return {};
  const markup = endpoint.extra_config.script_markup ?? "plain";
  if (source.kind === "design") return { emoji: markup === "emoji", direction: true };
  const tags = isChatterboxEndpoint(endpoint)
    ? markup !== "plain" && chatterbox?.turboEnabled
      ? CHATTERBOX_TURBO_TAGS
      : undefined
    : markup === "bracket-tags"
      ? FISH_TAGS
      : undefined;
  return {
    tags,
    emoji: markup === "emoji" || isIrodoriTtsEndpoint(endpoint),
    direction:
      Boolean(endpoint.extra_config.supports_instruct) &&
      !(hasReferenceTranscript && directionOverridesReferenceTranscript(endpoint)),
  };
}

export function spokenExpressionPrompt(expression: SpokenExpression): string {
  const rules = [
    "Reply as if speaking in a voice call. Write short, conversational sentences without Markdown, code, or stage directions.",
  ];
  if (expression.tags?.size) {
    const examples = [...expression.tags].map((tag) => `[${tag}]`).join(", ");
    rules.push(`You may add these delivery cues sparingly just before the words they affect: ${examples}.`);
  }
  if (expression.emoji) rules.push("You may add a Unicode delivery cue such as 🤭 for a chuckle or 👂 for a whisper.");
  if (expression.direction) {
    rules.push("For optional vocal direction, begin the reply with [delivery: softly] or a similarly brief direction.");
  }
  return rules.join(" ");
}

export function isSpokenExpressionTag(tag: string): boolean {
  return KNOWN_TAGS.has(tag.trim().toLowerCase());
}

export function isSpokenExpressionPrefix(tag: string): boolean {
  const prefix = tag.trim().toLowerCase();
  return !!prefix && [...KNOWN_TAGS].some((known) => known.startsWith(prefix));
}

export function spokenCaptionText(text: string): string {
  return text
    .replace(BRACKET_TEXT, (whole, tag: string) => (isSpokenExpressionTag(tag) ? " " : whole))
    .replace(SPEECH_EMOJI, " ");
}

export function formatSpokenScript(script: string, expression: SpokenExpression): string {
  const text = script.replace(BRACKET_TEXT, (_whole, tag: string) => {
    const normalized = tag.trim().toLowerCase();
    if (expression.tags?.has(normalized)) return `[${normalized}]`;
    return isSpokenExpressionTag(tag) ? " " : tag;
  });
  return (expression.emoji ? text : text.replace(SPEECH_EMOJI, " ")).replace(/\s+/g, " ").trim();
}
