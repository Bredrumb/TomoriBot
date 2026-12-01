import { describe, expect, it } from "bun:test";
import { createSpokenReplyPlayback, prepareSpeechText, takeClause } from "@/utils/voice/spokenReplyPlayback";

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

describe("speech text", () => {
  it("keeps the words and drops the markup", () => {
    const spoken = prepareSpeechText(
      "## Ferry **runs**\n- Take the `06:20` boat\n- See [the schedule](https://example.test/schedule)\n" +
        "||surprise|| <@400000000000000001> and :lantern:\n```ts\nconst x = 1;\n```\n",
    );
    expect(spoken).toBe("Ferry runs Take the 06:20 boat See the schedule and");
  });

  it("stops before a code block that is still streaming", () => {
    expect(prepareSpeechText("Check this: ```ts\nconst x = 1;")).toBe("Check this:");
  });
});

describe("spoken reply playback", () => {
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

  it("finishes a turn that produced no text at all", async () => {
    const playback = createSpokenReplyPlayback(async (clause) => framesFor(clause), MAX_CHARS);
    playback.end();
    expect(await collect(playback)).toEqual([]);
  });
});
