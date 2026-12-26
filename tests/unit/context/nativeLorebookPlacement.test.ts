import { applyPromptLayoutInserts } from "@/utils/text/context/promptLayout";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import type { Client } from "discord.js";
import * as realPersonaSprites from "@/utils/text/context/personaSprites";
import * as realRag from "@/utils/text/context/rag";
import { lorebookRepository } from "@/modules/lorebooks/db/repositories";
import { lorebookEntryRowSchema, type LorebookEntryInput, type LorebookEntryRow } from "@/modules/lorebooks/db/types";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import type { PreparedParticipantContext } from "@/utils/text/participants/preparation";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { createScopedModuleMocker } from "../../helpers/mockSurface";
import { presetRepository } from "@/utils/db/repositories/PresetRepository";
import { invalidateStPresetCache } from "@/utils/cache/stPresetCache";
import { buildContext } from "@/utils/text/context/builder";
import { createPersona, createLlmRow } from "../../helpers/fixtures";

const SERVER_ID = 1;
const LINEAGE_ID = 100;
const SERVER_DISC_ID = "111111111111111111";
const CHANNEL_ID = "444444444444444444";
const USER_ID = "400000000000000001";

const scopedMock = createScopedModuleMocker(mock, {
  "@/utils/text/context/rag": realRag,
  "@/utils/text/context/personaSprites": realPersonaSprites,
});

const documentItem: StructuredContextItem = {
  role: "user",
  parts: [{ type: "text", text: "## Retrieved documents\nOld records." }],
  metadataTag: ContextItemTag.KNOWLEDGE_SERVER_DOCUMENTS,
};

scopedMock.module("@/utils/text/context/rag", () => ({
  ...realRag,
  buildServerDocumentContextItem: async () => documentItem,
}));

scopedMock.module("@/utils/text/context/personaSprites", () => ({
  ...realPersonaSprites,
  buildPersonaSpriteContextItem: async () => null,
}));

const { buildContextNative } = await import("@/utils/text/context/nativeBuilder");

let nextEntryId = 1;
let loadSpy: { mockRestore(): void; mockResolvedValue(rows: LorebookEntryRow[]): void } | undefined;

beforeEach(() => {
  nextEntryId = 1;
  loadSpy = spyOn(lorebookRepository, "loadEnabledForScope").mockResolvedValue([]);
});

afterEach(() => {
  loadSpy?.mockRestore();
});

function input(overrides: Partial<LorebookEntryInput> = {}): LorebookEntryInput {
  return {
    title: "Entry",
    content: "Entry content.",
    keys: ["entry"],
    secondary_keys: [],
    selective_logic: 0,
    scan_depth: 5,
    trigger_chance: 100,
    insertion_order: 100,
    placement: 0,
    constant: false,
    enabled: true,
    channel_disc_ids: [],
    ...overrides,
  };
}

function toRow(entry: LorebookEntryInput, overrides: Partial<LorebookEntryRow> = {}): LorebookEntryRow {
  return lorebookEntryRowSchema.parse({
    ...entry,
    entry_id: nextEntryId++,
    server_id: SERVER_ID,
    persona_lineage_id: LINEAGE_ID,
    ...overrides,
  });
}

const fakeClient = {
  guilds: { cache: new Map() },
  users: { cache: new Map([[USER_ID, { username: "mirri_username" }]]) },
} as unknown as Client;

const preparedParticipantContext = {
  discoveryPlan: {
    seeds: [],
    evidence: [],
    rejections: [],
    aliasReferenceDiagnostics: {
      evaluatedAliasCount: 0,
      acceptedAliasCount: 0,
      ambiguousAliasCount: 0,
      unmatchedAliasCount: 0,
    },
  },
  matrixUsers: new Map(),
  syntheticUsers: new Map(),
  messageProxyUsers: new Map(),
  publicPersonaProfiles: [],
  referencedUserRows: new Map(),
  referencedUserIds: new Set(),
  diagnostics: {},
} as unknown as PreparedParticipantContext;

const messageHistory: SimplifiedMessageForContext[] = [
  {
    id: "222222222222222222",
    authorId: "333333333333333333",
    authorName: "Alice",
    authorType: "user",
    content: "We light the lantern.",
    imageAttachments: [],
    videoAttachments: [],
  },
];

describe("native lorebook placement", () => {
  it("keeps constant lore in system content and activated lore before documents in the tail slot", async () => {
    loadSpy?.mockResolvedValue([
      toRow(
        input({
          title: "Lantern",
          content: "The lantern never goes out.",
          keys: ["lantern"],
          insertion_order: 10,
        }),
      ),
      toRow(
        input({
          title: "Curfew",
          content: `{@${USER_ID}} enforces the town curfew.`,
          constant: true,
          keys: [],
          placement: 1,
          insertion_order: 20,
        }),
      ),
    ]);
    const persona = createPersona({
      server_id: SERVER_ID,
      persona_lineage_id: LINEAGE_ID,
      persona_prompt: `Greet {@${USER_ID}} at the gate.`,
      reward_conditioning_enabled: false,
      punish_conditioning_enabled: false,
      config: { channel_memory_enabled: true, personal_memories_enabled: false },
    });

    const result = await buildContextNative({
      guildId: SERVER_DISC_ID,
      serverName: "Test Server",
      serverDescription: null,
      simplifiedMessageHistory: messageHistory,
      preparedParticipantContext,
      channelDesc: null,
      channelName: "general",
      channelId: CHANNEL_ID,
      client: fakeClient,
      triggererName: "Alice",
      triggererFormattedName: "Alice",
      triggererAddressTerm: "",
      tomoriNickname: "Mirri",
      tomoriAttributes: [],
      tomoriConfig: persona.config,
      personaPrompt: persona.persona_prompt,
      personaLineageId: LINEAGE_ID,
      snapshot: { tomoriState: persona },
    });

    expect(loadSpy).toHaveBeenCalledWith(SERVER_ID, LINEAGE_ID, false);
    applyPromptLayoutInserts(result.contextItems, []);
    const tags = result.contextItems.map((item) => item.metadataTag);
    const documentsIndex = tags.indexOf(ContextItemTag.KNOWLEDGE_SERVER_DOCUMENTS);
    const beforeIndex = tags.indexOf(ContextItemTag.KNOWLEDGE_LOREBOOK_BEFORE);
    const afterIndex = tags.indexOf(ContextItemTag.KNOWLEDGE_LOREBOOK_AFTER);
    const historyIndex = tags.indexOf(ContextItemTag.DIALOGUE_HISTORY);

    expect(documentsIndex).toBeGreaterThanOrEqual(0);
    expect(beforeIndex).toBeLessThan(documentsIndex);
    expect(afterIndex).toBeLessThan(beforeIndex);
    expect(historyIndex).toBeGreaterThan(documentsIndex);
    expect(result.contextItems[beforeIndex].role).toBe("user");
    expect(result.contextItems[afterIndex].role).toBe("system");
    expect(documentsIndex).toBeGreaterThan(tags.indexOf(ContextItemTag.SYSTEM_PERSONA_PROMPT));
    expect(
      result.contextItems.find((item) => item.metadataTag === ContextItemTag.SYSTEM_PERSONA_PROMPT)?.parts,
    ).toContainEqual({ type: "text", text: "Greet mirri_username at the gate." });
    expect(result.contextItems[afterIndex].memoryEntries?.[0]?.text).toBe("mirri_username enforces the town curfew.");
  });
});

describe("preset runtime context mapping", () => {
  it("uses configured model state, the last user input, and the server clock without evaluating lore", async () => {
    const presetSpy = spyOn(presetRepository, "loadActivePreset").mockResolvedValue({
      preset_id: 1,
      server_id: SERVER_ID,
      preset_name: "Runtime macros",
      raw_json: {},
      is_active: true,
    });
    const nodeSpy = spyOn(presetRepository, "loadAllNodes").mockResolvedValue(
      [0, 1].map((order) => ({
        preset_id: 1,
        identifier: `runtime_${order}`,
        name: "Runtime",
        role: "system",
        content:
          "{{model}}|{{provider}}|{{input}}|{{char_version}}|{{scenario}}|{{time}}|{{isodate}}|{{if time:05:15-05:16}}{{isotime}}{{/if}}",
        is_marker: false,
        is_enabled: true,
        is_comment: false,
        node_order: order,
        injection_position: 0,
        injection_depth: 0,
        injection_order: 100,
      })),
    );
    const clockSpy = spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 9, 28, 23, 30));
    invalidateStPresetCache(SERVER_ID);
    const lore = "{{time}} {{input}} {{#if description}}literal{{/if}} {{if time:05:15-05:16}}dawn{{/if}}";
    loadSpy?.mockResolvedValue([toRow(input({ constant: true, keys: [], content: lore }))]);
    const persona = createPersona({
      server_id: SERVER_ID,
      persona_lineage_id: LINEAGE_ID,
      llm: createLlmRow({ llm_codename: "configured-model", llm_provider: "custom" }),
      attribute_list: ["{{if time:05:15-05:16}}{char} lights the lantern.{{/if}}"],
      reward_conditioning_enabled: false,
      punish_conditioning_enabled: false,
      config: { timezone_offset: 5.75, time_awareness_enabled: true, channel_memory_enabled: true },
    });
    try {
      const result = await buildContext({
        guildId: SERVER_DISC_ID,
        serverName: "Test Server",
        serverDescription: null,
        simplifiedMessageHistory: [
          ...messageHistory,
          { ...messageHistory[0], authorType: "persona", content: "Later persona turn." },
        ],
        preparedParticipantContext,
        channelDesc: null,
        channelName: "general",
        channelId: CHANNEL_ID,
        client: fakeClient,
        triggererName: "Juno",
        triggererFormattedName: "Juno",
        triggererAddressTerm: "",
        tomoriNickname: "Mirri",
        tomoriAttributes: persona.attribute_list,
        tomoriConfig: persona.config,
        personaLineageId: LINEAGE_ID,
        snapshot: { tomoriState: persona },
      });
      const texts = result.contextItems.flatMap((item) =>
        item.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
      );
      const runtime = texts.filter((text) => text.startsWith("configured-model|"));
      expect(runtime).toEqual(
        Array(2).fill("configured-model|custom|We light the lantern.|||5:15 AM|2026-10-29|05:15"),
      );
      expect(texts).toContain("Mirri lights the lantern.");
      expect(texts.some((text) => text.includes(lore))).toBe(true);
    } finally {
      presetSpy.mockRestore();
      nodeSpy.mockRestore();
      clockSpy.mockRestore();
      invalidateStPresetCache(SERVER_ID);
    }
  });
});
