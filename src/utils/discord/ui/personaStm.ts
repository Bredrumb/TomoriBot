import { TextInputStyle, type ModalSubmitInteraction } from "discord.js";
import type { StmCategoryRow } from "@/types/db/schema";
import type { RawDiscordComponent } from "@/types/discord/rawApiTypes";
import { MAX_SUMMARY_LENGTH, type ShortTermMemoryEntry } from "@/utils/cache/shortTermMemoryCache";
import { safeSelectOptionText } from "@/utils/discord/ui/modals";
import { localizer } from "@/utils/text/localizer";
import { buildSlugMap } from "@/utils/text/slugifyLabel";
import { renderFencedPreview } from "@/utils/text/textPreview";

export interface PersonaStmView {
  channelId: string | null;
  stmEntry?: ShortTermMemoryEntry;
  stmCategories: StmCategoryRow[];
}

function isSummaryMode(categories: readonly StmCategoryRow[]): boolean {
  return categories.length === 1 && categories[0]?.label.toLowerCase() === "summary";
}

function stmFields({ stmCategories, stmEntry }: PersonaStmView) {
  const summaryMode = isSummaryMode(stmCategories);
  return Array.from(buildSlugMap(stmCategories), ([slug, label]) => ({
    slug,
    label,
    value: (summaryMode ? stmEntry?.summary : stmEntry?.categories?.[slug]) ?? "",
  })).slice(0, 5);
}

export function renderPersonaStmPreview(locale: string, view?: PersonaStmView, budget?: number): string {
  const content = view
    ? stmFields(view)
        .filter(({ value }) => value.trim())
        .map(({ label, value }) =>
          isSummaryMode(view.stmCategories) ? value.trim() : `**${label}:**\n${value.trim()}`,
        )
        .join("\n\n")
    : "";
  return content
    ? renderFencedPreview(locale, content, {
        budget,
        actionLabel: localizer(locale, "commands.config.panel.stm_edit_button"),
      })
    : `> ${localizer(locale, "commands.config.panel.stm_empty")}`;
}

function fieldId(slug: string, nonce: string): string {
  return `stm_cat_${slug}_${nonce}`;
}

export function buildPersonaStmEditModal(locale: string, customId: string, nonce: string, view: PersonaStmView) {
  return {
    custom_id: customId,
    title: safeSelectOptionText(localizer(locale, "commands.config.panel.stm_edit_modal_title"), 45),
    components: stmFields(view).map(
      ({ slug, label, value }): RawDiscordComponent => ({
        type: 18,
        label: safeSelectOptionText(label, 45),
        description: safeSelectOptionText(
          localizer(locale, "commands.config.panel.stm_category_input_description"),
          100,
        ),
        component: {
          type: 4,
          custom_id: fieldId(slug, nonce),
          style: TextInputStyle.Paragraph,
          placeholder: safeSelectOptionText(
            localizer(locale, "commands.config.panel.stm_category_input_placeholder"),
            100,
          ),
          max_length: MAX_SUMMARY_LENGTH,
          required: false,
          value,
        },
      }),
    ),
  };
}

export function readPersonaStmEdit(modal: ModalSubmitInteraction, nonce: string, view: PersonaStmView) {
  const fields = stmFields(view);
  if (modal.fields.fields.size !== fields.length) return null;
  const categories: Record<string, string> = {};
  for (const { slug } of fields) {
    const id = fieldId(slug, nonce);
    if (!modal.fields.fields.has(id)) return null;
    const value = modal.fields.getTextInputValue(id).trim().slice(0, MAX_SUMMARY_LENGTH).toWellFormed();
    if (value) categories[slug] = value;
  }
  return isSummaryMode(view.stmCategories)
    ? { mode: "summary" as const, summary: categories.summary ?? "" }
    : { mode: "categories" as const, categories };
}
