import { describe, expect, it } from "bun:test";
import { personaSections } from "@/db/seed/catalog/personas";
import { resolveEffectiveUserNaming } from "@/utils/text/userNaming";

describe("official persona naming catalog", () => {
  const personas = personaSections.flatMap((section) => section.rows);
  const rose = personas.find((persona) => persona.lineageId === 4 && persona.language === "en-US");
  const lilya = personas.filter((persona) => persona.lineageId === 3585);

  it("provides the documented English address terms and formatted name", () => {
    expect(rose?.namingConfig.addressTerms).toMatchObject({ neutral: "fam", masculine: "bro", feminine: "sis" });
    const naming = resolveEffectiveUserNaming({
      global: { userNickname: null, prefixOverride: null, suffixOverride: null, addressingStyle: null },
      liveDisplayName: "Mirri",
      persona: lilya.find((persona) => persona.language === "en-US")?.namingConfig,
    });
    expect(naming.formattedName).toBe("Mirri-senpai");
  });

  it("demonstrates the naming macros in sample replies", () => {
    expect(rose?.sampleDialoguesOut.join("\n")).toContain("{user_term}");
    for (const persona of lilya) {
      expect(persona.sampleDialoguesOut.join("\n")).toContain("{user_formatted}");
    }
  });
});
