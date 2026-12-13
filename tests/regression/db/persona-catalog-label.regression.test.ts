import { beforeAll, describe, expect, it } from "bun:test";
import { seedPersonasFromCatalog } from "@/db/seed/catalog/personaSeed";
import { personaSections } from "@/db/seed/catalog/personas";
import { configRepository } from "@/utils/db/repositories";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

const HANDED_OVER_LABEL = "メスガキトモリ";
const RENAMED_LABEL = "ツンデレトモリ";

describe.skipIf(!DB_TESTS_AVAILABLE)("persona catalog", () => {
  beforeAll(async () => {
    await setupTestDb();
  });

  it("offers Suzel in the SFW preset picker for every authored locale", async () => {
    const localeCases = [
      ["en-US", "en-US"],
      ["ja", "ja"],
      ["pt-BR", "pt-BR"],
      ["es-419", "es-419"],
      ["es-ES", "es-419"],
      ["zh-TW", "zh-TW"],
      ["vi", "vi"],
      ["zh-CN", "zh-CN"],
    ];
    const missing: string[] = [];
    for (const [locale, expectedLanguage] of localeCases) {
      const rows = await configRepository.loadPresetRowsByLocale(locale, { nsfw: false });
      const suzel = rows?.find((row) => Number(row.preset_lineage_id) === 256);
      if (suzel?.preset_language !== expectedLanguage) missing.push(locale);
    }
    expect(missing).toEqual([]);
  });

  it("seeds separate public attributes and restores visibility on conflict", async () => {
    await seedPersonasFromCatalog(testSql);
    await testSql`DELETE FROM persona_presets WHERE preset_lineage_id = 256 AND preset_language = 'ja'`;
    await testSql`
      UPDATE persona_presets SET preset_attribute_public_flags[2] = false
      WHERE preset_lineage_id = 256 AND preset_language = 'en-US'
    `;
    await seedPersonasFromCatalog(testSql);

    const rows = await testSql<Array<{ persona_preset_name: string; preset_attribute_public_flags: boolean[] }>>`
      SELECT persona_preset_name, preset_attribute_public_flags FROM persona_presets
    `;
    const flags = new Map(rows.map((row) => [row.persona_preset_name, row.preset_attribute_public_flags]));
    const failures: string[] = [];
    for (const { rows: presets } of personaSections) {
      for (const preset of presets) {
        const publicCount = preset.lineageId === 256 ? 3 : 1;
        const expected = preset.attributes.map((_, index) => index < publicCount);
        const actual = flags.get(preset.name);
        if (actual?.length !== expected.length || expected.some((flag, index) => flag !== actual[index])) {
          failures.push(preset.name);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("re-seeds a database that still labels 716/ja with the label 256/ja now owns", async () => {
    await seedPersonasFromCatalog(testSql);

    await testSql`
      DELETE FROM persona_presets WHERE preset_lineage_id = 256 AND preset_language = 'ja'
    `;
    await testSql`
      UPDATE persona_presets
      SET persona_preset_name = ${HANDED_OVER_LABEL}
      WHERE preset_lineage_id = 716 AND preset_language = 'ja'
    `;

    await seedPersonasFromCatalog(testSql);

    const rows = await testSql<Array<{ preset_lineage_id: number | string; persona_preset_name: string }>>`
      SELECT preset_lineage_id, persona_preset_name FROM persona_presets
      WHERE preset_language = 'ja' AND preset_lineage_id IN (256, 716)
      ORDER BY preset_lineage_id
    `;

    expect(rows.map((row) => [Number(row.preset_lineage_id), row.persona_preset_name])).toEqual([
      [256, HANDED_OVER_LABEL],
      [716, RENAMED_LABEL],
    ]);
  });
});
