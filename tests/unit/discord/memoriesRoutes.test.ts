import { createModalPicker } from "../../helpers/modalPicker";
import { OpenRouterLimitError } from "@/providers/openrouter/openrouterLimit";
import { formatDocumentEmbeddingInput } from "@/utils/documents/documentChunker";
import { handleSummarySaveClick } from "@/utils/compaction/compact/summaryControls";
import * as modalUi from "@/utils/discord/ui/modals";
import * as embedUi from "@/utils/discord/ui/embeds";
import * as interactionLocale from "@/utils/discord/interactionLocale";
import { personaRepository } from "@/utils/db/repositories";
import { createRouteInteraction } from "../../helpers/routeInteraction";
import { useEnvSandbox } from "../../helpers/env";
import type { ButtonInteraction, ModalSubmitInteraction as ModalSubmission } from "discord.js";
import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import {
  ButtonStyle,
  ComponentType,
  type ChatInputCommandInteraction,
  type Client,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import type { SavedProviderConfigRow, ServerMemoryRow, TomoriState } from "@/types/db/schema";
import {
  buildMemoriesRouteId,
  computeServerStmFingerprint,
  listMemoriesPanelActions,
  parseMemoriesPanelRoute,
  type MemoriesPanelRoute,
} from "@/utils/discord/memoriesPanelCatalog";
import {
  buildInitialMemoriesPanel,
  createMemoriesInteractionRoute,
  DOCUMENT_RESULT_RECEIPT_KEYS,
  LOREBOOK_RESULT_RECEIPT_KEYS,
  MEMORIES_RECEIPT_KEYS,
  openMemoriesPanel,
  serverMemoriesOperations,
  type MemoriesRouteDependencies,
} from "@/utils/discord/interactions/memoriesRoutes";
import { parseInteractionRoute, type ParsedInteractionRoute } from "@/utils/discord/interactions/routeRegistry";
import {
  buildAddServerMemoryModal,
  buildAddDocumentModal,
  buildEditDocumentChunkModal,
  buildEditServerMemoryModal,
  buildMemoriesPanelPayload,
  buildServerStmModal,
  buildServerMemoryModalFieldId,
} from "@/utils/discord/ui/memoriesPanel";
import * as tomoriStateCache from "@/utils/cache/tomoriStateCache";
import { llmModelRepo, ragRepository, serverMemoryRepository } from "@/utils/db/repositories";
import { serverDocumentsOperations } from "@/utils/discord/interactions/memoriesDocumentOperations";
import { lorebookOperations } from "@/modules/lorebooks/discord/operations";
import * as ragAvailability from "@/utils/db/ragAvailability";
import * as documentService from "@/utils/documents/documentService";
import * as textExtractor from "@/utils/documents/textExtractor";
import * as embeddingProvider from "@/utils/embeddings/embeddingProvider";
import * as credentialResolver from "@/utils/provider/credentialResolver";
import * as providerErrorMetrics from "@/utils/provider/providerErrorMetrics";
import { currentProviderUsageContext, ProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import * as rateLimiter from "@/utils/security/rateLimiter";
import * as safeDownloadModule from "@/utils/security/safeDownload";
import { initializeLocalizer, localizer } from "@/utils/text/localizer";
import { createPersona } from "../../helpers/fixtures";
import { localizedCopy, localizedProse } from "../../helpers/localeCases";

beforeAll(async () => initializeLocalizer());

function requireRoute(customId: string): ParsedInteractionRoute {
  const parsed = parseInteractionRoute(customId);
  if (!parsed) throw new Error(`Failed to parse route for customId: ${customId}`);
  return parsed;
}

function makeMemory(id: number, overrides: Partial<ServerMemoryRow> = {}): ServerMemoryRow {
  return {
    server_memory_id: id,
    decay_days: 0,
    decay_counted_on: null,
    reinforced_on: null,
    manually_written: false,
    server_id: 1,
    persona_id: 10,
    persona_lineage_id: 1770,
    user_id: 42,
    content: `Server memory content ${id}`,
    tags: ["general", "lore"],
    channel_disc_ids: [],
    channel_scope_pending: false,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  };
}

function makePersona(id: number, lineageId: number, name: string, isAlter = false): TomoriState {
  return createPersona({
    persona_id: id,
    persona_lineage_id: lineageId,
    persona_nickname: name,
    is_alter: isAlter,
  });
}

function collectSelects(
  value: unknown,
): Array<{ customId?: string; options?: Array<{ value?: string; label?: string; description?: string }> }> {
  if (Array.isArray(value)) return value.flatMap(collectSelects);
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const self = record.type === ComponentType.StringSelect ? [record as never] : [];
  return [...self, ...Object.values(record).flatMap(collectSelects)];
}

function collectButtons(
  value: unknown,
): Array<{ customId?: string; label?: string; style?: ButtonStyle; disabled?: boolean }> {
  if (Array.isArray(value)) return value.flatMap(collectButtons);
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const self = record.type === ComponentType.Button ? [record as never] : [];
  return [...self, ...Object.values(record).flatMap(collectButtons)];
}

function collectTextDisplays(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectTextDisplays);
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const self = record.type === ComponentType.TextDisplay && typeof record.content === "string" ? [record.content] : [];
  return [...self, ...Object.values(record).flatMap(collectTextDisplays)];
}

// Stored provider snapshot behind the stubbed credential resolution: the embedding capability points
// at model 5, which is the row the document tests stub loadEmbeddingModelById to return.
const SAVED_PROVIDER_CONFIG: SavedProviderConfigRow = {
  server_id: 1,
  provider: "google",
  api_key: null,
  key_version: 1,
  credential_revision: 1,
  llm_id: null,
  diffusion_model_id: null,
  embedding_model_id: 5,
  nai_diffusion_model_id: null,
  nai_preset_name: null,
  llm_disabled_params: [],
  llm_logit_biases: [],
  thinking_level: "auto",
  fallback_model_refs: [],
};

describe("short-term memory panel", () => {
  it("renders active entries together without component spacing", () => {
    const payload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "stm",
      selectedLineageId: 1770,
      personas: [makePersona(10, 1770, "Main Persona")],
      memories: [],
      stmCount: 2,
      stmEntries: [
        { personaName: "Main Persona", channelId: "12345678901234567", lastUpdated: 1 },
        { personaName: "Alternate Persona", channelId: "12345678901234568", lastUpdated: 2 },
      ],
      canManage: true,
      readStatus: "fresh",
      page: { kind: "main" },
    });

    const entryDisplay = collectTextDisplays(payload.components).find((content) => content.includes("Main Persona"));
    expect(entryDisplay).toBe(
      "> **Main Persona** - <#12345678901234567>\n> **Alternate Persona** - <#12345678901234568>",
    );
  });
});

describe("memories panel route catalog", () => {
  const WIRE_CONTRACT_V1: ReadonlyArray<readonly [string, MemoriesPanelRoute]> = [
    ["memories:v1:category:en-US:memories", { action: "category", locale: "en-US", category: "memories" }],
    ["memories:v1:category:en-US:documents", { action: "category", locale: "en-US", category: "documents" }],
    ["memories:v1:category:en-US:stm", { action: "category", locale: "en-US", category: "stm" }],
    ["memories:v1:persona-select:en-US:1770", { action: "persona-select", locale: "en-US", lineageId: 1770 }],
    [
      "memories:v1:persona-page:en-US:1770:1",
      { action: "persona-page", locale: "en-US", lineageId: 1770, rangeIndex: 1 },
    ],
    ["memories:v1:select:en-US:1770:1", { action: "select", locale: "en-US", lineageId: 1770, rangeIndex: 1 }],
    ["memories:v1:select:en-US:1770", { action: "select", locale: "en-US", lineageId: 1770 }],
    ["memories:v1:range:en-US:1770:2", { action: "range", locale: "en-US", lineageId: 1770, rangeIndex: 2 }],
    [
      "memories:v1:add-submit:en-US:1770:nonce123",
      { action: "add-submit", locale: "en-US", lineageId: 1770, nonce: "nonce123" },
    ],
    ["memories:v1:edit-open:en-US:1770:42", { action: "edit-open", locale: "en-US", lineageId: 1770, memoryId: 42 }],
    [
      "memories:v1:edit-submit:en-US:1770:42:nonce123",
      { action: "edit-submit", locale: "en-US", lineageId: 1770, memoryId: 42, nonce: "nonce123" },
    ],
    [
      "memories:v1:remove-prompt:en-US:1770:42",
      { action: "remove-prompt", locale: "en-US", lineageId: 1770, memoryId: 42 },
    ],
    [
      "memories:v1:remove-confirm:en-US:1770:42",
      { action: "remove-confirm", locale: "en-US", lineageId: 1770, memoryId: 42 },
    ],
    [
      "memories:v1:remove-cancel:en-US:1770:42",
      { action: "remove-cancel", locale: "en-US", lineageId: 1770, memoryId: 42 },
    ],
    [
      "memories:v1:vectorize-prompt:en-US:1770:10:42",
      { action: "vectorize-prompt", locale: "en-US", lineageId: 1770, personaId: 10, memoryId: 42 },
    ],
    [
      "memories:v1:vectorize-confirm:en-US:1770:10:42",
      { action: "vectorize-confirm", locale: "en-US", lineageId: 1770, personaId: 10, memoryId: 42 },
    ],
    [
      "memories:v1:vectorize-submit:en-US:1770:10:42:nonce123",
      {
        action: "vectorize-submit",
        locale: "en-US",
        lineageId: 1770,
        personaId: 10,
        memoryId: 42,
        nonce: "nonce123",
      },
    ],
    [
      "memories:v1:vectorize-cancel:en-US:1770:10:42",
      { action: "vectorize-cancel", locale: "en-US", lineageId: 1770, personaId: 10, memoryId: 42 },
    ],
    ["memories:v1:document-scope:en-US:0", { action: "document-scope", locale: "en-US", personaId: 0 }],
    [
      "memories:v1:document-persona-select:en-US:10",
      { action: "document-persona-select", locale: "en-US", personaId: 10 },
    ],
    [
      "memories:v1:document-persona-page:en-US:10:1",
      { action: "document-persona-page", locale: "en-US", personaId: 10, rangeIndex: 1 },
    ],
    [
      "memories:v1:document-select:en-US:10:2",
      { action: "document-select", locale: "en-US", personaId: 10, rangeIndex: 2 },
    ],
    [
      "memories:v1:document-range:en-US:10:2",
      { action: "document-range", locale: "en-US", personaId: 10, rangeIndex: 2 },
    ],
    [
      "memories:v1:document-add-submit:en-US:0:nonce123",
      { action: "document-add-submit", locale: "en-US", personaId: 0, nonce: "nonce123" },
    ],
    ["memories:v1:document-reembed:en-US:10", { action: "document-reembed", locale: "en-US", personaId: 10 }],
    [
      "memories:v1:document-remove-prompt:en-US:10:77",
      { action: "document-remove-prompt", locale: "en-US", personaId: 10, documentId: 77 },
    ],
    [
      "memories:v1:document-remove-confirm:en-US:10:77",
      { action: "document-remove-confirm", locale: "en-US", personaId: 10, documentId: 77 },
    ],
    [
      "memories:v1:document-remove-cancel:en-US:10:77",
      { action: "document-remove-cancel", locale: "en-US", personaId: 10, documentId: 77 },
    ],
    [
      "memories:v1:history-remove-prompt:en-US:10:77",
      { action: "history-remove-prompt", locale: "en-US", personaId: 10, documentId: 77 },
    ],
    [
      "memories:v1:history-remove-confirm:en-US:10:77",
      { action: "history-remove-confirm", locale: "en-US", personaId: 10, documentId: 77 },
    ],
    [
      "memories:v1:history-remove-cancel:en-US:10:77",
      { action: "history-remove-cancel", locale: "en-US", personaId: 10, documentId: 77 },
    ],
    [
      "memories:v1:document-chunk-prev:en-US:10:77:3",
      { action: "document-chunk-prev", locale: "en-US", personaId: 10, documentId: 77, chunkIdx: 3 },
    ],
    [
      "memories:v1:document-chunk-next:en-US:10:77:3",
      { action: "document-chunk-next", locale: "en-US", personaId: 10, documentId: 77, chunkIdx: 3 },
    ],
    [
      "memories:v1:document-chunk-edit-open:en-US:10:77:3",
      { action: "document-chunk-edit-open", locale: "en-US", personaId: 10, documentId: 77, chunkIdx: 3 },
    ],
    [
      "memories:v1:document-chunk-remove-prompt:en-US:10:77:3",
      { action: "document-chunk-remove-prompt", locale: "en-US", personaId: 10, documentId: 77, chunkIdx: 3 },
    ],
    [
      "memories:v1:document-chunk-remove-confirm:en-US:10:77:3",
      { action: "document-chunk-remove-confirm", locale: "en-US", personaId: 10, documentId: 77, chunkIdx: 3 },
    ],
    [
      "memories:v1:document-chunk-remove-cancel:en-US:10:77:3",
      { action: "document-chunk-remove-cancel", locale: "en-US", personaId: 10, documentId: 77, chunkIdx: 3 },
    ],
    [
      "memories:v1:document-chunk-edit-submit:en-US:10:77:3:nonce123",
      {
        action: "document-chunk-edit-submit",
        locale: "en-US",
        personaId: 10,
        documentId: 77,
        chunkIdx: 3,
        nonce: "nonce123",
      },
    ],
    ["memories:v1:category:en-US:lorebooks", { action: "category", locale: "en-US", category: "lorebooks" }],
    [
      "memories:v1:lore-book-toggle-enabled:en-US:42",
      { action: "lore-book-toggle-enabled", locale: "en-US", bookId: 42 },
    ],
    [
      "memories:v1:lore-book-channels-open:en-US:42",
      { action: "lore-book-channels-open", locale: "en-US", bookId: 42 },
    ],
    [
      "memories:v1:lore-book-channels-submit:en-US:42:nonce123",
      { action: "lore-book-channels-submit", locale: "en-US", bookId: 42, nonce: "nonce123" },
    ],
    ["memories:v1:lore-book-rename-open:en-US:42", { action: "lore-book-rename-open", locale: "en-US", bookId: 42 }],
    [
      "memories:v1:lore-book-remove-prompt:en-US:42",
      { action: "lore-book-remove-prompt", locale: "en-US", bookId: 42 },
    ],
    [
      "memories:v1:lore-book-remove-confirm:en-US:42",
      { action: "lore-book-remove-confirm", locale: "en-US", bookId: 42 },
    ],
    [
      "memories:v1:lore-book-remove-cancel:en-US:42",
      { action: "lore-book-remove-cancel", locale: "en-US", bookId: 42 },
    ],
    [
      "memories:v1:lore-book-rename-submit:en-US:42:nonce123",
      { action: "lore-book-rename-submit", locale: "en-US", bookId: 42, nonce: "nonce123" },
    ],
    [
      "memories:v1:lore-book-create-submit:en-US:nonce123",
      { action: "lore-book-create-submit", locale: "en-US", nonce: "nonce123" },
    ],
    [
      "memories:v1:lore-book-import-submit:en-US:nonce123",
      { action: "lore-book-import-submit", locale: "en-US", nonce: "nonce123" },
    ],
    ["memories:v1:lore-book-select:en-US", { action: "lore-book-select", locale: "en-US" }],
    [
      "memories:v1:lore-select:en-US:0:0:42",
      { action: "lore-select", locale: "en-US", scopeLineageId: 0, rangeIndex: 0, bookId: 42 },
    ],
    ["memories:v1:lore-scope:en-US:0", { action: "lore-scope", locale: "en-US", scopeLineageId: 0 }],
    [
      "memories:v1:lore-persona-select:en-US:1770",
      { action: "lore-persona-select", locale: "en-US", scopeLineageId: 1770 },
    ],
    [
      "memories:v1:lore-persona-page:en-US:1770:1",
      { action: "lore-persona-page", locale: "en-US", scopeLineageId: 1770, rangeIndex: 1 },
    ],
    ["memories:v1:lore-select:en-US:0:2", { action: "lore-select", locale: "en-US", scopeLineageId: 0, rangeIndex: 2 }],
    ["memories:v1:lore-select:en-US:0", { action: "lore-select", locale: "en-US", scopeLineageId: 0 }],
    [
      "memories:v1:lore-range:en-US:1770:2",
      { action: "lore-range", locale: "en-US", scopeLineageId: 1770, rangeIndex: 2 },
    ],
    [
      "memories:v1:lore-add-submit:en-US:0:nonce123",
      { action: "lore-add-submit", locale: "en-US", scopeLineageId: 0, nonce: "nonce123" },
    ],
    [
      "memories:v1:lore-import-submit:en-US:0:nonce123",
      { action: "lore-import-submit", locale: "en-US", scopeLineageId: 0, nonce: "nonce123" },
    ],
    [
      "memories:v1:lore-edit-open:en-US:1770:42",
      { action: "lore-edit-open", locale: "en-US", scopeLineageId: 1770, entryId: 42 },
    ],
    [
      "memories:v1:lore-edit-submit:en-US:1770:42:nonce123",
      { action: "lore-edit-submit", locale: "en-US", scopeLineageId: 1770, entryId: 42, nonce: "nonce123" },
    ],
    [
      "memories:v1:lore-activation-open:en-US:1770:42",
      { action: "lore-activation-open", locale: "en-US", scopeLineageId: 1770, entryId: 42 },
    ],
    [
      "memories:v1:lore-activation-submit:en-US:1770:42:nonce123",
      { action: "lore-activation-submit", locale: "en-US", scopeLineageId: 1770, entryId: 42, nonce: "nonce123" },
    ],
    [
      "memories:v1:lore-toggle-enabled:en-US:0:42",
      { action: "lore-toggle-enabled", locale: "en-US", scopeLineageId: 0, entryId: 42 },
    ],
    [
      "memories:v1:lore-remove-prompt:en-US:0:42",
      { action: "lore-remove-prompt", locale: "en-US", scopeLineageId: 0, entryId: 42 },
    ],
    [
      "memories:v1:lore-remove-confirm:en-US:0:42",
      { action: "lore-remove-confirm", locale: "en-US", scopeLineageId: 0, entryId: 42 },
    ],
    [
      "memories:v1:lore-remove-cancel:en-US:0:42",
      { action: "lore-remove-cancel", locale: "en-US", scopeLineageId: 0, entryId: 42 },
    ],
    ["memories:v1:stm-persona-select:en-US:10", { action: "stm-persona-select", locale: "en-US", personaId: 10 }],
    [
      "memories:v1:stm-persona-page:en-US:10:1",
      { action: "stm-persona-page", locale: "en-US", personaId: 10, rangeIndex: 1 },
    ],
    ["memories:v1:stm-edit-open:en-US:10", { action: "stm-edit-open", locale: "en-US", personaId: 10 }],
    [
      "memories:v1:stm-edit-submit:en-US:10:nonce123",
      { action: "stm-edit-submit", locale: "en-US", personaId: 10, nonce: "nonce123" },
    ],
    ["memories:v1:stm-open:en-US", { action: "stm-open", locale: "en-US" }],
    ["memories:v1:stm-submit:en-US:nonce123", { action: "stm-submit", locale: "en-US", nonce: "nonce123" }],
    [
      "memories:v1:stm-entry:en-US:12345678901234567:0",
      { action: "stm-entry", locale: "en-US", channelId: "12345678901234567", personaId: 0 },
    ],
    [
      "memories:v1:retry:en-US:memories:1770",
      { action: "retry", locale: "en-US", category: "memories", lineageId: 1770 },
    ],
    ["memories:v1:retry:en-US:documents", { action: "retry", locale: "en-US", category: "documents" }],
    [
      "memories:v1:retry:en-US:lorebooks:1770",
      { action: "retry", locale: "en-US", category: "lorebooks", lineageId: 1770 },
    ],
  ];

  it.each(WIRE_CONTRACT_V1)("decodes the pinned wire string %s to its exact route", (customId, expectedRoute) => {
    const parsed = requireRoute(customId);
    expect(parseMemoriesPanelRoute(parsed)).toEqual(expectedRoute);
  });

  const ABSENT_OPTIONAL_FIELDS: ReadonlyArray<readonly [string, string, string]> = [
    ["rangeIndex", "a select route without a range", "memories:v1:select:en-US:1770"],
    ["lineageId", "a retry route without a lineage", "memories:v1:retry:en-US:documents"],
  ];

  it.each(ABSENT_OPTIONAL_FIELDS)("leaves %s absent for %s", (absentField, _label, customId) => {
    const parsed = parseMemoriesPanelRoute(requireRoute(customId));
    expect(parsed).toBeDefined();
    if (parsed) {
      expect(absentField in parsed).toBe(false);
    }
  });

  it("covers every catalog action in the wire contract", () => {
    const catalogActions = listMemoriesPanelActions().sort();
    const wireActions: string[] = [...new Set(WIRE_CONTRACT_V1.map(([, route]) => route.action))].sort();
    expect(wireActions).toEqual(catalogActions);
  });

  it.each(WIRE_CONTRACT_V1)("round-trips the %s wire string through the builder", (customId, expectedRoute) => {
    const encoded = buildMemoriesRouteId(expectedRoute);
    expect(encoded).toBe(customId);
    const parsed = requireRoute(encoded);
    expect(parseMemoriesPanelRoute(parsed)).toEqual(expectedRoute);
  });

  it.each(WIRE_CONTRACT_V1)("keeps the %s custom ID within Discord's 100 character limit", (customId) => {
    expect(customId.length).toBeLessThanOrEqual(100);
  });

  const REJECTED_ROUTE_ENVELOPES: ReadonlyArray<readonly [string, ParsedInteractionRoute]> = [
    ["foreign namespace", { namespace: "other", version: "v1", segments: ["category", "en-US", "memories"] }],
    ["retired version", { namespace: "memories", version: "v99", segments: ["category", "en-US", "memories"] }],
  ];

  it.each(REJECTED_ROUTE_ENVELOPES)("rejects a route envelope with a %s", (_label, envelope) => {
    expect(parseMemoriesPanelRoute(envelope)).toBeNull();
  });
});

describe("memories modals and tag parser", () => {
  it("pins raw modal component type 19 for file upload in add modal", () => {
    const modal = buildAddServerMemoryModal("en-US", 1770, "nonce123", []);
    const fileContainer = modal.components.find((c) => c.component?.custom_id?.startsWith("file_"));
    expect(fileContainer).toBeDefined();
    expect(fileContainer?.component?.type).toBe(19);
    expect(modal.components.some((c) => c.component?.custom_id?.startsWith("tags_"))).toBe(false);
  });

  it("offers the channel scope select only inside a server", () => {
    const hasChannelField = (modal: { components: Array<{ component?: { custom_id?: string } }> }) =>
      modal.components.some((c) => c.component?.custom_id?.startsWith("channels_"));
    expect(hasChannelField(buildAddServerMemoryModal("en-US", 1770, "nonce123", []))).toBe(true);
    expect(hasChannelField(buildAddServerMemoryModal("en-US", 1770, "nonce123", null))).toBe(false);
    expect(hasChannelField(buildAddDocumentModal("en-US", 0, "nonce123", null))).toBe(false);
  });

  it("pins document uploads to type 19 and STM groups to type 22", () => {
    const documentModal = buildAddDocumentModal("en-US", 0, "nonce123", []);
    const file = documentModal.components.find((component) => component.component?.custom_id?.startsWith("file_"));
    expect(file?.component?.type).toBe(19);

    const stmModal = buildServerStmModal(
      "en-US",
      [
        {
          channelId: "12345678901234567",
          personaId: null,
          personaName: "Unscoped",
          lastUpdated: 1,
        },
      ],
      "nonce123",
    );
    expect(stmModal.components[0]?.component?.type).toBe(22);
    expect(stmModal.components[0]?.component?.options).toHaveLength(1);
  });

  it("prefills the stored document channel scope as an optional Channel Select when editing a chunk", () => {
    const scope = ["111111111111111111", "222222222222222222"];
    const modal = buildEditDocumentChunkModal("en-US", 10, 77, 0, "Stored chunk", scope, "nonce123");
    const channels = modal.components.find((component) => component.component?.custom_id?.startsWith("channels_"));
    expect(channels?.component).toMatchObject({ type: 8, min_values: 0, required: false });
    expect(channels?.component?.default_values).toEqual(scope.map((id) => ({ id, type: "channel" })));
  });

  it("caps a prefilled channel scope at the select's maximum", () => {
    const scope = Array.from({ length: 30 }, (_, index) => String(100000000000000000n + BigInt(index)));
    const modal = buildEditDocumentChunkModal("en-US", 10, 77, 0, "Stored chunk", scope, "nonce123");
    const channels = modal.components.find((component) => component.component?.custom_id?.startsWith("channels_"));
    expect(channels?.component?.default_values?.length).toBe(channels?.component?.max_values);
  });

  it("builds field IDs with nonce suffix", () => {
    expect(buildServerMemoryModalFieldId("content", "abc")).toBe("content_abc");
    expect(buildServerMemoryModalFieldId("file", "abc")).toBe("file_abc");
  });

  it("builds edit modal with prefilled values", () => {
    const modal = buildEditServerMemoryModal("en-US", 1770, 42, "Existing content", ["111111111111111111"], "nonce123");
    expect(modal.title).toBe(localizer("en-US", "commands.memories.edit_modal_title"));
    const contentField = modal.components.find((c) => c.component?.custom_id?.startsWith("content_"));
    expect(contentField?.component?.value).toBe("Existing content");
    expect(modal.components.some((c) => c.component?.custom_id?.startsWith("tags_"))).toBe(false);
    const channelsField = modal.components.find((c) => c.component?.custom_id?.startsWith("channels_"));
    expect(channelsField?.component?.default_values).toEqual([{ id: "111111111111111111", type: "channel" }]);
  });
});

describe("memories permissions and scoping", () => {
  function createTestDependencies(overrides: Partial<MemoriesRouteDependencies> = {}) {
    const calls: string[] = [];
    const memories = [
      makeMemory(1, { user_id: 42, persona_lineage_id: 1770, content: "Memory 1" }),
      makeMemory(2, { user_id: 99, persona_lineage_id: 1770, content: "Memory 2" }),
    ];

    const dependencies: MemoriesRouteDependencies = {
      resolveScope: async (interaction) => {
        calls.push("resolveScope");
        const isManager = !interaction.guildId || (interaction.memberPermissions?.has("ManageGuild") ?? false);
        return {
          serverId: 1,
          workspaceId: "guild-123",
          guildId: "guild-123",
          userDiscId: interaction.user.id,
          userId: 42,
          canManage: isManager,
          isBlacklisted: false,
          memteachingEnabled: false,
          configuredEmbeddingModelId: null,
          personas: [makePersona(10, 1770, "Tomori"), makePersona(20, 1880, "Anon")],
          readStatus: "fresh",
        };
      },
      loadMemories: async (serverId, lineageId, userId) => {
        calls.push(`loadMemories:${serverId}:${lineageId}:${userId ?? "undefined"}`);
        if (userId !== undefined) {
          return memories.filter((m) => m.persona_lineage_id === lineageId && m.user_id === userId);
        }
        return memories.filter((m) => m.persona_lineage_id === lineageId);
      },
      getMemoryCountsByLineage: async (serverId, userId) => {
        calls.push(`getMemoryCountsByLineage:${serverId}:${userId ?? "undefined"}`);
        return new Map([
          [1770, userId === undefined ? 2 : 1],
          [1880, 4],
        ]);
      },
      getPersonaAvatarData: async (_interaction, persona) => {
        calls.push(`getPersonaAvatarData:${persona.persona_id}`);
        return { url: `https://cdn.example.invalid/${persona.persona_id}.png`, files: [] };
      },
      loadDocuments: async (serverId, personaId) => {
        calls.push(`loadDocuments:${serverId}:${personaId ?? "serverwide"}`);
        return [];
      },
      loadDocumentMeta: async (serverId, personaId, documentId) => {
        calls.push(`loadDocumentMeta:${serverId}:${personaId ?? "serverwide"}:${documentId}`);
        return null;
      },
      loadDocumentChunks: async (serverId, personaId, documentId) => {
        calls.push(`loadDocumentChunks:${serverId}:${personaId ?? "serverwide"}:${documentId}`);
        return [];
      },
      getDocumentCounts: async (serverId, personaId) => {
        calls.push(`getDocumentCounts:${serverId}:${personaId ?? "serverwide"}`);
        return { documents: 0, chunks: 0 };
      },
      getDocumentCountsByPersona: async () => ({ byPersona: new Map([[10, 3]]), serverwide: 1 }),
      getMismatchedEmbeddingDocumentCount: async () => 0,
      getEligibleHistoryPersonaIds: async () => new Set(),
      loadLorebooks: async () => ({ status: "fresh" as const, entries: [] }),
      getLorebookCounts: async () => new Map(),
      getLorebookCollections: async () => [],
      lorebookOperations,
      getStmEntries: async (workspaceId) => {
        calls.push(`getStmEntries:${workspaceId}`);
        return [
          { channelId: "12345678901234567", personaId: 10, personaName: "Tomori", lastUpdated: 3 },
          { channelId: "12345678901234568", personaId: 10, personaName: "Tomori", lastUpdated: 2 },
          { channelId: "12345678901234569", personaId: null, personaName: "Unscoped", lastUpdated: 1 },
        ];
      },
      preWarmServerStm: async (workspaceId) => {
        calls.push(`preWarmServerStm:${workspaceId}`);
      },
      loadPersonaStmView: async (interaction, persona) => {
        calls.push(`loadPersonaStmView:${persona.persona_id}`);
        return {
          channelId: interaction.channelId,
          stmCategories: [{ server_id: 1, position: 0, label: "Summary", description: "Conversation summary" }],
        };
      },
      editStm: async () => {
        calls.push("editStm");
        return { status: "success" };
      },
      showStmEditModal: async () => {
        calls.push("showStmEditModal");
      },
      operations: serverMemoriesOperations,
      documentOperations: serverDocumentsOperations,
      recordAction: () => {
        calls.push("recordAction");
      },
      createNonce: () => "test-nonce",
      showAddModal: async () => {
        calls.push("showAddModal");
      },
      takeFileUpload: () => undefined,
      takeDocumentFileUpload: () => undefined,
      readUploadedText: async () => ({ isValid: true, text: "" }),
      showEditModal: async () => {
        calls.push("showEditModal");
      },
      showAddDocumentModal: async () => {
        calls.push("showAddDocumentModal");
      },
      showEditChunkModal: async () => {
        calls.push("showEditChunkModal");
      },
      showVectorizeModal: async () => {
        calls.push("showVectorizeModal");
      },
      showStmModal: async () => {
        calls.push("showStmModal");
      },
      showAddLorebookModal: async () => {
        calls.push("showAddLorebookModal");
      },
      showImportLorebookModal: async () => {
        calls.push("showImportLorebookModal");
      },
      showEditLorebookModal: async () => {
        calls.push("showEditLorebookModal");
      },
      showLorebookActivationModal: async () => {
        calls.push("showLorebookActivationModal");
      },
      takeLorebookFileUpload: () => undefined,
      parseLorebookUpload: () => ({ ok: false, reason: "unsupported" as const }),
      filterChannelScope: async (_interaction, channelIds) => channelIds,
      takeCheckboxValues: () => [],
      takeStringSelectValues: () => undefined,
      takeChannelSelectValues: () => [],
      clearStm: () => {
        calls.push("clearStm");
      },
      ...overrides,
    };

    return { dependencies, calls, memories };
  }

  it("opens each category on the persona the persona option names", async () => {
    const lorebookLineages: (number | null)[] = [];
    const { dependencies, calls } = createTestDependencies({
      loadLorebooks: async (_serverId, lineageId) => {
        lorebookLineages.push(lineageId);
        return { status: "fresh" as const, entries: [] };
      },
    });
    const open = (page: string) =>
      openMemoriesPanel(
        {
          user: { id: "user-42", username: "user42" },
          guildId: "guild-123",
          memberPermissions: { has: () => true },
          editReply: async () => undefined,
        } as unknown as ChatInputCommandInteraction,
        "en-US",
        { page, persona: "anon" },
        dependencies,
      );

    await open("memories");
    await open("documents");
    await open("lorebooks");
    await open("stm");

    expect(calls).toContain("loadMemories:1:1880:undefined");
    expect(calls).toContain("loadDocuments:1:20");
    expect(lorebookLineages).toEqual([1880]);
    expect(calls).toContain("loadPersonaStmView:20");
  });

  it("retries an unavailable initial panel after scope recovery", async () => {
    const { dependencies, calls } = createTestDependencies();
    const resolveScope = dependencies.resolveScope;
    let unavailable = true;
    dependencies.resolveScope = async (...args) => (unavailable ? null : resolveScope(...args));
    const interaction = {
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => true },
    } as unknown as ChatInputCommandInteraction;
    const panel = await buildInitialMemoriesPanel(interaction, "en-US", dependencies);
    const retryId = collectButtons(panel.components).find((button) => button.customId?.includes(":retry:"))?.customId;
    expect(retryId).toBeDefined();
    if (!retryId) throw new Error("Missing retry button");
    const parsed = requireRoute(retryId);
    expect(parseMemoriesPanelRoute(parsed)).toMatchObject({ action: "retry", category: "memories" });
    unavailable = false;
    let edited: unknown;
    const button = {
      ...interaction,
      customId: retryId,
      deferred: false,
      replied: false,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async function (this: { deferred: boolean }) {
        this.deferred = true;
      },
      editReply: async (payload: unknown) => {
        edited = payload;
      },
    };
    await createMemoriesInteractionRoute(dependencies).execute({} as Client, button as never, parsed);
    expect(calls).toContain("loadMemories:1:1770:undefined");
    expect(edited).toBeDefined();
  });

  it("acknowledges navigation and manager-only refusals before loading scope", async () => {
    for (const customId of [
      "memories:v1:persona-select:en-US:1770",
      "memories:v1:persona-page:en-US:1770:1",
      "memories:v1:select:en-US:1770",
      "memories:v1:range:en-US:1770:1",
      "memories:v1:retry:en-US:memories:1770",
      "memories:v1:lore-select:en-US:1770",
      "memories:v1:document-select:en-US:10",
      "memories:v1:history-remove-prompt:en-US:10:1",
      "memories:v1:vectorize-prompt:en-US:1770:10:1",
    ]) {
      const { dependencies } = createTestDependencies();
      const resolveScope = dependencies.resolveScope;
      let scopeReads = 0;
      dependencies.resolveScope = async (interaction, fresh) => {
        expect(interaction.deferred).toBe(true);
        scopeReads++;
        const scope = await resolveScope(interaction, fresh);
        return scope ? { ...scope, memteachingEnabled: true } : null;
      };
      const interaction = createRouteInteraction({
        customId,
        isManager: false,
        kind: customId.includes("-submit:")
          ? "modal"
          : /:(persona-select|select|document-select|lore-select):/.test(customId)
            ? "string-select"
            : "button",
        values: ["1"],
        fields: { [buildServerMemoryModalFieldId("content", "nonce123")]: "New memory" },
      });
      await createMemoriesInteractionRoute(dependencies).execute(
        {} as Client,
        interaction as unknown as ButtonInteraction,
        requireRoute(customId),
      );
      expect(scopeReads).toBe(1);
      expect(interaction.calls.filter((call) => call.method === "deferUpdate")).toHaveLength(1);
    }
  });

  it("hides server memories and counts from members when teaching is off, including old controls", async () => {
    const { dependencies, calls, memories } = createTestDependencies();
    const initial = createRouteInteraction({ isManager: false });
    const initialPayload = await buildInitialMemoriesPanel(
      initial as unknown as ButtonInteraction,
      "en-US",
      dependencies,
    );
    expect(collectTextDisplays(initialPayload.components).join("\n")).toMatch(
      localizedProse("en-US", "commands.memories.teaching_disabled_error_detail"),
    );
    for (const customId of [
      "memories:v1:category:en-US:memories",
      "memories:v1:persona-select:en-US:1770",
      "memories:v1:select:en-US:1770",
      "memories:v1:edit-open:en-US:1770:1",
      "memories:v1:add-submit:en-US:1770:nonce123",
      "memories:v1:remove-prompt:en-US:1770:1",
    ]) {
      const interaction = createRouteInteraction({
        customId,
        isManager: false,
        kind: customId.includes("-submit:")
          ? "modal"
          : /:(persona-select|select|document-select|lore-select):/.test(customId)
            ? "string-select"
            : "button",
        values: ["1"],
        fields: { [buildServerMemoryModalFieldId("content", "nonce123")]: "New memory" },
      });
      await createMemoriesInteractionRoute(dependencies).execute(
        {} as Client,
        interaction as unknown as ButtonInteraction,
        requireRoute(customId),
      );
      const text = collectTextDisplays(interaction.edits.at(-1));
      expect(text.join("\n")).toMatch(localizedProse("en-US", "commands.memories.teaching_disabled_error_detail"));
      expect(memories.some((memory) => text.some((part) => part.includes(memory.content)))).toBe(false);
      expect(interaction.calls.some((call) => call.method === "showModal")).toBe(false);
    }
    expect(calls.some((call) => /^(loadMemories|getMemoryCountsByLineage):/.test(call))).toBe(false);
    const suppliedContent = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "memories",
      selectedLineageId: 1770,
      personas: [makePersona(10, 1770, "Tomori")],
      memories,
      canManage: false,
      memteachingEnabled: false,
      readStatus: "fresh",
      page: { kind: "main" },
    });
    expect(collectSelects(suppliedContent.components)).toHaveLength(0);
    expect(collectTextDisplays(suppliedContent.components).join("\n")).toMatch(
      localizedProse("en-US", "commands.memories.teaching_disabled_error_detail"),
    );
  });

  it("passes actor userId as owner filter for non-managers and undefined for managers", async () => {
    const nonManagerInteraction = {
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => false },
    } as unknown as ChatInputCommandInteraction;

    const { dependencies: depNonManager, calls: callsNonManager } = createTestDependencies();
    const resolveMemberScope = depNonManager.resolveScope;
    depNonManager.resolveScope = async (...args) => {
      const scope = await resolveMemberScope(...args);
      return scope ? { ...scope, memteachingEnabled: true } : null;
    };
    const panelNonManager = await buildInitialMemoriesPanel(nonManagerInteraction, "en-US", depNonManager);

    expect(callsNonManager).toContain("loadMemories:1:1770:42");
    expect(callsNonManager).toContain("getMemoryCountsByLineage:1:42");
    expect(panelNonManager.components.length).toBeGreaterThan(0);

    const managerInteraction = {
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: (perm: string) => perm === "ManageGuild" },
    } as unknown as ChatInputCommandInteraction;

    const { dependencies: depManager, calls: callsManager } = createTestDependencies();
    const panelManager = await buildInitialMemoriesPanel(managerInteraction, "en-US", depManager);

    expect(callsManager).toContain("loadMemories:1:1770:undefined");
    expect(callsManager).toContain("getMemoryCountsByLineage:1:undefined");
    expect(panelManager.components.length).toBeGreaterThan(0);
  });

  it("gates STM active entry reads to managers only", async () => {
    const { dependencies, calls } = createTestDependencies();
    const route = createMemoriesInteractionRoute(dependencies);

    let editedReply: unknown = null;
    const nonManagerInteraction = {
      id: "int-stm-nonmanager",
      customId: "memories:v1:category:en-US:stm",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => false },
      deferred: false,
      replied: false,
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      deferUpdate: async function (this: { deferred: boolean }) {
        this.deferred = true;
      },
      editReply: async (payload: unknown) => {
        editedReply = payload;
      },
    };

    await route.execute(
      {} as Client,
      nonManagerInteraction as unknown as StringSelectMenuInteraction,
      requireRoute(nonManagerInteraction.customId),
    );

    expect(calls.some((c) => c.startsWith("getStmEntries"))).toBe(false);
    expect(calls.some((c) => c.startsWith("preWarmServerStm"))).toBe(false);

    const textDisplays = collectTextDisplays(editedReply);
    expect(textDisplays.join("\n")).toMatch(localizedProse("en-US", "commands.memories.stm_manager_only"));
    expect(calls.some((c) => c.startsWith("loadPersonaStmView"))).toBe(false);
    expect(collectButtons(editedReply).some((button) => button.customId?.includes("stm-edit-open"))).toBe(false);

    calls.length = 0;
    const managerInteraction = {
      id: "int-stm-manager",
      customId: "memories:v1:category:en-US:stm",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: (perm: string) => perm === "ManageGuild" },
      deferred: false,
      replied: false,
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      deferUpdate: async function (this: { deferred: boolean }) {
        this.deferred = true;
      },
      editReply: async (payload: unknown) => {
        editedReply = payload;
      },
    };

    await route.execute(
      {} as Client,
      managerInteraction as unknown as StringSelectMenuInteraction,
      requireRoute(managerInteraction.customId),
    );

    expect(calls).toContain("preWarmServerStm:guild-123");
    expect(calls).toContain("getStmEntries:guild-123");
    const managerTextDisplays = collectTextDisplays(editedReply);
    expect(managerTextDisplays.join("\n")).toMatch(
      localizedProse("en-US", "commands.memories.stm_active_count", { count: 3 }),
    );
  });

  it("edits the selected persona in this channel and returns to its refreshed STM preview", async () => {
    const { dependencies } = createTestDependencies({ getStmEntries: async () => [] });
    const resolveScope = dependencies.resolveScope;
    dependencies.resolveScope = async (interaction) => {
      const scope = await resolveScope(interaction);
      return scope && { ...scope, personas: [makePersona(10, 1770, "Mirri"), makePersona(20, 1770, "Juno", true)] };
    };
    let summary = "Meeting on the pier";
    const modals: Parameters<MemoriesRouteDependencies["showStmEditModal"]>[1][] = [];
    const actions: string[] = [];
    const route = createMemoriesInteractionRoute({
      ...dependencies,
      loadPersonaStmView: async (interaction, persona) => ({
        ...(await dependencies.loadPersonaStmView(interaction, persona)),
        stmEntry: {
          channelId: interaction.channelId ?? "",
          serverId: "guild-123",
          messages: [],
          lastUpdated: Date.now(),
          personaId: persona.persona_id,
          summary: persona.persona_id === 20 ? summary : "Somewhere else",
        },
      }),
      showStmEditModal: async (button, modal) => {
        expect(button.deferred).toBe(false);
        modals.push(modal);
      },
      editStm: async (input) => {
        expect(submit.deferred).toBe(true);
        expect(input).toMatchObject({
          mode: "summary",
          channelId: submit.channelId,
          serverDiscId: submit.guildId,
          personaId: 20,
          personaLineageId: 1770,
        });
        summary = input.summary ?? "";
        return { status: "success" };
      },
      recordAction: ({ action }) => actions.push(action),
    });
    const select = createRouteInteraction({
      customId: "memories:v1:stm-persona-select:ja:10",
      guildId: "guild-123",
      kind: "string-select",
      values: ["20"],
    });
    await route.execute({} as Client, select as unknown as StringSelectMenuInteraction, requireRoute(select.customId));
    const edit = collectButtons(select.edits).find((button) => button.customId?.includes("stm-edit-open"));
    expect(edit?.disabled).toBe(false);
    expect(collectTextDisplays(select.edits).join("\n")).toContain(summary);
    const button = createRouteInteraction({ customId: edit?.customId, guildId: select.guildId });
    await route.execute({} as Client, button as unknown as ButtonInteraction, requireRoute(button.customId));
    const modal = modals[0];
    const field = modal?.components[0]?.component;
    if (!modal || !field?.custom_id) throw new Error("Missing STM edit form");
    expect(field.value).toBe(summary);
    const submit = createRouteInteraction({
      customId: modal.custom_id,
      guildId: select.guildId,
      kind: "modal",
      fields: { [field.custom_id]: "  Meeting at the lighthouse  " },
    });
    await route.execute({} as Client, submit as unknown as ModalSubmitInteraction, requireRoute(submit.customId));
    expect(actions).toEqual(["memories.workspace.stm.edit"]);
    expect(collectTextDisplays(submit.edits).join("\n")).toContain("Meeting at the lighthouse");
    expect(collectButtons(submit.edits).some((candidate) => candidate.customId === edit?.customId)).toBe(true);
  });

  it("rejects STM edits after permission loss, persona removal or a change in the form fields", async () => {
    const { dependencies, calls } = createTestDependencies();
    const route = createMemoriesInteractionRoute(dependencies);
    for (const [isManager, personaId] of [
      [false, 10],
      [true, 99],
    ] as const) {
      for (const kind of ["button", "modal"] as const) {
        const customId =
          kind === "button"
            ? `memories:v1:stm-edit-open:en-US:${personaId}`
            : `memories:v1:stm-edit-submit:en-US:${personaId}:nonce123`;
        const interaction = createRouteInteraction({
          customId,
          kind,
          isManager,
          fields: { stm_cat_summary_nonce123: "New" },
        });
        await route.execute({} as Client, interaction as unknown as ButtonInteraction, requireRoute(customId));
        expect(interaction.edits.length).toBeGreaterThan(0);
      }
    }
    const changed = createRouteInteraction({
      customId: "memories:v1:stm-edit-submit:en-US:10:nonce123",
      kind: "modal",
      fields: { stm_cat_summary_nonce123: "New", stm_cat_people_nonce123: "Juno" },
    });
    await route.execute({} as Client, changed as unknown as ModalSubmitInteraction, requireRoute(changed.customId));
    expect(calls).not.toContain("showStmEditModal");
    expect(calls).not.toContain("editStm");
    expect(calls).not.toContain("recordAction");
  });

  it("lets a DM owner write category STM without loading the server-wide list", async () => {
    const { dependencies, calls } = createTestDependencies();
    const submit = createRouteInteraction({
      customId: "memories:v1:stm-edit-submit:en-US:10:nonce123",
      kind: "modal",
      guildId: null,
      isManager: false,
      fields: { stm_cat_people_nonce123: " Mirri ", stm_cat_place_nonce123: "" },
    });
    const route = createMemoriesInteractionRoute({
      ...dependencies,
      resolveScope: async (interaction) => {
        const scope = await dependencies.resolveScope(interaction);
        return scope && { ...scope, guildId: null, workspaceId: interaction.user.id };
      },
      loadPersonaStmView: async (interaction) => ({
        channelId: interaction.channelId,
        stmCategories: ["People", "Place"].map((label, position) => ({
          server_id: 1,
          label,
          position,
          description: label,
        })),
      }),
      editStm: async (input) => {
        expect(input).toMatchObject({
          serverDiscId: "DM",
          userDiscId: submit.user.id,
          mode: "categories",
          categories: { people: "Mirri" },
        });
        return { status: "success" };
      },
    });
    await route.execute({} as Client, submit as unknown as ModalSubmitInteraction, requireRoute(submit.customId));
    expect(calls).toContain("recordAction");
    expect(calls.some((call) => call.startsWith("getStmEntries"))).toBe(false);
    expect(collectButtons(submit.edits).some((button) => button.customId?.includes("stm-edit-open"))).toBe(true);
  });

  it("blocks document reads when teaching is disabled and keeps persona and serverwide scopes distinct", async () => {
    const { dependencies, calls } = createTestDependencies();
    const route = createMemoriesInteractionRoute(dependencies);
    const interaction = {
      id: "int-documents",
      customId: "memories:v1:category:en-US:documents",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => false },
      deferred: false,
      replied: false,
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      deferUpdate: async function (this: { deferred: boolean }) {
        this.deferred = true;
      },
      editReply: async () => {},
    };

    await route.execute(
      {} as Client,
      interaction as unknown as StringSelectMenuInteraction,
      requireRoute(interaction.customId),
    );
    expect(calls.some((call) => call.startsWith("loadDocuments"))).toBe(false);
    expect(calls.some((call) => call.startsWith("getDocumentCounts"))).toBe(false);

    calls.length = 0;
    interaction.memberPermissions.has = () => true;
    await route.execute(
      {} as Client,
      interaction as unknown as StringSelectMenuInteraction,
      requireRoute(interaction.customId),
    );
    // The category opens on the serverwide scope, never on whichever persona sorts first.
    expect(calls).toContain("loadDocuments:1:serverwide");
    expect(calls.some((call) => call.includes("1770"))).toBe(false);

    calls.length = 0;
    interaction.customId = "memories:v1:document-scope:en-US:10";
    await route.execute(
      {} as Client,
      interaction as unknown as StringSelectMenuInteraction,
      requireRoute(interaction.customId),
    );
    expect(calls).toContain("loadDocuments:1:10");
  });

  it("never clears server STM for a guild non-manager and clears only unchecked composite identities", async () => {
    const entries = [
      { channelId: "12345678901234567", personaId: 10, personaName: "Tomori", lastUpdated: 2 },
      { channelId: "12345678901234567", personaId: null, personaName: "Unscoped", lastUpdated: 1 },
    ];
    const fingerprint = computeServerStmFingerprint("guild-123", "user-42", entries);
    let clearCalls: Array<[string, string, number | null]> = [];
    const { dependencies } = createTestDependencies({
      getStmEntries: async () => entries,
      takeCheckboxValues: () => [
        buildMemoriesRouteId({
          action: "stm-entry",
          locale: "en-US",
          channelId: "12345678901234567",
          personaId: 10,
        }),
      ],
      clearStm: (workspaceId, channelId, personaId) => {
        clearCalls.push([workspaceId, channelId, personaId]);
      },
    });
    const route = createMemoriesInteractionRoute(dependencies);
    const interaction = {
      id: "int-stm-submit",
      customId: `memories:v1:stm-submit:en-US:${fingerprint}`,
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => false },
      deferred: false,
      replied: false,
      isButton: () => false,
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      deferUpdate: async function (this: { deferred: boolean }) {
        this.deferred = true;
      },
      editReply: async () => {},
    };

    await route.execute(
      {} as Client,
      interaction as unknown as ModalSubmitInteraction,
      requireRoute(interaction.customId),
    );
    expect(clearCalls).toEqual([]);

    clearCalls = [];
    interaction.memberPermissions.has = () => true;
    await route.execute(
      {} as Client,
      interaction as unknown as ModalSubmitInteraction,
      requireRoute(interaction.customId),
    );
    expect(clearCalls).toEqual([["guild-123", "12345678901234567", null]]);

    clearCalls = [];
    const driftRoute = createMemoriesInteractionRoute({
      ...dependencies,
      getStmEntries: async () => [
        ...entries,
        { channelId: "12345678901234568", personaId: 10, personaName: "Tomori", lastUpdated: 3 },
      ],
    });
    await driftRoute.execute(
      {} as Client,
      interaction as unknown as ModalSubmitInteraction,
      requireRoute(interaction.customId),
    );
    expect(clearCalls).toEqual([]);
  });

  it("deduplicates persona options by lineage without repeating option values", () => {
    const personas = [
      makePersona(1, 100, "Main Persona", false),
      makePersona(2, 100, "Alter Persona 1", true),
      makePersona(3, 100, "Alter Persona 2", true),
      makePersona(4, 200, "Second Persona", false),
    ];

    const payload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "memories",
      selectedLineageId: 100,
      personas,
      memories: [makeMemory(1, { persona_lineage_id: 100 })],
      canManage: true,
      readStatus: "fresh",
      page: { kind: "main" },
    });

    const selects = collectSelects(payload.components);
    const personaSelect = selects.find((s) => s.customId?.includes("persona-select"));
    expect(personaSelect).toBeDefined();

    const values = personaSelect?.options?.map((o) => o.value) ?? [];
    expect(values).toEqual(["100", "200"]);
    expect(personaSelect?.options?.[0]?.label).toBe(localizer("en-US", "commands.export.memories.scope_choice_main"));

    const components = (JSON.parse(JSON.stringify(payload)).components[0].components ?? []) as unknown[];
    const personaSelectorIndex = components.findIndex((component) =>
      JSON.stringify(component).includes(":persona-select:"),
    );
    const personaHeadingIndex = components.findIndex((component) =>
      JSON.stringify(component).includes("Server Memories"),
    );
    expect(personaSelectorIndex).toBeLessThan(personaHeadingIndex);
  });

  it("renders the shared pagination row for memory and document selectors", () => {
    const personas = [makePersona(1, 100, "Main Persona", false)];

    const smallMemories = Array.from({ length: 48 }, (_, i) =>
      makeMemory(i + 1, { persona_lineage_id: 100, content: `Memory ${i + 1}` }),
    );

    const smallPayload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "memories",
      selectedLineageId: 100,
      personas,
      memories: smallMemories,
      canManage: true,
      readStatus: "fresh",
      page: { kind: "main" },
    });

    const smallButtons = collectButtons(smallPayload.components);
    const rangeButtons = smallButtons.filter(
      (button) => button.label === "← Previous" || button.label?.startsWith("Page ") || button.label === "Next →",
    );
    expect(rangeButtons.map((button) => button.label)).toEqual(["← Previous", "Page 1 of 2", "Next →"]);
    expect(rangeButtons.map((button) => button.disabled)).toEqual([true, true, false]);

    const largeMemories = Array.from({ length: 150 }, (_, i) =>
      makeMemory(i + 1, { persona_lineage_id: 100, content: `Memory ${i + 1}` }),
    );

    const largePayload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "memories",
      selectedLineageId: 100,
      personas,
      memories: largeMemories,
      canManage: true,
      readStatus: "fresh",
      page: { kind: "main" },
    });

    const largeButtons = collectButtons(largePayload.components);
    expect(largeButtons.some((b) => b.customId?.includes(":range-open:"))).toBe(false);
    expect(largeButtons.some((b) => b.label === "Page 1 of 7")).toBe(true);

    const largeDocumentPayload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "documents",
      selectedLineageId: 100,
      selectedDocumentPersonaId: 1,
      personas,
      memories: [],
      documents: Array.from({ length: 150 }, (_, index) => ({
        document_id: index + 1,
        document_name: `Document ${index + 1}`,
        first_chunk: null,
        channel_disc_ids: [],
        channel_scope_pending: false,
        isHistory: false,
      })),
      canManage: true,
      memteachingEnabled: true,
      readStatus: "fresh",
      page: { kind: "documents" },
    });
    const documentButtons = collectButtons(largeDocumentPayload.components);
    expect(documentButtons.some((button) => button.label === "Page 1 of 7")).toBe(true);
    const documentComponents = (JSON.parse(JSON.stringify(largeDocumentPayload)).components[0].components ??
      []) as unknown[];
    const documentPersonaSelectorIndex = documentComponents.findIndex((component) =>
      JSON.stringify(component).includes(":document-persona-select:"),
    );
    const documentsHeadingIndex = documentComponents.findIndex((component) =>
      JSON.stringify(component).includes("### [Documents]"),
    );
    expect(documentPersonaSelectorIndex).toBeLessThan(documentsHeadingIndex);

    const documentSecondPagePayload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "documents",
      selectedLineageId: 100,
      selectedDocumentPersonaId: 1,
      personas,
      memories: [],
      documents: Array.from({ length: 150 }, (_, index) => ({
        document_id: index + 1,
        document_name: `Document ${index + 1}`,
        first_chunk: null,
        channel_disc_ids: [],
        channel_scope_pending: false,
        isHistory: false,
      })),
      canManage: true,
      memteachingEnabled: true,
      readStatus: "fresh",
      page: { kind: "documents", rangeIndex: 1 },
    });
    expect(collectButtons(documentSecondPagePayload.components)).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Page 2 of 7", disabled: true })]),
    );
  });

  it("disables every server pagination button while stale and keeps fresh forward navigation usable", () => {
    const personas = Array.from({ length: 30 }, (_, index) =>
      makePersona(index + 1, 100 + index, `Persona ${index + 1}`),
    );
    const memories = Array.from({ length: 50 }, (_, index) =>
      makeMemory(index + 1, { persona_lineage_id: 100, content: `Memory ${index + 1}` }),
    );
    const documents = Array.from({ length: 50 }, (_, index) => ({
      document_id: index + 1,
      document_name: `Document ${index + 1}`,
      first_chunk: null,
      channel_disc_ids: [],
      channel_scope_pending: false,
      isHistory: false,
    }));
    const isPaginationButton = (button: { label?: string }) =>
      button.label === "← Previous" || button.label === "Next →" || button.label?.startsWith("Page ") === true;

    const staleMemoriesPayload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "memories",
      selectedLineageId: 100,
      personas,
      memories,
      canManage: true,
      readStatus: "stale",
      page: { kind: "main" },
    });
    const staleMemoryButtons = collectButtons(staleMemoriesPayload.components).filter(isPaginationButton);
    expect(staleMemoryButtons).toHaveLength(6);
    expect(staleMemoryButtons.every((button) => button.disabled === true)).toBe(true);

    const freshMemoriesPayload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "memories",
      selectedLineageId: 100,
      personas,
      memories,
      canManage: true,
      readStatus: "fresh",
      page: { kind: "main" },
    });
    const freshMemoryNextButtons = collectButtons(freshMemoriesPayload.components).filter(
      (button) => button.label === "Next →",
    );
    expect(freshMemoryNextButtons).toHaveLength(2);
    expect(freshMemoryNextButtons.every((button) => button.disabled === false)).toBe(true);

    const staleDocumentsPayload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "documents",
      selectedLineageId: 100,
      selectedDocumentPersonaId: 1,
      personas,
      memories: [],
      documents,
      canManage: true,
      memteachingEnabled: true,
      readStatus: "stale",
      page: { kind: "documents" },
    });
    const staleDocumentButtons = collectButtons(staleDocumentsPayload.components).filter(isPaginationButton);
    expect(staleDocumentButtons).toHaveLength(6);
    expect(staleDocumentButtons.every((button) => button.disabled === true)).toBe(true);

    const freshDocumentsPayload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "documents",
      selectedLineageId: 100,
      selectedDocumentPersonaId: 1,
      personas,
      memories: [],
      documents,
      canManage: true,
      memteachingEnabled: true,
      readStatus: "fresh",
      page: { kind: "documents" },
    });
    const freshDocumentNextButtons = collectButtons(freshDocumentsPayload.components).filter(
      (button) => button.label === "Next →",
    );
    expect(freshDocumentNextButtons).toHaveLength(2);
    expect(freshDocumentNextButtons.every((button) => button.disabled === false)).toBe(true);
  });

  it("clamps a stale memory page after deletion instead of rendering an empty slice", () => {
    const payload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "memories",
      selectedLineageId: 100,
      personas: [makePersona(1, 100, "Main Persona")],
      memories: Array.from({ length: 25 }, (_, index) =>
        makeMemory(index + 1, { persona_lineage_id: 100, content: `Memory ${index + 1}` }),
      ),
      canManage: true,
      readStatus: "fresh",
      page: { kind: "main", rangeIndex: 3 },
    });
    const serialized = JSON.stringify(payload);

    expect(serialized).toContain("Page 2 of 2");
    expect(serialized).toContain("Memory 25");
    expect(serialized).not.toContain(localizer("en-US", "commands.memories.no_memories"));
  });

  it("keeps the final server-memory page populated after the confirmed deletion", async () => {
    const memories = Array.from({ length: 49 }, (_, index) =>
      makeMemory(index + 1, { persona_lineage_id: 1770, content: `Memory ${index + 1}` }),
    );
    const { dependencies } = createTestDependencies({
      loadMemories: async () => memories,
      operations: {
        ...serverMemoriesOperations,
        remove: async ({ memoryId }) => {
          const index = memories.findIndex((memory) => memory.server_memory_id === memoryId);
          const row = index >= 0 ? memories.splice(index, 1)[0] : undefined;
          return row ? { status: "success" as const, row } : { status: "not-found" as const };
        },
      },
    });
    const route = createMemoriesInteractionRoute(dependencies);
    let payload: unknown;
    let deferred = false;
    const interaction = {
      id: "remove-last-memory",
      customId: "memories:v1:remove-confirm:en-US:1770:49",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => true },
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      deferUpdate: async () => {
        deferred = true;
      },
      editReply: async (value: unknown) => {
        payload = value;
      },
    };

    await route.execute({} as Client, interaction as never, requireRoute(interaction.customId));

    expect(deferred).toBe(true);
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain("Page 2 of 2");
    expect(serialized).toContain("Memory 48");
    const memorySelect = collectSelects(payload).find((select) => select.customId?.includes(":select:"));
    expect(memorySelect?.options?.some((option) => option.label === "Memory 49")).toBe(false);
    expect(serialized).not.toContain(localizer("en-US", "commands.memories.no_memories"));
  });

  it("keeps the final document page populated after the confirmed deletion", async () => {
    const documents = Array.from({ length: 49 }, (_, index) => ({
      document_id: index + 1,
      document_name: `Document ${index + 1}`,
      first_chunk: null,
      channel_disc_ids: [],
      channel_scope_pending: false,
      isHistory: false,
    }));
    const { dependencies } = createTestDependencies({
      loadDocuments: async () => documents,
      getDocumentCounts: async () => ({ documents: documents.length, chunks: 0 }),
      documentOperations: {
        ...serverDocumentsOperations,
        remove: async ({ documentId }) => {
          const index = documents.findIndex((document) => document.document_id === documentId);
          const row = index >= 0 ? documents.splice(index, 1)[0] : undefined;
          return row
            ? { status: "success" as const, documentName: row.document_name }
            : { status: "not-found" as const };
        },
      },
    });
    const route = createMemoriesInteractionRoute(dependencies);
    let payload: unknown;
    let deferred = false;
    const interaction = {
      id: "remove-last-document",
      customId: "memories:v1:document-remove-confirm:en-US:10:49",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => true },
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      deferUpdate: async () => {
        deferred = true;
      },
      editReply: async (value: unknown) => {
        payload = value;
      },
    };

    await route.execute({} as Client, interaction as never, requireRoute(interaction.customId));

    expect(deferred).toBe(true);
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain("Page 2 of 2");
    expect(serialized).toContain("Document 48");
    const documentSelect = collectSelects(payload).find((select) => select.customId?.includes(":document-select:"));
    expect(documentSelect?.options?.some((option) => option.label === "Document 49")).toBe(false);
  });

  it("routes memory, document, and persona page actions to their live slices", async () => {
    const manyMemories = Array.from({ length: 50 }, (_, index) =>
      makeMemory(index + 1, { persona_lineage_id: 1770, content: `Memory ${index + 1}` }),
    );
    const manyPersonas = Array.from({ length: 30 }, (_, index) =>
      makePersona(index + 1, 1770 + index, `Persona ${index + 1}`),
    );
    const documents = Array.from({ length: 50 }, (_, index) => ({
      document_id: index + 1,
      document_name: `Document ${index + 1}`,
      first_chunk: null,
      channel_disc_ids: [],
      channel_scope_pending: false,
      isHistory: false,
    }));
    const { dependencies } = createTestDependencies({
      resolveScope: async () => ({
        serverId: 1,
        workspaceId: "guild-123",
        guildId: "guild-123",
        userDiscId: "user-42",
        userId: 42,
        canManage: true,
        isBlacklisted: false,
        memteachingEnabled: true,
        configuredEmbeddingModelId: null,
        personas: manyPersonas,
        readStatus: "fresh",
      }),
      loadMemories: async () => manyMemories,
      loadDocuments: async () => documents,
      getDocumentCounts: async () => ({ documents: documents.length, chunks: 0 }),
      getDocumentCountsByPersona: async () => ({ byPersona: new Map(), serverwide: 0 }),
    });
    const route = createMemoriesInteractionRoute(dependencies);
    const scenarios = [
      {
        customId: "memories:v1:range:en-US:1770:1",
        expected: ["Memory 25", "Page 2 of 3"],
      },
      {
        customId: "memories:v1:document-range:en-US:0:1",
        expected: ["Document 25", "Page 2 of 3"],
      },
      {
        customId: "memories:v1:persona-page:en-US:1770:1",
        expected: ["Persona 26", "Page 2 of 2"],
      },
      {
        customId: "memories:v1:document-persona-page:en-US:1:1",
        expected: ["Persona 26", "Page 2 of 2"],
      },
    ];

    for (const [index, scenario] of scenarios.entries()) {
      let payload: unknown;
      let deferred = false;
      const interaction = {
        id: `page-${index}`,
        customId: scenario.customId,
        user: { id: "user-42", username: "user42" },
        guildId: "guild-123",
        memberPermissions: { has: () => true },
        isButton: () => true,
        isStringSelectMenu: () => false,
        isModalSubmit: () => false,
        deferUpdate: async () => {
          deferred = true;
        },
        editReply: async (value: unknown) => {
          payload = value;
        },
      };

      await route.execute({} as Client, interaction as never, requireRoute(scenario.customId));

      expect(deferred).toBe(true);
      const serialized = JSON.stringify(payload);
      for (const expected of scenario.expected) expect(serialized).toContain(expected);
    }
  });

  function documentScopeRow(input: {
    selectedLineageId: number;
    selectedDocumentPersonaId: number;
    personas: TomoriState[];
    readStatus: "fresh" | "stale";
  }) {
    const payload = buildMemoriesPanelPayload({
      locale: "en-US",
      category: "documents",
      ...input,
      memories: [],
      documents: [],
      canManage: true,
      memteachingEnabled: true,
      page: { kind: "documents" },
    });
    const buttons = collectButtons(payload.components).filter((b) => b.customId?.includes(":document-scope:"));
    expect(buttons).toHaveLength(2);
    return { serverwide: buttons[0], persona: buttons[1] };
  }

  it("marks the serverwide scope primary and disabled while serverwide documents are shown", () => {
    const { serverwide, persona } = documentScopeRow({
      selectedLineageId: 100,
      selectedDocumentPersonaId: 0,
      personas: [makePersona(10, 100, "Tomori"), makePersona(20, 200, "Anon")],
      readStatus: "fresh",
    });

    expect(serverwide.customId).toBe("memories:v1:document-scope:en-US:0");
    expect(serverwide.label).toBe(localizer("en-US", "commands.memories.document_scope_serverwide"));
    expect(serverwide.style).toBe(ButtonStyle.Secondary);
    expect(serverwide.disabled).toBe(true);

    expect(persona.customId).toBe("memories:v1:document-scope:en-US:10");
    expect(persona.label).toBe(localizer("en-US", "commands.memories.document_scope_persona"));
    expect(persona.style).toBe(ButtonStyle.Secondary);
    expect(persona.disabled).toBe(false);
  });

  it("marks the persona scope primary and disabled while persona documents are shown", () => {
    const { serverwide, persona } = documentScopeRow({
      selectedLineageId: 100,
      selectedDocumentPersonaId: 10,
      personas: [makePersona(10, 100, "Tomori"), makePersona(20, 200, "Anon")],
      readStatus: "fresh",
    });

    expect(serverwide.style).toBe(ButtonStyle.Secondary);
    expect(serverwide.disabled).toBe(false);

    expect(persona.style).toBe(ButtonStyle.Secondary);
    expect(persona.disabled).toBe(true);
  });

  it("disables the persona scope when no persona carries an id", () => {
    // firstPersonaId resolves to 0 with no real persona, so the Persona choice has no target and is
    // rendered as an unavailable alternative rather than as a second live scope.
    const { serverwide, persona } = documentScopeRow({
      selectedLineageId: 0,
      selectedDocumentPersonaId: 0,
      personas: [{ persona_id: 0, persona_lineage_id: 0, persona_nickname: "None" } as unknown as TomoriState],
      readStatus: "fresh",
    });

    expect(serverwide.style).toBe(ButtonStyle.Secondary);
    expect(serverwide.disabled).toBe(true);

    expect(persona.style).toBe(ButtonStyle.Secondary);
    expect(persona.disabled).toBe(true);
  });

  it("disables both scope buttons while the read is stale", () => {
    const { serverwide, persona } = documentScopeRow({
      selectedLineageId: 100,
      selectedDocumentPersonaId: 0,
      personas: [makePersona(10, 100, "Tomori"), makePersona(20, 200, "Anon")],
      readStatus: "stale",
    });

    expect(serverwide.style).toBe(ButtonStyle.Secondary);
    expect(serverwide.disabled).toBe(true);

    expect(persona.style).toBe(ButtonStyle.Secondary);
    expect(persona.disabled).toBe(true);
  });

  it("acknowledges via deferUpdate before executing write operations", async () => {
    let acknowledgedDuringWrite = false;
    let writeInvoked = false;
    let deferred = false;
    let replied = false;

    const fakeInteraction = {
      id: "int-add-order",
      customId: "memories:v1:add-submit:en-US:1770:nonce123",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => true },
      get deferred() {
        return deferred;
      },
      get replied() {
        return replied;
      },
      isButton: () => false,
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      deferUpdate: async () => {
        deferred = true;
      },
      editReply: async () => {
        replied = true;
      },
      fields: {
        getTextInputValue: (id: string) => (id.startsWith("content_") ? "Test memory" : ""),
      },
    };

    const { dependencies } = createTestDependencies({
      operations: {
        ...serverMemoriesOperations,
        add: async (input) => {
          writeInvoked = true;
          acknowledgedDuringWrite = fakeInteraction.deferred || fakeInteraction.replied;
          return { status: "success", row: makeMemory(1, { content: input.content }) };
        },
      },
    });

    const route = createMemoriesInteractionRoute(dependencies);
    await route.execute(
      {} as Client,
      fakeInteraction as unknown as StringSelectMenuInteraction,
      requireRoute(fakeInteraction.customId),
    );

    expect(writeInvoked).toBe(true);
    expect(acknowledgedDuringWrite).toBe(true);
  });

  it("acknowledges every document and vectorize write before the operation starts", async () => {
    const acknowledged: boolean[] = [];
    let activeInteraction: { deferred: boolean; replied: boolean } | null = null;
    const { dependencies } = createTestDependencies({
      documentOperations: {
        ...serverDocumentsOperations,
        add: async () => {
          acknowledged.push(Boolean(activeInteraction?.deferred || activeInteraction?.replied));
          return { status: "success" as const, documentId: 77, documentName: "Guide", chunkCount: 1 };
        },
        remove: async () => {
          acknowledged.push(Boolean(activeInteraction?.deferred || activeInteraction?.replied));
          return { status: "success" as const, documentName: "Guide" };
        },
        editChunk: async () => {
          acknowledged.push(Boolean(activeInteraction?.deferred || activeInteraction?.replied));
          return { status: "success" as const };
        },
        removeChunk: async () => {
          acknowledged.push(Boolean(activeInteraction?.deferred || activeInteraction?.replied));
          return { status: "success" as const, removedDocument: false };
        },
        vectorize: async () => {
          acknowledged.push(Boolean(activeInteraction?.deferred || activeInteraction?.replied));
          return { status: "success" as const, documentId: 78, documentName: "Memory Guide", chunkCount: 1 };
        },
      },
    });
    const route = createMemoriesInteractionRoute(dependencies);
    const customIds = [
      "memories:v1:document-add-submit:en-US:10:nonce123",
      "memories:v1:document-remove-confirm:en-US:10:77",
      "memories:v1:document-chunk-edit-submit:en-US:10:77:0:nonce123",
      "memories:v1:document-chunk-remove-confirm:en-US:10:77:0",
      "memories:v1:vectorize-submit:en-US:1770:10:1:nonce123",
    ];
    for (const customId of customIds) {
      const interaction = {
        id: `int-${acknowledged.length}`,
        customId,
        user: { id: "user-42", username: "user42" },
        guildId: "guild-123",
        memberPermissions: { has: () => true },
        deferred: false,
        replied: false,
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => true,
        deferUpdate: async function (this: { deferred: boolean }) {
          this.deferred = true;
        },
        editReply: async function (this: { replied: boolean }) {
          this.replied = true;
        },
        fields: {
          getTextInputValue: (fieldId: string) =>
            fieldId.startsWith("name_") ? "Guide" : fieldId.startsWith("content_") ? "Updated content" : "",
        },
      };
      activeInteraction = interaction;
      await route.execute({} as Client, interaction as unknown as ModalSubmitInteraction, requireRoute(customId));
    }
    expect(acknowledged).toEqual([true, true, true, true, true]);
  });

  it("writes the submitted channel scope and skips the write when the submission is missing", async () => {
    const written: string[][] = [];
    let submittedScope: string[] | undefined;
    const { dependencies } = createTestDependencies({
      takeChannelSelectValues: () => submittedScope,
      operations: {
        ...serverMemoriesOperations,
        add: async (input) => {
          written.push(input.channelDiscIds);
          return { status: "success", row: makeMemory(1) };
        },
        edit: async (input) => {
          written.push(input.channelDiscIds);
          return { status: "success", row: makeMemory(1) };
        },
      },
      documentOperations: {
        ...serverDocumentsOperations,
        add: async (input) => {
          written.push(input.channelDiscIds);
          return { status: "success" as const, documentId: 77, documentName: "Guide", chunkCount: 1 };
        },
        editChunk: async (input) => {
          written.push(input.channelDiscIds);
          return { status: "success" as const };
        },
        vectorize: async (input) => {
          written.push(input.channelDiscIds);
          return { status: "success" as const, documentId: 78, documentName: "Memory Guide", chunkCount: 1 };
        },
      },
    });
    const route = createMemoriesInteractionRoute(dependencies);
    const customIds = [
      "memories:v1:add-submit:en-US:1770:nonce123",
      "memories:v1:edit-submit:en-US:1770:1:nonce123",
      "memories:v1:document-add-submit:en-US:10:nonce123",
      "memories:v1:document-chunk-edit-submit:en-US:10:77:0:nonce123",
      "memories:v1:vectorize-submit:en-US:1770:10:1:nonce123",
    ];
    async function submitAll(): Promise<void> {
      for (const customId of customIds) {
        const interaction = {
          id: `int-scope-${customId}`,
          customId,
          user: { id: "user-42", username: "user42" },
          guildId: "guild-123",
          memberPermissions: { has: () => true },
          isButton: () => false,
          isStringSelectMenu: () => false,
          isModalSubmit: () => true,
          deferUpdate: async () => {},
          editReply: async () => {},
          fields: {
            getTextInputValue: (fieldId: string) =>
              fieldId.startsWith("name_") ? "Guide" : fieldId.startsWith("content_") ? "Updated content" : "",
          },
        };
        await route.execute({} as Client, interaction as unknown as ModalSubmitInteraction, requireRoute(customId));
      }
    }

    submittedScope = undefined;
    await submitAll();
    expect(written).toEqual([]);

    submittedScope = ["111111111111111111", "111111111111111111"];
    await submitAll();
    expect(written).toEqual(customIds.map(() => ["111111111111111111"]));
  });

  it("opens add modal without deferUpdate on select action:add", async () => {
    let modalShown = false;
    let deferred = false;

    const fakeInteraction = {
      id: "int-select-add",
      customId: "memories:v1:select:en-US:1770",
      values: ["action:add"],
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => true },
      get deferred() {
        return deferred;
      },
      isButton: () => false,
      isStringSelectMenu: () => true,
      isModalSubmit: () => false,
      deferUpdate: async () => {
        deferred = true;
      },
    };

    const { dependencies } = createTestDependencies({
      showAddModal: async () => {
        modalShown = true;
      },
    });

    const route = createMemoriesInteractionRoute(dependencies);
    await route.execute(
      {} as Client,
      fakeInteraction as unknown as StringSelectMenuInteraction,
      requireRoute(fakeInteraction.customId),
    );

    expect(modalShown).toBe(true);
    expect(deferred).toBe(false);
  });

  it("opens edit modal without deferUpdate on edit-open button", async () => {
    let modalShown = false;
    let deferred = false;

    const fakeInteraction = {
      id: "int-edit-open",
      customId: "memories:v1:edit-open:en-US:1770:1",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => true },
      get deferred() {
        return deferred;
      },
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      deferUpdate: async () => {
        deferred = true;
      },
    };

    const { dependencies } = createTestDependencies({
      showEditModal: async () => {
        modalShown = true;
      },
    });

    const route = createMemoriesInteractionRoute(dependencies);
    await route.execute(
      {} as Client,
      fakeInteraction as unknown as StringSelectMenuInteraction,
      requireRoute(fakeInteraction.customId),
    );

    expect(modalShown).toBe(true);
    expect(deferred).toBe(false);
  });

  it("loads document metadata through the route before opening the chunk editor", async () => {
    let modalTags: string[] | null = null;
    const fakeInteraction = {
      id: "int-document-edit-open",
      customId: "memories:v1:document-chunk-edit-open:en-US:10:77:0",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => true },
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      reply: async () => {},
    };
    const { dependencies } = createTestDependencies({
      loadDocumentMeta: async () => ({
        document_name: "Guide",
        channel_disc_ids: ["111111111111111111"],
        channel_scope_pending: false,
      }),
      loadDocumentChunks: async () => [{ document_chunk_id: 8, chunk_index: 0, content: "Stored chunk" }],
      showEditChunkModal: async (_interaction, _locale, _personaId, _documentId, _chunk, channelDiscIds) => {
        modalTags = channelDiscIds;
      },
    });

    await createMemoriesInteractionRoute(dependencies).execute(
      {} as Client,
      fakeInteraction as unknown as StringSelectMenuInteraction,
      requireRoute(fakeInteraction.customId),
    );

    expect<string[] | null>(modalTags).toEqual(["111111111111111111"]);
  });

  it("keeps the chunk removal prompt on its own document and addresses chunks by chunk_index", async () => {
    let editedReply: unknown = null;
    const documents = [
      {
        document_id: 70,
        document_name: "Alpha",
        first_chunk: "alpha text",
        channel_disc_ids: [],
        channel_scope_pending: false,
        isHistory: false,
      },
      {
        document_id: 77,
        document_name: "Beta",
        first_chunk: "beta text",
        channel_disc_ids: [],
        channel_scope_pending: false,
        isHistory: false,
      },
    ];
    // chunk_index 1 is absent: deleteChunk never renumbers, so a real document develops gaps.
    const chunks = [
      { document_chunk_id: 801, chunk_index: 0, content: "Beta chunk zero" },
      { document_chunk_id: 802, chunk_index: 2, content: "Beta chunk two" },
      { document_chunk_id: 803, chunk_index: 5, content: "Beta chunk five" },
    ];
    const { dependencies } = createTestDependencies({
      loadDocuments: async () => documents,
      loadDocumentChunks: async (_serverId, _personaId, documentId) => (documentId === 77 ? chunks : []),
      getDocumentCounts: async () => ({ documents: 2, chunks: 3 }),
    });
    const interaction = {
      id: "int-chunk-remove-prompt",
      customId: "memories:v1:document-chunk-remove-prompt:en-US:10:77:2",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: () => true },
      deferred: false,
      replied: false,
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      deferUpdate: async function (this: { deferred: boolean }) {
        this.deferred = true;
      },
      editReply: async (payload: unknown) => {
        editedReply = payload;
      },
    };

    await createMemoriesInteractionRoute(dependencies).execute(
      {} as Client,
      interaction as unknown as StringSelectMenuInteraction,
      requireRoute(interaction.customId),
    );

    const texts = collectTextDisplays(editedReply);
    expect(texts.some((text) => text.includes("Beta"))).toBe(true);
    expect(texts.some((text) => text.includes("Beta chunk two"))).toBe(true);
    expect(texts.some((text) => text.includes("Beta chunk five"))).toBe(false);
    expect(texts.some((text) => text.includes("Alpha"))).toBe(false);

    const buttons = collectButtons(editedReply);
    expect(buttons.map((button) => button.customId)).toContain(
      "memories:v1:document-chunk-remove-confirm:en-US:10:77:2",
    );
    // Navigation steps to a neighbouring stored index, never to chunk_index 1 or 3, which are absent.
    expect(buttons.map((button) => button.customId)).toContain("memories:v1:document-chunk-prev:en-US:10:77:0");
    expect(buttons.map((button) => button.customId)).toContain("memories:v1:document-chunk-next:en-US:10:77:5");
  });

  it("shows real per-lineage counts and tells a non-manager their view is scoped", async () => {
    let managerReply: unknown = null;
    let memberReply: unknown = null;
    const { dependencies } = createTestDependencies();
    const resolveScope = dependencies.resolveScope;
    dependencies.resolveScope = async (...args) => {
      const scope = await resolveScope(...args);
      return scope ? { ...scope, memteachingEnabled: true } : null;
    };
    const route = createMemoriesInteractionRoute(dependencies);

    function interactionFor(isManager: boolean, sink: (payload: unknown) => void) {
      return {
        id: `int-counts-${isManager}`,
        customId: "memories:v1:category:en-US:memories",
        user: { id: "user-42", username: "user42" },
        guildId: "guild-123",
        memberPermissions: { has: () => isManager },
        deferred: false,
        replied: false,
        isButton: () => true,
        isStringSelectMenu: () => false,
        isModalSubmit: () => false,
        deferUpdate: async function (this: { deferred: boolean }) {
          this.deferred = true;
        },
        editReply: async (payload: unknown) => sink(payload),
      };
    }

    await route.execute(
      {} as Client,
      interactionFor(true, (p) => {
        managerReply = p;
      }) as unknown as StringSelectMenuInteraction,
      requireRoute("memories:v1:category:en-US:memories"),
    );
    await route.execute(
      {} as Client,
      interactionFor(false, (p) => {
        memberReply = p;
      }) as unknown as StringSelectMenuInteraction,
      requireRoute("memories:v1:category:en-US:memories"),
    );

    // The unselected lineage carries a real count from the repository, never a fabricated 1.
    const managerOptions = collectSelects(managerReply).flatMap((select) => select.options ?? []);
    const unselected = managerOptions.find((option) => option.value === "1880");
    expect(unselected?.description).toContain("4");
    expect(unselected?.description).not.toContain("1 ");

    const managerTexts = collectTextDisplays(managerReply);
    expect(managerTexts.some((text) => text.includes("only the memories you taught"))).toBe(false);

    const memberTexts = collectTextDisplays(memberReply);
    expect(memberTexts.some((text) => text.includes("only the memories you taught"))).toBe(true);
  });

  it("answers a refused modal branch by repainting the panel, never by a separate reply", async () => {
    const { dependencies, calls } = createTestDependencies({
      resolveScope: async (interaction) => ({
        serverId: 1,
        workspaceId: "guild-123",
        guildId: "guild-123",
        userDiscId: interaction.user.id,
        userId: 42,
        canManage: false,
        isBlacklisted: false,
        memteachingEnabled: false,
        configuredEmbeddingModelId: null,
        personas: [makePersona(10, 1770, "Tomori")],
        readStatus: "fresh",
      }),
    });
    const route = createMemoriesInteractionRoute(dependencies);

    for (const [customId, isSelect] of [
      ["memories:v1:select:en-US:1770", true],
      ["memories:v1:document-select:en-US:0", true],
      ["memories:v1:stm-open:en-US", false],
    ] as const) {
      let edited: unknown = null;
      let replied = false;
      const interaction = {
        id: `int-refusal-${customId}`,
        customId,
        values: isSelect ? [customId.includes("document") ? "action:add-document" : "action:add"] : undefined,
        user: { id: "user-42", username: "user42" },
        guildId: "guild-123",
        memberPermissions: { has: () => false },
        deferred: false,
        replied: false,
        isButton: () => !isSelect,
        isStringSelectMenu: () => isSelect,
        isModalSubmit: () => false,
        deferUpdate: async function (this: { deferred: boolean }) {
          this.deferred = true;
        },
        reply: async () => {
          replied = true;
        },
        editReply: async (payload: unknown) => {
          edited = payload;
        },
      };

      await route.execute({} as Client, interaction as unknown as StringSelectMenuInteraction, requireRoute(customId));

      expect(replied).toBe(false);
      expect(interaction.deferred).toBe(true);
      expect(collectTextDisplays(edited).length).toBeGreaterThan(0);
    }
    expect(calls.filter((call) => call.startsWith("show"))).toEqual([]);
  });

  it("refuses modal opening and writes when user is blacklisted and not manager", async () => {
    let addRepositoryCalled = false;
    const addSpy = spyOn(serverMemoryRepository, "add").mockImplementation(async () => {
      addRepositoryCalled = true;
      return null;
    });

    try {
      const { dependencies } = createTestDependencies({
        resolveScope: async () => ({
          serverId: 1,
          workspaceId: "guild-123",
          guildId: "guild-123",
          userDiscId: "user-blacklisted",
          userId: 42,
          canManage: false,
          isBlacklisted: true,
          memteachingEnabled: true,
          configuredEmbeddingModelId: null,
          personas: [makePersona(10, 1770, "Tomori")],
          readStatus: "fresh",
        }),
      });

      let refusalPayload: unknown = null;
      const selectAddInteraction = {
        id: "int-add-blacklisted",
        customId: "memories:v1:select:en-US:1770",
        values: ["action:add"],
        user: { id: "user-blacklisted", username: "badactor" },
        guildId: "guild-123",
        memberPermissions: { has: () => false },
        deferred: false,
        replied: false,
        isButton: () => false,
        isStringSelectMenu: () => true,
        isModalSubmit: () => false,
        deferUpdate: async function (this: { deferred: boolean }) {
          this.deferred = true;
        },
        editReply: async (payload: unknown) => {
          refusalPayload = payload;
        },
      };

      const route = createMemoriesInteractionRoute(dependencies);
      await route.execute(
        {} as Client,
        selectAddInteraction as unknown as StringSelectMenuInteraction,
        requireRoute(selectAddInteraction.customId),
      );

      // The refusal repaints the panel with a receipt rather than posting a stray ephemeral reply.
      expect(selectAddInteraction.deferred).toBe(true);
      expect(collectTextDisplays(refusalPayload).join(" ")).toContain("blacklisted");
      expect(addRepositoryCalled).toBe(false);

      let editReplyPayload: unknown = null;
      const addSubmitInteraction = {
        id: "int-add-submit-blacklisted",
        customId: "memories:v1:add-submit:en-US:1770:nonce123",
        user: { id: "user-blacklisted", username: "badactor" },
        guildId: "guild-123",
        memberPermissions: { has: () => false },
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => true,
        deferUpdate: async () => {},
        editReply: async (payload: unknown) => {
          editReplyPayload = payload;
        },
        fields: {
          getTextInputValue: (id: string) => (id.startsWith("content_") ? "Injected memory" : ""),
        },
      };

      await route.execute(
        {} as Client,
        addSubmitInteraction as unknown as ModalSubmitInteraction,
        requireRoute(addSubmitInteraction.customId),
      );

      expect(addRepositoryCalled).toBe(false);
      const text = collectTextDisplays(editReplyPayload);
      expect(text.some((t) => t.includes("blacklisted"))).toBe(true);
    } finally {
      addSpy.mockRestore();
    }
  });

  it("refuses writes when server_memteaching_enabled is false and user is not manager", async () => {
    let addRepositoryCalled = false;
    const addSpy = spyOn(serverMemoryRepository, "add").mockImplementation(async () => {
      addRepositoryCalled = true;
      return null;
    });

    try {
      const { dependencies } = createTestDependencies({
        resolveScope: async () => ({
          serverId: 1,
          workspaceId: "guild-123",
          guildId: "guild-123",
          userDiscId: "user-normal",
          userId: 42,
          canManage: false,
          isBlacklisted: false,
          memteachingEnabled: false,
          configuredEmbeddingModelId: null,
          personas: [makePersona(10, 1770, "Tomori")],
          readStatus: "fresh",
        }),
      });

      let editReplyPayload: unknown = null;
      const addSubmitInteraction = {
        id: "int-add-submit-disabled",
        customId: "memories:v1:add-submit:en-US:1770:nonce123",
        user: { id: "user-normal", username: "normaluser" },
        guildId: "guild-123",
        memberPermissions: { has: () => false },
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => true,
        deferUpdate: async () => {},
        editReply: async (payload: unknown) => {
          editReplyPayload = payload;
        },
        fields: {
          getTextInputValue: (id: string) => (id.startsWith("content_") ? "Injected memory" : ""),
        },
      };

      const route = createMemoriesInteractionRoute(dependencies);
      await route.execute(
        {} as Client,
        addSubmitInteraction as unknown as ModalSubmitInteraction,
        requireRoute(addSubmitInteraction.customId),
      );

      expect(addRepositoryCalled).toBe(false);
      const text = collectTextDisplays(editReplyPayload);
      expect(text.some((t) => t.includes("Member memory teaching is disabled"))).toBe(true);
    } finally {
      addSpy.mockRestore();
    }
  });

  it("allows writes when user is manager regardless of teaching flag", async () => {
    let addRepositoryCalled = false;
    const addSpy = spyOn(serverMemoryRepository, "add").mockImplementation(async () => {
      addRepositoryCalled = true;
      return makeMemory(100, { content: "Manager memory" });
    });
    const checkSpy = spyOn(serverMemoryRepository, "checkServerMemoryLimit").mockImplementation(async () => ({
      isValid: true,
      currentCount: 0,
      maxAllowed: 100,
    }));

    try {
      const { dependencies } = createTestDependencies({
        resolveScope: async () => ({
          serverId: 1,
          workspaceId: "guild-123",
          guildId: "guild-123",
          userDiscId: "user-manager",
          userId: 42,
          canManage: true,
          isBlacklisted: false,
          memteachingEnabled: false,
          configuredEmbeddingModelId: null,
          personas: [makePersona(10, 1770, "Tomori")],
          readStatus: "fresh",
        }),
      });

      const addSubmitInteraction = {
        id: "int-add-submit-mgr",
        customId: "memories:v1:add-submit:en-US:1770:nonce123",
        user: { id: "user-manager", username: "manager" },
        guildId: "guild-123",
        memberPermissions: { has: () => true },
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => true,
        deferUpdate: async () => {},
        editReply: async () => {},
        fields: {
          getTextInputValue: (id: string) => (id.startsWith("content_") ? "Manager memory" : ""),
        },
      };

      const route = createMemoriesInteractionRoute(dependencies);
      await route.execute(
        {} as Client,
        addSubmitInteraction as unknown as ModalSubmitInteraction,
        requireRoute(addSubmitInteraction.customId),
      );

      expect(addRepositoryCalled).toBe(true);
    } finally {
      addSpy.mockRestore();
      checkSpy.mockRestore();
    }
  });

  it("refuses edit or remove when target memory is outside freshly loaded scoped set", async () => {
    let editCalled = false;
    let removeCalled = false;
    const editSpy = spyOn(serverMemoryRepository, "edit").mockImplementation(async () => {
      editCalled = true;
      return true;
    });
    const removeSpy = spyOn(serverMemoryRepository, "remove").mockImplementation(async () => {
      removeCalled = true;
      return true;
    });

    try {
      const { dependencies } = createTestDependencies();
      const route = createMemoriesInteractionRoute(dependencies);

      let editReplyPayload: unknown = null;
      const editSubmitInteraction = {
        id: "int-edit-stale",
        customId: "memories:v1:edit-submit:en-US:1770:999:nonce123",
        user: { id: "user-42", username: "user42" },
        guildId: "guild-123",
        memberPermissions: { has: () => true },
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => true,
        deferUpdate: async () => {},
        editReply: async (payload: unknown) => {
          editReplyPayload = payload;
        },
        fields: {
          getTextInputValue: (id: string) => (id.startsWith("content_") ? "Updated content" : ""),
        },
      };

      await route.execute(
        {} as Client,
        editSubmitInteraction as unknown as ModalSubmitInteraction,
        requireRoute(editSubmitInteraction.customId),
      );

      expect(editCalled).toBe(false);
      const text = collectTextDisplays(editReplyPayload);
      expect(text.some((t) => t.includes("State Changed") || t.includes("no longer available"))).toBe(true);

      let removeReplyPayload: unknown = null;
      const removeConfirmInteraction = {
        id: "int-remove-stale",
        customId: "memories:v1:remove-confirm:en-US:1770:999",
        user: { id: "user-42", username: "user42" },
        guildId: "guild-123",
        memberPermissions: { has: () => true },
        isButton: () => true,
        isStringSelectMenu: () => false,
        isModalSubmit: () => false,
        deferUpdate: async () => {},
        editReply: async (payload: unknown) => {
          removeReplyPayload = payload;
        },
      };

      await route.execute(
        {} as Client,
        removeConfirmInteraction as unknown as StringSelectMenuInteraction,
        requireRoute(removeConfirmInteraction.customId),
      );

      expect(removeCalled).toBe(false);
      const removeText = collectTextDisplays(removeReplyPayload);
      expect(removeText.some((t) => t.includes("State Changed") || t.includes("no longer available"))).toBe(true);
    } finally {
      editSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it("processes batch file upload with deduplication and slot check", async () => {
    let addBatchCalled = false;
    let insertedLines: string[] = [];
    const addBatchSpy = spyOn(serverMemoryRepository, "addBatch").mockImplementation(
      async (_srv, _p, _l, _u, contents) => {
        addBatchCalled = true;
        insertedLines = contents;
        return true;
      },
    );
    const existingSpy = spyOn(serverMemoryRepository, "loadServerMemoryContents").mockImplementation(async () => [
      "Already existing line",
    ]);
    const limitSpy = spyOn(serverMemoryRepository, "checkServerMemoryLimit").mockImplementation(async () => ({
      isValid: true,
      currentCount: 1,
      maxAllowed: 100,
    }));

    try {
      const { dependencies } = createTestDependencies({
        takeFileUpload: () => ({ id: "att-1", url: "https://example.invalid/batch.txt" }) as never,
        readUploadedText: async () => ({
          isValid: true,
          text: "Already existing line\nNew memory line A\nNew memory line B\nNew memory line A",
        }),
      });

      let editReplyPayload: unknown = null;
      const addSubmitInteraction = {
        id: "int-add-batch",
        customId: "memories:v1:add-submit:en-US:1770:nonce123",
        user: { id: "user-42", username: "user42" },
        guildId: "guild-123",
        memberPermissions: { has: () => true },
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => true,
        deferUpdate: async () => {},
        editReply: async (payload: unknown) => {
          editReplyPayload = payload;
        },
        fields: {
          getTextInputValue: () => "",
        },
      };

      const route = createMemoriesInteractionRoute(dependencies);
      await route.execute(
        {} as Client,
        addSubmitInteraction as unknown as ModalSubmitInteraction,
        requireRoute(addSubmitInteraction.customId),
      );

      expect(addBatchCalled).toBe(true);
      expect(insertedLines).toEqual(["New memory line A", "New memory line B"]);

      const text = collectTextDisplays(editReplyPayload);
      expect(text.some((t) => t.includes("Saved 2 memories"))).toBe(true);
    } finally {
      addBatchSpy.mockRestore();
      existingSpy.mockRestore();
      limitSpy.mockRestore();
    }
  });

  it("invalidates tomori state cache on successful edit, remove, and addBatch", async () => {
    let invalidatedWorkspace: string | null = null;
    const cacheSpy = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation((ws) => {
      invalidatedWorkspace = ws;
    });

    const editSpy = spyOn(serverMemoryRepository, "edit").mockImplementation(async () => true);
    const removeSpy = spyOn(serverMemoryRepository, "remove").mockImplementation(async () => true);
    const addBatchSpy = spyOn(serverMemoryRepository, "addBatch").mockImplementation(async () => true);
    const loadContentsSpy = spyOn(serverMemoryRepository, "loadServerMemoryContents").mockImplementation(
      async () => [],
    );
    const limitSpy = spyOn(serverMemoryRepository, "checkServerMemoryLimit").mockImplementation(async () => ({
      isValid: true,
      currentCount: 0,
      maxAllowed: 100,
    }));
    const loadScopedSpy = spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockImplementation(async () => [
      makeMemory(1, { user_id: 42, persona_lineage_id: 1770, content: "Initial content", tags: [] }),
    ]);

    try {
      invalidatedWorkspace = null;
      const editResult = await serverMemoriesOperations.edit({
        serverId: 1,
        personaLineageId: 1770,
        taughtByUserId: 42,
        memoryId: 1,
        workspaceId: "guild-123",
        isBlacklisted: false,
        canManage: true,
        memteachingEnabled: false,
        content: "New edited content",
        channelDiscIds: [],
      });
      expect(editResult.status).toBe("success");
      expect<string | null>(invalidatedWorkspace).toBe("guild-123");

      invalidatedWorkspace = null;
      const removeResult = await serverMemoriesOperations.remove({
        serverId: 1,
        personaLineageId: 1770,
        taughtByUserId: 42,
        memoryId: 1,
        workspaceId: "guild-123",
        isBlacklisted: false,
        canManage: true,
        memteachingEnabled: false,
      });
      expect(removeResult.status).toBe("success");
      expect<string | null>(invalidatedWorkspace).toBe("guild-123");

      invalidatedWorkspace = null;
      const batchResult = await serverMemoriesOperations.addBatch({
        serverId: 1,
        personaId: 10,
        personaLineageId: 1770,
        taughtByUserId: 42,
        workspaceId: "guild-123",
        isBlacklisted: false,
        canManage: true,
        memteachingEnabled: true,
        contents: ["Batch memory 1", "Batch memory 2"],
        channelDiscIds: [],
      });
      expect(batchResult.status).toBe("success");
      expect<string | null>(invalidatedWorkspace).toBe("guild-123");
    } finally {
      cacheSpy.mockRestore();
      editSpy.mockRestore();
      removeSpy.mockRestore();
      addBatchSpy.mockRestore();
      loadContentsSpy.mockRestore();
      limitSpy.mockRestore();
      loadScopedSpy.mockRestore();
    }
  });

  function createReembedButtonInteraction(canManage: boolean, edits: unknown[]) {
    let deferred = false;
    return {
      id: "int-doc-reembed",
      customId: "memories:v1:document-reembed:en-US:10",
      user: { id: "user-42", username: "user42" },
      guildId: "guild-123",
      memberPermissions: { has: (permission: string) => permission === "ManageGuild" && canManage },
      get deferred() {
        return deferred;
      },
      replied: false,
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      deferUpdate: async () => {
        deferred = true;
      },
      editReply: async (payload: unknown) => {
        if (!deferred) throw new Error("Expected deferUpdate before editReply");
        edits.push(payload);
      },
    };
  }

  it("emits a working receipt, invokes re-embed, refreshes scope, and clears the notice on success", async () => {
    const edits: unknown[] = [];
    const scopeRefreshes: boolean[] = [];
    const reembedInputs: Array<Parameters<typeof serverDocumentsOperations.reembed>[0]> = [];
    const actions: string[] = [];
    let mismatchedCount = 2;

    const { dependencies } = createTestDependencies({
      resolveScope: async (_interaction, forceRefresh) => {
        scopeRefreshes.push(Boolean(forceRefresh));
        return {
          serverId: 1,
          workspaceId: "guild-123",
          guildId: "guild-123",
          userDiscId: "user-42",
          userId: 42,
          canManage: true,
          isBlacklisted: false,
          memteachingEnabled: true,
          configuredEmbeddingModelId: 5,
          personas: [makePersona(10, 1770, "Tomori"), makePersona(20, 1880, "Anon")],
          readStatus: "fresh",
        };
      },
      getMismatchedEmbeddingDocumentCount: async () => mismatchedCount,
      recordAction: ({ action }) => {
        actions.push(action);
      },
      documentOperations: {
        ...serverDocumentsOperations,
        reembed: async (input) => {
          reembedInputs.push(input);
          mismatchedCount = 0;
          return { status: "success", documentCount: 2 };
        },
      },
    });

    const route = createMemoriesInteractionRoute(dependencies);
    const interaction = createReembedButtonInteraction(true, edits);
    await route.execute({} as Client, interaction as unknown as ButtonInteraction, requireRoute(interaction.customId));

    expect(edits).toHaveLength(2);
    const workingText = collectTextDisplays(edits[0]).join("\n");
    expect(workingText).toMatch(localizedProse("en-US", "commands.memories.document_reembed_working_heading"));
    expect(workingText).toMatch(localizedProse("en-US", "commands.memories.document_reembed_working_detail"));
    expect(workingText).toMatch(localizedProse("en-US", "commands.memories.document_reembed_notice", { count: 2 }));

    const finalText = collectTextDisplays(edits[1]).join("\n");
    expect(finalText).toMatch(localizedProse("en-US", "commands.memories.document_reembedded_heading"));
    expect(finalText).toMatch(localizedProse("en-US", "commands.memories.document_reembedded_detail", { count: 2 }));
    expect(finalText).not.toMatch(localizedProse("en-US", "commands.memories.document_reembed_notice"));
    expect(
      collectButtons(edits[1]).some((button) => button.customId?.startsWith("memories:v1:document-reembed:")),
    ).toBe(false);

    expect(reembedInputs).toEqual([
      { serverId: 1, workspaceId: "guild-123", configuredEmbeddingModelId: 5, canManage: true },
    ]);
    expect(scopeRefreshes).toEqual([false, true]);
    expect(actions).toEqual(["memories.workspace.document.reembed"]);
  });

  it("maps non-success re-embed outcomes to receipts and refuses non-managers", async () => {
    const context = {};
    const denied = new ProviderRequestDeniedError(context, (locale) => ({
      titleKey: "general.errors.api_key_error_title",
      description: localizedCopy(locale, "general.errors.api_key_error_description"),
    }));

    const cases = [
      {
        result: { status: "nothing-to-reembed" as const },
        headingKey: "commands.memories.document_reembed_up_to_date_heading",
        detailKey: "commands.memories.document_reembed_up_to_date_detail",
      },
      {
        result: { status: "reembed-failed" as const },
        headingKey: "commands.memories.document_reembed_failed_heading",
        detailKey: "commands.memories.document_reembed_failed_detail",
      },
    ];

    for (const testCase of cases) {
      const edits: unknown[] = [];
      const actions: string[] = [];
      const { dependencies } = createTestDependencies({
        getMismatchedEmbeddingDocumentCount: async () => 2,
        recordAction: ({ action }) => {
          actions.push(action);
        },
        documentOperations: {
          ...serverDocumentsOperations,
          reembed: async () => testCase.result,
        },
      });
      const route = createMemoriesInteractionRoute(dependencies);
      const interaction = createReembedButtonInteraction(true, edits);
      await route.execute(
        {} as Client,
        interaction as unknown as ButtonInteraction,
        requireRoute(interaction.customId),
      );

      expect(actions).toEqual([]);
      const finalText = collectTextDisplays(edits[1]).join("\n");
      expect(finalText).toMatch(localizedProse("en-US", testCase.headingKey));
      expect(finalText).toMatch(localizedProse("en-US", testCase.detailKey));
    }

    const deniedEdits: unknown[] = [];
    const deniedRoute = createMemoriesInteractionRoute(
      createTestDependencies({
        getMismatchedEmbeddingDocumentCount: async () => 2,
        documentOperations: {
          ...serverDocumentsOperations,
          reembed: async () => ({ status: "provider-denied", denied }),
        },
      }).dependencies,
    );
    const deniedInteraction = createReembedButtonInteraction(true, deniedEdits);
    await deniedRoute.execute(
      {} as Client,
      deniedInteraction as unknown as ButtonInteraction,
      requireRoute(deniedInteraction.customId),
    );
    const deniedText = collectTextDisplays(deniedEdits[1]).join("\n");
    expect(deniedText).toMatch(localizedProse("en-US", "general.errors.api_key_error_title"));
    expect(deniedText).toMatch(localizedProse("en-US", "general.errors.api_key_error_description"));

    const refusedEdits: unknown[] = [];
    let calledReembed = false;
    const refusedRoute = createMemoriesInteractionRoute(
      createTestDependencies({
        documentOperations: {
          ...serverDocumentsOperations,
          reembed: async () => {
            calledReembed = true;
            return { status: "success", documentCount: 1 };
          },
        },
      }).dependencies,
    );
    const refusedInteraction = createReembedButtonInteraction(false, refusedEdits);
    await refusedRoute.execute(
      {} as Client,
      refusedInteraction as unknown as ButtonInteraction,
      requireRoute(refusedInteraction.customId),
    );
    expect(calledReembed).toBe(false);
    expect(collectTextDisplays(refusedEdits[0]).join("\n")).toMatch(
      localizedProse("en-US", "commands.memories.manager_only_heading"),
    );
  });

  it("resolves all panel locale keys, including every composed receipt pair", () => {
    const requiredKeys = [
      "selector_guidance",
      "add_option",
      "add_option_description",
      "add_modal_title",
      "edit_modal_title",
      "modal_content_label",
      "modal_content_placeholder",
      "modal_file_label",
      "modal_file_description",
      "category_lorebooks",
      "lorebooks_title",
      "lorebooks_description",
      "lorebook_scope_serverwide",
      "lorebook_scope_persona",
      "lorebook_persona_placeholder",
      "lorebook_select_placeholder",
      "lorebook_add_option",
      "lorebook_add_option_description",
      "lorebook_import_option",
      "lorebook_import_option_description",
      "lorebook_empty",
      "lorebook_add_modal_title",
      "lorebook_edit_modal_title",
      "lorebook_activation_modal_title",
      "lorebook_import_modal_title",
      "lorebook_import_file_label",
      "lorebook_import_file_description",
      "lorebook_import_replace_label",
      "lorebook_import_replace_description",
      "edit_button",
      "remove_button",
      "remove_title",
      "remove_confirm",
      "remove_confirm_description",
      "cancel",
      ...MEMORIES_RECEIPT_KEYS.flatMap((key) => [`${key}_heading`, `${key}_detail`]),
    ];

    for (const receiptKey of Object.values(DOCUMENT_RESULT_RECEIPT_KEYS)) {
      expect(MEMORIES_RECEIPT_KEYS as readonly string[]).toContain(receiptKey);
    }

    for (const receiptKey of Object.values(LOREBOOK_RESULT_RECEIPT_KEYS)) {
      expect(MEMORIES_RECEIPT_KEYS as readonly string[]).toContain(receiptKey);
    }

    for (const key of requiredKeys) {
      const fullKey = `commands.memories.${key}`;
      const resolved = localizer("en-US", fullKey, {
        memory: "sample",
        max: 100,
        added: 1,
        skipped: 0,
        available: 5,
        requested: 10,
        count: 1,
      });
      expect(resolved).not.toBe(fullKey);
      expect(resolved.length).toBeGreaterThan(0);
    }
  });
});

describe("memories teaching gate on edit and remove", () => {
  it("requests manual protection for single adds, batches, and every unprotected edit-form save", async () => {
    const row = makeMemory(7, { content: "stored", channel_disc_ids: [], manually_written: false });
    const add = spyOn(serverMemoryRepository, "add").mockResolvedValue(makeMemory(8, { manually_written: true }));
    const batch = spyOn(serverMemoryRepository, "addBatch").mockResolvedValue(true);
    const edit = spyOn(serverMemoryRepository, "edit").mockResolvedValue(true);
    const load = spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockResolvedValue([row]);
    const contents = spyOn(serverMemoryRepository, "loadServerMemoryContents").mockResolvedValue([]);
    const limit = spyOn(serverMemoryRepository, "checkServerMemoryLimit").mockResolvedValue({
      isValid: true,
      currentCount: 0,
      maxAllowed: 100,
    });
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {});
    const scope = {
      serverId: 1,
      personaId: 10,
      personaLineageId: 1770,
      taughtByUserId: 42,
      workspaceId: "guild-123",
      isBlacklisted: false,
      canManage: true,
      memteachingEnabled: true,
    };
    try {
      expect((await serverMemoriesOperations.add({ ...scope, content: "new fact", channelDiscIds: [] })).status).toBe(
        "success",
      );
      expect(add).toHaveBeenCalledWith(1, 10, 1770, 42, "new fact", "guild-123", [], { manuallyWritten: true });
      expect(
        (await serverMemoriesOperations.addBatch({ ...scope, contents: ["uploaded line"], channelDiscIds: [] })).status,
      ).toBe("success");
      expect(batch).toHaveBeenCalledWith(1, 10, 1770, 42, ["uploaded line"], [], { manuallyWritten: true });
      for (const input of [
        { content: "updated", channelDiscIds: [] },
        { content: "stored", channelDiscIds: ["111111111111111111"] },
        { content: "stored", channelDiscIds: [] },
      ]) {
        expect(await serverMemoriesOperations.edit({ ...scope, memoryId: 7, ...input })).toMatchObject({
          status: "success",
          row: { manually_written: true },
        });
        expect(edit).toHaveBeenLastCalledWith(7, input.content, input.channelDiscIds, { manuallyWritten: true });
      }
    } finally {
      for (const spy of [add, batch, edit, load, contents, limit, invalidate]) spy.mockRestore();
    }
  });
  it("refuses edit and remove for a non-manager when teaching is disabled", async () => {
    const editSpy = spyOn(serverMemoryRepository, "edit").mockImplementation(async () => true);
    const removeSpy = spyOn(serverMemoryRepository, "remove").mockImplementation(async () => true);
    const loadSpy = spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockImplementation(async () => [
      { server_memory_id: 7, content: "stored", tags: [] } as unknown as ServerMemoryRow,
    ]);

    try {
      const denied = {
        serverId: 1,
        personaLineageId: 1770,
        taughtByUserId: 42,
        memoryId: 7,
        workspaceId: "guild-123",
        isBlacklisted: false,
        canManage: false,
        memteachingEnabled: false,
      };

      const editResult = await serverMemoriesOperations.edit({
        ...denied,
        content: "new",
        channelDiscIds: [],
      });
      const removeResult = await serverMemoriesOperations.remove({ ...denied });

      expect(editResult.status).toBe("teaching-disabled");
      expect(removeResult.status).toBe("teaching-disabled");
      expect(editSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();

      // A manager is unaffected by the flag, which is what keeps the guard from being a blanket refusal.
      const allowed = { ...denied, canManage: true };
      expect((await serverMemoriesOperations.remove(allowed)).status).toBe("success");
      expect(removeSpy).toHaveBeenCalled();
    } finally {
      editSpy.mockRestore();
      removeSpy.mockRestore();
      loadSpy.mockRestore();
    }
  });

  it("refuses remove for a blacklisted non-manager even when teaching is enabled", async () => {
    const removeSpy = spyOn(serverMemoryRepository, "remove").mockImplementation(async () => true);
    const loadSpy = spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockImplementation(async () => [
      { server_memory_id: 7, content: "stored", tags: [] } as unknown as ServerMemoryRow,
    ]);

    try {
      const blacklisted = {
        serverId: 1,
        personaLineageId: 1770,
        taughtByUserId: 42,
        memoryId: 7,
        workspaceId: "guild-123",
        isBlacklisted: true,
        canManage: false,
        memteachingEnabled: true,
      };

      expect((await serverMemoriesOperations.remove(blacklisted)).status).toBe("blacklisted");
      expect(removeSpy).not.toHaveBeenCalled();

      expect((await serverMemoriesOperations.remove({ ...blacklisted, canManage: true })).status).toBe("success");
      expect(removeSpy).toHaveBeenCalled();
    } finally {
      removeSpy.mockRestore();
      loadSpy.mockRestore();
    }
  });
});

describe("saving an item with an unresolved legacy channel scope", () => {
  it("writes a memory whose content and channels are unchanged so the pending scope settles", async () => {
    const loadSpy = spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockResolvedValue([
      makeMemory(7, { content: "Same", tags: [], channel_scope_pending: true }),
    ]);
    const editSpy = spyOn(serverMemoryRepository, "edit").mockResolvedValue(true);
    const invalidateSpy = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {});
    try {
      const result = await serverMemoriesOperations.edit({
        serverId: 1,
        personaLineageId: 1770,
        taughtByUserId: 42,
        memoryId: 7,
        workspaceId: "guild-123",
        isBlacklisted: false,
        canManage: true,
        memteachingEnabled: true,
        content: "Same",
        channelDiscIds: [],
      });
      expect(result.status).toBe("success");
      expect(editSpy).toHaveBeenCalledWith(7, "Same", [], { manuallyWritten: true });
    } finally {
      loadSpy.mockRestore();
      editSpy.mockRestore();
      invalidateSpy.mockRestore();
    }
  });

  it("writes a document scope that matches the stored one so the pending scope settles", async () => {
    const metaSpy = spyOn(serverMemoryRepository, "loadDocumentMeta").mockResolvedValue({
      document_name: "Guide",
      channel_disc_ids: [],
      channel_scope_pending: true,
    });
    const chunksSpy = spyOn(serverMemoryRepository, "loadDocumentChunks").mockResolvedValue([
      { document_chunk_id: 8, chunk_index: 0, content: "Stored chunk", heading_path: null },
    ]);
    const scopeSpy = spyOn(serverMemoryRepository, "updateDocumentChannelScope").mockResolvedValue(true);
    const invalidateSpy = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {});
    try {
      const result = await serverDocumentsOperations.editChunk({
        serverId: 1,
        personaId: 10,
        documentId: 77,
        chunkIdx: 0,
        workspaceId: "guild-123",
        userId: 42,
        configuredEmbeddingModelId: null,
        canManage: true,
        content: "Stored chunk",
        channelDiscIds: [],
      });
      expect(result.status).toBe("success");
      expect(scopeSpy).toHaveBeenCalledWith(77, 1, [], 10);
    } finally {
      metaSpy.mockRestore();
      chunksSpy.mockRestore();
      scopeSpy.mockRestore();
      invalidateSpy.mockRestore();
    }
  });
});

describe("memories document operation ordering", () => {
  useEnvSandbox(["MAX_DOCUMENT_CHUNKS", "MAX_DOCUMENT_CHUNKS_PER_SERVER"]);
  it("updates document channel filters without regenerating an unchanged chunk embedding", async () => {
    const metaSpy = spyOn(serverMemoryRepository, "loadDocumentMeta").mockResolvedValue({
      document_name: "Guide",
      channel_disc_ids: ["111111111111111111"],
      channel_scope_pending: false,
    });
    const chunksSpy = spyOn(serverMemoryRepository, "loadDocumentChunks").mockResolvedValue([
      { document_chunk_id: 8, chunk_index: 0, content: "Stored chunk", heading_path: null },
    ]);
    const tagsSpy = spyOn(serverMemoryRepository, "updateDocumentChannelScope").mockResolvedValue(true);
    const embeddingSpy = spyOn(embeddingProvider, "generateEmbeddingsBatched");
    const invalidateSpy = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {});

    try {
      const result = await serverDocumentsOperations.editChunk({
        serverId: 1,
        personaId: 10,
        documentId: 77,
        chunkIdx: 0,
        workspaceId: "guild-123",
        userId: 42,
        configuredEmbeddingModelId: null,
        canManage: true,
        content: "Stored chunk",
        channelDiscIds: ["222222222222222222"],
      });

      expect(result.status).toBe("success");
      expect(tagsSpy).toHaveBeenCalledWith(77, 1, ["222222222222222222"], 10);
      expect(embeddingSpy).not.toHaveBeenCalled();
      expect(invalidateSpy).toHaveBeenCalledTimes(1);
    } finally {
      metaSpy.mockRestore();
      chunksSpy.mockRestore();
      tagsSpy.mockRestore();
      embeddingSpy.mockRestore();
      invalidateSpy.mockRestore();
    }
  });

  function stubDocumentWriteDependencies() {
    // Keyed rather than positional: a case names the four spies it asserts on instead of an index,
    // and restore walks every stub this helper installed.
    const spies = {
      rag: spyOn(ragAvailability, "isRagAvailable").mockReturnValue(true),
      memoryGuard: spyOn(rateLimiter.memoryGuard, "checkMemory").mockReturnValue({
        status: "safe",
        rssUsedMB: 1,
        memoryLimitMB: 2,
        percentUsed: 0,
        shouldProcessMedia: true,
      }),
      quota: spyOn(rateLimiter, "reserveDocumentQuota").mockReturnValue({ allowed: true }),
      credential: spyOn(credentialResolver, "resolveCapabilityCredentials").mockResolvedValue({
        provider: "google",
        apiKey: "test-key",
        keyVersion: 1,
        savedConfig: SAVED_PROVIDER_CONFIG,
        source: "server",
      }),
      modelId: spyOn(credentialResolver, "getResolvedCapabilityModelId").mockReturnValue(5),
      model: spyOn(llmModelRepo, "loadEmbeddingModelById").mockResolvedValue({
        embedding_model_id: 5,
        provider: "google",
        codename: "embedding-model",
        model_family: "embedding-family",
        is_scoped_registration: false,
        is_default: false,
        is_deprecated: false,
      }),
      task: spyOn(embeddingProvider, "providerSupportsEmbeddingTaskType").mockResolvedValue(false),
      embedding: spyOn(embeddingProvider, "generateEmbeddingsBatched").mockResolvedValue([[0.1, 0.2]]),
      download: spyOn(safeDownloadModule, "safeDownload").mockResolvedValue({
        success: true,
        buffer: Buffer.from("Document content"),
      }),
      extract: spyOn(textExtractor, "extractTextFromBuffer").mockResolvedValue("Document content"),
      normalize: spyOn(ragRepository, "normalizeText").mockImplementation((content) => content),
      chunk: spyOn(ragRepository, "chunkText").mockReturnValue([{ content: "Document content", headingPath: null }]),
      insert: spyOn(ragRepository, "insertWithChunks").mockResolvedValue(91),
      duplicate: spyOn(serverMemoryRepository, "documentExistsByName").mockResolvedValue(false),
      documentCount: spyOn(serverMemoryRepository, "countDocumentsScoped").mockResolvedValue(0),
      chunkCount: spyOn(serverMemoryRepository, "countChunksScoped").mockResolvedValue(0),
      loadDocuments: spyOn(serverMemoryRepository, "loadDocuments").mockResolvedValue([
        {
          document_id: 91,
          document_name: "Guide",
          first_chunk: "Document content",
          channel_disc_ids: [],
          channel_scope_pending: false,
        },
      ]),
      loadMeta: spyOn(serverMemoryRepository, "loadDocumentMeta").mockResolvedValue({
        document_name: "Guide",
        channel_disc_ids: [],
        channel_scope_pending: false,
      }),
      loadChunks: spyOn(serverMemoryRepository, "loadDocumentChunks").mockResolvedValue([
        {
          document_chunk_id: 8,
          chunk_index: 0,
          content: "Document content",
          heading_path: { sections: [{ depth: 4, title: "Lamp" }] },
        },
      ]),
      updateChunk: spyOn(serverMemoryRepository, "updateChunk").mockResolvedValue(true),
      deleteChunk: spyOn(serverMemoryRepository, "deleteChunk").mockResolvedValue(true),
      removeDocument: spyOn(serverMemoryRepository, "removeDocument").mockResolvedValue("Guide"),
      rebuild: spyOn(documentService, "rebuildDocumentTextContent").mockResolvedValue(undefined),
      invalidate: spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {}),
    };

    return {
      spies,
      updateChunkSpy: spies.updateChunk,
      deleteChunkSpy: spies.deleteChunk,
      rebuildSpy: spies.rebuild,
      invalidateSpy: spies.invalidate,
      restore: () => {
        for (const spy of Object.values(spies)) spy.mockRestore();
      },
    };
  }

  it.each([24, 25, 40])("offers the right document scope for %i personas", async (count) => {
    const picker = createModalPicker();
    const stubs = stubDocumentWriteDependencies();
    const personas = Array.from({ length: count }, (_, index) =>
      createPersona({
        persona_id: index + 1,
        is_alter: index > 0,
        persona_nickname: `Persona ${count - index}`,
        config: { embedding_model_id: 5 },
      }),
    );
    const extras = [
      spyOn(interactionLocale, "resolveUserLocale").mockResolvedValue("en-US"),
      spyOn(personaRepository, "loadAllForServer").mockResolvedValue(personas),
      spyOn(personaRepository, "loadState").mockResolvedValue(personas[0]),
      spyOn(embedUi, "replyInfoEmbed").mockResolvedValue(undefined),
    ];
    const message = {
      id: "summary-picker",
      embeds: [{ description: "Summary content" }],
      components: [{ components: [{ customId: "compact:v1:save:en-US" }] }],
      edit: async () => {},
    };
    const button = Object.assign(picker.interaction, {
      message: { ...message, fetch: async () => message },
    }) as unknown as ButtonInteraction;
    try {
      const save = handleSummarySaveClick(button, { locale: "en-US", refresh: false, editDeadline: 0 });
      await picker.tick();
      if (count >= 25) {
        expect(picker.forms).toHaveLength(0);
        expect(picker.buttons()[0].label).toBe(localizedCopy("en-US", "commands.compact.save_as_doc_persona_all"));
        await picker.press(count === 25 ? "range_0" : "range_2");
      }
      const field = picker.forms[0].components.find((row) => row.component?.custom_id === "compact_doc_persona");
      const options = field?.component?.options ?? [];
      expect(options.length).toBeLessThanOrEqual(25);
      if (count === 24) {
        expect(picker.current()).toBeUndefined();
        expect(options[0]).toMatchObject({ value: "all", default: true });
        expect(options.slice(1).map((o) => o.label)).toEqual(personas.map((p) => p.persona_nickname));
      } else if (count === 25) {
        expect(field).toBeUndefined();
      } else {
        expect(field?.description).toBe(localizedCopy("en-US", "commands.compact.save_as_doc_persona_question"));
        expect(field?.component?.required).toBe(true);
        expect(options.some((o) => o.default)).toBe(false);
        expect(options.at(-1)?.label).toBe("Persona 40");
      }
      picker.submit(0, count === 40 ? options.at(-1)?.value : options[0]?.value, { compact_doc_name: "Guide" });
      await save;
      expect(stubs.spies.insert).toHaveBeenCalledWith(expect.objectContaining({ personaId: count === 40 ? 1 : null }));
      expect(picker.buttons()).toHaveLength(0);
    } finally {
      picker.restore();
      for (const spy of extras) spy.mockRestore();
      stubs.restore();
    }
  });

  it("allows compact document saves in DMs and for guild managers, and denies other guild members", async () => {
    for (const { guildId, isManager } of [
      { guildId: null, isManager: false },
      { guildId: "guild-123", isManager: false },
      { guildId: "guild-123", isManager: true },
    ]) {
      const stubs = stubDocumentWriteDependencies();
      const state = createPersona({
        server_id: 1,
        persona_id: 10,
        config: { server_memteaching_enabled: !isManager, embedding_model_id: 5 },
      });
      const button = createRouteInteraction({ guildId, isManager });
      const submit = createRouteInteraction({ kind: "modal", guildId, isManager });
      const message = {
        id: `summary-permissions-${guildId ?? "dm"}-${isManager}`,
        embeds: [{ description: "Summary content" }],
        components: [{ components: [{ customId: "compact:v1:save:en-US" }] }],
        edit: async () => {},
      };
      const interaction = {
        ...button,
        memberPermissions: guildId ? button.memberPermissions : null,
        message: { ...message, fetch: async () => message },
      } as unknown as ButtonInteraction;
      const reply = spyOn(embedUi, "replyInfoEmbed").mockResolvedValue(undefined);
      const loadState = spyOn(personaRepository, "loadState").mockResolvedValue(state);
      const extras = [
        reply,
        loadState,
        spyOn(interactionLocale, "resolveUserLocale").mockResolvedValue("en-US"),
        spyOn(personaRepository, "loadAllForServer").mockResolvedValue([state]),
        spyOn(modalUi, "promptWithPaginatedModal").mockResolvedValue({
          outcome: "submit",
          interaction: submit as unknown as ModalSubmission,
          values: { compact_doc_name: "Guide" },
        }),
      ];
      try {
        await handleSummarySaveClick(interaction, { locale: "en-US", refresh: false, editDeadline: 0 });
        expect(loadState).toHaveBeenCalledWith(guildId ?? button.user.id);
        if (!guildId || isManager) {
          expect(stubs.spies.insert).toHaveBeenCalledWith(expect.objectContaining({ serverId: state.server_id }));
          expect(reply).toHaveBeenCalledWith(
            expect.anything(),
            "en-US",
            expect.objectContaining({
              descriptionKey: "commands.compact.add_to_docs_success_description",
            }),
          );
        } else {
          expect(stubs.spies.embedding).not.toHaveBeenCalled();
          expect(stubs.spies.insert).not.toHaveBeenCalled();
          expect(reply).toHaveBeenCalledWith(
            expect.anything(),
            "en-US",
            expect.objectContaining({
              descriptionKey: "commands.compact.add_to_docs_no_permission_description",
            }),
          );
        }
      } finally {
        for (const spy of extras) spy.mockRestore();
        stubs.restore();
      }
    }
  });

  it("rejects document and scope chunk caps before embedding or writes on all new-document paths", async () => {
    for (const cap of ["document", "scope"]) {
      process.env.MAX_DOCUMENT_CHUNKS = cap === "document" ? "1" : "150";
      process.env.MAX_DOCUMENT_CHUNKS_PER_SERVER = "1000";
      const stubs = stubDocumentWriteDependencies();
      stubs.spies.chunk.mockRestore();
      if (cap === "scope") stubs.spies.chunkCount.mockResolvedValue(1000);
      const source = "# One\n\nfirst\n\n# Two\n\nsecond";
      stubs.spies.extract.mockResolvedValue(source);
      const memory = spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockResolvedValue([makeMemory(7)]);
      const state = createPersona({
        server_id: 1,
        persona_id: 10,
        config: { server_memteaching_enabled: true, embedding_model_id: 5 },
      });
      const button = createRouteInteraction();
      const submit = createRouteInteraction({ kind: "modal" });
      const message = {
        id: "summary-cap",
        embeds: [{ description: source }],
        components: [{ components: [{ customId: "compact:v1:save:en-US" }] }],
        edit: async () => {},
      };
      const interaction = {
        ...button,
        message: { ...message, fetch: async () => message },
      } as unknown as ButtonInteraction;
      const extras = [
        spyOn(interactionLocale, "resolveUserLocale").mockResolvedValue("en-US"),
        spyOn(personaRepository, "loadAllForServer").mockResolvedValue([state]),
        spyOn(personaRepository, "loadState").mockResolvedValue(state),
        spyOn(modalUi, "promptWithPaginatedModal").mockResolvedValue({
          outcome: "submit",
          interaction: submit as unknown as ModalSubmission,
          values: { compact_doc_name: "Guide" },
        }),
        spyOn(embedUi, "replyInfoEmbed").mockResolvedValue(undefined),
      ];
      try {
        const common = {
          serverId: 1,
          personaId: 10,
          userId: 42,
          userDiscId: "user-42",
          workspaceId: "guild-123",
          configuredEmbeddingModelId: 5,
          isBlacklisted: false,
          canManage: true,
          memteachingEnabled: true,
          documentName: "Guide",
          channelDiscIds: [],
        };
        const expected = cap === "document" ? "too-many-chunks" : "chunk-limit";
        expect(
          (
            await serverDocumentsOperations.add({
              ...common,
              attachment: {
                id: "attachment-1",
                filename: "guide.md",
                size: source.length,
                url: "https://cdn.example.invalid/guide.md",
                proxy_url: "https://proxy.example.invalid/guide.md",
                content_type: "text/markdown",
              },
            })
          ).status,
        ).toBe(expected);
        expect(
          (
            await serverDocumentsOperations.vectorize({
              ...common,
              personaLineageId: 1770,
              memoryId: 7,
              content: source,
            })
          ).status,
        ).toBe(expected);
        await handleSummarySaveClick(interaction, { locale: "en-US", refresh: false, editDeadline: 0 });
        expect(extras.at(-1)).toHaveBeenCalledWith(
          expect.anything(),
          "en-US",
          expect.objectContaining({ descriptionKey: "commands.compact.add_to_docs_error_description" }),
        );
        expect(stubs.spies.chunkCount).toHaveBeenCalledWith(1, null);
        expect(stubs.spies.embedding).not.toHaveBeenCalled();
        expect(stubs.spies.insert).not.toHaveBeenCalled();
        expect(stubs.spies.quota).not.toHaveBeenCalled();
      } finally {
        memory.mockRestore();
        for (const spy of extras) spy.mockRestore();
        stubs.restore();
      }
    }
  });

  it("invalidates authoritative state after a successful document add", async () => {
    const stubs = stubDocumentWriteDependencies();

    try {
      expect(
        (
          await serverDocumentsOperations.add({
            serverId: 1,
            personaId: 10,
            userId: 42,
            userDiscId: "user-42",
            workspaceId: "guild-123",
            configuredEmbeddingModelId: 5,
            isBlacklisted: false,
            canManage: true,
            memteachingEnabled: true,
            documentName: "Guide",
            attachment: {
              id: "attachment-1",
              filename: "guide.txt",
              size: 16,
              url: "https://cdn.example.invalid/guide.txt",
              proxy_url: "https://proxy.example.invalid/guide.txt",
              content_type: "text/plain",
            },
            channelDiscIds: [],
          })
        ).status,
      ).toBe("success");
      expect(stubs.invalidateSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    } finally {
      stubs.restore();
    }
  });

  it("regenerates the embedding and invalidates twice for an edited chunk", async () => {
    const stubs = stubDocumentWriteDependencies();

    try {
      expect(
        (
          await serverDocumentsOperations.editChunk({
            serverId: 1,
            personaId: 10,
            documentId: 91,
            chunkIdx: 0,
            workspaceId: "guild-123",
            userId: 42,
            configuredEmbeddingModelId: 5,
            canManage: true,
            content: "Updated content",
            channelDiscIds: [],
          })
        ).status,
      ).toBe("success");
      expect(stubs.spies.embedding.mock.calls[0][0].inputs).toEqual([
        formatDocumentEmbeddingInput("Updated content", { sections: [{ depth: 4, title: "Lamp" }] }),
      ]);
      expect(stubs.updateChunkSpy).toHaveBeenCalled();
      expect(stubs.rebuildSpy).toHaveBeenCalledWith(91);
      expect(stubs.invalidateSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      stubs.restore();
    }
  });

  it("invalidates authoritative state after a successful document removal", async () => {
    const stubs = stubDocumentWriteDependencies();

    try {
      expect(
        (
          await serverDocumentsOperations.remove({
            serverId: 1,
            personaId: 10,
            documentId: 91,
            workspaceId: "guild-123",
            canManage: true,
            memteachingEnabled: true,
            historyOnly: false,
            isBlacklisted: false,
          })
        ).status,
      ).toBe("success");
      expect(stubs.invalidateSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    } finally {
      stubs.restore();
    }
  });

  it("regenerates the document and invalidates twice for a removed chunk", async () => {
    const stubs = stubDocumentWriteDependencies();

    try {
      expect(
        (
          await serverDocumentsOperations.removeChunk({
            serverId: 1,
            personaId: 10,
            documentId: 91,
            chunkIdx: 0,
            workspaceId: "guild-123",
            canManage: true,
          })
        ).status,
      ).toBe("success");
      expect(stubs.deleteChunkSpy).toHaveBeenCalled();
      expect(stubs.invalidateSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      stubs.restore();
    }
  });

  it("inserts and invalidates before removing a vectorized memory, and never removes after embedding failure", async () => {
    const order: string[] = [];
    const ragSpy = spyOn(ragAvailability, "isRagAvailable").mockReturnValue(true);
    const memoryGuardSpy = spyOn(rateLimiter.memoryGuard, "checkMemory").mockReturnValue({
      status: "safe",
      rssUsedMB: 1,
      memoryLimitMB: 2,
      percentUsed: 0,
      shouldProcessMedia: true,
    });
    const quotaSpy = spyOn(rateLimiter, "reserveDocumentQuota").mockReturnValue({ allowed: true });
    const credentialSpy = spyOn(credentialResolver, "resolveCapabilityCredentials").mockResolvedValue({
      provider: "openrouter",
      apiKey: "test-key",
      keyVersion: 1,
      savedConfig: { ...SAVED_PROVIDER_CONFIG, provider: "openrouter" },
      source: "server",
    });
    const modelIdSpy = spyOn(credentialResolver, "getResolvedCapabilityModelId").mockReturnValue(5);
    const modelSpy = spyOn(llmModelRepo, "loadEmbeddingModelById").mockResolvedValue({
      embedding_model_id: 5,
      provider: "openrouter",
      codename: "embedding-model",
      model_family: "embedding-family",
      is_scoped_registration: false,
      is_default: false,
      is_deprecated: false,
    });
    const taskSpy = spyOn(embeddingProvider, "providerSupportsEmbeddingTaskType").mockResolvedValue(false);
    const embeddingSpy = spyOn(embeddingProvider, "generateEmbeddingsBatched").mockResolvedValue([[0.1, 0.2]]);
    const normalizeSpy = spyOn(ragRepository, "normalizeText").mockImplementation((content) => content);
    const chunkSpy = spyOn(ragRepository, "chunkText").mockReturnValue([
      { content: "Vectorized content", headingPath: null },
    ]);
    const insertSpy = spyOn(ragRepository, "insertWithChunks").mockImplementation(async () => {
      order.push("insert");
      return 91;
    });
    const loadSpy = spyOn(serverMemoryRepository, "loadServerMemoriesScoped").mockResolvedValue([
      makeMemory(7, { persona_id: 10, persona_lineage_id: 1770, user_id: 42 }),
    ]);
    const duplicateSpy = spyOn(serverMemoryRepository, "documentExistsByName").mockResolvedValue(false);
    const documentCountSpy = spyOn(serverMemoryRepository, "countDocumentsScoped").mockResolvedValue(0);
    const chunkCountSpy = spyOn(serverMemoryRepository, "countChunksScoped").mockResolvedValue(0);
    const removeSpy = spyOn(serverMemoryRepository, "remove").mockImplementation(async () => {
      order.push("remove");
      return true;
    });
    const invalidateSpy = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      order.push("invalidate");
    });

    const input = {
      serverId: 1,
      personaId: 10,
      personaLineageId: 1770,
      memoryId: 7,
      userId: 42,
      userDiscId: "user-42",
      workspaceId: "guild-123",
      configuredEmbeddingModelId: 5,
      isBlacklisted: false,
      canManage: true,
      memteachingEnabled: true,
      content: "Vectorized content",
      documentName: "Vectorized Guide",
      channelDiscIds: [],
    };

    try {
      expect((await serverDocumentsOperations.vectorize(input)).status).toBe("success");
      expect(order).toEqual(["insert", "invalidate", "remove", "invalidate"]);

      order.length = 0;
      removeSpy.mockResolvedValueOnce(false);
      const partial = await serverDocumentsOperations.vectorize(input);
      expect(partial.status).toBe("partial-failure");
      // The document survives and the state cache is invalidated once for it; the second
      // invalidate belongs to the removal that did not happen.
      expect(order).toEqual(["insert", "invalidate"]);

      order.length = 0;
      embeddingSpy.mockRejectedValueOnce(
        new Error("HTTP 403", { cause: new OpenRouterLimitError("openrouter_key_limit", 403, null) }),
      );
      expect(await serverDocumentsOperations.vectorize(input)).toEqual({ status: "embedding-limited" });
      expect(order).toEqual([]);

      embeddingSpy.mockRejectedValueOnce(new Error("embedding failed"));
      await expect(serverDocumentsOperations.vectorize(input)).rejects.toThrow("embedding failed");
      expect(order).toEqual([]);
    } finally {
      ragSpy.mockRestore();
      memoryGuardSpy.mockRestore();
      quotaSpy.mockRestore();
      credentialSpy.mockRestore();
      modelIdSpy.mockRestore();
      modelSpy.mockRestore();
      taskSpy.mockRestore();
      embeddingSpy.mockRestore();
      normalizeSpy.mockRestore();
      chunkSpy.mockRestore();
      insertSpy.mockRestore();
      loadSpy.mockRestore();
      duplicateSpy.mockRestore();
      documentCountSpy.mockRestore();
      chunkCountSpy.mockRestore();
      removeSpy.mockRestore();
      invalidateSpy.mockRestore();
    }
  });
});

describe("memories document re-embedding", () => {
  it("enforces guards, resolves server credentials without userId, and reports non-denied failures in serverDocumentsOperations.reembed", async () => {
    const ragSpy = spyOn(ragAvailability, "isRagAvailable").mockReturnValue(true);
    const memorySpy = spyOn(rateLimiter.memoryGuard, "checkMemory").mockReturnValue({
      status: "safe",
      rssUsedMB: 1,
      memoryLimitMB: 2,
      percentUsed: 0,
      shouldProcessMedia: true,
    });
    const context = {};
    const credentialSpy = spyOn(credentialResolver, "resolveCapabilityCredentials").mockResolvedValue({
      provider: "google",
      apiKey: "secret-api-key",
      keyVersion: 1,
      savedConfig: SAVED_PROVIDER_CONFIG,
      source: "server",
      usageContext: context,
    });
    const modelIdSpy = spyOn(credentialResolver, "getResolvedCapabilityModelId").mockReturnValue(5);
    const modelSpy = spyOn(llmModelRepo, "loadEmbeddingModelById").mockResolvedValue({
      embedding_model_id: 5,
      provider: "google",
      codename: "embedding-model",
      model_family: "gemini",
      is_scoped_registration: false,
      is_default: false,
      is_deprecated: false,
    });
    const mismatchedSpy = spyOn(serverMemoryRepository, "countMismatchedEmbeddingDocuments").mockResolvedValue(2);
    const reembedSpy = spyOn(ragRepository, "reembedServerDocuments").mockImplementation(async () => {
      expect(currentProviderUsageContext()).toBe(context);
    });
    const reportSpy = spyOn(providerErrorMetrics, "reportProviderFailure").mockResolvedValue(undefined as never);

    const input = {
      serverId: 1,
      workspaceId: "guild-123",
      configuredEmbeddingModelId: 5,
      canManage: true,
    };

    try {
      expect(await serverDocumentsOperations.reembed({ ...input, canManage: false })).toEqual({ status: "forbidden" });

      ragSpy.mockReturnValueOnce(false);
      expect(await serverDocumentsOperations.reembed(input)).toEqual({ status: "rag-disabled" });

      memorySpy.mockReturnValueOnce({
        status: "critical",
        rssUsedMB: 1,
        memoryLimitMB: 2,
        percentUsed: 99,
        shouldProcessMedia: false,
      });
      expect(await serverDocumentsOperations.reembed(input)).toEqual({ status: "memory-critical" });

      expect(await serverDocumentsOperations.reembed(input)).toEqual({ status: "success", documentCount: 2 });
      expect(credentialSpy).toHaveBeenCalledWith(1, "embedding", { userId: null });
      expect(mismatchedSpy).toHaveBeenCalledWith(1, "gemini");
      expect(reembedSpy).toHaveBeenCalledTimes(1);

      mismatchedSpy.mockResolvedValueOnce(0);
      expect(await serverDocumentsOperations.reembed(input)).toEqual({ status: "nothing-to-reembed" });
      expect(reembedSpy).toHaveBeenCalledTimes(1);

      credentialSpy.mockRejectedValueOnce(
        new credentialResolver.CredentialUnavailableError("google", "embedding", "missing_model_id"),
      );
      expect(await serverDocumentsOperations.reembed(input)).toEqual({ status: "model-missing" });

      credentialSpy.mockRejectedValueOnce(
        new credentialResolver.CredentialUnavailableError("google", "embedding", "no_saved_config"),
      );
      expect(await serverDocumentsOperations.reembed(input)).toEqual({ status: "credentials-missing" });

      const denied = new ProviderRequestDeniedError(context, (locale) => ({
        titleKey: "general.errors.api_key_error_title",
        description: localizedCopy(locale, "general.errors.api_key_error_description"),
      }));
      reembedSpy.mockRejectedValueOnce(new Error("wrapped", { cause: denied }));
      expect(await serverDocumentsOperations.reembed(input)).toEqual({ status: "provider-denied", denied });
      expect(reportSpy).not.toHaveBeenCalled();

      reembedSpy.mockRejectedValueOnce(
        new Error("Document re-embedding incomplete", { cause: new Error("upstream failed for secret-api-key") }),
      );
      expect(await serverDocumentsOperations.reembed(input)).toEqual({ status: "reembed-failed" });
      expect(reportSpy).toHaveBeenCalledTimes(1);
      const reportArg = reportSpy.mock.calls[0]?.[0];
      expect(reportArg?.errorType).toBe("DocumentReembedFailed");
      expect(reportArg?.detail).not.toContain("secret-api-key");
      expect(reportArg?.redactValues).toEqual(["secret-api-key"]);
    } finally {
      ragSpy.mockRestore();
      memorySpy.mockRestore();
      credentialSpy.mockRestore();
      modelIdSpy.mockRestore();
      modelSpy.mockRestore();
      mismatchedSpy.mockRestore();
      reembedSpy.mockRestore();
      reportSpy.mockRestore();
    }
  });
});
