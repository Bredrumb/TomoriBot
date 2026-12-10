import type { AudioBufferTranscriptionResult } from "@/utils/audio/audioAttachmentTranscription";

export type TurnHoldClass = "complete" | "neutral" | "incomplete" | "wait";
export type TurnModelDecision = "complete" | "incomplete";

const TURN_MODEL_COMPLETE_CUTOFF = 0.5;
const TURN_HOLD_MS = { complete: 0, neutral: 700, incomplete: 2_500, wait: 10_000 };
const JAPANESE_NEUTRAL_HOLD_MS = 600;
const JAPANESE_SCRIPT = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const QUESTION_END = /[?？][”’"'」』）)\]]*$/u;
const FINAL_PUNCTUATION = /[.。!！]+[”’"'」』）)\]]*$/u;
const ENGLISH_WAIT = /\b(?:hold on|hang on|let me think|give me a sec(?:ond)?)$/u;
const ENGLISH_INCOMPLETE =
  /\b(?:and|but|or|because|if|when|while|although|which|the|a|an|my|your|our|their|to|of|with|for|i mean|you know|kind of)$/u;
const ENGLISH_HESITATION = /\b(?:u+m+|u+h+m*|e+r+m*|h+m{2,}|m{2,})$/u;
const ENGLISH_STRETCHED_ACK = /^(?:ye+a+h+|ye+s+|m+h+m+)$/u;
const ENGLISH_SHORT_ANSWER = /^(?:yes|no|yeah|yep|nope|sure|okay|thanks|got it)$/u;
const JAPANESE_WAIT = /(?:ちょっと待って|待って|ちょっと考えさせて)$/u;
const JAPANESE_COMPLETE =
  /(?:か|かな|っけ|です|ます|でした|ました|ません|ませんでした|だよ|だね|よね|ですね|ますね|ですよ|じゃん|でしょ|でしょう|んだ|んです)$/u;
const JAPANESE_NEUTRAL = /(?:けど|けれど|けれども|から|し|ので|のに|まあ|って)$/u;
const JAPANESE_WORDS = new Intl.Segmenter("ja", { granularity: "word" });
const JAPANESE_HESITATION =
  /(?:え[ー〜～]*っ?と[ー〜～]*|え[ー〜～]+|あの[ー〜～ぉ]*|う[ー〜～]+ん+[ー〜～]*|ん[ー〜～]+)[ねさ]?$/u;
const JAPANESE_INCOMPLETE = /(?:その|なんか|というか|っていうか|[はがをにへでとも])[ねさ]?$/u;
const JAPANESE_REPEATED_ACK = /^(?:うん|はい|そう)+$/u;
const JAPANESE_SHORT_ANSWER = /^(?:はい|いいえ|うん|ううん|そう|ちがう)$/u;
const ENGLISH_BACKCHANNELS = new Set([
  "yeah",
  "yep",
  "yes",
  "yup",
  "uh huh",
  "mhm",
  "mm hmm",
  "mm",
  "hmm",
  "okay",
  "ok",
  "right",
  "sure",
  "i see",
  "got it",
  "gotcha",
  "oh",
  "ah",
  "wow",
  "nice",
  "cool",
  "true",
  "exactly",
  "totally",
  "makes sense",
  "haha",
]);
const JAPANESE_BACKCHANNELS = new Set([
  "うん",
  "はい",
  "ええ",
  "ああ",
  "あー",
  "おー",
  "へえ",
  "へー",
  "ほう",
  "ふーん",
  "そう",
  "そっか",
  "そうだね",
  "そうですね",
  "そうなんだ",
  "そうなんですね",
  "なるほど",
  "たしかに",
  "ほんと",
  "まじ",
  "いいね",
  "すごい",
  "わかる",
  "わかります",
]);
const ENGLISH_STOPS = new Set([
  "no",
  "nope",
  "nah",
  "uh uh",
  "wait",
  "stop",
  "hold on",
  "hang on",
  "actually",
  "excuse me",
]);
const JAPANESE_STOPS = new Set([
  "ううん",
  "いや",
  "いやいや",
  "違う",
  "ちがう",
  "待って",
  "まって",
  "ちょっと待って",
  "ストップ",
  "やめて",
  "あのさ",
]);
const SOUND_TAG = /\(([^()\r\n]+)\)|（([^（）\r\n]+)）|\[([^[\]\r\n]+)\]|［([^［］\r\n]+)］/gu;
const LAUGHTER = /^(?:あはは|ははは|ふふ|えへへ|haha)$/u;
// Longer segments can contain genuine farewells, so the filter applies only to short clips.
const SHORT_HALLUCINATION_MAX_MS = 1_000;
const SHORT_HALLUCINATIONS = new Set(["ご視聴ありがとうございました"]);

type SegmentTranscript = Pick<AudioBufferTranscriptionResult, "transcriptText" | "detectedLanguage" | "words">;

type Sound = "laugh" | "sigh";
export type TranscriptPart = string | { sound: Sound };

export function voiceTurnScript(transcript: string): "en" | "ja" {
  return JAPANESE_SCRIPT.test(transcript) ? "ja" : "en";
}

export function classifyTurnModel(probability: number): TurnModelDecision {
  return probability > TURN_MODEL_COMPLETE_CUTOFF ? "complete" : "incomplete";
}

export function classifyVoiceOverlap(
  transcript: string,
  completedClause: string | undefined,
): "backchannel" | "stop" | "answer" | "content" {
  const japanese = voiceTurnScript(transcript) === "ja";
  const text = japanese
    ? transcript.replace(/[〜～]/gu, "ー").replace(/[\p{P}\s]/gu, "")
    : transcript.toLowerCase().replace(/\p{P}/gu, " ").replace(/\s+/gu, " ").trim();
  if ((japanese ? JAPANESE_STOPS : ENGLISH_STOPS).has(text)) return "stop";
  if (QUESTION_END.test(completedClause ?? "")) return "answer";
  const backchannel = japanese
    ? JAPANESE_BACKCHANNELS.has(text) || JAPANESE_REPEATED_ACK.test(text) || JAPANESE_HESITATION.exec(text)?.index === 0
    : ENGLISH_BACKCHANNELS.has(text) ||
      text
        .replace(/\buh huh\b/gu, "mhm")
        .split(" ")
        .every(
          (word) =>
            ENGLISH_BACKCHANNELS.has(word) ||
            ENGLISH_STRETCHED_ACK.test(word) ||
            ENGLISH_HESITATION.exec(word)?.index === 0,
        );
  return backchannel ? "backchannel" : "content";
}

function soundPart(text: string): { sound: Sound } | undefined {
  const name = text
    .replace(/^[[(（［]|[\])）］]$/gu, "")
    .trim()
    .toLowerCase();
  if (/^(?:laughter|laughs|chuckle|笑い)$/u.test(name)) return { sound: "laugh" };
  if (/^(?:sigh|ため息)$/u.test(name)) return { sound: "sigh" };
}

export function readSegmentTranscript(
  transcript: SegmentTranscript,
  durationMs: number,
): { text: string; parts: TranscriptPart[] } {
  const parts: TranscriptPart[] = [];
  const addSound = (text: string) => {
    const part = soundPart(text);
    if (part) parts.push(part);
  };
  if (transcript.words?.length) {
    for (const word of transcript.words) {
      if (word.type === "audio_event") addSound(word.text);
      else parts.push(word.text);
    }
  } else {
    const text = transcript.transcriptText ?? "";
    let start = 0;
    for (const tag of text.matchAll(SOUND_TAG)) {
      parts.push(text.slice(start, tag.index));
      addSound(tag[0]);
      start = tag.index + tag[0].length;
    }
    parts.push(text.slice(start));
  }
  const text = parts
    .map((part) => (typeof part === "string" ? part : ""))
    .join("")
    .replace(/\s+/gu, " ")
    .trim();
  const unpunctuated = text.toLowerCase().replace(FINAL_PUNCTUATION, "");
  const sounds = parts.filter((part) => typeof part !== "string");
  if (LAUGHTER.test(unpunctuated) && !transcript.words?.length) {
    return { text: "", parts: [...sounds, { sound: "laugh" } as const] };
  }
  if (
    !/[^\p{P}\s]/u.test(text) ||
    (durationMs <= SHORT_HALLUCINATION_MAX_MS && SHORT_HALLUCINATIONS.has(unpunctuated))
  ) {
    return { text: "", parts: sounds };
  }
  return { text, parts };
}

export function renderTranscriptParts(parts: readonly TranscriptPart[], tags: ReadonlySet<string> | undefined): string {
  return parts
    .map((part) => {
      if (typeof part === "string") return part;
      const plural = `${part.sound}s`;
      return ` [${tags?.has(plural) ? plural : part.sound}] `;
    })
    .join("")
    .replace(/\s+/gu, " ")
    .trim();
}

function endsWithVoicedTeForm(text: string): boolean {
  const ending = text.replace(/[ねさ]$/u, "");
  if (!/[んい]で$/u.test(ending)) return false;
  const words = JAPANESE_WORDS.segment(ending);
  return (
    ending.endsWith("ないで") ||
    words.containing(ending.length - 1)?.segment === "んで" ||
    words.containing(ending.length - 2)?.segment === "い"
  );
}

export function classifyTurnCompletion(
  transcript: string,
  lastSegment: string,
  detectedLanguage?: string | null,
  lastHeardReply?: string | null,
  modelProbability?: number,
): { holdClass: TurnHoldClass; holdMs: number; modelDecision?: TurnModelDecision } {
  const language = detectedLanguage?.toLowerCase().split(/[-_]/u)[0];
  const japanese =
    language === "ja" ||
    language === "jpn" ||
    language === "japanese" ||
    (language !== "en" && language !== "eng" && language !== "english" && voiceTurnScript(lastSegment) === "ja");
  const text = transcript.trim().toLowerCase();
  const ending = text.replace(FINAL_PUNCTUATION, "");
  const waitEnding = ending.replace(/[,、…]+$/u, "");
  let holdClass: TurnHoldClass = "neutral";
  if (QUESTION_END.test(text) || (japanese && /！[」』）]*$/u.test(text))) {
    holdClass = "complete";
  } else if ((japanese ? JAPANESE_WAIT : ENGLISH_WAIT).test(waitEnding)) {
    holdClass = "wait";
  } else if (
    lastHeardReply &&
    QUESTION_END.test(lastHeardReply.trim()) &&
    (japanese ? JAPANESE_SHORT_ANSWER : ENGLISH_SHORT_ANSWER).test(ending)
  ) {
    holdClass = "complete";
  } else if (japanese) {
    if (
      ending.endsWith("、") ||
      JAPANESE_HESITATION.test(waitEnding) ||
      (JAPANESE_INCOMPLETE.test(ending) && !JAPANESE_NEUTRAL.test(ending) && !endsWithVoicedTeForm(ending))
    ) {
      holdClass = "incomplete";
    } else if (JAPANESE_COMPLETE.test(ending)) {
      holdClass = "complete";
    }
  } else if (
    /(?:,|…|\.{3,})$/u.test(text) ||
    ENGLISH_INCOMPLETE.test(ending) ||
    ENGLISH_HESITATION.test(waitEnding) ||
    lastSegment.trim().toLowerCase().replace(FINAL_PUNCTUATION, "") === "well"
  ) {
    holdClass = "incomplete";
  }
  let modelDecision: TurnModelDecision | undefined;
  if (modelProbability !== undefined && holdClass !== "wait") {
    const scored = classifyTurnModel(modelProbability);
    if (holdClass === "neutral") {
      holdClass = modelDecision = scored;
    } else if (holdClass !== scored) {
      holdClass = "neutral";
    }
  }
  return {
    holdClass,
    holdMs: japanese && holdClass === "neutral" ? JAPANESE_NEUTRAL_HOLD_MS : TURN_HOLD_MS[holdClass],
    modelDecision,
  };
}
