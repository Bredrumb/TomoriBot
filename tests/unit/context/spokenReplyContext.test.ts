import { voicePersonalMemoryRows } from "@/utils/cache/voiceContextRows";
import { personalMemoryRepository } from "@/utils/db/repositories/PersonalMemoryRepository";
import { PrivacyLevel, type PersonalMemoryRow } from "@/types/db/schema";
import { describe, expect, it, mock, spyOn } from "bun:test";
import type { Client } from "discord.js";
import * as realPersonaSprites from "@/utils/text/context/personaSprites";
import * as realRag from "@/utils/text/context/rag";
import * as realServerAssets from "@/utils/text/context/serverAssets";
import * as presetCache from "@/utils/cache/stPresetCache";
import { conditioningMemoryRepository } from "@/utils/db/repositories/ConditioningMemoryRepository";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import { createScopedModuleMocker } from "../../helpers/mockSurface";
import {
  appendDialogueHistoryContext,
  DOCUMENT_HINT_TEMPLATE,
  sliceToRecentSpeakerTurns,
} from "@/utils/text/context/dialogueHistory";
import { createMemoryRecall } from "@/utils/text/context/memoryRecall";
import type { QueryRetrieval } from "@/utils/text/context/queryRetrieval";
import type { PreparedParticipantContext } from "@/utils/text/participants/preparation";
import type { BuildContextParams, SimplifiedMessageForContext, SpokenOutput } from "@/utils/text/context/types";
import { createLlmRow, createPersona, createUserRow, createSpokenTurn } from "../../helpers/fixtures";

const SERVER_ID = 1;
const SERVER_DISC_ID = "111111111111111111";
const CHANNEL_ID = "444444444444444444";
const SPEAKER_ID = "400000000000000001";
const BOT_ID = "400000000000000002";

const scopedMock = createScopedModuleMocker(mock, {
  "@/utils/text/context/rag": realRag,
  "@/utils/text/context/personaSprites": realPersonaSprites,
  "@/utils/text/context/serverAssets": realServerAssets,
});

const spriteItem: StructuredContextItem = {
  role: "system",
  parts: [{ type: "text", text: "Available sprites: happy, sad." }],
  metadataTag: ContextItemTag.KNOWLEDGE_PERSONA_SPRITES,
};

const emojiItem: StructuredContextItem = {
  role: "system",
  parts: [{ type: "text", text: ":harbor: a ferry dock" }],
  metadataTag: ContextItemTag.KNOWLEDGE_SERVER_EMOJIS,
};

const stickerItem: StructuredContextItem = {
  role: "system",
  parts: [{ type: "text", text: "gull_wave" }],
  metadataTag: ContextItemTag.KNOWLEDGE_SERVER_STICKERS,
};

scopedMock.module("@/utils/text/context/rag", () => ({
  ...realRag,
  buildServerDocumentContextItem: async () => null,
}));

scopedMock.module("@/utils/text/context/personaSprites", () => ({
  ...realPersonaSprites,
  buildPersonaSpriteContextItem: async () => spriteItem,
}));

scopedMock.module("@/utils/text/context/serverAssets", () => ({
  ...realServerAssets,
  buildServerEmojiContextItem: async () => emojiItem,
  buildServerStickerContext: async () => ({ item: stickerItem, customExpressions: [] }),
}));

const { buildContextNative } = await import("@/utils/text/context/nativeBuilder");
const { buildContext } = await import("@/utils/text/context/builder");

const fakeClient = {
  guilds: { cache: new Map() },
  users: { cache: new Map([[SPEAKER_ID, { username: "mirri_username" }]]) },
} as unknown as Client;

const preparedParticipantContext = {
  discoveryPlan: {
    seeds: [],
    evidence: [],
    rejections: [],
    aliasReferenceDiagnostics: {
      evaluatedAliasCount: 0,
      acceptedAliasCount: 0,
      unmatchedAliasCount: 0,
      ambiguousAliasCount: 0,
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

function message(id: string, authorId: string, authorType: "user" | "persona", content: string) {
  return {
    id,
    authorId,
    authorName: authorType === "user" ? "Alice" : "Mirri",
    authorType,
    personaName: authorType === "persona" ? "Mirri" : undefined,
    content,
    imageAttachments: [],
    videoAttachments: [],
  } satisfies SimplifiedMessageForContext;
}

function conversation(): SimplifiedMessageForContext[] {
  return [
    message("101", SPEAKER_ID, "user", "The ferry leaves at dawn."),
    message("102", BOT_ID, "persona", "Then we pack before dark."),
    message("103", SPEAKER_ID, "user", "Bring the lantern too."),
    message("104", BOT_ID, "persona", "It is already in the bag."),
    message("105", BOT_ID, "persona", "Anything else?"),
  ];
}

function tags(items: StructuredContextItem[]): ContextItemTag[] {
  return items.map((item) => item.metadataTag).filter((tag): tag is ContextItemTag => tag !== undefined);
}

function historyText(items: StructuredContextItem[]): string {
  return items
    .filter((item) => item.metadataTag === ContextItemTag.DIALOGUE_HISTORY)
    .flatMap((item) => item.parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

function contextParams(spokenOutput?: SpokenOutput): BuildContextParams {
  const persona = createPersona({
    server_id: SERVER_ID,
    persona_nickname: "Mirri",
    llm: createLlmRow({ has_tools: false }),
    sample_dialogues_in: ["Alice: Hello there."],
    sample_dialogues_out: ["Mirri: Hello, Alice."],
    config: { personal_memories_enabled: false, short_term_memory_enabled: false },
  });
  return {
    guildId: SERVER_DISC_ID,
    serverName: "Test Server",
    serverDescription: null,
    simplifiedMessageHistory: spokenOutput === "warmup" ? [] : conversation(),
    preparedParticipantContext: spokenOutput ? null : preparedParticipantContext,
    channelDesc: null,
    channelName: "voice-lounge",
    channelId: CHANNEL_ID,
    client: fakeClient,
    triggererName: "Alice",
    triggererFormattedName: "Alice",
    triggererAddressTerm: "",
    tomoriNickname: "Mirri",
    tomoriAttributes: [],
    tomoriConfig: persona.config,
    personaPrompt: "You answer out loud.",
    spokenOutput,
    snapshot: { tomoriState: persona },
  };
}

describe("spoken reply history window", () => {
  it("keeps the closing speaker turns and drops the older ones", () => {
    const window = sliceToRecentSpeakerTurns(conversation(), 2);
    expect(window.map((entry) => entry.id)).toEqual(["103", "104", "105"]);
  });

  it("keeps the whole history when it already fits the window", () => {
    const history = conversation();
    expect(sliceToRecentSpeakerTurns(history, 4)).toBe(history);
  });

  it("keeps a single speaker's run when the window is one turn", () => {
    const window = sliceToRecentSpeakerTurns(conversation(), 1);
    expect(window.map((entry) => entry.id)).toEqual(["104", "105"]);
  });
});

describe("spoken reply context", () => {
  it("skips the stand-in speaker's memories on an unprompted turn even when they spoke recently", async () => {
    using memories = spyOn(personalMemoryRepository, "loadForUserLineage").mockResolvedValue([]);
    const params = contextParams("reply");
    params.tomoriConfig.personal_memories_enabled = true;
    params.snapshot = {
      ...params.snapshot,
      triggererUserRow: createUserRow({ user_disc_id: SPEAKER_ID }),
      triggererPrivacyLevel: PrivacyLevel.MINIMAL,
      isTriggererBlacklisted: false,
    };
    params.toolStreamContext = { disableYouTubeProcessing: true, spokenTurn: createSpokenTurn({ unprompted: true }) };
    const result = await buildContextNative(params);
    expect(historyText(result.contextItems)).toContain("Bring the lantern too.");
    expect(memories).not.toHaveBeenCalled();
  });

  it("coalesces concurrent reads, caches empty results and retries failed speaker memory reads", async () => {
    const pending = Promise.withResolvers<PersonalMemoryRow[]>();
    const load = mock(async (): Promise<PersonalMemoryRow[]> => []);
    load.mockImplementationOnce(() => pending.promise);
    const read = () => voicePersonalMemoryRows.read(17, 100, load);
    try {
      const first = read();
      const second = read();
      expect(load).toHaveBeenCalledTimes(1);
      pending.reject(new Error("database disconnected"));
      expect((await Promise.allSettled([first, second])).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
      expect(await read()).toEqual([]);
      expect(await read()).toEqual([]);
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      voicePersonalMemoryRows.invalidate(17);
    }
  });

  it("leaves sample dialogues, the sprite roster, and server asset rosters out of a spoken reply", async () => {
    using groups = spyOn(conditioningMemoryRepository, "loadGroupsForPersona").mockResolvedValue([]);
    const spoken = tags((await buildContextNative(contextParams("reply"))).contextItems);
    expect(spoken).not.toContain(ContextItemTag.DIALOGUE_SAMPLE);
    expect(spoken).not.toContain(ContextItemTag.KNOWLEDGE_PERSONA_SPRITES);
    expect(spoken).not.toContain(ContextItemTag.KNOWLEDGE_SERVER_EMOJIS);
    expect(spoken).not.toContain(ContextItemTag.KNOWLEDGE_SERVER_STICKERS);

    const greeting = tags((await buildContextNative(contextParams("warmup"))).contextItems);
    expect(greeting).toContain(ContextItemTag.DIALOGUE_SAMPLE);
    expect(groups).not.toHaveBeenCalled();

    const read = tags((await buildContextNative(contextParams())).contextItems);
    expect(groups.mock.calls.map((call) => call[2]).sort()).toEqual(["punish", "reward"]);
    expect(read).toContain(ContextItemTag.DIALOGUE_SAMPLE);
    expect(read).toContain(ContextItemTag.KNOWLEDGE_PERSONA_SPRITES);
    expect(read).toContain(ContextItemTag.KNOWLEDGE_SERVER_EMOJIS);
    expect(read).toContain(ContextItemTag.KNOWLEDGE_SERVER_STICKERS);
  });

  it("keeps the persona prompt that a spoken reply still answers through", async () => {
    const { contextItems: items } = await buildContextNative(contextParams("reply"));
    const personaPrompt = items.find((item) => item.metadataTag === ContextItemTag.SYSTEM_PERSONA_PROMPT)?.parts;
    expect(personaPrompt).toContainEqual({ type: "text", text: "You answer out loud." });
  });

  it("expands the preset sample dialogue macro only during voice warm-up", async () => {
    using preset = spyOn(presetCache, "getCachedActivePreset");
    preset.mockResolvedValue({
      preset: { preset_id: 1, server_id: SERVER_ID, preset_name: "Speech", raw_json: {}, is_active: true },
      nodes: [
        {
          preset_id: 1,
          identifier: "style",
          name: "Style",
          role: "system",
          content: "Style: {{mesExamples}}",
          is_marker: false,
          is_enabled: true,
          is_comment: false,
          node_order: 0,
          injection_position: 0,
          injection_depth: 0,
          injection_order: 100,
        },
      ],
    });
    for (const phase of ["warmup", "reply"] as const) {
      const { contextItems } = await buildContext(contextParams(phase));
      const style = contextItems
        .flatMap((item) => item.parts)
        .find((part) => part.type === "text" && part.text.startsWith("Style:"));
      expect(style?.type).toBe("text");
      if (style?.type === "text") {
        expect(style.text.includes("Alice: Hello there.")).toBe(phase === "warmup");
        expect(style.text.includes("Mirri: Hello, Alice.")).toBe(phase === "warmup");
      }
    }
  });
});

describe("memory recall for a spoken reply", () => {
  it("reports itself disabled without consulting retrieval", async () => {
    let prepared = false;
    const retrieval = {
      prepared: Promise.resolve().then(() => {
        prepared = true;
        return { skip: "disabled" as const, embedding: undefined, documentSkip: undefined };
      }),
      timings: {},
    } as unknown as QueryRetrieval;
    let demand = false;
    const recall = createMemoryRecall(retrieval, (needed) => (demand = demand || needed), { disabled: true });
    expect(await recall.include({ kind: "server", id: 1, line: "Mirri likes harbors.", decayDays: 90 })).toBe(true);
    const { result, item } = await recall.finish();
    expect((await result.outcome).outcome).toBe("disabled");
    expect(item).toBeNull();
    expect(demand).toBe(false);
    expect(prepared).toBe(true);
  });
});

describe("depth-anchored notes in a short window", () => {
  it("places a deep persona note inside a single-message window instead of dropping it", async () => {
    const persona = createPersona({
      server_id: SERVER_ID,
      persona_nickname: "Mirri",
      context_note: "Speak in short sentences.",
      context_note_depth: 4,
    });
    const contextItems: StructuredContextItem[] = [];
    await appendDialogueHistoryContext({
      contextItems,
      client: fakeClient,
      guildId: SERVER_DISC_ID,
      simplifiedMessageHistory: [message("201", SPEAKER_ID, "user", "Are you there?")],
      botName: "Mirri",
      tomoriConfig: persona.config,
      tomoriState: persona,
      documentHintTemplate: DOCUMENT_HINT_TEMPLATE,
      includeTimestamps: false,
      isUserImpersonation: false,
      triggererFormattedName: "Alice",
      uncensorInputOptions: { unicodeSpacesEnabled: false, sanitizeEnabled: false },
      convertMentions: async (text: string) => text,
    });

    const notes = contextItems.filter((item) => item.metadataTag === ContextItemTag.CONTEXT_NOTE_INJECTION);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.parts).toContainEqual({ type: "text", text: "[System: Speak in short sentences.]" });
    expect(historyText(contextItems)).toContain("Are you there?");
  });
});
