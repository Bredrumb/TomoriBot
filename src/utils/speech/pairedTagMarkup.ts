import type { SpeechScriptMarkup } from "@/utils/provider/customSpeechEndpointSettings";
import { stripTtsUnsupportedEmojiAttempts } from "@/utils/text/emojiHelper";

function tagGuidance(example: string): string {
  return `Use short English delivery cues such as [soft laugh] or [calm, measured]. Scope words with paired tags such as <whisper>${example}</whisper>. Available spans are whisper, emphasis, soft, fast, slow, stress and forceful.`;
}

export const PAIRED_TAG_GUIDANCE = tagGuidance("just between us");
export const IRODORI_TAG_GUIDANCE = tagGuidance("ここだけの話だよ。");

export const PAIRED_TAG = /<(\/?)(whisper|emphasis|soft|fast|slow|stress|forceful)>/g;

export function stripPairedTagMarkup(text: string): string {
  return text.replace(PAIRED_TAG, "").replace(/\[[^[\]\r\n]*\]/g, "");
}

export function prepareSpeechScript(script: string, markup: SpeechScriptMarkup) {
  const preserveUnicodeEmojis = markup === "emoji";
  const captionText = stripTtsUnsupportedEmojiAttempts(stripPairedTagMarkup(script), { preserveUnicodeEmojis });
  const processedScript =
    markup === "paired-tags" || markup === "bracket-tags"
      ? stripTtsUnsupportedEmojiAttempts(markup === "paired-tags" ? script : script.replace(PAIRED_TAG, ""), {
          preserveUnicodeEmojis,
        })
      : captionText;
  return { processedScript, captionText };
}
