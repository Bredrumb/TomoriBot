import { describe, expect, test } from "bun:test";
import { buildPresetPrompt } from "@/providers/utils/presetCommon";

describe("preset prompt inputs", () => {
  const base = {
    characterName: "Juno",
    characterDescription: "A careful archivist.",
    speechExamples: "Measured and precise.",
  };
  const caption = "Tall, silver hair, green coat.";
  const card = '{"attribute_list":["card"]}';

  test("keeps the uploaded card and vision caption in separate sections", () => {
    const prompt = buildPresetPrompt({ ...base, appearanceDescription: caption, existingPresetContext: card });
    const sections = prompt.split("\n\n");

    expect(sections).toContain(card);
    expect(sections.indexOf(caption)).toBeGreaterThan(sections.indexOf(card) + 1);
  });

  test("treats blank card and caption inputs as absent", () => {
    expect(buildPresetPrompt({ ...base, appearanceDescription: " ", existingPresetContext: "\n" })).toBe(
      buildPresetPrompt(base),
    );
  });

  test("requests a search only when the provider still needs to perform it", () => {
    const withCaption = { ...base, appearanceDescription: caption };
    const baseline = buildPresetPrompt(withCaption);
    const search = { ...withCaption, useWebSearch: true };

    expect(baseline.split("\n\n")).toContain(caption);
    expect(baseline).not.toMatch(/\bsearch\b/i);
    expect(buildPresetPrompt(search)).toMatch(/\bsearch\b/i);
    expect(buildPresetPrompt(search, { webSearchResultsProvided: true })).toBe(baseline);
  });
});
