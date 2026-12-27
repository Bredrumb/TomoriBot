import {
  findReasoningTagClose,
  findReasoningTagOpen,
  findTrailingReasoningTagPrefix,
} from "@/providers/utils/reasoningTags";
import { PAIRED_TAG } from "@/utils/speech/pairedTagMarkup";
import { log } from "@/utils/misc/logger";
import {
  createSpokenNameLabelFilter,
  isSpokenExpressionPrefix,
  parseSpokenExpressionTags,
  spokenCaptionText,
  spokenHistoryText,
  type SpokenExpression,
} from "@/utils/speech/spokenExpression";
import { HOSTED_SPEECH_LIMITS } from "@/utils/speech/hostedSpeech";
import {
  decodeAudioToVoicePcm,
  encodeVoicePcmToOpusFrames,
  voicePcmAudibleRange,
  type VoicePcmAudibleRange,
} from "@/utils/voice/audio";
import { OPUS_SILENCE_FRAME } from "@/utils/voice/turnEndpointer";

const CLAUSE_MIN_CHARS = 48;
const CLAUSE_MAX_CHARS = 400;
const SENTENCE_END = ".!?…";
const CJK_SENTENCE_END = "。！？";
const TRAILING_PUNCTUATION = `${SENTENCE_END}${CJK_SENTENCE_END}」』”’`;
const MAX_QUEUED_FRAMES = 50;
const MID_WORD_RESUME_MS = 400;
const CLAUSE_SKIP_FRACTION = 0.7;
const OPUS_FRAMES_PER_SECOND = 50;
const ENGLISH_CHARACTERS_PER_SECOND = 9;
const JAPANESE_CHARACTERS_PER_SECOND = 5;
const JAPANESE_CHARACTER = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const WORDS = new Intl.Segmenter("en", { granularity: "word" });

type EmitFrame = (frame: Buffer, signal: AbortSignal, audible: boolean) => Promise<void>;

interface BufferedClauseAudio {
  frames: Buffer[];
  audible: VoicePcmAudibleRange | undefined;
}

interface PlaybackClause {
  script: string;
  caption: string;
  frames: Buffer[];
  emitted: number;
  played: number;
  total?: number;
  audible?: VoicePcmAudibleRange;
  skipped: boolean;
}

export interface SpokenReplyPlayback extends AsyncIterable<Buffer> {
  push(chunk: string, final?: boolean): string;
  end(): void;
  queueLeadIn(frames: readonly Buffer[], onStart: () => void): boolean;
  deferFirstPacket(packet: Buffer): boolean;
  readPacket(read: () => Buffer | null): Buffer | null;
  packetDispatched(sent: boolean): void;
  resume(pauseMs: number): void;
  readonly speechChars: number;
  readonly spokenText: string;
  readonly heardText: string;
  readonly completedCurrentClause: string | undefined;
  readonly clauses: number;
  readonly truncated: boolean;
  readonly fullyPlayed: boolean;
  readonly firstPacketAt: number | undefined;
  readonly firstReplyPacketAt: number | undefined;
}

function heardClause(
  { script, caption, played, total, emitted, audible }: PlaybackClause,
  expression: SpokenExpression,
): string {
  if (!played || !caption) return "";
  if (played === total) return spokenHistoryText(script, expression);
  if (!audible) return "";
  const heard = heardCaptionPrefix(caption, played, audible, total === undefined ? emitted : undefined);
  return spokenHistoryText(script, expression, heard === caption ? undefined : heard);
}

export function heardCaptionPrefix(
  caption: string,
  played: number,
  audible: VoicePcmAudibleRange,
  streamingFrames?: number,
): string {
  if (played <= audible.start) return "";
  if (streamingFrames === undefined && played >= audible.end) return caption;
  const characters = Array.from(GRAPHEMES.segment(caption), ({ segment }) => segment);
  const japanese = JAPANESE_CHARACTER.test(caption);
  const charactersPerSecond = japanese ? JAPANESE_CHARACTERS_PER_SECOND : ENGLISH_CHARACTERS_PER_SECOND;
  // Streams without a final frame count use an estimated duration until providers expose audio timing.
  const denominator =
    streamingFrames !== undefined
      ? Math.max(
          streamingFrames - audible.start + 1,
          (characters.length / charactersPerSecond) * OPUS_FRAMES_PER_SECOND,
        )
      : audible.end - audible.start;
  const end = characters
    .slice(0, Math.floor((characters.length * (played - audible.start)) / denominator))
    .join("").length;
  let boundary = 0;
  for (const word of WORDS.segment(caption)) {
    if (word.index >= end) break;
    if (JAPANESE_CHARACTER.test(word.segment)) boundary = Math.min(end, word.index + word.segment.length);
    else if (word.index + word.segment.length <= end) boundary = word.index + word.segment.length;
    else break;
  }
  return caption.slice(0, boundary).trimEnd();
}

export function takeClause(text: string, first: boolean, pairedTags = false): { clause: string; rest: string } | null {
  const firstWord = text.search(/[\p{L}\p{N}]/u);
  let lastSpace = -1;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (pairedTags && char === "<") {
      const end = text.indexOf(">", index + 1);
      if (end >= 0) {
        index = end;
        continue;
      }
    }
    if (char === "[") {
      const tagEnd = text.indexOf("]", index + 1);
      if (tagEnd > index && (pairedTags || parseSpokenExpressionTags(text.slice(index + 1, tagEnd)))) {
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
    if (char === " ") lastSpace = index;
    if (index + 1 >= CLAUSE_MAX_CHARS) {
      const cut = lastSpace > CLAUSE_MIN_CHARS ? lastSpace + 1 : index + 1;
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

const CITATION_LABEL = /^(?:\^[^\s\]]+|\d+(?:\s*[,;–-]\s*\d+)*)$/u;
const URL_PREFIXES = ["http://", "https://", "www."];

function createSpeechMarkupFilter(onDirection: (direction: string) => void, pairedTags = false, onListen?: () => void) {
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
      if (char === "【" || char === "\uE200") {
        const end = input.indexOf(char === "【" ? "】" : "\uE201", index + 1);
        if (end === -1) break;
        visible += " ";
        index = end + 1;
        continue;
      }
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
          visible += CITATION_LABEL.test(link[1]) ? " " : createSpeechMarkupFilter(() => {})(link[1], true);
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
          } else if (CITATION_LABEL.test(bracket[1])) {
            visible += " ";
          } else {
            const tags = parseSpokenExpressionTags(bracket[1]);
            const suffix = remainder.slice(bracket[0].length);
            if (!pairedTags && !tags && suffix.startsWith("[")) {
              const reference = /^\[[^[\]\r\n]*\]/.exec(suffix);
              if (reference) {
                visible += createSpeechMarkupFilter(() => {})(bracket[1], true);
                index += bracket[0].length + reference[0].length;
                continue;
              }
              if (!final && /^\[[^[\]\r\n]*$/.test(suffix)) break;
            }
            visible += !pairedTags && tags && tags.length > 1 ? tags.map((tag) => `[${tag}]`).join(" ") : bracket[0];
          }
          index += bracket[0].length;
          continue;
        }
        if (final && /^\[[^[\]\r\n]*$/.test(remainder)) {
          const unfinished = remainder.slice(1).trim().toLowerCase();
          if (
            pairedTags ||
            unfinished.startsWith("delivery:") ||
            "delivery:".startsWith(unfinished) ||
            isSpokenExpressionPrefix(unfinished)
          )
            break;
        }
      }
      if (char === "<") {
        const remainder = input.slice(index);
        if (!final && (remainder === "<" || remainder === "</")) break;
        const tag = /^<(?:\/?[a-z]|[@#:/])[^<>\n]*(>|$)/i.exec(remainder);
        if (tag) {
          if (!tag[1]) break;
          if (onListen && tag[0].toLowerCase() === "<listen>") onListen();
          visible += pairedTags && tag[0].search(PAIRED_TAG) === 0 ? tag[0] : " ";
          index += tag[0].length;
          continue;
        }
      }
      if (/[hw]/i.test(char)) {
        const remainder = input.slice(index);
        const url = /^(?:https?:\/\/|www\.)[^\s。！？<>]*/i.exec(remainder)?.[0];
        if (url) {
          if (url.length === remainder.length && !final) break;
          visible += " ";
          index += url.length;
          continue;
        }
        if (!final && remainder.length < 8 && URL_PREFIXES.some((prefix) => prefix.startsWith(remainder.toLowerCase())))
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

function createSpokenTextFilter(
  speakerNames: string[],
  onDirection: (direction: string) => void,
  pairedTags = false,
  onListen?: () => void,
) {
  const filterPublicText = createPublicSpeechFilter();
  const filterMarkup = createSpeechMarkupFilter(onDirection, pairedTags, onListen);
  const filterSpeakerName = createSpokenNameLabelFilter(speakerNames, pairedTags);
  return (chunk: string, final: boolean) =>
    filterSpeakerName(filterMarkup(filterPublicText(chunk, final), final), final);
}

export function prepareSpokenLine(text: string, speakerNames: string[]): string {
  return prepareSpeechText(spokenCaptionText(createSpokenTextFilter(speakerNames, () => {})(text, true)));
}

export function createSpokenReplyPlayback(
  synthesizeClause: (
    clause: string,
    emitFrame: EmitFrame,
    signal: AbortSignal,
    direction?: string,
  ) => Promise<BufferedClauseAudio | null | undefined>,
  maxSpeechChars: number,
  abortSignal?: AbortSignal,
  speakerNames: string[] = [],
  expression: SpokenExpression = {},
  onListen?: () => void,
): SpokenReplyPlayback {
  const stop = new AbortController();
  const signal = abortSignal ? AbortSignal.any([abortSignal, stop.signal]) : stop.signal;
  const clauseQueue: { text: string; direction?: string }[] = [];
  const frameQueue: Buffer[] = [];
  const deferredReplyFrames: Buffer[] = [];
  let waitClip: (PlaybackClause & { onStart: () => void }) | undefined;
  let waitPending = false;
  const spokenClauses: PlaybackClause[] = [];
  const tags = new WeakMap<Buffer, { clause: PlaybackClause; index: number }>();
  let prepared: { clause: PlaybackClause; index: number } | undefined;
  let current: PlaybackClause | undefined;
  let synthesizing: PlaybackClause | undefined;
  let pendingResume: PlaybackClause | undefined;
  let replay: { clause: PlaybackClause; next: number } | undefined;
  let pending = "";
  let deliveryDirection: string | undefined;
  let sawListen = false;
  const filterSpokenText = createSpokenTextFilter(
    speakerNames,
    (direction) => {
      if (!speechChars && !deliveryDirection && !pending.trim()) deliveryDirection = direction;
    },
    expression.pairedTags,
    onListen &&
      (() => {
        sawListen = true;
      }),
  );
  let inputClosed = false;
  let synthesisDone = false;
  let speechChars = 0;
  let firstPacketAt: number | undefined;
  let firstReplyPacketAt: number | undefined;
  let truncated = false;
  let synthesisIncomplete = false;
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

  const resolveResume = () => {
    const clause = pendingResume;
    if (!clause) return;
    if (clause === synthesizing && clause.total === undefined && clause.played > clause.emitted * CLAUSE_SKIP_FRACTION)
      return;
    pendingResume = undefined;
    replay = undefined;
    if (clause.played === clause.total) {
      clause.frames.length = 0;
    } else if (clause.total && clause.played / clause.total > CLAUSE_SKIP_FRACTION) {
      clause.skipped = true;
      if (clause === waitClip) waitPending = false;
      clause.frames.length = 0;
    } else {
      replay = { clause, next: 0 };
    }
  };

  const openSpans: string[] = [];
  const queueClause = (raw: string): void => {
    const speech = prepareSpeechText(raw);
    const remaining = maxSpeechChars - speechChars;
    if (remaining <= 0) {
      truncated = true;
      return;
    }
    let capped =
      speech.length <= remaining
        ? speech
        : speech
            .slice(0, remaining)
            .replace(/[\uD800-\uDBFF]$/u, "")
            .replace(/\[[^[\]]*$/, "")
            .trimEnd();
    if (!capped) return;
    if (capped.length < speech.length) truncated = true;
    const length = capped.length;
    if (expression.pairedTags) {
      const prefix = openSpans.map((name) => `<${name}>`).join("");
      capped = capped.replace(/<[^<>]*$/, "").replace(PAIRED_TAG, (tag, closing: string, name: string) => {
        if (!closing) openSpans.push(name);
        else if (openSpans.at(-1) === name) openSpans.pop();
        else return "";
        return tag;
      });
      capped =
        prefix +
        capped +
        openSpans
          .toReversed()
          .map((name) => `</${name}>`)
          .join("");
    }
    if (!/[\p{L}\p{N}]/u.test(spokenCaptionText(capped, expression))) return;
    speechChars += length;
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
        const audio: PlaybackClause = {
          script: clause.text,
          caption: spokenCaptionText(clause.text, expression).replace(/\s+/g, " ").trim(),
          frames: [],
          emitted: 0,
          played: 0,
          skipped: false,
        };
        synthesizing = audio;
        const emit: EmitFrame = async (frame, emitSignal, audible) => {
          emitSignal.addEventListener("abort", notify, { once: true });
          try {
            while (frameQueue.length >= MAX_QUEUED_FRAMES && pendingResume !== audio && !emitSignal.aborted) {
              await new Promise<void>((resolve) => {
                wakeCapacity = resolve;
              });
            }
            emitSignal.throwIfAborted();
            if (!audio.emitted) spokenClauses.push(audio);
            const packet = frame.subarray();
            if (audible) {
              audio.audible ??= { start: audio.emitted, end: audio.emitted + 1 };
              audio.audible.end = audio.emitted + 1;
            }
            tags.set(packet, { clause: audio, index: audio.emitted++ });
            audio.frames.push(packet);
            frameQueue.push(packet);
            if (pendingResume === audio) resolveResume();
            notify();
          } finally {
            emitSignal.removeEventListener("abort", notify);
          }
        };
        try {
          const result = await synthesizeClause(clause.text, emit, signal, clause.direction);
          if (result) {
            audio.total = result.frames.length;
            audio.audible = result.audible;
            for (const frame of result.frames) await emit(frame, signal, false);
          }
          if (result !== null && !signal.aborted) audio.total = audio.emitted;
        } catch (error) {
          if (!signal.aborted) log.warn("[VoicePlayback] Could not play synthesized audio", error);
        } finally {
          if (audio.total === undefined || !audio.audible) synthesisIncomplete = true;
          synthesizing = undefined;
          if (pendingResume === audio) resolveResume();
          if (audio.played === audio.total && replay?.clause !== audio) audio.frames.length = 0;
        }
      }
    } finally {
      synthesisDone = true;
      notify();
    }
  })();

  const push = (chunk: string, final = false): string => {
    if (inputClosed || signal.aborted) return "";
    const visible = filterSpokenText(chunk, final);
    pending += visible;
    for (;;) {
      const cut = takeClause(pending, speechChars === 0, expression.pairedTags);
      if (!cut) break;
      pending = cut.rest;
      queueClause(cut.clause);
    }
    if (final && pending) {
      queueClause(pending);
      pending = "";
    }
    if (sawListen && !speechChars) {
      if (final) {
        sawListen = false;
        onListen?.();
      }
      if (!pending.trim() && !visible.trim()) return "";
    }
    return spokenCaptionText(visible, expression);
  };
  return {
    push,
    end() {
      if (inputClosed) return;
      push("", true);
      inputClosed = true;
      notify();
    },
    queueLeadIn(frames, onStart) {
      if (signal.aborted || firstReplyPacketAt !== undefined || waitClip || !frames.length) return false;
      const packets = frames.map((frame) => frame.subarray());
      const clip = {
        script: "",
        caption: "",
        frames: packets,
        emitted: packets.length,
        total: packets.length,
        played: 0,
        skipped: false,
        onStart,
      };
      waitClip = clip;
      waitPending = true;
      for (const [index, packet] of packets.entries()) tags.set(packet, { clause: clip, index });
      frameQueue.unshift(...packets);
      notify();
      return true;
    },
    deferFirstPacket(packet) {
      return waitPending && tags.get(packet)?.clause !== waitClip;
    },
    readPacket(read) {
      if (pendingResume) {
        prepared = undefined;
        return OPUS_SILENCE_FRAME;
      }
      if (replay) {
        const packet = replay.clause.frames[replay.next++];
        if (replay.next === replay.clause.played) replay = undefined;
        prepared = tags.get(packet);
        return packet;
      }
      let packet = (waitPending ? undefined : deferredReplyFrames.shift()) ?? read();
      // Discord can already have reply packets buffered when a tool requests a wait clip.
      while (packet) {
        const tag = tags.get(packet);
        if (!tag?.clause.skipped) {
          if (!waitPending || tag?.clause === waitClip) break;
          if (tag) deferredReplyFrames.push(packet);
        }
        packet = read();
      }
      prepared = packet ? tags.get(packet) : undefined;
      return packet;
    },
    packetDispatched(sent) {
      const packet = prepared;
      prepared = undefined;
      if (!packet) return;
      const { clause, index } = packet;
      if (clause === waitClip && index + 1 === waitClip.total) waitPending = false;
      if (!sent) return;
      firstPacketAt ??= performance.now();
      if (clause === waitClip) {
        if (!clause.played) waitClip.onStart();
      } else {
        firstReplyPacketAt ??= performance.now();
      }
      if (current && current !== clause) current.frames.length = 0;
      current = clause;
      clause.played = Math.max(clause.played, index + 1);
      if (clause.played === clause.total && replay?.clause !== clause) clause.frames.length = 0;
    },
    resume(pauseMs) {
      if (pauseMs < MID_WORD_RESUME_MS || !current || current.skipped || (current === waitClip && !waitPending)) return;
      pendingResume = current;
      resolveResume();
      notify();
    },
    get speechChars() {
      return speechChars;
    },
    get spokenText() {
      return spokenClauses
        .filter((clause) => clause.skipped || clause.played === clause.total)
        .map((clause) => heardClause(clause, expression))
        .filter(Boolean)
        .join(" ");
    },
    get heardText() {
      return spokenClauses
        .map((clause) => heardClause(clause, expression))
        .filter(Boolean)
        .join(" ");
    },
    get completedCurrentClause() {
      const clause = spokenClauses.findLast(({ audible, played }) => audible && played > audible.start);
      if (clause?.total === undefined || !clause.audible || clause.played < clause.audible.end) return undefined;
      return clause.caption;
    },
    get clauses() {
      return spokenClauses.length;
    },
    get fullyPlayed() {
      return (
        synthesisDone &&
        !truncated &&
        !synthesisIncomplete &&
        spokenClauses.length > 0 &&
        spokenClauses.every((clause) => clause.audible && clause.played >= clause.audible.end)
      );
    },
    get truncated() {
      return truncated;
    },
    get firstPacketAt() {
      return firstPacketAt;
    },
    get firstReplyPacketAt() {
      return firstReplyPacketAt;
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
  return async (clause: string, signal?: AbortSignal): Promise<BufferedClauseAudio | null> => {
    const audio = await synthesize(clause, signal);
    if (!audio) return null;
    const pcm = await decodeAudioToVoicePcm(audio, signal).catch((error: unknown) => {
      log.warn("[VoicePlayback] Could not decode synthesized audio", error);
      return null;
    });
    if (!pcm) return null;
    return { frames: await encodeVoicePcmToOpusFrames(pcm), audible: voicePcmAudibleRange(pcm) };
  };
}
