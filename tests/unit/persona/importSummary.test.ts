import { beforeAll, describe, expect, it } from "bun:test";
import { PRESET_MAX_STRING_LENGTH } from "@/types/preset/presetExport";
import { formatPersonaImportSummary } from "@/utils/persona/importSummary";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";

const DISCORD_EMBED_DESCRIPTION_MAX = 4096;
const PRESET_MAX_TRIGGER_WORDS = 100;

beforeAll(initializeLocalizer);

describe("formatPersonaImportSummary", () => {
  it("keeps the largest importable trigger lists within an embed description", () => {
    const longTriggers = Array.from({ length: PRESET_MAX_TRIGGER_WORDS }, (_, index) =>
      `${index}`.padEnd(PRESET_MAX_STRING_LENGTH, "x"),
    );
    const shortTriggers = Array.from({ length: PRESET_MAX_TRIGGER_WORDS }, (_, index) => `t${index}`);

    const summary = formatPersonaImportSummary("en-US", {
      nickname: "J".repeat(100),
      personaType: "alter",
      triggers: longTriggers,
      skippedTriggers: shortTriggers,
      memories: { mode: "kept", serverCount: 4 },
    });

    expect(summary.length).toBeLessThan(DISCORD_EMBED_DESCRIPTION_MAX);
    expect(summary).toContain(
      localizedCopy("en-US", "commands.persona.import.summary_more_triggers", { count: PRESET_MAX_TRIGGER_WORDS - 1 }),
    );
    expect(summary).toContain(localizedCopy("en-US", "commands.persona.import.summary_memories_kept", { count: 4 }));
  });
});
