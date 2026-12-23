import { afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { ComponentType, MessageFlags } from "discord.js";
import { promptWithPaginatedModal } from "@/utils/discord/ui/interactionCore";
import { log } from "@/utils/misc/logger";
import { paginatePersonas, personaPageLabel, sortPersonasByName } from "@/utils/persona/personaPages";
import { initializeLocalizer } from "@/utils/text/localizer";
import { expectForEveryLocale, localizedCopy } from "../../helpers/localeCases";
import { createModalPicker } from "../../helpers/modalPicker";
import { collectTextDisplays } from "../../helpers/panelLimits";

beforeAll(initializeLocalizer);

function pages(names: string[], locale = "en-US", size = 25) {
  const personas = names.map((persona_nickname, index) => ({ persona_nickname, persona_id: index + 1 }));
  const result = paginatePersonas(personas, locale, size);
  const collator = new Intl.Collator(locale, { sensitivity: "base", numeric: true });
  expect(result.flatMap((page) => page.personas)).toEqual(
    [...personas].sort((a, b) => collator.compare(a.persona_nickname, b.persona_nickname)),
  );
  for (const page of result) {
    expect(page.personas.length).toBeGreaterThan(0);
    expect(page.personas.length).toBeLessThanOrEqual(size);
    expect([...personaPageLabel(page, locale)].length).toBeLessThanOrEqual(80);
  }
  return result.map((page) => personaPageLabel(page, locale));
}
function names(prefix: string, count: number) {
  return Array.from({ length: count }, (_, i) => prefix + (i + 1));
}
describe("persona pages", () => {
  it("balances adjacent letters without splitting one that fits", () => {
    const alphabet = Array.from("abcdefghijklmnopqrstuvwxyz");
    expect(pages([...alphabet, ...alphabet.slice(0, 10).map((l) => `${l}2`), "k2", "l2", "m2", "n2"])).toEqual([
      "A-J",
      "K-Z",
    ]);
    expect(pages([...names("L", 10), ...names("M", 24), ...names("N", 10)])).toEqual(["L", "M", "N"]);
    expect(pages([...names("A", 6), ...names("B", 4), ...names("C", 4), ...names("D", 6)], "en-US", 10)).toEqual([
      "A-B",
      "C-D",
    ]);
  });
  it("uses longer prefixes only within oversized letters", () => {
    expect(
      pages([
        ...names("ar", 12),
        ...names("au", 12),
        ...names("av", 23),
        ...names("aw", 23),
        ...names("B", 10),
        ...names("C", 10),
      ]),
    ).toEqual(["Ar-Au", "Av", "Aw", "B-C"]);
  });
  it("keeps numeric runs and joined emoji intact", () => {
    const emoji = "🧑🏽‍🚀";
    expect(pages(names("persona ", 40).reverse())).toEqual(["Persona 1-Persona 20", "Persona 21-Persona 40"]);
    expect(pages(names(emoji, 40))).toEqual([`${emoji}1-${emoji}20`, `${emoji}21-${emoji}40`]);
    expect(
      sortPersonasByName([{ persona_nickname: "A10" }, { persona_nickname: "a2" }], "en-US")[0].persona_nickname,
    ).toBe("a2");
  });
  it("keeps equal initial letters together and terminates for equivalent names", () => {
    expect(pages([...names("e", 10), ...names("É", 10), ...names("f", 10)])).toEqual(["E", "F"]);
    expect(pages(Array.from({ length: 40 }, (_, i) => (i % 2 ? "E\u0301" : "e")))).toEqual(["E", "E"]);
    expect(pages(names("🧑🏽‍🚀".repeat(10), 40))[0]).toEndWith("...");
  });
  it("keeps matching prefixes together across interleaved names", () => {
    expectForEveryLocale((locale) => {
      for (const prefix of ["", "A"]) {
        const matching = [...names(`${prefix}ab`, 12), ...names(`${prefix}az`, 13)];
        const interleaved = `${prefix}Ægir`;
        const personas = [...matching.slice(0, 12), interleaved, ...matching.slice(12)].map(
          (persona_nickname, index) => ({ persona_nickname, persona_id: index + 1 }),
        );
        const label = prefix ? "Aa" : "A";
        expect(paginatePersonas(personas, locale, 25)).toEqual([
          { first: label, last: label, personas: [...personas.slice(0, 12), ...personas.slice(13)] },
          { first: `${prefix}Æ`, last: `${prefix}Æ`, personas: [personas[12]] },
        ]);
      }
    });
  });
  it("uses local name order and preserves spelling", () => {
    for (const [locale, letters] of [
      ["ja", "さあか"],
      ["zh-CN", "张李王"],
      ["zh-TW", "陳周林"],
      ["vi", "ĐĂÂ"],
    ]) {
      const expected = Array.from(letters).sort(
        new Intl.Collator(locale, { sensitivity: "base", numeric: true }).compare,
      );
      expect(
        pages(
          Array.from(letters).flatMap((l) => names(l, 15)),
          locale,
        ),
      ).toEqual(expected);
    }
  });
  it("places a thousand names exactly once", () => {
    expect(pages(names("Persona ", 1000).reverse())).toEqual(
      Array.from({ length: 40 }, (_, i) => `Persona ${25 * i + 1}-Persona ${25 * i + 25}`),
    );
  });
});

describe("modal page buttons", () => {
  let picker: ReturnType<typeof createModalPicker>;
  beforeEach(() => {
    picker = createModalPicker();
  });
  afterEach(() => picker.restore());
  const questionKey = "commands.compact.save_as_doc_persona_question";
  function open(count = 2, submission: "reply" | "replace" = "reply") {
    return promptWithPaginatedModal(picker.interaction, "en-US", {
      modalCustomId: "test",
      modalTitleKey: "commands.compact.save_as_doc_modal_title",
      questionKey,
      submission,
      pages: Array.from({ length: count }, (_, index) => ({
        label: String(index + 1),
        components: [
          { customId: "field", labelKey: "commands.compact.save_as_doc_name_label", value: String(index + 1) },
        ],
      })),
    });
  }
  it.each(["reply", "replace"] as const)("keeps the first submission and its %s receipt", async (mode) => {
    const result = open(2, mode);
    await picker.tick();
    expect(picker.current()).toMatchObject({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
    expect(collectTextDisplays(picker.current())).toEqual([`### ${localizedCopy("en-US", questionKey)}`]);
    await picker.press("range_0");
    await picker.press("range_0");
    await picker.press("range_1");
    expect(new Set(picker.forms.map((form) => form.custom_id)).size).toBe(3);
    expect(picker.forms.map((form) => form.components[0].component?.value)).toEqual(["1", "1", "2"]);
    const winner = picker.submit(2);
    const concurrent = picker.submit(1);
    const selected = await result;
    expect(selected.outcome).toBe("submit");
    expect(selected.interaction?.id).toBe(winner.id);
    expect(winner.deferred).toBe(mode === "replace");
    const receipt = { components: [{ type: ComponentType.TextDisplay, content: "Saved" }] };
    if (mode === "replace") {
      await winner.editReply(receipt);
    } else {
      await winner.reply({ ...receipt, flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
    }
    const loser = picker.submit(0);
    await picker.tick();
    expect(concurrent.calls.map((call) => call.method)).toEqual(["deferUpdate"]);
    expect(loser.calls.map((call) => call.method)).toEqual(["deferUpdate"]);
    if (mode === "replace") {
      expect(picker.current()).toEqual(receipt);
      expect(picker.webhook.deleteMessage).not.toHaveBeenCalled();
    } else {
      expect(winner.replies).toEqual([{ ...receipt, flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 }]);
      expect(picker.current()).toBeUndefined();
      expect(picker.webhook.deleteMessage).toHaveBeenCalledTimes(1);
    }
    expect(picker.webhook.editMessage).not.toHaveBeenCalled();
  });
  it.each([undefined, "other"])("refuses a missing or off-page selection %s", async (value) => {
    const result = promptWithPaginatedModal(picker.interaction, "en-US", {
      modalCustomId: "test",
      modalTitleKey: "commands.compact.save_as_doc_modal_title",
      questionKey,
      submission: "reply",
      pages: ["visible", "other"].map((label) => ({
        label,
        components: [
          {
            customId: "persona",
            labelKey: "commands.compact.save_as_doc_persona_label",
            required: true,
            options: [{ label, value: label }],
          },
        ],
      })),
    });
    await picker.tick();
    await picker.press("range_0");
    const submission = picker.submit(0, value);
    expect((await result).outcome).toBe("error");
    expect(JSON.stringify(submission.replies)).toContain(
      localizedCopy("en-US", "general.errors.invalid_option_description"),
    );
    expect(picker.buttons()).toHaveLength(0);
  });
  it.each(["reply", "replace"] as const)("acknowledges a %s submission after cancellation", async (mode) => {
    const result = open(2, mode);
    await picker.tick();
    await picker.press("range_0");
    await picker.press("cancel");
    expect((await result).outcome).toBe("cancelled");
    const loser = picker.submit(0);
    await picker.tick();
    expect(loser.calls.map((call) => call.method)).toEqual(["deferUpdate"]);
    expect(collectTextDisplays(picker.current())).toEqual([localizedCopy("en-US", "general.pagination.cancelled")]);
    expect(picker.buttons()).toHaveLength(0);
    expect(picker.webhook.editMessage).toHaveBeenCalledTimes(1);
    expect(picker.webhook.deleteMessage).not.toHaveBeenCalled();
  });
  it("lets a form outlive the button collector", async () => {
    const result = open();
    await picker.tick();
    await picker.press("range_1");
    picker.expire();
    picker.submit(0);
    expect((await result).outcome).toBe("submit");
    await picker.tick();
    expect(picker.buttons()).toHaveLength(0);
  });
  it("times out quietly after the last abandoned form expires", async () => {
    const warn = spyOn(log, "warn");
    try {
      const result = open();
      await picker.tick();
      await picker.press("range_1");
      picker.expire();
      picker.close(0);
      expect((await result).outcome).toBe("timeout");
      expect(picker.buttons()).toHaveLength(0);
      expect(collectTextDisplays(picker.current())).toEqual([localizedCopy("en-US", "general.pagination.timeout")]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
  it.each([20, 21])("only navigates across messages when necessary for %i pages", async (count) => {
    const result = open(count);
    await picker.tick();
    expect(picker.buttons()).toHaveLength(count === 20 ? 21 : 23);
    if (count === 21) {
      await picker.press("next");
      expect(picker.buttons()[0].label).toBe("21");
      await picker.press("previous");
      expect(picker.buttons()[0].label).toBe("1");
    }
    picker.expire();
    expect((await result).outcome).toBe("timeout");
    expect(picker.buttons()).toHaveLength(0);
  });
  it("returns the submission before a failed deletion finishes", async () => {
    const deletion = Promise.withResolvers<void>();
    picker.webhook.deleteMessage.mockImplementation(() => deletion.promise);
    const warn = spyOn(log, "warn").mockImplementation(() => {});
    try {
      const result = open();
      await picker.tick();
      await picker.press("range_0");
      picker.submit(0);
      expect((await result).outcome).toBe("submit");
      deletion.reject(new Error("fixture"));
      await picker.tick();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
