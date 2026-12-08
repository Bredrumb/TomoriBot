import { expect, spyOn, test } from "bun:test";
import { transcribeWithElevenLabs } from "@/utils/audio/elevenLabsStt";
import { encodeWavMono } from "@/utils/voice/audio";
import {
  classifyTurnCompletion,
  classifyVoiceOverlap,
  readSegmentTranscript,
  renderTranscriptParts,
} from "@/utils/voice/turnCompletion";

test("classifies English and Japanese cues with their packet-relative holds", () => {
  const failures: string[] = [];
  const cases = [
    { text: "I was thinking about, um.", holdClass: "incomplete", holdMs: 2500 },
    { text: "I was thinking, ummmm.", holdClass: "incomplete", holdMs: 2500 },
    { text: "Uhhhhh.", holdClass: "incomplete", holdMs: 2500 },
    { text: "I was thinking, hmmmm.", holdClass: "incomplete", holdMs: 2500 },
    { text: "It was a plum.", holdClass: "neutral", holdMs: 700 },
    { text: "and", holdClass: "incomplete", holdMs: 2500 },
    { text: "Well.", lastSegment: "Well.", joined: "My idea. Well.", holdClass: "incomplete", holdMs: 2500 },
    { text: "I wanted to…", holdClass: "incomplete", holdMs: 2500 },
    { text: "What's it for?", holdClass: "complete", holdMs: 0 },
    { text: "I went to the store.", holdClass: "neutral", holdMs: 700 },
    { text: "so", holdClass: "neutral", holdMs: 700 },
    { text: "what was it like", holdClass: "neutral", holdMs: 700 },
    { text: "I like that", holdClass: "neutral", holdMs: 700 },
    { text: "okay then", holdClass: "neutral", holdMs: 700 },
    { text: "yes I can", holdClass: "neutral", holdMs: 700 },
    { text: "come in", holdClass: "neutral", holdMs: 700 },
    { text: "hold on,", holdClass: "wait", holdMs: 10000 },
    { text: "Give me a sec.", holdClass: "wait", holdMs: 10000 },
    { text: "Got it.", lastReply: "Can you take a look?", holdClass: "complete", holdMs: 0 },
    { text: "Got it.", lastReply: "I found it.", holdClass: "neutral", holdMs: 700 },
    { text: "昨日、えっと。", holdClass: "incomplete", holdMs: 2500 },
    { text: "昨日、えーーっと。", holdClass: "incomplete", holdMs: 2500 },
    { text: "昨日、う〜〜ん。", holdClass: "incomplete", holdMs: 2500 },
    { text: "昨日、あのぉ。", holdClass: "incomplete", holdMs: 2500 },
    { text: "あのね", holdClass: "incomplete", holdMs: 2500 },
    { text: "それでさ", holdClass: "incomplete", holdMs: 2500 },
    { text: "昨日ね", holdClass: "neutral", holdMs: 600 },
    { text: "教えて", holdClass: "neutral", holdMs: 600 },
    { text: "この本を読んで。", holdClass: "neutral", holdMs: 600 },
    { text: "ちょっと泳いで。", holdClass: "neutral", holdMs: 600 },
    { text: "先に進んでね", holdClass: "neutral", holdMs: 600 },
    { text: "電車で", holdClass: "incomplete", holdMs: 2500 },
    { text: "みかんで", holdClass: "incomplete", holdMs: 2500 },
    { text: "お願いで", holdClass: "incomplete", holdMs: 2500 },
    { text: "明日雨だって", holdClass: "neutral", holdMs: 600 },
    { text: "質問があるけど", holdClass: "neutral", holdMs: 600 },
    { text: "雨なので", holdClass: "neutral", holdMs: 600 },
    { text: "いいですね。", holdClass: "complete", holdMs: 0 },
    { text: "そうなんですか？", holdClass: "complete", holdMs: 0 },
    { text: "やった！", holdClass: "complete", holdMs: 0 },
    { text: "ちょっと考えさせて。", holdClass: "wait", holdMs: 10000 },
    { text: "うん", lastReply: "そうなんですか？", holdClass: "complete", holdMs: 0 },
    { text: "うん", holdClass: "neutral", holdMs: 600 },
    { text: "OK", lang: "jpn", holdClass: "neutral", holdMs: 600 },
    { text: "和食 um.", lastSegment: "um.", holdClass: "incomplete", holdMs: 2500 },
  ];
  for (const { text, joined, lastSegment, lang, lastReply, holdClass, holdMs } of cases) {
    const actual = classifyTurnCompletion(joined ?? text, lastSegment ?? text, lang, lastReply);
    if (actual.holdClass !== holdClass || actual.holdMs !== holdMs) {
      failures.push(`${text}: wanted ${holdClass} (${holdMs}), got ${actual.holdClass} (${actual.holdMs})`);
    }
  }
  expect(failures).toEqual([]);
});

test.each([
  ["Ummmm.", "We went to the park.", "backchannel"],
  ["Yeah, yeaaahhh.", "We went to the park.", "backchannel"],
  ["Uh-huh, uh-huh.", "We went to the park.", "backchannel"],
  ["Yeah, but wait.", "We went to the park.", "content"],
  ["Yeah.", "Want to keep going?", "answer"],
  ["Uh-uh.", "Want to keep going?", "stop"],
  ["えーっと。", "昨日は公園に行ったよ。", "backchannel"],
  ["う〜〜ん。", "昨日は公園に行ったよ。", "backchannel"],
  ["うん、うん、うん。", "昨日は公園に行ったよ。", "backchannel"],
  ["うん、それで？", "昨日は公園に行ったよ。", "content"],
  ["うん。", "続きも聞きたい？", "answer"],
  ["ううん。", "続きも聞きたい？", "stop"],
] as const)("classifies overlapping %p after %p as %p", (input, lastClause, classification) => {
  expect(classifyVoiceOverlap(input, lastClause)).toBe(classification);
});

test.each([
  ["I found it.", 0.51, "complete", 0, "complete"],
  ["I found it.", 0.5, "incomplete", 2500, "incomplete"],
  ["I found it.", 0, "incomplete", 2500, "incomplete"],
  ["What's it for?", 0.5, "neutral", 700, undefined],
  ["I found it, but", 1, "neutral", 700, undefined],
  ["明日雨ですか？", 0, "neutral", 600, undefined],
  ["What's it for?", 1, "complete", 0, undefined],
  ["I found it, but", 0, "incomplete", 2500, undefined],
  ["Hang on", 1, "wait", 10000, undefined],
] as const)("combines the transcript %p with score %p", (text, probability, holdClass, holdMs, modelDecision) => {
  expect(classifyTurnCompletion(text, text, undefined, undefined, probability)).toEqual({
    holdClass,
    holdMs,
    modelDecision,
  });
});

test("uses Scribe types, strips other stage directions, and filters only short hallucinations", () => {
  const scribe = readSegmentTranscript(
    {
      transcriptText: "Hello [笑い] there (cough)",
      words: [
        { type: "word", text: "Hello" },
        { type: "spacing", text: " " },
        { type: "audio_event", text: "[笑い]" },
        { type: "spacing", text: " " },
        { type: "word", text: "there" },
        { type: "audio_event", text: "(cough)" },
      ],
    },
    1000,
  );
  expect(scribe.text).toBe("Hello there");
  expect(renderTranscriptParts(scribe.parts, new Set(["laughs"]))).toBe("Hello [laughs] there");
  const fallback = readSegmentTranscript({ transcriptText: "［ため息］ (footsteps) ふふ。" }, 160);
  expect(fallback.text).toBe("");
  expect(renderTranscriptParts(fallback.parts, undefined)).toBe("[sigh] [laugh]");
  expect(readSegmentTranscript({ transcriptText: "ご視聴ありがとうございました。" }, 400).text).toBe("");
  expect(readSegmentTranscript({ transcriptText: "ご視聴ありがとうございました。" }, 2000).text).toBe(
    "ご視聴ありがとうございました。",
  );
});

test("Scribe requests verbatim audio events and retains their types and detected language", async () => {
  const fetch = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      text: "(laughter) Yes",
      language_code: "eng",
      words: [
        { type: "audio_event", text: "(laughter)", start: 0, end: 0.1 },
        { type: "spacing", text: " " },
        { type: "word", text: "Yes", start: 0.1, end: 0.2 },
      ],
    }),
  );
  try {
    const result = await transcribeWithElevenLabs({
      apiKey: "fixture-key",
      audioBuffer: encodeWavMono(new Int16Array(3200), 16000),
      filename: "segment.wav",
      mimeType: "audio/wav",
      modelId: "scribe_v3",
    });
    const form = fetch.mock.calls[0]?.[1]?.body;
    if (!(form instanceof FormData)) throw new Error("Expected the Scribe multipart form");
    expect(form.get("tag_audio_events")).toBe("true");
    expect(form.get("no_verbatim")).toBe("false");
    expect(result.detectedLanguage).toBe("eng");
    expect(result.words?.map(({ type }) => type)).toEqual(["audio_event", "spacing", "word"]);
    const transcript = readSegmentTranscript({ ...result, transcriptText: result.transcriptText ?? null }, 200);
    expect(transcript.text).toBe("Yes");
    expect(renderTranscriptParts(transcript.parts, new Set(["laughs"]))).toBe("[laughs] Yes");
  } finally {
    fetch.mockRestore();
  }
});
