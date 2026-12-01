import {
  findReasoningTagClose,
  findReasoningTagOpen,
  findTrailingReasoningTagPrefix,
} from "@/providers/utils/reasoningTags";
import { decodeAudioToVoicePcm, encodeVoicePcmToOpusFrames } from "./audio";

const FIRST_CLAUSE_MIN_CHARS = 12;

const CLAUSE_MIN_CHARS = 48;

const CLAUSE_MAX_CHARS = 400;

export interface SpokenReplyPlayback extends AsyncIterable<Buffer> {
  push(chunk: string): void;
  end(): void;
  readonly speechChars: number;
  readonly clauses: number;
  readonly truncated: boolean;
}

export function takeClause(text: string, first: boolean): { clause: string; rest: string } | null {
  const minChars = first ? FIRST_CLAUSE_MIN_CHARS : CLAUSE_MIN_CHARS;
  for (let index = Math.max(0, minChars - 1); index < text.length; index++) {
    const char = text[index];
    if (char === "\n" || ".!?…".includes(char) || (first && ",;:-—–«“".includes(char))) {
      return { clause: text.slice(0, index + 1), rest: text.slice(index + 1) };
    }
    if (index + 1 >= CLAUSE_MAX_CHARS) {
      const space = text.lastIndexOf(" ", index);
      const cut = space > minChars ? space + 1 : index + 1;
      return { clause: text.slice(0, cut), rest: text.slice(cut) };
    }
  }
  return null;
}

function createPublicSpeechFilter() {
  let pending = "";
  const hiddenTags: string[] = [];
  let fence: { marker: string; length: number } | null = null;

  return (chunk: string, final = false): string => {
    const input = pending + chunk;
    pending = "";
    let visible = "";
    let index = 0;
    while (index < input.length) {
      const char = input[index];
      if (hiddenTags.length === 0 && (char === "`" || char === "~")) {
        let end = index + 1;
        while (input[end] === char) end++;
        if (end === input.length && !final) break;
        const length = end - index;
        if (fence) {
          if (char === fence.marker && length >= fence.length) {
            fence = null;
            visible += " ";
          }
        } else if (length >= 3) {
          fence = { marker: char, length };
          visible += " ";
        } else {
          visible += input.slice(index, end);
        }
        index = end;
        continue;
      }
      if (!fence && char === "<") {
        const end = input.indexOf(">", index);
        const remainder = input.slice(index);
        if (end === -1) {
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
      if (!fence && hiddenTags.length === 0) visible += char;
      index++;
    }
    if (!final) pending = input.slice(index);
    return visible;
  };
}

export function prepareSpeechText(text: string): string {
  return createPublicSpeechFilter()(text, true)
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\|\|[\s\S]*?\|\|/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/<[@#!]\d+>/g, " ")
    .replace(/(^|\s):\w{2,}:(?=\s|$)/g, " ")
    .replace(/<a?:\w+:\d+>/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>[-+]?\s*\[[ xX]\]|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*\|?[-:| ]+\|\s*$/gm, " ")
    .replace(/[*_~]/g, "")
    .replace(/[|\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function createSpokenReplyPlayback(
  synthesizeClause: (clause: string) => Promise<Buffer[] | null>,
  maxSpeechChars: number,
): SpokenReplyPlayback {
  const clauseQueue: string[] = [];
  const frameQueue: Buffer[] = [];
  let pending = "";
  const filterPublicText = createPublicSpeechFilter();
  let inputClosed = false;
  let speechChars = 0;
  let clauseCount = 0;
  let truncated = false;
  let wakeProducer: () => void = () => {};
  let wakeConsumer: () => void = () => {};

  const notify = (): void => {
    const producerWake = wakeProducer;
    const consumerWake = wakeConsumer;
    wakeProducer = () => {};
    wakeConsumer = () => {};
    producerWake();
    consumerWake();
  };

  const queueClause = (raw: string): void => {
    const speech = prepareSpeechText(raw);
    if (!speech) return;
    const remaining = maxSpeechChars - speechChars;
    if (remaining <= 0) {
      truncated = true;
      return;
    }
    const capped = speech.slice(0, remaining);
    if (capped.length < speech.length) truncated = true;
    speechChars += capped.length;
    clauseQueue.push(capped);
    notify();
  };

  const producer: Promise<void> = (async () => {
    for (;;) {
      while (clauseQueue.length > 0) {
        const clause = clauseQueue.shift() as string;
        const frames = await synthesizeClause(clause).catch(() => null);
        if (frames && frames.length > 0) {
          clauseCount++;
          frameQueue.push(...frames);
          notify();
        }
      }
      if (inputClosed) return;
      await new Promise<void>((resolve) => {
        wakeProducer = resolve;
      });
    }
  })();

  return {
    push(chunk) {
      if (inputClosed) return;
      pending += filterPublicText(chunk);
      for (;;) {
        const cut = takeClause(pending, clauseCount + clauseQueue.length === 0);
        if (!cut) break;
        pending = cut.rest;
        queueClause(cut.clause);
      }
    },
    end() {
      if (inputClosed) return;
      inputClosed = true;
      const tail = pending + filterPublicText("", true);
      pending = "";
      if (tail) queueClause(tail);
      notify();
    },
    get speechChars() {
      return speechChars;
    },
    get clauses() {
      return clauseCount;
    },
    get truncated() {
      return truncated;
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (frameQueue.length > 0) yield frameQueue.shift() as Buffer;
        if (inputClosed) {
          await producer;
          if (frameQueue.length === 0) return;
          continue;
        }
        await new Promise<void>((resolve) => {
          wakeConsumer = resolve;
        });
      }
    },
  };
}

export function createClauseSynthesizer(synthesize: (text: string) => Promise<Buffer | null>) {
  return async (clause: string): Promise<Buffer[] | null> => {
    const audio = await synthesize(clause);
    if (!audio) return null;
    const pcm = await decodeAudioToVoicePcm(audio);
    return encodeVoicePcmToOpusFrames(pcm);
  };
}
