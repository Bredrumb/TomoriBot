import { expect, test } from "bun:test";
import { VOICE_FRAME_BYTES } from "@/utils/voice/audio";
import { buildVoiceClipResponseSchema, encodeVoiceClip, resolveVoiceWaitCue } from "@/utils/voice/voiceClipSet";

test("clips keep up to three plain-text entries per language", () => {
  const { clips } = buildVoiceClipResponseSchema([], false).parse({
    en: [42, " far too long ", "  mm  ", "MM!", "<yeah>", "all right", "[gasp]", "uh-huh", "oh"],
    ja: ["うなずきました", { text: "うん" }, "うん", "へえ", "ええ", "はい"],
  });
  expect(clips.filter(({ language }) => language === "en").map(({ text }) => text)).toEqual([
    "mm",
    "all right",
    "uh-huh",
  ]);
  expect(clips.filter(({ language }) => language === "ja").map(({ text }) => text)).toEqual(["うん", "へえ", "ええ"]);
});

test("clip audio trims silent frames and drops audio over 400 ms after trimming", async () => {
  const samplesPerFrame = VOICE_FRAME_BYTES / Int16Array.BYTES_PER_ELEMENT;
  const pcm = new Int16Array(25 * samplesPerFrame);
  expect(await encodeVoiceClip("backchannel", pcm)).toHaveLength(0);
  pcm.fill(3_000, 2 * samplesPerFrame, 22 * samplesPerFrame);
  expect(await encodeVoiceClip("backchannel", pcm)).toHaveLength(20);
  pcm[22 * samplesPerFrame] = 3_000;
  expect(await encodeVoiceClip("backchannel", pcm)).toHaveLength(0);
});

test("wait text is bounded per available tool and language", () => {
  const { clips } = buildVoiceClipResponseSchema(["web_search"], true).parse({
    en: [],
    ja: [],
    wait: {
      web_search: {
        en: ["one two three four five six seven eight nine", "Let me check that.", "I'll look that up.", "One second."],
        ja: ["それでは今から少しだけ調べてみます", "ちょっと調べるね", "今見てみるね", "少々お待ちを"],
      },
      fetch_url: { en: ["Let me read it."], ja: ["読んでみるね"] },
    },
  });
  expect(clips.map(({ kind, toolName }) => [kind, toolName])).toEqual(
    Array.from({ length: 4 }, () => ["wait", "web_search"]),
  );
  expect(clips.filter(({ language }) => language === "en").map(({ text }) => text)).toEqual([
    "Let me check that.",
    "I'll look that up.",
  ]);
  expect(clips.filter(({ language }) => language === "ja").map(({ text }) => text)).toEqual([
    "ちょっと調べるね",
    "今見てみるね",
  ]);
});

test("reusable reactions and generic waits accept variants while a farewell takes one line", () => {
  const output = {
    en: [],
    ja: [],
    interruption: { en: ["Go on.", "Hey now.", "I'm listening."], ja: [] },
    farewell: { en: ["See you.", "Bye."], ja: [] },
    generic_wait: { en: ["Gimme a sec.", "One moment.", "Hold on.", "Hang tight."], ja: [] },
  };
  const { clips } = buildVoiceClipResponseSchema(["manage_task"], true).parse(output);
  expect(clips.filter(({ kind }) => kind === "interruption")).toHaveLength(3);
  expect(clips.filter(({ kind }) => kind === "farewell")).toHaveLength(1);
  expect(clips.filter(({ kind }) => kind === "generic_wait")).toHaveLength(3);
  const { clips: minimal } = buildVoiceClipResponseSchema([], false).parse(output);
  expect(minimal.every(({ kind }) => kind === "interruption")).toBe(true);
});

test("a server whose only tools come from MCPs still gets generic waits", () => {
  const { clips } = buildVoiceClipResponseSchema([], true, true).parse({
    en: [],
    ja: [],
    generic_wait: { en: ["One moment."], ja: [] },
    wait: { web_search: { en: ["Let me check that."], ja: [] } },
  });
  expect(clips.map(({ kind }) => kind)).toEqual(["generic_wait"]);
});

test("an MCP plays the wait line of the built-in tool it replaces", () => {
  expect(resolveVoiceWaitCue("lookup_topics", undefined, "web_search")).toBe("web_search");
  expect(resolveVoiceWaitCue("visit_site", undefined, "url_fetcher")).toBe("fetch_url");
  expect(resolveVoiceWaitCue("lookup_notes", undefined, "general")).toBe("generic_wait");
  expect(resolveVoiceWaitCue("roll_dice", undefined)).toBeUndefined();
});

test("wait audio keeps up to 1,500 ms after trimming", async () => {
  const samplesPerFrame = VOICE_FRAME_BYTES / Int16Array.BYTES_PER_ELEMENT;
  const pcm = new Int16Array(80 * samplesPerFrame);
  pcm.fill(3_000, 3 * samplesPerFrame, 78 * samplesPerFrame);
  expect(await encodeVoiceClip("wait", pcm)).toHaveLength(75);
  pcm[78 * samplesPerFrame] = 3_000;
  expect(await encodeVoiceClip("wait", pcm)).toHaveLength(0);
});
