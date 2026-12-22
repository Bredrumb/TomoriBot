import { describe, expect, it } from "bun:test";
import { createSpokenReplyPlayback, takeClause } from "@/utils/voice/spokenReplyPlayback";
import { customEndpointSchema, speechModelSchema } from "@/types/db/schema";
import { formatSpokenScript, resolveSpokenExpression, spokenExpressionPrompt } from "@/utils/speech/spokenExpression";

const MAX_CHARS = 2000;

function framesFor(clause: string): Buffer[] {
  return [Buffer.from(`f:${clause}`), Buffer.from(`g:${clause}`)];
}

function bufferedAudio(frames: Buffer[]) {
  return { frames, audible: { start: 0, end: frames.length } };
}

function audioFor(clause: string) {
  return bufferedAudio(framesFor(clause));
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
  it("only declines a turn when a listen marker has no spoken words", async () => {
    const words = "I have an idea.";
    for (const chunks of [["<listen>"], ["<li", "sten>", "\n", words], [`<listen>\n${words}`], [words, "<listen>"]]) {
      let declines = 0;
      const playback = createSpokenReplyPlayback(
        async (clause) => audioFor(clause),
        MAX_CHARS,
        undefined,
        [],
        {},
        () => {
          declines++;
        },
      );
      const output = collect(playback);
      const caption = chunks.map((chunk) => playback.push(chunk)).join("");
      expect(declines).toBe(0);
      playback.push("", true);
      playback.end();
      const silent = chunks.join("") === "<listen>";
      expect(await output).toEqual(silent ? [] : framesFor(words).map(String));
      expect(caption.trim()).toBe(silent ? "" : words);
      expect(declines).toBe(silent ? 1 : 0);
    }
  });

  it("preserves English and Mandarin Breeze cues for synthesis and omits them from captions", async () => {
    const endpoint = customEndpointSchema.parse({
      connection_id: 1,
      label: "Studio Breeze",
      capability: "speech",
      api_style: "breeze-tts-2",
      endpoint_url: "http://localhost:8137",
    });
    const expression = resolveSpokenExpression({ endpoint, source: { kind: "clone", voiceSampleId: 1 } });
    expect(spokenExpressionPrompt(expression)).toContain("[咳嗽]");
    const clauses: string[] = [];
    const playback = createSpokenReplyPlayback(
      async (clause) => {
        clauses.push(formatSpokenScript(clause, expression));
        return audioFor(clause);
      },
      MAX_CHARS,
      undefined,
      ["Mirri"],
      expression,
    );
    const output = collect(playback);
    const caption =
      ["[cough] Hello there. ", "[咳", "嗽] 准备好了吗？"].map((chunk) => playback.push(chunk)).join("") +
      playback.push("", true);
    playback.end();
    await output;
    expect(clauses).toEqual(["[cough] Hello there.", "[咳嗽] 准备好了吗？"]);
    expect(caption.replace(/\s+/g, " ").trim()).toBe("Hello there. 准备好了吗？");
  });

  it("carries a Zonos mood across speech chunks without putting it in the caption", async () => {
    const endpoint = customEndpointSchema.parse({
      connection_id: 1,
      label: "studio",
      capability: "speech",
      api_style: "openai-compatible-tts",
      endpoint_url: "http://localhost:1919",
      behavior: { zonos_model: "zonos3", zonos_mood_steering: true },
    });
    const expression = resolveSpokenExpression({ endpoint, source: { kind: "clone", voiceSampleId: 1 } });
    expect(spokenExpressionPrompt(expression)).toContain("[delivery: excited]");
    const clauses: Array<[string, string | undefined]> = [];
    const playback = createSpokenReplyPlayback(
      async (clause, _emit, _signal, direction) => {
        clauses.push([clause, direction]);
        return audioFor(clause);
      },
      MAX_CHARS,
      undefined,
      ["Mirri"],
      expression,
    );
    const output = collect(playback);
    let caption = "";
    for (const chunk of ["[deli", "very: excited] Mirri: ", "Really?! ", "Tell me more."])
      caption += playback.push(chunk);
    caption += playback.push("", true);
    playback.end();
    await output;
    expect(caption.trim()).toBe("Really?! Tell me more.");
    expect(clauses.map(([clause]) => clause).join(" ")).toBe(caption.trim());
    expect(clauses.every(([, direction]) => direction === "excited")).toBe(true);
  });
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
    const playback = createSpokenReplyPlayback(async (clause) => audioFor(clause), MAX_CHARS);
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

  it.each([
    [["Mir", "ri:", " Jun", "o: ", "Take the lantern."], "Take the lantern."],
    [["**Mirri:", "** ", "Take the lantern."], "Take the lantern."],
    [["ミ", "リ", "：", "こんにちは。"], "こんにちは。"],
    [["ミリ: ミ", "リ：", "こんにちは。"], "こんにちは。"],
    [["**ミリ**", "：", "こんにちは。"], "こんにちは。"],
    [["ミリ", "はここにいるよ。"], "ミリはここにいるよ。"],
    [["Mirri", " brought the lantern."], "Mirri brought the lantern."],
  ] as const)("keeps opening speaker labels out of captions and synthesis (%j)", async (chunks, reply) => {
    const playback = createSpokenReplyPlayback(async (clause) => audioFor(clause), MAX_CHARS, undefined, [
      "Mirri",
      "Juno",
      "ミリ",
    ]);
    const visible = chunks.map((chunk) => playback.push(chunk)).join("") + playback.push("", true);
    playback.end();

    expect(visible.trim()).toBe(reply);
    expect(await collect(playback)).toEqual(framesFor(reply).map((frame) => frame.toString()));
  });

  it("plays available frames after generation ends while later synthesis is pending", async () => {
    const first = Promise.withResolvers<ReturnType<typeof audioFor>>();
    const later = Promise.withResolvers<ReturnType<typeof audioFor>>();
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
    first.resolve(audioFor(opening));

    try {
      await laterStarted.promise;
      const available = await Promise.race([firstFrame, Bun.sleep(0).then(() => null)]);
      expect(available?.value?.toString()).toBe(`f:${opening}`);
      expect((await iterator.next()).value?.toString()).toBe(`g:${opening}`);
    } finally {
      later.resolve(audioFor(ending));
    }
    expect(await collect({ [Symbol.asyncIterator]: () => iterator })).toEqual([`f:${ending}`, `g:${ending}`]);
    expect(playback.clauses).toBe(2);
  });

  it("keeps Markdown punctuation and contents out of the speech stream across chunks", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => audioFor(clause), MAX_CHARS);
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
    ["Chatterbox", "bracket-tags", "clone", true, "[laugh] Take the map."],
    ["Chatterbox", "bracket-tags", "clone", false, "Take the map."],
    ["Chatterbox", "plain", "clone", true, "Take the map."],
    ["Irodori", "emoji", "clone", false, "👩🏽‍🚀 Take the map."],
    ["Voice", "plain", "clone", false, "Take the map."],
    ["Voice", "bracket-tags", "voice-design", false, "[laugh] Take the map."],
  ] as const)("sends and remembers the supported cues for %s (%s, %s, fast=%s)", async (label, scriptMarkup, voiceMode, turboEnabled, expected) => {
    const endpoint = customEndpointSchema.parse({
      connection_id: 1,
      server_id: 1,
      label,
      capability: "speech",
      api_style: "tts-clone",
      endpoint_url: "http://localhost:8010",
      requires_auth: false,
      extra_config: { script_markup: scriptMarkup, voice_mode: voiceMode },
    });
    const expression = resolveSpokenExpression({
      source:
        voiceMode === "clone"
          ? { kind: "clone", voiceSampleId: 1 }
          : { kind: "design", designPrompt: "A gentle voice" },
      target: { endpoint, kind: "custom-endpoint", owner: { kind: "server", ownerId: 1 }, apiKey: "" },
      chatterbox: { turboEnabled, cfgWeight: 0.5, exaggeration: 0.5 },
    });
    const playback = createSpokenReplyPlayback(
      async (clause) => bufferedAudio([Buffer.from(formatSpokenScript(clause, expression))]),
      MAX_CHARS,
      undefined,
      [],
      expression,
    );
    const line = "[laugh] 👩🏽‍🚀 Take the [map].";
    let caption = "";
    for (let i = 0; i < line.length; i++) caption += playback.push(line[i]);
    caption += playback.push("", true);
    playback.end();
    expect(caption.trim()).toBe("Take the [map].");
    const iterator = playback[Symbol.asyncIterator]();
    const packet = (await iterator.next()).value ?? null;
    expect(playback.readPacket(() => packet)?.toString()).toBe(expected);
    playback.packetDispatched(true);
    expect((await iterator.next()).done).toBe(true);
    expect(playback.spokenText).toBe(expected.replace("map", "[map]"));
    const prompt = spokenExpressionPrompt(expression);
    expect(prompt.includes("[laugh]")).toBe(expected.startsWith("[laugh]"));
    expect(prompt.includes("🤭")).toBe(expected.startsWith("👩🏽‍🚀"));
    expect(prompt).not.toContain("[delivery:");
  });

  it.each([
    "Fish S3 Pro",
    "Irodori v5",
  ])("balances %s tags across streamed clauses and keeps only spoken words in captions and history", async (label) => {
    const source = { kind: "clone", voiceSampleId: 1 } as const;
    const expression =
      label === "Fish S3 Pro"
        ? resolveSpokenExpression({
            source,
            target: {
              kind: "hosted-model",
              owner: { kind: "server", ownerId: 1 },
              endpoint: null,
              credentialId: 1,
              credentialRevision: 1,
              credentialProvider: "openrouter",
              apiKey: "synthetic-key",
              model: speechModelSchema.parse({
                speech_model_id: 1,
                provider: "openrouter",
                voice_mode: "clone",
                codename: "fish-audio/s3-pro",
              }),
            },
          })
        : resolveSpokenExpression({
            source,
            endpoint: customEndpointSchema.parse({
              connection_id: 1,
              label,
              capability: "speech",
              api_style: "tts-clone",
              endpoint_url: "http://localhost:8010",
              extra_config: { voice_mode: "clone", script_markup: "paired-tags" },
            }),
          });
    const scripts: string[] = [];
    const playback = createSpokenReplyPlayback(
      async (clause) => {
        scripts.push(formatSpokenScript(clause, expression));
        return audioFor(clause);
      },
      MAX_CHARS,
      undefined,
      ["ミリ"],
      expression,
    );
    const line = "ミリ：[calm, measured]<whisper>ミリ:こんにちは。\nミリ：ミリ:元気？</whisper>";
    const caption = [...line].map((char) => playback.push(char)).join("") + playback.push("", true);
    playback.end();
    for await (const packet of playback) {
      playback.readPacket(() => packet);
      playback.packetDispatched(true);
    }
    expect(scripts).toEqual(["[calm, measured]<whisper>こんにちは。</whisper>", "<whisper>元気？</whisper>"]);
    expect(caption.trim()).toBe("こんにちは。\n元気？");
    expect(playback.spokenText).toBe("こんにちは。 元気？");
    const prompt = spokenExpressionPrompt(expression);
    expect(prompt).toContain("<whisper>");
    expect(/\p{Script=Hiragana}/u.test(prompt)).toBe(label === "Irodori v5");
  });

  it("removes URLs and citation markers that arrive across speech chunks", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => audioFor(clause), MAX_CHARS);
    const reply =
      "The [match report](https://example.test/match) says they won [1, 2][^3]【4†source】\uE200cite\uE201.";
    for (const character of reply) playback.push(character);
    playback.push(" Sources include www.example.test and <https://example.test>.");
    playback.end();
    const speech = (await collect(playback)).filter((frame) => frame.startsWith("f:")).join(" ");
    expect(speech).toContain("The match report says they won");
    expect(speech).not.toMatch(/example|https|www|[0-9[\]【\uE200]|source】|cite/u);
  });

  it.each([
    [new Set(["sigh", "calm"]), "[sigh] [calm] Take the lantern."],
    [new Set(["sigh"]), "[sigh] Take the lantern."],
    [undefined, "Take the lantern."],
  ] as const)("handles comma-separated cues across chunks with supported tags %j", async (tags, expected) => {
    const expression = { tags };
    const playback = createSpokenReplyPlayback(
      async (clause) => bufferedAudio([Buffer.from(formatSpokenScript(clause, expression))]),
      MAX_CHARS,
      undefined,
      [],
      expression,
    );
    const line = "[Sigh, calm] Take the lantern.";
    const chunks = ["[Si", "gh,", " calm", "] Take the lantern.", " [sigh, ca"];
    const caption = chunks.map((chunk) => playback.push(chunk)).join("") + playback.push("", true);
    playback.end();

    expect(formatSpokenScript(line, expression)).toBe(expected);
    expect(caption.trim()).toBe("Take the lantern.");
    const iterator = playback[Symbol.asyncIterator]();
    const packet = (await iterator.next()).value ?? null;
    expect(playback.readPacket(() => packet)?.toString()).toBe(expected);
    playback.packetDispatched(true);
    expect((await iterator.next()).done).toBe(true);
    expect(playback.spokenText).toBe(expected);
  });

  it("keeps bracketed prose when any item is not a delivery cue", () => {
    expect(formatSpokenScript("Bring [the map, the lantern].", { tags: new Set(["sigh", "calm"]) })).toBe(
      "Bring the map, the lantern.",
    );
  });

  it("makes the first frame available before the reply finishes", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => audioFor(clause), MAX_CHARS);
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
        return audioFor(clause);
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
        return audioFor(clause);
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
      async (clause) => (clause.startsWith("Second") ? null : audioFor(clause)),
      MAX_CHARS,
    );
    playback.push("First of all the harbor lights are already burning bright. ");
    playback.push("Second of all the ferry never came and nobody waited for it. ");
    playback.push("Third of all I locked the door behind me on the way out.");
    playback.end();

    const spoken: string[] = [];
    for await (const frame of playback) {
      spoken.push(frame.toString());
      playback.readPacket(() => frame);
      playback.packetDispatched(true);
    }
    expect(playback.fullyPlayed).toBe(false);
    expect(spoken.some((frame) => frame.includes("First of all"))).toBe(true);
    expect(spoken.some((frame) => frame.includes("Second of all"))).toBe(false);
    expect(spoken.some((frame) => frame.includes("Third of all"))).toBe(true);
    expect(playback.clauses).toBe(2);
  });

  it("caps the reply at the speech budget", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => audioFor(clause), 30);
    playback.push("One two three four five six seven eight nine ten. ");
    playback.push("Nothing past the cap should ever reach the voice.");
    playback.end();

    const spoken = await collect(playback);
    expect(playback.truncated).toBe(true);
    expect(playback.speechChars).toBe(30);
    expect(spoken.join("|")).not.toContain("Nothing past the cap");
  });

  it("keeps a failed clause out of completed reply history", async () => {
    const playback = createSpokenReplyPlayback(async (_clause, emit, signal) => {
      await emit(Buffer.from("partial audio"), signal, true);
      return null;
    }, MAX_CHARS);
    playback.push("This clause ends with juniper.", true);
    playback.end();

    const queued: Buffer[] = [];
    for await (const packet of playback) queued.push(packet);
    expect(playback.clauses).toBe(1);
    expect(playback.firstPacketAt).toBeUndefined();
    expect(playback.readPacket(() => queued.shift() ?? null)?.toString()).toBe("partial audio");
    playback.packetDispatched(true);
    expect(playback.firstPacketAt).toBeDefined();
    expect(playback.spokenText).toBe("");
  });

  it.each([
    { pauseMs: 399, played: 4, next: "first:4" },
    { pauseMs: 400, played: 4, next: "first:0" },
    { pauseMs: 400, played: 7, next: "first:0" },
    { pauseMs: 400, played: 8, next: "next:0" },
  ])("selects the next frame after a $pauseMs ms pause at frame $played", async ({ pauseMs, played, next }) => {
    const playback = createSpokenReplyPlayback(async (clause) => {
      const name = clause.startsWith("First") ? "first" : "next";
      return bufferedAudio(Array.from({ length: 10 }, (_, index) => Buffer.from(`${name}:${index}`)));
    }, MAX_CHARS);
    playback.push("First take the map. Then take the lantern.", true);
    playback.end();
    const queued: Buffer[] = [];
    for await (const packet of playback) queued.push(packet);
    const read = () => queued.shift() ?? null;
    for (let index = 0; index < played; index++) {
      expect(playback.readPacket(read)?.toString()).toBe(`first:${index}`);
      playback.packetDispatched(true);
    }
    playback.resume(pauseMs);
    expect(playback.readPacket(read)?.toString()).toBe(next);
    playback.packetDispatched(true);
    if (next === "first:0") {
      for (let index = 1; index <= played; index++) {
        expect(playback.readPacket(read)?.toString()).toBe(`first:${index}`);
        playback.packetDispatched(true);
      }
    }
    if (next === "next:0") {
      expect(playback.spokenText).toBe("First take the");
    }
  });

  it.each([
    ["[laugh] Bring the [sigh] lantern tonight.", "[laugh] Bring the"],
    ["🤭明日はここで👂会いましょう。", "🤭明日はここで"],
  ])("remembers only dispatched packets in a partial clause for %s", async (clause, prefix) => {
    const playback = createSpokenReplyPlayback(
      async (text) => bufferedAudio(Array.from({ length: text.endsWith("?") ? 2 : 10 }, () => Buffer.from(text))),
      MAX_CHARS,
      undefined,
      [],
      { tags: new Set(["laugh", "sigh"]), emoji: true },
    );
    const opening = "Did you hear?";
    playback.push(`${opening} ${clause}`, true);
    playback.end();
    const queued: Buffer[] = [];
    for await (const packet of playback) queued.push(packet);
    const read = () => queued.shift() ?? null;
    for (let index = 0; index < 2; index++) {
      playback.readPacket(read);
      playback.packetDispatched(true);
    }
    expect(playback.completedCurrentClause).toBe(opening);
    for (let index = 2; index < 7; index++) {
      playback.readPacket(read);
      playback.packetDispatched(true);
    }
    playback.readPacket(read);
    expect(playback.completedCurrentClause).toBeUndefined();
    expect(playback.heardText).toBe(`${opening} ${prefix}`);
  });

  it.each([10, 12])("resolves a long pause while the final length of a %i-frame stream is unknown", async (total) => {
    const finish = Promise.withResolvers<void>();
    const playback = createSpokenReplyPlayback(async (clause, emit, signal) => {
      if (clause.startsWith("Next")) return bufferedAudio([Buffer.from("next")]);
      for (let i = 0; i < total; i++) {
        if (i === 8) await finish.promise;
        await emit(Buffer.from([i]), signal, true);
      }
    }, MAX_CHARS);
    playback.push("First bring the lantern. Next take the map.", true);
    playback.end();
    const iterator = playback[Symbol.asyncIterator]();
    for (let i = 0; i < 8; i++) {
      const { value } = await iterator.next();
      playback.readPacket(() => value);
      playback.packetDispatched(true);
    }
    playback.resume(400);
    const paused = playback.readPacket(() => null);
    finish.resolve();
    expect(paused).toEqual(Buffer.from([0xf8, 0xff, 0xfe]));
    const rest: Buffer[] = [];
    for await (const frame of { [Symbol.asyncIterator]: () => iterator }) rest.push(frame);
    expect(playback.readPacket(() => rest.shift() ?? null)).toEqual(
      total === 10 ? Buffer.from("next") : Buffer.from([0]),
    );
  });

  it("finishes a turn that produced no text at all", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => audioFor(clause), MAX_CHARS);
    playback.end();
    expect(await collect(playback)).toEqual([]);
  });
});
