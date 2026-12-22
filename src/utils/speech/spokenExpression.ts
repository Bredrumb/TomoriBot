import { BREEZE_VOCAL_CUES } from "@/providers/custom/styles/breezeSpeechAdapter";
import { CHATTERBOX_TURBO_TAGS, isChatterboxEndpoint } from "@/providers/custom/styles/ttsCloningAdapter";
import {
  IRODORI_TAG_GUIDANCE,
  PAIRED_TAG,
  PAIRED_TAG_GUIDANCE,
  stripPairedTagMarkup,
} from "@/utils/speech/pairedTagMarkup";
import { createLineStartNameLabelFilter } from "@/utils/text/processors/llmOutputProcessor";
import { isIrodoriTtsEndpoint } from "@/utils/provider/customSpeechEndpointSettings";
import { hostedSpeechScriptMarkup, isElevenLabsTarget } from "@/utils/provider/speechEndpointResolver";
import type { VoiceMessageSynthesisRequest } from "@/utils/speech/voiceMessageSynthesis";
import { supportsZonosMoodSteering, ZONOS_MOODS } from "@/utils/speech/voiceSourceCapabilities";

const FISH_TAGS = new Set(["happy", "sad", "angry", "excited", "calm", "nervous", "whisper", "laugh", "sigh"]);
const ELEVEN_V3_TAGS = new Set(["whispers", "laughs", "sighs", "excited", "sarcastic", "curious"]);
const KNOWN_TAGS = new Set([...CHATTERBOX_TURBO_TAGS, ...FISH_TAGS, ...ELEVEN_V3_TAGS, ...BREEZE_VOCAL_CUES, "pause"]);
const BRACKET_TEXT = /\[([^\[\]\r\n]+)\]/gv;
const SPEECH_EMOJI = /\p{RGI_Emoji}|\p{Extended_Pictographic}[\uFE0E\uFE0F]?/gv;
const SPOKEN_CUE_SOURCE = `\\[[^\\S\\r\\n]*(${[...KNOWN_TAGS].join("|")})[^\\S\\r\\n]*\\]|(${SPEECH_EMOJI.source})`;
const SPOKEN_CUE = new RegExp(SPOKEN_CUE_SOURCE, "giv");
const LEADING_CUE = new RegExp(`^[ \\t]*(?:${SPOKEN_CUE_SOURCE})[ \\t]*`, "iv");
const LEADING_PAIRED_TAG_CUE = new RegExp(
  `^[ \\t]*(?:${BRACKET_TEXT.source}|${PAIRED_TAG.source}|${SPEECH_EMOJI.source})[ \\t]*`,
  "iv",
);
const SPOKEN_HISTORY_TOKEN = new RegExp(`${SPOKEN_CUE_SOURCE}|(\\S)|\\s+`, "giv");

export type SpokenExpression = {
  tags?: ReadonlySet<string>;
  pairedTags?: boolean;
  irodoriV5?: boolean;
  emoji?: boolean;
  direction?: boolean;
  zonosMood?: boolean;
};

type SpeechSelection = Pick<VoiceMessageSynthesisRequest, "source" | "target" | "chatterbox"> &
  Partial<Pick<VoiceMessageSynthesisRequest, "endpoint">>;

export function resolveSpokenExpression({
  source,
  target,
  endpoint: directEndpoint,
  chatterbox,
}: SpeechSelection): SpokenExpression {
  if (isElevenLabsTarget(target)) {
    return { tags: hostedSpeechScriptMarkup(target) === "bracket-tags" ? ELEVEN_V3_TAGS : undefined };
  }
  if (target?.kind === "hosted-model") {
    const markup = hostedSpeechScriptMarkup(target);
    return {
      tags: markup === "bracket-tags" ? FISH_TAGS : undefined,
      pairedTags: markup === "paired-tags",
      emoji: markup === "emoji",
      direction: true,
    };
  }
  const endpoint = target?.endpoint ?? directEndpoint;
  if (endpoint?.api_style === "breeze-tts-2") return { tags: BREEZE_VOCAL_CUES, direction: true };
  if (supportsZonosMoodSteering(endpoint)) return { direction: true, zonosMood: true };
  if (!endpoint || source.kind === "server-voice") return {};
  const markup = endpoint.extra_config.script_markup ?? "plain";
  const isDesign = source.kind === "design";
  if (markup === "paired-tags")
    return {
      pairedTags: true,
      irodoriV5: isIrodoriTtsEndpoint(endpoint),
      direction: isDesign || Boolean(endpoint.extra_config.supports_instruct),
    };
  const tags =
    !isDesign && isChatterboxEndpoint(endpoint)
      ? markup !== "plain" && chatterbox?.turboEnabled
        ? CHATTERBOX_TURBO_TAGS
        : undefined
      : markup === "bracket-tags"
        ? FISH_TAGS
        : undefined;
  return {
    tags,
    emoji: markup === "emoji" || (!isDesign && isIrodoriTtsEndpoint(endpoint)),
    direction: isDesign || Boolean(endpoint.extra_config.supports_instruct),
  };
}

export function spokenExpressionPrompt(expression: SpokenExpression): string {
  const rules = [
    "Reply as if speaking in a voice call. Write short, conversational sentences without Markdown, code, or descriptions of actions.",
  ];
  if (expression.pairedTags) rules.push(expression.irodoriV5 ? IRODORI_TAG_GUIDANCE : PAIRED_TAG_GUIDANCE);
  if (expression.zonosMood) {
    rules.push(
      `When the line calls for a distinct mood, begin with one cue such as [delivery: excited]. Choose from ${ZONOS_MOODS.join(", ")}. Omit the cue for ordinary conversation.`,
    );
  }
  if (expression.tags?.size) {
    const examples = [...expression.tags].map((tag) => `[${tag}]`).join(", ");
    rules.push(`You may add these delivery cues sparingly just before the words they affect: ${examples}.`);
  }
  if (expression.emoji) {
    rules.push(
      "You may add a Unicode delivery cue just before the words it affects, such as 🤭 for a chuckle or 👂 for a whisper.",
    );
  }
  return rules.join(" ");
}

export function parseSpokenExpressionTags(text: string): string[] | undefined {
  const tags = text
    .toLowerCase()
    .split(",")
    .map((tag) => tag.trim());
  if (tags.every((tag) => KNOWN_TAGS.has(tag))) return tags;
}

export function isSpokenExpressionPrefix(text: string): boolean {
  const tags = text
    .toLowerCase()
    .split(",")
    .map((tag) => tag.trim());
  const prefix = tags.pop() ?? "";
  return (
    tags.every((tag) => KNOWN_TAGS.has(tag)) &&
    (prefix ? [...KNOWN_TAGS].some((known) => known.startsWith(prefix)) : tags.length > 0)
  );
}

export function spokenCaptionText(text: string, expression?: SpokenExpression): string {
  return (expression?.pairedTags ? stripPairedTagMarkup(text) : text).replace(SPOKEN_CUE, " ");
}

export function createSpokenNameLabelFilter(names: string[], pairedTags = false) {
  return createLineStartNameLabelFilter(names, pairedTags ? LEADING_PAIRED_TAG_CUE : LEADING_CUE);
}

export function spokenHistoryText(script: string, expression: SpokenExpression, heardWords?: string): string {
  if (expression.pairedTags) script = stripPairedTagMarkup(script);
  let remaining = heardWords === undefined ? Infinity : heardWords.replace(/\s/g, "").length;
  let history = "";
  for (const [token, bracketTag, emoji, spokenCharacter] of script.matchAll(SPOKEN_HISTORY_TOKEN)) {
    if (remaining === 0) break;
    if (spokenCharacter) remaining -= spokenCharacter.length;
    const keep = bracketTag ? expression.tags?.has(bracketTag.toLowerCase()) : !emoji || expression.emoji;
    history += keep ? token : " ";
  }
  return history.replace(/\s+/g, " ").trim();
}

export function formatSpokenScript(script: string, expression: SpokenExpression): string {
  if (expression.pairedTags) return script.replace(SPEECH_EMOJI, "").trim();
  const text = script.replace(BRACKET_TEXT, (_whole, tag: string) => {
    const tags = parseSpokenExpressionTags(tag);
    if (!tags) return tag;
    return (
      tags
        .filter((cue) => expression.tags?.has(cue))
        .map((cue) => `[${cue}]`)
        .join(" ") || " "
    );
  });
  return (expression.emoji ? text : text.replace(SPEECH_EMOJI, " ")).replace(/\s+/g, " ").trim();
}
