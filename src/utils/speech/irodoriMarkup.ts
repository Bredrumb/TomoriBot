export const IRODORI_TAG_GUIDANCE =
  "Use short English delivery cues such as [soft laugh] or [calm, measured]. Scope words with paired tags such as <whisper>ここだけの話だよ。</whisper>. Available spans are whisper, emphasis, soft, fast, slow, stress and forceful.";

export const IRODORI_SPAN = /<(\/?)(whisper|emphasis|soft|fast|slow|stress|forceful)>/g;

export function stripIrodoriMarkup(text: string): string {
  return text.replace(IRODORI_SPAN, "").replace(/\[[^[\]\r\n]*\]/g, "");
}
