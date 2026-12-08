import { describe, expect, it } from "bun:test";
import { createSpokenReplyPlayback, takeClause } from "@/utils/voice/spokenReplyPlayback";
import { customEndpointSchema } from "@/types/db/schema";
import { formatSpokenScript, resolveSpokenExpression } from "@/utils/speech/spokenExpression";

const MAX_CHARS = 2000;

function framesFor(clause: string): Buffer[] {
  return [Buffer.from(`f:${clause}`), Buffer.from(`g:${clause}`)];
}

async function collect(playback: AsyncIterable<Buffer>): Promise<string[]> {
  const out: string[] = [];
  for await (const frame of playback) out.push(frame.toString());
  return out;
}

describe("clause splitting", () => {
  it("breaks the first clause at a comma so audio starts early", () => {
    const cut = takeClause("Hold on a second, I am packing the lantern right now.", true);
    expect(cut?.clause).toBe("Hold on a second,");
    expect(cut?.rest).toBe(" I am packing the lantern right now.");
  });

  it("waits for a sentence end once the reply is past its first clause", () => {
    expect(takeClause("The ferry leaves at dawn, so", false)).toBeNull();
    const cut = takeClause("The ferry leaves at dawn, so bring the lantern home. Later.", false);
    expect(cut?.clause.endsWith("home.")).toBe(true);
  });

  it("leaves a short unfinished clause in the buffer", () => {
    expect(takeClause("Hel", true)).toBeNull();
  });

  it("cuts an unpunctuated run at a word boundary once it is long enough", () => {
    const cut = takeClause(`${"word ".repeat(120)}tail`, false);
    expect(cut?.clause.length).toBeLessThanOrEqual(401);
    expect(cut?.clause.endsWith(" ")).toBe(true);
  });
});

describe("spoken reply playback", () => {
  it.each([
    [
      ["もちろ", "ん。", "進みましょう", "！", "準備はいい", "？"],
      ["もちろん。", "進みましょう！", "準備はいい？"],
    ],
    [
      ["当", "然。", "一起走", "！", "准备好了", "？"],
      ["当然。", "一起走！", "准备好了？"],
    ],
    [
      ["Su", "re,", " take the lantern and the map with you when you leave", "."],
      ["Sure,", "take the lantern and the map with you when you leave."],
    ],
    [
      ["Y", "es!", " You can take the lantern with you when you leave", "."],
      ["Yes!", "You can take the lantern with you when you leave."],
    ],
    [
      ["Listen", ":", " You can take the lantern with you when you leave", "."],
      ["Listen:", "You can take the lantern with you when you leave."],
    ],
  ])("speaks completed clauses as their punctuation arrives (%j)", async (chunks, clauses) => {
    const playback = createSpokenReplyPlayback(async (clause) => framesFor(clause), MAX_CHARS);
    const iterator = playback[Symbol.asyncIterator]();
    const expected = clauses.flatMap(framesFor).map((frame) => frame.toString());
    for (let i = 0; i < chunks.length; i += 2) {
      playback.push(chunks[i]);
      playback.push(chunks[i + 1]);
      expect((await iterator.next()).value?.toString()).toBe(expected[i]);
      expect((await iterator.next()).value?.toString()).toBe(expected[i + 1]);
    }
    playback.end();
    expect((await iterator.next()).done).toBe(true);
  });

  it("plays available frames after generation ends while later synthesis is pending", async () => {
    const first = Promise.withResolvers<Buffer[]>();
    const later = Promise.withResolvers<Buffer[]>();
    const laterStarted = Promise.withResolvers<void>();
    const opening = "Hold on a second,";
    const ending = "I am packing the lantern and bringing the map home.";
    const playback = createSpokenReplyPlayback(async (clause) => {
      if (clause === opening) return first.promise;
      laterStarted.resolve();
      return later.promise;
    }, MAX_CHARS);
    const iterator = playback[Symbol.asyncIterator]();
    const firstFrame = iterator.next();
    playback.push(`${opening} ${ending}`);
    playback.end();
    first.resolve(framesFor(opening));

    try {
      await laterStarted.promise;
      const available = await Promise.race([firstFrame, Bun.sleep(0).then(() => null)]);
      expect(available?.value?.toString()).toBe(`f:${opening}`);
      expect((await iterator.next()).value?.toString()).toBe(`g:${opening}`);
    } finally {
      later.resolve(framesFor(ending));
    }
    expect(await collect({ [Symbol.asyncIterator]: () => iterator })).toEqual([`f:${ending}`, `g:${ending}`]);
    expect(playback.clauses).toBe(2);
  });

  it("keeps Markdown punctuation and contents out of the speech stream across chunks", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => framesFor(clause), MAX_CHARS);
    const chunks = [
      "## Read [the **guide**](https://exa",
      "mple.test/(pri",
      "vate)). ",
      "Keep `private",
      "! command` ||private",
      "!? spoiler|",
      "| hidden. ",
      "Then follow <@!",
      "400000000000000001> :lan",
      "tern: the map. http:/",
      "/example.test/private",
    ];
    for (const chunk of chunks) playback.push(chunk);
    playback.end();
    expect((await collect(playback)).filter((frame) => frame.startsWith("f:"))).toEqual([
      "f:Read the guide.",
      "f:Keep hidden. Then follow the map.",
    ]);
  });

  it.each([
    ["Chatterbox", "bracket-tags", true, "[chuckle] Take the map."],
    ["Chatterbox", "bracket-tags", false, "Take the map."],
    ["Chatterbox", "plain", true, "Take the map."],
    ["Irodori", "emoji", false, "👩🏽‍🚀 Take the map."],
    ["Voice", "plain", false, "Take the map."],
  ] as const)("sends the supported cues for %s (%s, fast=%s) and captions the words", async (label, scriptMarkup, turboEnabled, expected) => {
    const endpoint = customEndpointSchema.parse({
      connection_id: 1,
      server_id: 1,
      label,
      capability: "speech",
      api_style: "tts-clone",
      endpoint_url: "http://localhost:8010",
      requires_auth: false,
      extra_config: { script_markup: scriptMarkup, voice_mode: "clone" },
    });
    const expression = resolveSpokenExpression({
      source: { kind: "clone", voiceSampleId: 1 },
      target: { endpoint, kind: "custom-endpoint", owner: { kind: "server", ownerId: 1 }, apiKey: "" },
      chatterbox: { turboEnabled, cfgWeight: 0.5, exaggeration: 0.5 },
    });
    const playback = createSpokenReplyPlayback(
      async (clause) => [Buffer.from(formatSpokenScript(clause, expression))],
      MAX_CHARS,
    );
    const line = "[chuckle] 👩🏽‍🚀 Take the [map].";
    let caption = "";
    for (let i = 0; i < line.length; i++) caption += playback.push(line[i]);
    caption += playback.push("", true);
    playback.end();
    expect(caption.trim()).toBe("Take the [map].");
    expect(await collect(playback)).toEqual([expected]);
  });

  it("makes the first frame available before the reply finishes", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => framesFor(clause), MAX_CHARS);
    playback.push("Hold on a second, I am packing the lantern right now. ");
    playback.push("The map is on the table and the keys are by the door.");

    const iterator = playback[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.done).toBe(false);
    expect(first.value?.toString()).toBe("f:Hold on a second,");
    playback.end();

    const remaining: string[] = [];
    for await (const frame of { [Symbol.asyncIterator]: () => iterator } as AsyncIterable<Buffer>) {
      remaining.push(frame.toString());
    }
    expect(remaining[0]).toBe("g:Hold on a second,");
    expect(remaining.at(-1)).toBe(
      "g:I am packing the lantern right now. The map is on the table and the keys are by the door.",
    );
    expect(playback.clauses).toBe(2);
  });

  it.each([
    ["think", `<think>${"PRIVATE. ".repeat(70)}</think>`],
    ["details", `<details open><summary>PRIVATE</summary>${"PRIVATE. ".repeat(70)}</details>`],
    ["nested hidden tags", `<think><details>${"PRIVATE. ".repeat(70)}</details>PRIVATE</think>`],
    ["backtick fence", `\`\`\`ts\n${"PRIVATE. ".repeat(70)}\n\`\`\``],
    ["tilde fence", `~~~ts\n${"PRIVATE. ".repeat(70)}\n~~~`],
    ["tags inside code", "```\n<think>PRIVATE.\n```"],
    ["code inside hidden tags", "<details>```\nPRIVATE.</details>"],
    ["namespaced think", "<vendor:think>PRIVATE.</vendor:think>"],
    [
      "hidden close outside a link",
      "[<think>PRIVATE.](https://example.test) PRIVATE! </think>](https://example.test) ",
    ],
  ])("filters %s across every provider split before cutting clauses", async (_name, block) => {
    const prefix = "The lantern is ready, ";
    const suffix = "bring the map home.";
    const text = prefix + block + suffix;
    const partitions = [
      [text],
      [...text],
      ...Array.from({ length: text.length + 1 }, (_, split) => [text.slice(0, split), text.slice(split)]),
    ];
    for (const chunks of partitions) {
      const spoken: string[] = [];
      const playback = createSpokenReplyPlayback(async (clause) => {
        spoken.push(clause);
        return framesFor(clause);
      }, MAX_CHARS);
      for (const chunk of chunks) playback.push(chunk);
      playback.end();
      await collect(playback);
      expect(spoken.join(" ")).toBe((prefix + suffix).trim());
      expect(playback.truncated).toBe(false);
    }
  });

  it("keeps an unfinished hidden block or fence silent without delaying the visible first clause", async () => {
    for (const opener of ["<think>", "<details open>", "```ts\n"]) {
      const spoken: string[] = [];
      const playback = createSpokenReplyPlayback(async (clause) => {
        spoken.push(clause);
        return framesFor(clause);
      }, MAX_CHARS);
      playback.push(`The lantern is ready, ${opener}${"PRIVATE. ".repeat(70)}`);
      const iterator = playback[Symbol.asyncIterator]();
      expect((await iterator.next()).done).toBe(false);
      expect(spoken).toEqual(["The lantern is ready,"]);
      playback.end();
      await collect({ [Symbol.asyncIterator]: () => iterator });
      expect(spoken).toEqual(["The lantern is ready,"]);
    }
  });

  it("skips a clause whose synthesis fails and keeps speaking the rest", async () => {
    const playback = createSpokenReplyPlayback(
      async (clause) => (clause.startsWith("Second") ? null : framesFor(clause)),
      MAX_CHARS,
    );
    playback.push("First of all the harbor lights are already burning bright. ");
    playback.push("Second of all the ferry never came and nobody waited for it. ");
    playback.push("Third of all I locked the door behind me on the way out.");
    playback.end();

    const spoken = await collect(playback);
    expect(spoken.some((frame) => frame.includes("First of all"))).toBe(true);
    expect(spoken.some((frame) => frame.includes("Second of all"))).toBe(false);
    expect(spoken.some((frame) => frame.includes("Third of all"))).toBe(true);
    expect(playback.clauses).toBe(2);
  });

  it("caps the reply at the speech budget", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => framesFor(clause), 30);
    playback.push("One two three four five six seven eight nine ten. ");
    playback.push("Nothing past the cap should ever reach the voice.");
    playback.end();

    const spoken = await collect(playback);
    expect(playback.truncated).toBe(true);
    expect(playback.speechChars).toBe(30);
    expect(spoken.join("|")).not.toContain("Nothing past the cap");
  });

  it("counts playback onset without remembering an interrupted clause", async () => {
    const playback = createSpokenReplyPlayback(async (_clause, emit, signal) => {
      await emit(Buffer.from("partial audio"), signal);
      return null;
    }, MAX_CHARS);
    playback.push("This clause ends with juniper.", true);
    playback.end();

    expect(await collect(playback)).toEqual(["partial audio"]);
    expect(playback.clauses).toBe(1);
    expect(playback.firstPacketAt).toBeDefined();
    expect(playback.spokenText).toBe("");
  });

  it("finishes a turn that produced no text at all", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => framesFor(clause), MAX_CHARS);
    playback.end();
    expect(await collect(playback)).toEqual([]);
  });
});
