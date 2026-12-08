import {
  findReasoningTagClose,
  findReasoningTagOpen,
  findTrailingReasoningTagPrefix,
} from "@/providers/utils/reasoningTags";
import { log } from "@/utils/misc/logger";
import { isSpokenExpressionPrefix, isSpokenExpressionTag, spokenCaptionText } from "@/utils/speech/spokenExpression";
import { HOSTED_SPEECH_LIMITS } from "@/utils/speech/hostedSpeech";
import { decodeAudioToVoicePcm, encodeVoicePcmToOpusFrames } from "@/utils/voice/audio";

const CLAUSE_MIN_CHARS = 48;
const CLAUSE_MAX_CHARS = 400;
const SENTENCE_END = ".!?…";
const CJK_SENTENCE_END = "。！？";
const TRAILING_PUNCTUATION = `${SENTENCE_END}${CJK_SENTENCE_END}」』”’`;
const MAX_QUEUED_FRAMES = 50;

type EmitFrame = (frame: Buffer, signal: AbortSignal) => Promise<void>;

export interface SpokenReplyPlayback extends AsyncIterable<Buffer> {
  push(chunk: string, final?: boolean): string;
  end(): void;
  readonly speechChars: number;
  readonly spokenText: string;
  readonly clauses: number;
  readonly truncated: boolean;
  readonly firstPacketAt: number | undefined;
}

export function takeClause(text: string, first: boolean): { clause: string; rest: string } | null {
  const firstWord = text.search(/[\p{L}\p{N}]/u);
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "[") {
      const tagEnd = text.indexOf("]", index + 1);
      if (tagEnd > index && isSpokenExpressionTag(text.slice(index + 1, tagEnd))) {
        if (tagEnd >= CLAUSE_MAX_CHARS && index > 0) return { clause: text.slice(0, index), rest: text.slice(index) };
        index = tagEnd;
        continue;
      }
    }
    const firstPhraseEnd = first && (",;:—–".includes(char) || (char === "-" && /\s/.test(text[index - 1] ?? "")));
    const sentenceEnd =
      CJK_SENTENCE_END.includes(char) ||
      ((first || index + 1 >= CLAUSE_MIN_CHARS) && (char === "\n" || SENTENCE_END.includes(char)));
    if (firstWord >= 0 && index > firstWord && (sentenceEnd || firstPhraseEnd)) {
      const next = text[index + 1];
      const continuesNumber = ".,:".includes(char) && /\d/.test(text[index - 1]) && (!next || /\d/.test(next));
      const listNumber = char === "." && /^\s*\d+$/.test(text.slice(0, index));
      if (!continuesNumber && !listNumber) {
        let end = index + 1;
        while (end < Math.min(text.length, CLAUSE_MAX_CHARS) && TRAILING_PUNCTUATION.includes(text[end])) end++;
        return { clause: text.slice(0, end), rest: text.slice(end) };
      }
    }
    if (index + 1 >= CLAUSE_MAX_CHARS) {
      const space = text.lastIndexOf(" ", index);
      const cut = space > CLAUSE_MIN_CHARS ? space + 1 : index + 1;
      return { clause: text.slice(0, cut), rest: text.slice(cut) };
    }
  }
  return null;
}

function createPublicSpeechFilter() {
  let pending = "";
  const hiddenTags: string[] = [];
  let markdown: { marker: string; length: number } | null = null;

  return (chunk: string, final = false): string => {
    const input = pending + chunk;
    pending = "";
    let visible = "";
    let index = 0;
    while (index < input.length) {
      const char = input[index];
      if (hiddenTags.length === 0 && "`~|".includes(char)) {
        let end = index + 1;
        while (input[end] === char && (char !== "|" || end === index + 1)) end++;
        const length = end - index;
        if (end === input.length && !final && (char !== "|" || length === 1)) break;
        if (markdown) {
          const closes = markdown.length >= 3 ? length >= markdown.length : length === markdown.length;
          if (char === markdown.marker && closes) {
            markdown = null;
            visible += " ";
          }
        } else if (char === "`" || (char === "~" && length >= 3) || (char === "|" && length === 2)) {
          markdown = { marker: char, length };
          visible += " ";
        } else {
          visible += input.slice(index, end);
        }
        index = end;
        continue;
      }
      if (!markdown && char === "<") {
        const end = input.indexOf(">", index);
        if (end === -1) {
          const remainder = input.slice(index);
          const detailsPrefix =
            ["<details", "</details"].some((tag) => tag.startsWith(remainder.toLowerCase())) ||
            /^<\/?details\s[^>]*$/i.test(remainder);
          if (detailsPrefix || findTrailingReasoningTagPrefix(remainder)?.index === 0) break;
        } else {
          const tag = input.slice(index, end + 1);
          const think = findReasoningTagOpen(tag) ?? findReasoningTagClose(tag);
          const details = /^<\/?details(?:\s[^>]*)?>$/i.test(tag);
          if ((think?.index === 0 && think.length === tag.length) || details) {
            const name = details ? "details" : "think";
            if (tag.startsWith("</")) {
              if (hiddenTags.at(-1) === name) hiddenTags.pop();
            } else {
              hiddenTags.push(name);
            }
            if (hiddenTags.length === 0) visible += " ";
            index = end + 1;
            continue;
          }
        }
      }
      if (!markdown && hiddenTags.length === 0) visible += char;
      index++;
    }
    if (!final) pending = input.slice(index);
    return visible;
  };
}

function createSpeechMarkupFilter(onDirection: (direction: string) => void) {
  let pending = "";
  let previousChar = " ";

  return (chunk: string, final = false): string => {
    const text = pending + chunk;
    const emojiTail = final ? "" : (text.match(/[\p{Emoji}\p{Emoji_Component}\uD800-\uDBFF]+$/u)?.[0] ?? "");
    const input = text.slice(0, text.length - emojiTail.length);
    let visible = "";
    let index = 0;
    while (index < input.length) {
      const char = input[index];
      if (char === "[") {
        const remainder = input.slice(index);
        const link = /^\[([^[\]\n]*)\]\(/.exec(remainder);
        if (link) {
          let end = index + link[0].length;
          let parentheses = 1;
          for (; end < input.length && parentheses > 0; end++) {
            if (input[end] === "(") parentheses++;
            if (input[end] === ")") parentheses--;
          }
          if (parentheses > 0 && !final) break;
          visible += createSpeechMarkupFilter(() => {})(link[1], true);
          index = end;
          continue;
        }
        const bracket = /^\[([^[\]\r\n]*)\]/.exec(remainder);
        if (!final && (!bracket || bracket[0] === remainder) && /^\[[^[\]\n]*\]?$/.test(remainder)) break;
        if (bracket) {
          const direction = /^delivery\s*:\s*(.*)$/i.exec(bracket[1]);
          if (direction) {
            if (!visible.trim()) onDirection(direction[1].trim().slice(0, HOSTED_SPEECH_LIMITS.directionCharacters));
            visible += " ";
          } else {
            visible += bracket[0];
          }
          index += bracket[0].length;
          continue;
        }
        if (final && /^\[[^[\]\r\n]*$/.test(remainder)) {
          const unfinished = remainder.slice(1).trim().toLowerCase();
          if (
            unfinished.startsWith("delivery:") ||
            "delivery:".startsWith(unfinished) ||
            isSpokenExpressionPrefix(unfinished)
          )
            break;
        }
      }
      if (char === "<") {
        const remainder = input.slice(index);
        const tag = /^<(?:\/?[a-z]|[@#:/])[^<>\n]*(>|$)/i.exec(remainder);
        if (tag) {
          if (!tag[1]) break;
          visible += " ";
          index += tag[0].length;
          continue;
        }
      }
      if (char === "h" || char === "H") {
        const remainder = input.slice(index);
        const url = /^https?:\/\/[^\s。！？<>]*/i.exec(remainder)?.[0];
        if (url) {
          if (url.length === remainder.length && !final) break;
          visible += " ";
          index += url.length;
          continue;
        }
        if (
          !final &&
          remainder.length < 8 &&
          ["http://", "https://"].some((prefix) => prefix.startsWith(remainder.toLowerCase()))
        )
          break;
      }
      if (char === ":" && /\s/.test(index === 0 ? previousChar : input[index - 1])) {
        const remainder = input.slice(index);
        const emoji = /^:\w{2,}:(?=\s|$)/.exec(remainder)?.[0];
        if (!final && (emoji === remainder || /^:\w*$/.test(remainder))) break;
        if (emoji) {
          visible += " ";
          index += emoji.length;
          continue;
        }
      }
      visible += char;
      index++;
    }
    if (index > 0) previousChar = input[index - 1];
    pending = final ? "" : input.slice(index) + emojiTail;
    return visible;
  };
}

function prepareSpeechText(text: string): string {
  return text
    .replace(/^\s{0,3}(#{1,6}|>[-+]?\s*\[[ xX]\]|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*\|?[-:| ]+\|\s*$/gm, " ")
    .replace(/[*_~]/g, "")
    .replace(/[|\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function createSpokenReplyPlayback(
  synthesizeClause: (
    clause: string,
    emitFrame: EmitFrame,
    signal: AbortSignal,
    direction?: string,
  ) => Promise<Buffer[] | null | undefined>,
  maxSpeechChars: number,
  abortSignal?: AbortSignal,
): SpokenReplyPlayback {
  const stop = new AbortController();
  const signal = abortSignal ? AbortSignal.any([abortSignal, stop.signal]) : stop.signal;
  const clauseQueue: { text: string; direction?: string }[] = [];
  const frameQueue: Buffer[] = [];
  const spokenClauses: string[] = [];
  let pending = "";
  const filterPublicText = createPublicSpeechFilter();
  let deliveryDirection: string | undefined;
  const filterMarkup = createSpeechMarkupFilter((direction) => {
    if (!speechChars && !deliveryDirection && !pending.trim()) deliveryDirection = direction;
  });
  let inputClosed = false;
  let synthesisDone = false;
  let speechChars = 0;
  let clauseCount = 0;
  let firstPacketAt: number | undefined;
  let truncated = false;
  let wakeProducer: () => void = () => {};
  let wakeConsumer: () => void = () => {};
  let wakeCapacity: () => void = () => {};

  const notify = (): void => {
    const producerWake = wakeProducer;
    const consumerWake = wakeConsumer;
    const capacityWake = wakeCapacity;
    wakeProducer = () => {};
    wakeConsumer = () => {};
    wakeCapacity = () => {};
    producerWake();
    consumerWake();
    capacityWake();
  };
  signal.addEventListener("abort", notify, { once: true });

  const queueClause = (raw: string): void => {
    const speech = prepareSpeechText(raw);
    if (!/[\p{L}\p{N}]/u.test(spokenCaptionText(speech))) return;
    const remaining = maxSpeechChars - speechChars;
    if (remaining <= 0) {
      truncated = true;
      return;
    }
    const capped =
      speech.length <= remaining
        ? speech
        : speech
            .slice(0, remaining)
            .replace(/[\uD800-\uDBFF]$/u, "")
            .replace(/\[[^[\]]*$/, "")
            .trimEnd();
    if (!capped) return;
    if (capped.length < speech.length) truncated = true;
    speechChars += capped.length;
    clauseQueue.push({ text: capped, direction: deliveryDirection });
    notify();
  };

  void (async () => {
    try {
      while (!signal.aborted) {
        const clause = clauseQueue.shift();
        if (!clause) {
          if (inputClosed) return;
          await new Promise<void>((resolve) => {
            wakeProducer = resolve;
          });
          continue;
        }
        let started = false;
        const emit: EmitFrame = async (frame, emitSignal) => {
          emitSignal.addEventListener("abort", notify, { once: true });
          try {
            while (frameQueue.length >= MAX_QUEUED_FRAMES && !emitSignal.aborted) {
              await new Promise<void>((resolve) => {
                wakeCapacity = resolve;
              });
            }
            emitSignal.throwIfAborted();
            if (!started) clauseCount++;
            started = true;
            firstPacketAt ??= performance.now();
            frameQueue.push(frame);
            notify();
          } finally {
            emitSignal.removeEventListener("abort", notify);
          }
        };
        try {
          const frames = await synthesizeClause(clause.text, emit, signal, clause.direction);
          for (const frame of frames ?? []) await emit(frame, signal);
          if (started && frames !== null && !signal.aborted) {
            spokenClauses.push(spokenCaptionText(clause.text).replace(/\s+/g, " ").trim());
          }
        } catch (error) {
          if (!signal.aborted) log.warn("[VoicePlayback] Could not play synthesized audio", error);
        }
      }
    } finally {
      synthesisDone = true;
      notify();
    }
  })();

  const push = (chunk: string, final = false): string => {
    if (inputClosed || signal.aborted) return "";
    const visible = filterMarkup(filterPublicText(chunk, final), final);
    pending += visible;
    for (;;) {
      const cut = takeClause(pending, speechChars === 0);
      if (!cut) break;
      pending = cut.rest;
      queueClause(cut.clause);
    }
    if (final && pending) {
      queueClause(pending);
      pending = "";
    }
    return spokenCaptionText(visible);
  };
  return {
    push,
    end() {
      if (inputClosed) return;
      push("", true);
      inputClosed = true;
      notify();
    },
    get speechChars() {
      return speechChars;
    },
    get spokenText() {
      return spokenClauses.join(" ");
    },
    get clauses() {
      return clauseCount;
    },
    get truncated() {
      return truncated;
    },
    get firstPacketAt() {
      return firstPacketAt;
    },
    async *[Symbol.asyncIterator]() {
      try {
        while (!signal.aborted) {
          const frame = frameQueue.shift();
          if (frame) {
            notify();
            yield frame;
          } else if (synthesisDone) {
            return;
          } else {
            await new Promise<void>((resolve) => {
              wakeConsumer = resolve;
            });
          }
        }
      } finally {
        stop.abort();
        signal.removeEventListener("abort", notify);
      }
    },
  };
}

export function createClauseSynthesizer(synthesize: (text: string, signal?: AbortSignal) => Promise<Buffer | null>) {
  return async (clause: string, signal?: AbortSignal): Promise<Buffer[] | null> => {
    const audio = await synthesize(clause, signal);
    if (!audio) return null;
    const pcm = await decodeAudioToVoicePcm(audio, signal).catch((error: unknown) => {
      log.warn("[VoicePlayback] Could not decode synthesized audio", error);
      return null;
    });
    if (!pcm) return null;
    return encodeVoicePcmToOpusFrames(pcm);
  };
}
