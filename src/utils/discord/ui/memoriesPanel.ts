import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
  TextInputStyle,
  type ActionRowData,
  type ButtonComponentData,
  type ComponentInContainerData,
  type SelectMenuComponentOptionData,
  type StringSelectMenuComponentData,
  type TextDisplayComponentData,
  type TopLevelComponentData,
} from "discord.js";
import type { ServerMemoryRow, TomoriState } from "@/types/db/schema";
import type { ModalCheckboxGroupField } from "@/types/discord/modal";
import type { RawDiscordComponent } from "@/types/discord/rawApiTypes";
import type { PanelReadStatus, PanelReceipt } from "@/types/discord/panel";
import { resolveRangeSelection } from "@/utils/discord/interactions/panelController";
import {
  buildMemoriesRouteId,
  buildMemoriesRouteSegments,
  MEMORIES_ROUTE_NAMESPACE,
  MEMORIES_ROUTE_VERSION,
  type MemoriesCategory,
} from "@/utils/discord/memoriesPanelCatalog";
import type { DocumentChunkRow, DocumentListRow } from "@/utils/discord/interactions/memoriesDocumentOperations";
import type { LorebookEntryRow, ServerLorebook } from "@/modules/lorebooks/db/types";
import { buildLorebookPanelSection, type LorebookPanelPage } from "@/modules/lorebooks/discord/panelSection";
import {
  buildCategoryButtonRow,
  buildChannelScopeLine,
  buildOptionalThumbnailSection,
  buildPanelContainer,
  buildPanelReceiptContainer,
  buildPaginationRow,
  buildStateControlRow,
  withLinePrefix,
} from "@/utils/discord/ui/panel";
import { buildChannelScopeField } from "@/utils/discord/ui/channelScopeField";
import { renderPersonaStmPreview, type PersonaStmView } from "@/utils/discord/ui/personaStm";
import { DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX, DISCORD_TEXT_INPUT_MAX } from "@/utils/discord/ui/componentsV2Limits";
import { measureFormattedPanelTextLength, renderPanelContentBlock } from "@/utils/discord/ui/panelProse";
import { safeSelectOptionText } from "@/utils/discord/ui/modals";
import { getMemoryLimits } from "@/utils/misc/memoryLimits";
import { getDiscordTextLength } from "@/utils/text/discordTextLimits";
import { statusNote } from "@/utils/discord/ui/statusTitle";
import { localizer } from "@/utils/text/localizer";
import { groupPersonasByLineage, personaRepresentativeForLineage } from "@/utils/persona/lineage";

export const MEMORIES_CATEGORY_LOCALE_KEYS: Record<MemoriesCategory, string> = {
  memories: "commands.memories.category_memories",
  documents: "commands.memories.category_documents",
  lorebooks: "commands.memories.category_lorebooks",
  stm: "commands.memories.category_stm",
};

export const MAX_SERVER_MEMORY_PAGE_SIZE = 24;
export const MAX_DOCUMENT_PAGE_SIZE = 24;
export const MAX_STM_OPTIONS_PER_GROUP = 10;
const MAX_STM_GROUPS = 5;
// Shared ceiling for modal builder and submit handler because the submit route derives cleared entries from presented
// rows and a mismatch would wipe unshown entries.
export const MAX_STM_MANAGEABLE_ENTRIES = MAX_STM_OPTIONS_PER_GROUP * MAX_STM_GROUPS;
const PERSONA_SELECT_MAX_OPTIONS = 25;

const memoryLimits = getMemoryLimits();

export function buildServerMemoryModalFieldId(field: "content" | "file" | "channels", nonce: string): string {
  return `${field}_${nonce}`;
}

export function buildDocumentModalFieldId(field: "name" | "file" | "channels" | "content", nonce: string): string {
  return `${field}_${nonce}`;
}

export function buildStmCheckboxFieldId(groupIndex: number, nonce: string): string {
  return `stm_${groupIndex}_${nonce}`;
}

function buildDocumentChannelScopeField(
  locale: string,
  nonce: string,
  channelScope: readonly string[] | null,
): RawDiscordComponent[] {
  return buildChannelScopeField(
    locale,
    buildDocumentModalFieldId("channels", nonce),
    "commands.memories.document_channels_label",
    "commands.memories.document_channels_description",
    channelScope,
  );
}

function buildServerMemoryChannelScopeField(
  locale: string,
  nonce: string,
  channelScope: readonly string[] | null,
): RawDiscordComponent[] {
  return buildChannelScopeField(
    locale,
    buildServerMemoryModalFieldId("channels", nonce),
    "commands.memories.modal_channels_label",
    "commands.memories.modal_channels_description",
    channelScope,
  );
}

export function buildAddDocumentModal(
  locale: string,
  personaId: number,
  nonce: string,
  channelScope: readonly string[] | null,
): { custom_id: string; title: string; components: RawDiscordComponent[] } {
  const limits = getMemoryLimits();
  return {
    custom_id: buildMemoriesRouteId({ action: "document-add-submit", locale, personaId, nonce }),
    title: safeSelectOptionText(localizer(locale, "commands.memories.document_add_modal_title"), 45),
    components: [
      {
        type: ComponentType.Label,
        label: safeSelectOptionText(localizer(locale, "commands.memories.document_name_label"), 45),
        component: {
          type: ComponentType.TextInput,
          custom_id: buildDocumentModalFieldId("name", nonce),
          style: TextInputStyle.Short,
          max_length: 64,
          required: true,
        },
      },
      {
        type: ComponentType.Label,
        label: safeSelectOptionText(localizer(locale, "commands.memories.document_file_label"), 45),
        description: safeSelectOptionText(
          localizer(locale, "commands.memories.document_file_description", { max: limits.maxDocumentSizeMB }),
          100,
        ),
        component: {
          type: ComponentType.FileUpload,
          custom_id: buildDocumentModalFieldId("file", nonce),
          min_values: 1,
          max_values: 1,
          required: true,
        },
      },
      ...buildDocumentChannelScopeField(locale, nonce, channelScope),
    ],
  };
}

export function buildVectorizeMemoryModal(
  locale: string,
  lineageId: number,
  personaId: number,
  memoryId: number,
  content: string,
  channelScope: readonly string[] | null,
  nonce: string,
): { custom_id: string; title: string; components: RawDiscordComponent[] } {
  return {
    custom_id: buildMemoriesRouteId({
      action: "vectorize-submit",
      locale,
      lineageId,
      personaId,
      memoryId,
      nonce,
    }),
    title: safeSelectOptionText(localizer(locale, "commands.memories.vectorize_modal_title"), 45),
    components: [
      {
        type: ComponentType.Label,
        label: safeSelectOptionText(localizer(locale, "commands.memories.vectorize_content_label"), 45),
        component: {
          type: ComponentType.TextInput,
          custom_id: buildDocumentModalFieldId("content", nonce),
          style: TextInputStyle.Paragraph,
          value: content,
          max_length: memoryLimits.maxMemoryLength,
          required: true,
        },
      },
      {
        type: ComponentType.Label,
        label: safeSelectOptionText(localizer(locale, "commands.memories.document_name_label"), 45),
        component: {
          type: ComponentType.TextInput,
          custom_id: buildDocumentModalFieldId("name", nonce),
          style: TextInputStyle.Short,
          max_length: 64,
          required: true,
        },
      },
      ...buildDocumentChannelScopeField(locale, nonce, channelScope),
    ],
  };
}

export function buildEditDocumentChunkModal(
  locale: string,
  personaId: number,
  documentId: number,
  chunkIdx: number,
  content: string,
  channelScope: readonly string[] | null,
  nonce: string,
): { custom_id: string; title: string; components: RawDiscordComponent[] } {
  return {
    custom_id: buildMemoriesRouteId({
      action: "document-chunk-edit-submit",
      locale,
      personaId,
      documentId,
      chunkIdx,
      nonce,
    }),
    title: safeSelectOptionText(localizer(locale, "commands.memories.document_chunk_edit_title"), 45),
    components: [
      {
        type: ComponentType.Label,
        label: safeSelectOptionText(localizer(locale, "commands.memories.document_chunk_content_label"), 45),
        component: {
          type: ComponentType.TextInput,
          custom_id: buildDocumentModalFieldId("content", nonce),
          style: TextInputStyle.Paragraph,
          value: content,
          max_length: 4000,
          required: true,
        },
      },
      ...buildDocumentChannelScopeField(locale, nonce, channelScope),
    ],
  };
}

export interface StmPanelEntry {
  channelId: string;
  channelName?: string;
  personaId?: number | null;
  personaName: string;
  summary?: string;
  lastUpdated: number;
}

function checkboxGroupToRaw(locale: string, field: ModalCheckboxGroupField): RawDiscordComponent {
  return {
    type: ComponentType.Label,
    label: safeSelectOptionText(localizer(locale, field.labelKey), 45),
    description: field.descriptionKey ? safeSelectOptionText(localizer(locale, field.descriptionKey), 100) : undefined,
    component: {
      type: ComponentType.CheckboxGroup,
      custom_id: field.customId,
      min_values: field.minValues,
      max_values: field.maxValues,
      required: field.required,
      options: field.options,
    },
  };
}

export function buildServerStmModal(
  locale: string,
  entries: StmPanelEntry[],
  fingerprint: string,
): { custom_id: string; title: string; components: RawDiscordComponent[] } {
  const groups: ModalCheckboxGroupField[] = [];
  for (let start = 0; start < entries.length; start += MAX_STM_OPTIONS_PER_GROUP) {
    const groupIndex = Math.floor(start / MAX_STM_OPTIONS_PER_GROUP);
    groups.push({
      kind: "checkboxGroup",
      customId: buildStmCheckboxFieldId(groupIndex, fingerprint),
      labelKey:
        groupIndex === 0 ? "commands.memories.stm_checkbox_label" : "commands.memories.stm_checkbox_label_continued",
      descriptionKey: groupIndex === 0 ? "commands.memories.stm_checkbox_description" : undefined,
      minValues: 0,
      required: false,
      options: entries.slice(start, start + MAX_STM_OPTIONS_PER_GROUP).map((entry) => ({
        label: safeSelectOptionText(`${entry.personaName} - #${entry.channelName ?? entry.channelId}`, 100),
        value: buildMemoriesRouteId({
          action: "stm-entry",
          locale,
          channelId: entry.channelId,
          personaId: entry.personaId ?? 0,
        }),
        description: entry.summary ? safeSelectOptionText(entry.summary.replace(/\s+/g, " "), 100) : undefined,
        default: true,
      })),
    });
  }
  return {
    custom_id: buildMemoriesRouteId({ action: "stm-submit", locale, nonce: fingerprint }),
    title: safeSelectOptionText(localizer(locale, "commands.memories.stm_modal_title"), 45),
    components: groups.map((group) => checkboxGroupToRaw(locale, group)),
  };
}

export function buildAddServerMemoryModal(
  locale: string,
  lineageId: number,
  nonce: string,
  channelScope: readonly string[] | null,
): { custom_id: string; title: string; components: RawDiscordComponent[] } {
  return {
    custom_id: buildMemoriesRouteId({ action: "add-submit", locale, lineageId, nonce }),
    title: safeSelectOptionText(localizer(locale, "commands.memories.add_modal_title"), 45),
    components: [
      {
        type: 18,
        label: safeSelectOptionText(localizer(locale, "commands.memories.modal_content_label"), 45),
        description: safeSelectOptionText(localizer(locale, "commands.memories.modal_content_placeholder"), 100),
        component: {
          type: 4,
          custom_id: buildServerMemoryModalFieldId("content", nonce),
          style: TextInputStyle.Paragraph,
          placeholder: safeSelectOptionText(localizer(locale, "commands.memories.modal_content_placeholder"), 100),
          max_length: memoryLimits.maxMemoryLength,
          required: false,
        },
      },
      {
        type: 18,
        label: safeSelectOptionText(localizer(locale, "commands.memories.modal_file_label"), 45),
        description: safeSelectOptionText(localizer(locale, "commands.memories.modal_file_description"), 100),
        component: {
          type: 19,
          custom_id: buildServerMemoryModalFieldId("file", nonce),
          min_values: 0,
          max_values: 1,
          required: false,
        },
      },
      ...buildServerMemoryChannelScopeField(locale, nonce, channelScope),
    ],
  };
}

export function buildEditServerMemoryModal(
  locale: string,
  lineageId: number,
  memoryId: number,
  content: string,
  channelScope: readonly string[] | null,
  nonce: string,
): { custom_id: string; title: string; components: RawDiscordComponent[] } {
  return {
    custom_id: buildMemoriesRouteId({ action: "edit-submit", locale, lineageId, memoryId, nonce }),
    title: safeSelectOptionText(localizer(locale, "commands.memories.edit_modal_title"), 45),
    components: [
      {
        type: 18,
        label: safeSelectOptionText(localizer(locale, "commands.memories.modal_content_label"), 45),
        description: safeSelectOptionText(localizer(locale, "commands.memories.modal_content_placeholder"), 100),
        component: {
          type: 4,
          custom_id: buildServerMemoryModalFieldId("content", nonce),
          style: TextInputStyle.Paragraph,
          placeholder: safeSelectOptionText(localizer(locale, "commands.memories.modal_content_placeholder"), 100),
          value: content,
          max_length: memoryLimits.maxMemoryLength,
          required: true,
        },
      },
      ...buildServerMemoryChannelScopeField(locale, nonce, channelScope),
    ],
  };
}

function describeServerLineageMemories(locale: string, count: number | undefined, personaCount: number): string {
  const memoryCount = count ?? 0;
  const singular = memoryCount === 1;
  if (personaCount > 1) {
    return localizer(
      locale,
      singular ? "commands.memories.persona_memory_count_one_shared" : "commands.memories.persona_memory_count_shared",
      { count: memoryCount, personas: personaCount },
    );
  }
  return localizer(
    locale,
    singular ? "commands.memories.persona_memory_count_one" : "commands.memories.persona_memory_count",
    { count: memoryCount },
  );
}

type MemoriesPanelPage =
  | { kind: "main"; selectedMemoryId?: number; rangeIndex?: number; personaRangeIndex?: number }
  | { kind: "remove"; memoryId: number }
  | { kind: "vectorize"; memoryId: number; personaId: number }
  | {
      kind: "documents";
      selectedDocumentId?: number;
      chunkIdx?: number;
      rangeIndex?: number;
      personaRangeIndex?: number;
    }
  | { kind: "document-remove"; documentId: number; historyOnly: boolean }
  | { kind: "document-chunk-remove"; documentId: number; chunkIdx: number }
  | LorebookPanelPage;

export interface MemoriesPanelPayload {
  components: TopLevelComponentData[];
  flags: MessageFlags.IsComponentsV2;
}

export interface MemoriesPanelRenderInput {
  locale: string;
  category: MemoriesCategory;
  selectedLineageId: number;
  personas: TomoriState[];
  memoryCountsByLineage?: ReadonlyMap<number, number>;
  selectedPersonaAvatarUrl?: string | null;
  memories: ServerMemoryRow[];
  selectedDocumentPersonaId?: number;
  documents?: DocumentListRow[];
  documentCount?: number;
  documentChunkCount?: number;
  mismatchedEmbeddingDocuments?: number;
  documentChunks?: DocumentChunkRow[];
  documentCountsByPersona?: ReadonlyMap<number, number>;
  eligibleHistoryPersonaIds?: ReadonlySet<number>;
  channelScopeAvailable?: boolean;
  lorebookCollections?: readonly ServerLorebook[];
  lorebookEntries?: readonly LorebookEntryRow[];
  lorebookCounts?: ReadonlyMap<number | null, number> | null;
  stmEntries?: StmPanelEntry[];
  stmView?: PersonaStmView & { personaId: number };
  stmCount?: number;
  memteachingEnabled?: boolean;
  canManage: boolean;
  readStatus: PanelReadStatus;
  page: MemoriesPanelPage;
  receipt?: PanelReceipt;
}

function buildPayload(components: ComponentInContainerData[], receipt?: PanelReceipt): MemoriesPanelPayload {
  const topLevelComponents: TopLevelComponentData[] = [];
  topLevelComponents.push(buildPanelContainer(components));
  if (receipt) {
    topLevelComponents.push(buildPanelReceiptContainer(receipt));
  }
  return {
    components: topLevelComponents,
    flags: MessageFlags.IsComponentsV2,
  };
}

function measureReceiptTextLength(receipt?: PanelReceipt): number {
  if (!receipt) return 0;
  return measureFormattedPanelTextLength(buildPanelReceiptContainer(receipt));
}

function measurePanelTextLength(content: string): number {
  return measureFormattedPanelTextLength({ type: ComponentType.TextDisplay, content });
}

function buildRetryRow(
  locale: string,
  category: MemoriesCategory,
  lineageId?: number,
): ActionRowData<ButtonComponentData> {
  return {
    type: ComponentType.ActionRow,
    components: [
      {
        type: ComponentType.Button,
        style: ButtonStyle.Secondary,
        customId: buildMemoriesRouteId({ action: "retry", locale, category, lineageId }),
        label: localizer(locale, "commands.memories.retry"),
      },
    ],
  };
}

function buildPersonaPicker(input: MemoriesPanelRenderInput, selectedPersonaId: number): ComponentInContainerData[] {
  const { locale, personas, page, category } = input;
  const entries = personas.filter((persona) => persona.persona_id);
  const selectedIndex = entries.findIndex((persona) => persona.persona_id === selectedPersonaId);
  const requestedRange = page.kind === "documents" || page.kind === "main" ? page.personaRangeIndex : undefined;
  const range = resolveRangeSelection(
    entries,
    requestedRange ?? Math.floor(selectedIndex / PERSONA_SELECT_MAX_OPTIONS),
    PERSONA_SELECT_MAX_OPTIONS,
  );
  if (!range.visibleItems.length) return [];

  const options: SelectMenuComponentOptionData[] = range.visibleItems.map((persona) => {
    const personaId = persona.persona_id as number;
    const option = {
      label: safeSelectOptionText(persona.persona_nickname, 100),
      value: String(personaId),
      default: personaId === selectedPersonaId,
    };
    if (category === "stm") return option;
    const count = input.documentCountsByPersona?.get(personaId) ?? 0;
    const hasHistory = input.eligibleHistoryPersonaIds?.has(personaId) ?? false;
    return {
      ...option,
      description: safeSelectOptionText(
        count === 0
          ? localizer(locale, "commands.memories.document_persona_empty")
          : localizer(
              locale,
              hasHistory
                ? count === 1
                  ? "commands.memories.document_persona_count_one_history"
                  : "commands.memories.document_persona_count_history"
                : count === 1
                  ? "commands.memories.document_persona_count_one"
                  : "commands.memories.document_persona_count",
              { count },
            ),
        100,
      ),
    };
  });
  const disabled = input.readStatus !== "fresh";
  const rows: ComponentInContainerData[] = [
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.StringSelect,
          customId: buildMemoriesRouteId({
            action: category === "stm" ? "stm-persona-select" : "document-persona-select",
            locale,
            personaId: selectedPersonaId,
          }),
          placeholder:
            category === "stm"
              ? safeSelectOptionText(
                  entries[selectedIndex]?.persona_nickname ??
                    localizer(locale, "commands.memories.persona_select_placeholder"),
                  150,
                )
              : localizer(locale, "commands.memories.document_persona_placeholder"),
          options,
          disabled,
        },
      ],
    },
  ];
  const paginationRow = buildPaginationRow({
    locale,
    rangeIndex: range.rangeIndex,
    rangeCount: range.rangeCount,
    namespace: MEMORIES_ROUTE_NAMESPACE,
    version: MEMORIES_ROUTE_VERSION,
    disabled,
    buildSegments: {
      page: (rangeIndex) =>
        buildMemoriesRouteSegments({
          action: category === "stm" ? "stm-persona-page" : "document-persona-page",
          locale,
          personaId: selectedPersonaId,
          rangeIndex,
        }),
    },
  });
  if (paginationRow) rows.push(paginationRow);
  return rows;
}

export function buildMemoriesPanelPayload(input: MemoriesPanelRenderInput): MemoriesPanelPayload {
  const {
    locale,
    category,
    selectedLineageId,
    personas,
    memoryCountsByLineage,
    selectedPersonaAvatarUrl,
    memories,
    canManage,
    readStatus,
    page,
    receipt,
  } = input;
  const writesDisabled = readStatus !== "fresh";

  const categoryButtons = buildCategoryButtonRow(
    [
      {
        id: "memories",
        label: localizer(locale, MEMORIES_CATEGORY_LOCALE_KEYS.memories),
        customId: buildMemoriesRouteId({ action: "category", locale, category: "memories" }),
      },
      {
        id: "documents",
        label: localizer(locale, MEMORIES_CATEGORY_LOCALE_KEYS.documents),
        customId: buildMemoriesRouteId({ action: "category", locale, category: "documents" }),
      },
      {
        id: "lorebooks",
        label: localizer(locale, MEMORIES_CATEGORY_LOCALE_KEYS.lorebooks),
        customId: buildMemoriesRouteId({ action: "category", locale, category: "lorebooks" }),
      },
      {
        id: "stm",
        label: localizer(locale, MEMORIES_CATEGORY_LOCALE_KEYS.stm),
        customId: buildMemoriesRouteId({ action: "category", locale, category: "stm" }),
      },
    ],
    category,
    readStatus === "unavailable",
  );

  const components: ComponentInContainerData[] = [
    categoryButtons,
    { type: ComponentType.Separator, divider: true, spacing: 1 },
  ];

  if (readStatus === "unavailable") {
    components.push(
      {
        type: ComponentType.TextDisplay,
        content: `### ${localizer(locale, "commands.memories.unavailable")}`,
      },
      {
        type: ComponentType.TextDisplay,
        content: withLinePrefix("-# ", localizer(locale, "commands.memories.stale_warning")),
      },
      buildRetryRow(locale, category, selectedLineageId || undefined),
    );
    return buildPayload(components, receipt);
  }

  if (!canManage && (category === "documents" || category === "lorebooks" || page.kind === "vectorize")) {
    components.push({
      type: ComponentType.TextDisplay,
      content: localizer(locale, "commands.memories.manager_only_detail"),
    });
    return buildPayload(components, receipt);
  }

  if (category === "memories" && !canManage && input.memteachingEnabled === false) {
    components.push({
      type: ComponentType.TextDisplay,
      content: localizer(locale, "commands.memories.teaching_disabled_error_detail"),
    });
    return buildPayload(components, receipt);
  }

  const hasPendingLegacyScope =
    category === "memories"
      ? memories.some((memory) => memory.channel_scope_pending)
      : category === "documents"
        ? (input.documents ?? []).some((document) => document.channel_scope_pending)
        : false;
  if (hasPendingLegacyScope) {
    components.push({
      type: ComponentType.TextDisplay,
      content: withLinePrefix(
        "-# ",
        statusNote("warning", localizer(locale, "commands.memories.channel_scope_legacy_notice")),
      ),
    });
  }

  if (page.kind === "remove") {
    const targetMemory = memories.find((m) => m.server_memory_id === page.memoryId);
    if (targetMemory?.server_memory_id) {
      const descriptionTemplate = localizer(locale, "commands.memories.remove_confirm_description", {
        memory: "",
      });
      const titleText = `### ${localizer(locale, "commands.memories.remove_title")}\n${descriptionTemplate}`;
      const fixedTextLength =
        measureReceiptTextLength(receipt) +
        measureFormattedPanelTextLength(components) +
        measurePanelTextLength(titleText);
      const availableBudget = Math.max(0, DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX - fixedTextLength);

      components.push(
        {
          type: ComponentType.TextDisplay,
          content: `### ${localizer(locale, "commands.memories.remove_title")}\n${localizer(
            locale,
            "commands.memories.remove_confirm_description",
            {
              memory: renderPanelContentBlock(locale, targetMemory.content, availableBudget),
            },
          )}`,
        },
        {
          type: ComponentType.ActionRow,
          components: [
            {
              type: ComponentType.Button,
              style: ButtonStyle.Danger,
              customId: buildMemoriesRouteId({
                action: "remove-confirm",
                locale,
                lineageId: selectedLineageId,
                memoryId: targetMemory.server_memory_id,
              }),
              label: localizer(locale, "commands.memories.remove_confirm"),
              disabled: writesDisabled,
            },
            {
              type: ComponentType.Button,
              style: ButtonStyle.Secondary,
              customId: buildMemoriesRouteId({
                action: "remove-cancel",
                locale,
                lineageId: selectedLineageId,
                memoryId: targetMemory.server_memory_id,
              }),
              label: localizer(locale, "commands.memories.cancel"),
            },
          ],
        },
      );
      return buildPayload(components, receipt);
    }
  }

  if (page.kind === "vectorize") {
    const targetMemory = memories.find((memory) => memory.server_memory_id === page.memoryId);
    if (targetMemory?.server_memory_id) {
      const impactTemplate = localizer(locale, "commands.memories.vectorize_impact", { memory: "" });
      const titleText = `### ${localizer(locale, "commands.memories.vectorize_title")}\n${impactTemplate}`;
      const fixedTextLength =
        measureReceiptTextLength(receipt) +
        measureFormattedPanelTextLength(components) +
        measurePanelTextLength(titleText);
      const availableBudget = Math.max(0, DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX - fixedTextLength);

      components.push(
        {
          type: ComponentType.TextDisplay,
          content: `### ${localizer(locale, "commands.memories.vectorize_title")}\n${localizer(
            locale,
            "commands.memories.vectorize_impact",
            { memory: renderPanelContentBlock(locale, targetMemory.content, availableBudget) },
          )}`,
        },
        {
          type: ComponentType.ActionRow,
          components: [
            {
              type: ComponentType.Button,
              style: ButtonStyle.Danger,
              customId: buildMemoriesRouteId({
                action: "vectorize-confirm",
                locale,
                lineageId: selectedLineageId,
                personaId: page.personaId,
                memoryId: targetMemory.server_memory_id,
              }),
              label: localizer(locale, "commands.memories.vectorize_confirm"),
              disabled: writesDisabled,
            },
            {
              type: ComponentType.Button,
              style: ButtonStyle.Secondary,
              customId: buildMemoriesRouteId({
                action: "vectorize-cancel",
                locale,
                lineageId: selectedLineageId,
                personaId: page.personaId,
                memoryId: targetMemory.server_memory_id,
              }),
              label: localizer(locale, "commands.memories.cancel"),
            },
          ],
        },
      );
      return buildPayload(components, receipt);
    }
  }

  if (category === "memories") {
    const personaHeading: TextDisplayComponentData = {
      type: ComponentType.TextDisplay,
      content: `### ${localizer(locale, "commands.memories.memories_title")}\n${localizer(locale, "commands.memories.memories_description")}`,
    };
    const personaHeadingSection = buildOptionalThumbnailSection(personaHeading, selectedPersonaAvatarUrl);

    if (personas.length === 0) {
      components.push(personaHeadingSection, {
        type: ComponentType.TextDisplay,
        content: localizer(locale, "commands.memories.no_personas"),
      });
    } else {
      const lineageEntries = [...groupPersonasByLineage(personas).entries()];
      const selectedLineagePosition = lineageEntries.findIndex(([lineage]) => lineage === selectedLineageId);
      const requestedPersonaRangeIndex = page.kind === "main" ? page.personaRangeIndex : undefined;
      const personaRangeIndex =
        requestedPersonaRangeIndex ??
        (selectedLineagePosition >= 0 ? Math.floor(selectedLineagePosition / PERSONA_SELECT_MAX_OPTIONS) : 0);
      const personaRangeSelection = resolveRangeSelection(
        lineageEntries,
        personaRangeIndex,
        PERSONA_SELECT_MAX_OPTIONS,
      );
      const visibleLineages = personaRangeSelection.visibleItems;

      const personaOptions: SelectMenuComponentOptionData[] = visibleLineages.map(([lineage, sharing]) => {
        const representative = personaRepresentativeForLineage(sharing, lineage);
        // Selected lineage uses loaded row count while others fall back to counts or zero because flags lack counts.
        const count = lineage === selectedLineageId ? memories.length : (memoryCountsByLineage?.get(lineage) ?? 0);
        return {
          label: safeSelectOptionText(
            representative?.persona_nickname || localizer(locale, "commands.memories.persona_default_name"),
            100,
          ),
          value: String(lineage),
          description: safeSelectOptionText(describeServerLineageMemories(locale, count, sharing.length), 100),
          default: lineage === selectedLineageId,
        };
      });

      components.push({
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.StringSelect,
            customId: buildMemoriesRouteId({ action: "persona-select", locale, lineageId: selectedLineageId }),
            placeholder: localizer(locale, "commands.memories.persona_select_placeholder"),
            options: personaOptions,
            disabled: writesDisabled,
          },
        ],
      });

      const personaPaginationRow = buildPaginationRow({
        locale,
        rangeIndex: personaRangeSelection.rangeIndex,
        rangeCount: personaRangeSelection.rangeCount,
        namespace: MEMORIES_ROUTE_NAMESPACE,
        version: MEMORIES_ROUTE_VERSION,
        disabled: writesDisabled,
        buildSegments: {
          page: (rangeIndex) =>
            buildMemoriesRouteSegments({
              action: "persona-page",
              locale,
              lineageId: selectedLineageId,
              rangeIndex,
            }),
        },
      });
      if (personaPaginationRow) {
        components.push(personaPaginationRow);
      }

      components.push(personaHeadingSection);

      // A non-manager's list and counts are already filtered to their own rows, and nothing on the
      // page said so, which reads as missing data rather than as scoping.
      if (!canManage) {
        components.push({
          type: ComponentType.TextDisplay,
          content: withLinePrefix("-# ", localizer(locale, "commands.memories.owner_scope_notice")),
        });
      }

      components.push({
        type: ComponentType.TextDisplay,
        content: localizer(locale, "commands.memories.selector_guidance"),
      });

      const mainPage = page.kind === "main" ? page : { kind: "main" as const };
      const rangeIndex = mainPage.rangeIndex ?? 0;
      const rangeSelection = resolveRangeSelection(memories, rangeIndex, MAX_SERVER_MEMORY_PAGE_SIZE);

      let selectedMemory: ServerMemoryRow | null = null;
      if (mainPage.selectedMemoryId) {
        selectedMemory = memories.find((m) => m.server_memory_id === mainPage.selectedMemoryId) ?? null;
      }
      if (!selectedMemory && rangeSelection.visibleItems.length > 0) {
        selectedMemory = rangeSelection.visibleItems[0] ?? null;
      }

      const addOption: SelectMenuComponentOptionData = {
        label: safeSelectOptionText(`+ ${localizer(locale, "commands.memories.add_option")}`, 100),
        value: "action:add",
        description: safeSelectOptionText(localizer(locale, "commands.memories.add_option_description"), 100),
      };

      const memoryOptions: SelectMenuComponentOptionData[] = rangeSelection.visibleItems.map((memory) => {
        const label = safeSelectOptionText(memory.content.replace(/\s+/g, " ").trim(), 100);
        return {
          label: label || localizer(locale, "commands.memories.empty_memory_label"),
          value: String(memory.server_memory_id),
          default: selectedMemory?.server_memory_id === memory.server_memory_id,
        };
      });

      const selectRow: ActionRowData<StringSelectMenuComponentData> = {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.StringSelect,
            customId: buildMemoriesRouteId({
              action: "select",
              locale,
              lineageId: selectedLineageId,
              rangeIndex: rangeSelection.rangeIndex,
            }),
            placeholder: localizer(locale, "commands.memories.select_placeholder"),
            options: [addOption, ...memoryOptions],
            disabled: writesDisabled,
          },
        ],
      };
      components.push(selectRow);

      const memoryPaginationRow = buildPaginationRow({
        locale,
        rangeIndex: rangeSelection.rangeIndex,
        rangeCount: rangeSelection.rangeCount,
        namespace: MEMORIES_ROUTE_NAMESPACE,
        version: MEMORIES_ROUTE_VERSION,
        disabled: writesDisabled,
        buildSegments: {
          page: (rangeIndex) =>
            buildMemoriesRouteSegments({ action: "range", locale, lineageId: selectedLineageId, rangeIndex }),
        },
      });
      if (memoryPaginationRow) {
        components.push(memoryPaginationRow);
      }

      if (selectedMemory) {
        const scopeLine = buildChannelScopeLine(locale, selectedMemory);
        const fixedTextLength =
          measureReceiptTextLength(receipt) +
          measureFormattedPanelTextLength(components) +
          (scopeLine ? measurePanelTextLength(scopeLine) : 0);
        const availableBudget = Math.max(0, DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX - fixedTextLength);

        components.push({
          type: ComponentType.TextDisplay,
          content: renderPanelContentBlock(locale, selectedMemory.content, availableBudget),
        });
        if (scopeLine) components.push({ type: ComponentType.TextDisplay, content: scopeLine });
      } else {
        components.push({
          type: ComponentType.TextDisplay,
          content: `> ${localizer(
            locale,
            canManage ? "commands.memories.no_memories" : "commands.memories.no_owned_memories",
          )}`,
        });
      }

      components.push({
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.Button,
            style: ButtonStyle.Secondary,
            customId: buildMemoriesRouteId({
              action: "edit-open",
              locale,
              lineageId: selectedLineageId,
              memoryId: selectedMemory?.server_memory_id ?? 0,
            }),
            label: localizer(locale, "commands.memories.edit_button"),
            disabled: writesDisabled || !selectedMemory,
          },
          {
            type: ComponentType.Button,
            style: ButtonStyle.Secondary,
            customId: buildMemoriesRouteId({
              action: "vectorize-prompt",
              locale,
              lineageId: selectedLineageId,
              personaId: personaRepresentativeForLineage(personas, selectedLineageId)?.persona_id ?? 0,
              memoryId: selectedMemory?.server_memory_id ?? 0,
            }),
            label: localizer(locale, "commands.memories.vectorize_button"),
            disabled: writesDisabled || !selectedMemory || !canManage,
          },
          {
            type: ComponentType.Button,
            style: ButtonStyle.Danger,
            customId: buildMemoriesRouteId({
              action: "remove-prompt",
              locale,
              lineageId: selectedLineageId,
              memoryId: selectedMemory?.server_memory_id ?? 0,
            }),
            label: localizer(locale, "commands.memories.remove_button"),
            disabled: writesDisabled || !selectedMemory,
          },
        ],
      });
    }
  } else if (category === "documents") {
    const documentsHeading: TextDisplayComponentData = {
      type: ComponentType.TextDisplay,
      content: `### ${localizer(locale, "commands.memories.documents_title")}
${localizer(locale, "commands.memories.documents_description")}`,
    };
    // 0 is the serverwide sentinel and the page's default scope, so an absent selection stays 0
    // rather than falling through to whichever persona happens to sort first.
    const selectedPersonaId = input.selectedDocumentPersonaId ?? 0;
    const repositoryPersonaId = selectedPersonaId === 0 ? null : selectedPersonaId;
    const firstPersonaId = input.personas.find((persona) => persona.persona_id)?.persona_id ?? 0;
    const isPersonaScope = repositoryPersonaId !== null;
    components.push(
      buildStateControlRow(
        [
          {
            value: "serverwide" as const,
            label: localizer(locale, "commands.memories.document_scope_serverwide"),
            customId: buildMemoriesRouteId({ action: "document-scope", locale, personaId: 0 }),
          },
          {
            value: "persona" as const,
            label: localizer(locale, "commands.memories.document_scope_persona"),
            customId: buildMemoriesRouteId({ action: "document-scope", locale, personaId: firstPersonaId }),
            available: firstPersonaId !== 0,
          },
        ],
        isPersonaScope ? "persona" : "serverwide",
        writesDisabled,
      ),
    );

    if (repositoryPersonaId !== null) components.push(...buildPersonaPicker(input, repositoryPersonaId));

    // Omit the Section thumbnail for serverwide documents because serverwide scopes have no persona avatar.
    components.push(
      buildOptionalThumbnailSection(
        documentsHeading,
        input.selectedDocumentPersonaId ? selectedPersonaAvatarUrl : null,
      ),
    );

    const countsContent = withLinePrefix(
      "> ",
      localizer(locale, "commands.memories.document_counts", {
        documents: input.documentCount ?? 0,
        chunks: input.documentChunkCount ?? 0,
      }),
    );
    const mismatchedEmbeddingDocuments = input.mismatchedEmbeddingDocuments ?? 0;
    if (mismatchedEmbeddingDocuments > 0 && page.kind !== "document-remove" && page.kind !== "document-chunk-remove") {
      components.push({
        type: ComponentType.Section,
        components: [
          {
            type: ComponentType.TextDisplay,
            content: [
              countsContent,
              withLinePrefix(
                "-# ",
                statusNote(
                  "warning",
                  localizer(locale, "commands.memories.document_reembed_notice", {
                    count: mismatchedEmbeddingDocuments,
                  }),
                ),
              ),
            ].join("\n"),
          },
        ],
        accessory: {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          customId: buildMemoriesRouteId({
            action: "document-reembed",
            locale,
            personaId: selectedPersonaId,
          }),
          label: safeSelectOptionText(localizer(locale, "commands.memories.document_reembed_button"), 80),
          disabled: writesDisabled,
        },
      });
    } else {
      components.push({
        type: ComponentType.TextDisplay,
        content: countsContent,
      });
    }

    const documents = input.documents ?? [];
    if (page.kind === "document-remove") {
      const target = documents.find((document) => document.document_id === page.documentId);
      if (target) {
        components.push(
          {
            type: ComponentType.TextDisplay,
            content: page.historyOnly
              ? `### ${localizer(locale, "commands.memories.history_remove_title")}\n${localizer(
                  locale,
                  "commands.memories.history_remove_description",
                  { name: target.document_name },
                )}`
              : `### ${localizer(locale, "commands.memories.document_remove_title")}\n${localizer(
                  locale,
                  "commands.memories.document_remove_description",
                  { name: target.document_name },
                )}`,
          },
          {
            type: ComponentType.ActionRow,
            components: [
              {
                type: ComponentType.Button,
                style: ButtonStyle.Danger,
                customId: buildMemoriesRouteId({
                  action: page.historyOnly ? "history-remove-confirm" : "document-remove-confirm",
                  locale,
                  personaId: selectedPersonaId,
                  documentId: target.document_id,
                }),
                label: localizer(locale, "commands.memories.remove_confirm"),
                disabled: writesDisabled,
              },
              {
                type: ComponentType.Button,
                style: ButtonStyle.Secondary,
                customId: buildMemoriesRouteId({
                  action: page.historyOnly ? "history-remove-cancel" : "document-remove-cancel",
                  locale,
                  personaId: selectedPersonaId,
                  documentId: target.document_id,
                }),
                label: localizer(locale, "commands.memories.cancel"),
              },
            ],
          },
        );
        return buildPayload(components, receipt);
      }
    }

    const documentPage: Extract<MemoriesPanelPage, { kind: "documents" }> =
      page.kind === "documents"
        ? page
        : page.kind === "document-chunk-remove"
          ? { kind: "documents", selectedDocumentId: page.documentId, chunkIdx: page.chunkIdx }
          : { kind: "documents" };
    const range = resolveRangeSelection(documents, documentPage.rangeIndex ?? 0, MAX_DOCUMENT_PAGE_SIZE);
    let selectedDocument = documents.find((document) => document.document_id === documentPage.selectedDocumentId);
    selectedDocument ??= range.visibleItems[0];
    const documentOptions: SelectMenuComponentOptionData[] = [
      {
        label: safeSelectOptionText(`+ ${localizer(locale, "commands.memories.document_add_option")}`, 100),
        value: "action:add-document",
        description: safeSelectOptionText(localizer(locale, "commands.memories.document_add_option_description"), 100),
      },
      ...range.visibleItems.map((document) => ({
        label: safeSelectOptionText(document.document_name, 100),
        value: String(document.document_id),
        description: document.first_chunk
          ? safeSelectOptionText(document.first_chunk.replace(/\s+/g, " "), 100)
          : undefined,
        default: selectedDocument?.document_id === document.document_id,
      })),
    ];
    components.push({
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.StringSelect,
          customId: buildMemoriesRouteId({
            action: "document-select",
            locale,
            personaId: selectedPersonaId,
            rangeIndex: range.rangeIndex,
          }),
          placeholder: localizer(locale, "commands.memories.document_select_placeholder"),
          options: documentOptions,
          disabled: writesDisabled,
        },
      ],
    });
    const documentPaginationRow = buildPaginationRow({
      locale,
      rangeIndex: range.rangeIndex,
      rangeCount: range.rangeCount,
      namespace: MEMORIES_ROUTE_NAMESPACE,
      version: MEMORIES_ROUTE_VERSION,
      disabled: writesDisabled,
      buildSegments: {
        page: (rangeIndex) =>
          buildMemoriesRouteSegments({
            action: "document-range",
            locale,
            personaId: selectedPersonaId,
            rangeIndex,
          }),
      },
    });
    if (documentPaginationRow) {
      components.push(documentPaginationRow);
    }

    if (!selectedDocument) {
      components.push({
        type: ComponentType.TextDisplay,
        content: `> ${localizer(locale, "commands.memories.documents_empty")}`,
      });
    } else {
      const chunks = input.documentChunks ?? [];
      // chunkIdx on the wire is the stored chunk_index, not a list position: deleteChunk leaves
      // gaps, so the two stop agreeing after the first removal and only chunk_index addresses a row.
      const requestedPosition = chunks.findIndex((candidate) => candidate.chunk_index === documentPage.chunkIdx);
      const chunkIndex = requestedPosition >= 0 ? requestedPosition : 0;
      const chunk = chunks[chunkIndex];
      const scopeLine = buildChannelScopeLine(locale, selectedDocument);
      const titleContent = `**${safeSelectOptionText(selectedDocument.document_name, 250)}**${scopeLine ? `\n${scopeLine}` : ""}`;
      const removePromptComponent =
        page.kind === "document-chunk-remove" && chunk
          ? [
              {
                type: ComponentType.TextDisplay as const,
                content: `### ${localizer(locale, "commands.memories.document_chunk_remove_title")}\n${localizer(
                  locale,
                  chunks.length === 1
                    ? "commands.memories.document_chunk_remove_last_description"
                    : "commands.memories.document_chunk_remove_description",
                )}`,
              },
            ]
          : [];
      const fixedTextLength =
        measureReceiptTextLength(receipt) +
        measureFormattedPanelTextLength(components) +
        measurePanelTextLength(titleContent) +
        measureFormattedPanelTextLength(removePromptComponent);
      const availableBudget = Math.max(0, DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX - fixedTextLength);

      components.push({
        type: ComponentType.TextDisplay,
        content: titleContent,
      });
      components.push({
        type: ComponentType.TextDisplay,
        content: chunk
          ? renderPanelContentBlock(locale, chunk.content, availableBudget)
          : `> ${localizer(locale, "commands.memories.document_no_chunks")}`,
      });
      if (chunks.length > 1) {
        components.push({
          type: ComponentType.ActionRow,
          components: [
            {
              type: ComponentType.Button,
              style: ButtonStyle.Secondary,
              customId: buildMemoriesRouteId({
                action: "document-chunk-prev",
                locale,
                personaId: selectedPersonaId,
                documentId: selectedDocument.document_id,
                chunkIdx: chunks[Math.max(0, chunkIndex - 1)]?.chunk_index ?? 0,
              }),
              label: localizer(locale, "commands.memories.previous"),
              disabled: chunkIndex === 0,
            },
            {
              type: ComponentType.Button,
              style: ButtonStyle.Secondary,
              customId: buildMemoriesRouteId({
                action: "document-chunk-next",
                locale,
                personaId: selectedPersonaId,
                documentId: selectedDocument.document_id,
                chunkIdx: chunks[Math.min(chunks.length - 1, chunkIndex + 1)]?.chunk_index ?? 0,
              }),
              label: localizer(locale, "commands.memories.next"),
              disabled: chunkIndex === chunks.length - 1,
            },
          ],
        });
      }
      const actionButtons: ButtonComponentData[] = [];
      if (canManage && chunk) {
        actionButtons.push(
          {
            type: ComponentType.Button,
            style: ButtonStyle.Secondary,
            customId: buildMemoriesRouteId({
              action: "document-chunk-edit-open",
              locale,
              personaId: selectedPersonaId,
              documentId: selectedDocument.document_id,
              chunkIdx: chunk.chunk_index,
            }),
            label: localizer(locale, "commands.memories.document_chunk_edit_button"),
            disabled: writesDisabled || getDiscordTextLength(chunk.content) > DISCORD_TEXT_INPUT_MAX,
          },
          {
            type: ComponentType.Button,
            style: ButtonStyle.Danger,
            customId: buildMemoriesRouteId({
              action: "document-chunk-remove-prompt",
              locale,
              personaId: selectedPersonaId,
              documentId: selectedDocument.document_id,
              chunkIdx: chunk.chunk_index,
            }),
            label: localizer(locale, "commands.memories.document_chunk_remove_button"),
            disabled: writesDisabled,
          },
        );
      }
      actionButtons.push({
        type: ComponentType.Button,
        style: ButtonStyle.Danger,
        customId: buildMemoriesRouteId({
          action: selectedDocument.isHistory ? "history-remove-prompt" : "document-remove-prompt",
          locale,
          personaId: selectedPersonaId,
          documentId: selectedDocument.document_id,
        }),
        // Label history removals as documents while keeping separate route handlers because deletion flows differ.
        label: localizer(locale, "commands.memories.document_remove_button"),
        disabled: writesDisabled,
      });
      components.push({ type: ComponentType.ActionRow, components: actionButtons });

      if (page.kind === "document-chunk-remove" && chunk) {
        components.push(
          {
            type: ComponentType.TextDisplay,
            content: `### ${localizer(locale, "commands.memories.document_chunk_remove_title")}\n${localizer(
              locale,
              chunks.length === 1
                ? "commands.memories.document_chunk_remove_last_description"
                : "commands.memories.document_chunk_remove_description",
            )}`,
          },
          {
            type: ComponentType.ActionRow,
            components: [
              {
                type: ComponentType.Button,
                style: ButtonStyle.Danger,
                customId: buildMemoriesRouteId({
                  action: "document-chunk-remove-confirm",
                  locale,
                  personaId: selectedPersonaId,
                  documentId: selectedDocument.document_id,
                  chunkIdx: chunk.chunk_index,
                }),
                label: localizer(locale, "commands.memories.remove_confirm"),
                disabled: writesDisabled,
              },
              {
                type: ComponentType.Button,
                style: ButtonStyle.Secondary,
                customId: buildMemoriesRouteId({
                  action: "document-chunk-remove-cancel",
                  locale,
                  personaId: selectedPersonaId,
                  documentId: selectedDocument.document_id,
                  chunkIdx: chunk.chunk_index,
                }),
                label: localizer(locale, "commands.memories.cancel"),
              },
            ],
          },
        );
      }
    }
  } else if (category === "lorebooks") {
    const availableTextLength = Math.max(
      0,
      DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX -
        measureReceiptTextLength(receipt) -
        measureFormattedPanelTextLength(components),
    );
    const lorebookPage: LorebookPanelPage =
      page.kind === "lorebooks" || page.kind === "lore-remove" || page.kind === "lore-book-remove"
        ? page
        : { kind: "lorebooks" };
    components.push(
      ...buildLorebookPanelSection({
        locale,
        scopeLineageId: selectedLineageId,
        personas,
        entries: input.lorebookEntries ?? [],
        books: input.lorebookCollections,
        channelScopeAvailable: input.channelScopeAvailable,
        countsByLineage: input.lorebookCounts ?? null,
        canManage,
        readStatus,
        page: lorebookPage,
        availableTextLength,
        selectedPersonaAvatarUrl: input.selectedPersonaAvatarUrl,
      }),
    );
  } else if (category === "stm") {
    const view = canManage ? input.stmView : undefined;
    if (view) {
      components.push(
        { type: ComponentType.TextDisplay, content: localizer(locale, "commands.memories.persona_select_placeholder") },
        ...buildPersonaPicker(input, view.personaId),
      );
    }
    components.push(
      buildOptionalThumbnailSection(
        {
          type: ComponentType.TextDisplay,
          content: `### ${localizer(locale, "commands.memories.stm_title")}`,
        },
        view ? selectedPersonaAvatarUrl : null,
      ),
    );
    if (!canManage) {
      components.push({
        type: ComponentType.TextDisplay,
        content: withLinePrefix("> ", localizer(locale, "commands.memories.stm_manager_only")),
      });
    } else {
      if (view) {
        const channel = view.channelId
          ? localizer(locale, "commands.config.panel.stm_active_channel", { channel: `<#${view.channelId}>` })
          : localizer(locale, "commands.config.panel.stm_no_channel");
        components.push(
          {
            type: ComponentType.TextDisplay,
            content: `${input.channelScopeAvailable ? `> ${channel}\n` : ""}${renderPersonaStmPreview(locale, view)}`,
          },
          {
            type: ComponentType.ActionRow,
            components: [
              {
                type: ComponentType.Button,
                style: ButtonStyle.Secondary,
                customId: buildMemoriesRouteId({ action: "stm-edit-open", locale, personaId: view.personaId }),
                label: localizer(locale, "commands.config.panel.stm_edit_button"),
                disabled: writesDisabled || !view.channelId,
              },
            ],
          },
        );
      } else {
        components.push({
          type: ComponentType.TextDisplay,
          content: localizer(locale, "commands.memories.no_personas"),
        });
      }
      if (input.channelScopeAvailable === false) return buildPayload(components, receipt);
      if (view) components.push({ type: ComponentType.Separator, divider: true, spacing: 1 });
      const count = input.stmCount ?? 0;
      if (count === 0) {
        components.push({
          type: ComponentType.TextDisplay,
          content: `> ${localizer(locale, "commands.memories.stm_empty")}`,
        });
      } else {
        components.push(
          {
            type: ComponentType.TextDisplay,
            content: `> ${localizer(locale, "commands.memories.stm_active_count", { count })}`,
          },
          ...(input.stmEntries?.length
            ? [
                {
                  type: ComponentType.TextDisplay as const,
                  content: input.stmEntries
                    .slice(0, MAX_STM_OPTIONS_PER_GROUP)
                    .map((entry) => `> **${entry.personaName}** - <#${entry.channelId}>`)
                    .join("\n"),
                },
              ]
            : []),
        );
        if (count > MAX_STM_MANAGEABLE_ENTRIES) {
          components.push({
            type: ComponentType.TextDisplay,
            content: withLinePrefix(
              "-# ",
              localizer(locale, "commands.memories.stm_too_many", {
                count,
                max: MAX_STM_MANAGEABLE_ENTRIES,
              }),
            ),
          });
        } else {
          components.push({
            type: ComponentType.ActionRow,
            components: [
              {
                type: ComponentType.Button,
                style: ButtonStyle.Danger,
                customId: buildMemoriesRouteId({ action: "stm-open", locale }),
                label: localizer(locale, "commands.memories.stm_manage_button"),
                disabled: writesDisabled,
              },
            ],
          });
        }
      }
    }
  }

  return buildPayload(components, receipt);
}
