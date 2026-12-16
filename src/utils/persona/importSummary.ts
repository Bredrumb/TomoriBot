import type { PersonaBundle } from "@/utils/persona/personaBundleArchive";
import { localizer } from "@/utils/text/localizer";

export type ImportedMemories = { mode: "fresh" } | { mode: "not_carried" } | { mode: "kept"; serverCount: number };
export type ImportedExpressions = { restored: number; skipped: number };

export interface PersonaImportSummary {
  nickname: string;
  personaType: "main" | "alter";
  triggers: readonly string[];
  skippedTriggers?: readonly string[];
  attributeCount?: number;
  dialogueCount?: number;
  bundle?: PersonaBundle;
  expressions?: ImportedExpressions;
  lorebookEntryCount?: number;
  memories?: ImportedMemories;
}

const TRIGGER_LIST_MAX_CHARS = 300;

export function formatTriggerList(locale: string, triggers: readonly string[]): string {
  const shown: string[] = [];
  let length = 0;
  for (const trigger of triggers) {
    const nextLength = length + (shown.length > 0 ? 2 : 0) + trigger.length;
    if (nextLength > TRIGGER_LIST_MAX_CHARS) break;
    shown.push(trigger);
    length = nextLength;
  }
  if (shown.length === 0) shown.push(`${triggers[0].slice(0, TRIGGER_LIST_MAX_CHARS)}…`);
  const hiddenCount = triggers.length - shown.length;
  const list = shown.join(", ");
  return hiddenCount > 0
    ? `${list} ${localizer(locale, "commands.persona.import.summary_more_triggers", { count: hiddenCount })}`
    : list;
}

function formatBundleMedia(locale: string, bundle: PersonaBundle, restoredExpressions: number): string | null {
  const media = [
    ...(bundle.sprites.length > 0
      ? [localizer(locale, "commands.persona.import.summary_media_sprites", { count: bundle.sprites.length })]
      : []),
    ...(bundle.characterReference
      ? [localizer(locale, "commands.persona.import.summary_media_character_reference")]
      : []),
    ...(bundle.voice ? [localizer(locale, "commands.persona.import.summary_media_voice")] : []),
    ...(restoredExpressions > 0
      ? [localizer(locale, "commands.persona.import.summary_media_custom_expressions", { count: restoredExpressions })]
      : []),
  ];
  if (media.length === 0) return null;
  return localizer(locale, "commands.persona.import.summary_media", {
    items: new Intl.ListFormat(locale, { type: "conjunction", style: "narrow" }).format(media),
  });
}

export function formatPersonaImportSummary(locale: string, summary: PersonaImportSummary): string {
  const bullets: string[] = [];
  if (summary.triggers.length > 0) {
    bullets.push(
      localizer(locale, "commands.persona.import.summary_triggers", {
        triggers: formatTriggerList(locale, summary.triggers),
      }),
    );
  }
  if (summary.skippedTriggers && summary.skippedTriggers.length > 0) {
    bullets.push(
      localizer(locale, "commands.persona.import.summary_skipped_triggers", {
        triggers: formatTriggerList(locale, summary.skippedTriggers),
      }),
    );
  }
  if (summary.attributeCount !== undefined && summary.dialogueCount !== undefined) {
    bullets.push(
      localizer(locale, "commands.persona.import.summary_personality", {
        attribute_count: summary.attributeCount,
        dialogue_count: summary.dialogueCount,
      }),
    );
  }
  const media = summary.bundle ? formatBundleMedia(locale, summary.bundle, summary.expressions?.restored ?? 0) : null;
  if (media) bullets.push(media);
  if (summary.expressions?.skipped) {
    bullets.push(
      localizer(locale, "commands.persona.import.summary_custom_expressions_skipped", {
        count: summary.expressions.skipped,
      }),
    );
  }
  if (summary.lorebookEntryCount) {
    bullets.push(localizer(locale, "commands.persona.import.summary_lorebook", { count: summary.lorebookEntryCount }));
  }
  if (summary.memories?.mode === "fresh") {
    bullets.push(localizer(locale, "commands.persona.import.summary_memories_fresh"));
  } else if (summary.memories?.mode === "not_carried") {
    bullets.push(localizer(locale, "commands.persona.import.summary_memories_not_carried"));
  } else if (summary.memories) {
    bullets.push(
      localizer(locale, "commands.persona.import.summary_memories_kept", { count: summary.memories.serverCount }),
    );
  }

  const header =
    summary.personaType === "main"
      ? localizer(locale, "commands.persona.import.summary_main_header", { nickname: summary.nickname })
      : localizer(locale, "commands.persona.import.summary_alter_header", { nickname: summary.nickname });
  return bullets.length > 0 ? `${header}\n\n${bullets.map((bullet) => `- ${bullet}`).join("\n")}` : header;
}
