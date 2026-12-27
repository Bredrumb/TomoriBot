import { describe, expect, it } from "bun:test";
import type { CachedPresetData } from "@/utils/cache/stPresetCache";
import type { ToolContext } from "@/types/tool/interfaces";
import type { StreamContext } from "@/types/stream/interfaces";
import { ContextItemTag } from "@/types/misc/context";
import { relocateAssistantMediaContextItems } from "@/providers/utils/strictChatCompat";
import { cache as tomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";
import { collectKnownSpeakerNames, resolveCopiedRenderModifierTarget } from "@/utils/discord/renderModifierResolver";
import { buildMentionLookup } from "@/utils/discord/stream/textConfig";
import { resolveUserTarget } from "@/utils/discord/targetResolver";
import { cleanToolReplyText } from "@/utils/discord/toolReplyText";
import { reassembleWithPreset } from "@/utils/text/presetContextBuilder";
import { replaceMentionHandles } from "@/utils/text/processors/mentionProcessor";
import { createParticipantRequestScope } from "@/utils/text/participants/preparation";
import {
  buildPreparedParticipantContext,
  createParticipantContextFixture,
  normalizeParticipantContextItem,
  PARTICIPANT_FIXTURE_IDS,
} from "./fixtures/participantContextFixture";

const EXPECTED_PARTICIPANT_METADATA = {
  role: "user",
  metadataTag: ContextItemTag.KNOWLEDGE_USERS_IN_CONVERSATION,
  conversationUsers: [
    {
      targetId: PARTICIPANT_FIXTURE_IDS.human,
      displayLabel: "Alice Saved",
      aliases: ["Alice Saved", "Alice Guild", "Alice Display Global", "alice_username"],
      mentionable: true,
    },
    {
      targetId: PARTICIPANT_FIXTURE_IDS.referencedHuman,
      displayLabel: "Bob Saved",
      aliases: ["Bob Saved", "Bob Guild", "Bob Display Global", "bob_username"],
      mentionable: true,
    },
    {
      targetId: PARTICIPANT_FIXTURE_IDS.matrix,
      displayLabel: "Mika Matrix",
      aliases: ["Mika Matrix"],
      mentionable: false,
    },
  ],
  personaMentionMap: [
    ["ren", "ren"],
    ["ren senpai", "Ren Senpai"],
    ["tomori", "tomori"],
  ],
};

function markerNode(identifier: string, nodeOrder: number): CachedPresetData["nodes"][number] {
  return {
    preset_id: 1,
    identifier,
    name: identifier,
    role: "system",
    content: "",
    is_marker: true,
    is_enabled: true,
    is_comment: false,
    node_order: nodeOrder,
    injection_position: 0,
    injection_depth: 0,
    injection_order: 100,
  };
}

describe("participant context", () => {
  it("renders ordered public profiles, participant aliases and scoped tasks", async () => {
    const fixture = createParticipantContextFixture();
    try {
      const item = await buildPreparedParticipantContext(fixture);

      expect(normalizeParticipantContextItem(item)).toMatchObject(EXPECTED_PARTICIPANT_METADATA);
      const text = item.parts.find((part) => part.type === "text")?.text ?? "";
      const profiles = text.split("\n\n");
      const first = profiles.findIndex((profile) => profile.startsWith("Alice Saved"));
      expect(first).toBeGreaterThanOrEqual(0);
      const [alice, bot, ren, webhook, bob, matrix] = profiles.slice(first);
      expect(alice).toMatch(/^Alice Saved .*@\{Alice Guild\}/);
      expect(alice).toContain("auburn hair, green eyes");
      expect(alice).toContain("Archivist");
      expect(alice).toContain("Alice likes archival maps.");
      expect(alice).toContain("Bring the atlas");
      expect(bot).toMatch(/^Tomori .*\n.*black hair, blue eyes/);
      expect(ren).toMatch(/^Ren\n.*silver hair, violet eyes/);
      expect(ren).toContain("Ren keeps a public notebook.");
      expect(webhook).toBe("Webhook Guest");
      expect(bob).toMatch(/^Bob Saved .*@\{Bob Guild\}/);
      expect(bob).toContain("Archivist");
      expect(matrix).toBe("Mika Matrix");
      expect(text).not.toContain("Ren has a private secret.");
      expect(text).not.toContain("Blocked User");
      expect(text).toContain("Review the field notes");
      expect(text).toContain(`<#${PARTICIPANT_FIXTURE_IDS.channel}>`);
      expect(fixture.memberCache.hits).toBeGreaterThan(0);
    } finally {
      fixture.restoreRepositories();
    }
  });

  it("preserves participant metadata through SillyTavern preset reassembly", async () => {
    const fixture = createParticipantContextFixture();
    try {
      const item = await buildPreparedParticipantContext(fixture);
      const presetData: CachedPresetData = {
        preset: {
          preset_id: 1,
          server_id: 1,
          preset_name: "Participant Baseline",
          raw_json: {},
          is_active: true,
        },
        nodes: [markerNode("main", 0), markerNode("chatHistory", 1)],
      };

      const original = normalizeParticipantContextItem(item);
      const result = await reassembleWithPreset(
        { contextItems: [item], tailDirectives: [], lowerPriorityTailDirectives: [] },
        presetData,
        {
          triggererName: "Alice",
          tomoriNickname: "Tomori",
          tomoriAttributes: [],
          personaPrompt: null,
          sampleDialoguesIn: [],
          sampleDialoguesOut: [],
          lastUserMessage: "Please ask Bob and Ren about maps.",
          model: "configured-model",
          provider: "google",
          utcOffsetHours: 8,
          nowMs: Date.UTC(2026, 0, 1),
        },
        {
          client: fixture.client,
          guildId: PARTICIPANT_FIXTURE_IDS.guild,
          triggererName: "Alice",
          triggererFormattedName: "Alice",
          triggererAddressTerm: "",
          botName: "Tomori",
          personalMemoriesEnabled: true,
        },
      );

      expect(result.contextItems.map((contextItem) => contextItem.metadataTag)).toEqual([
        ContextItemTag.KNOWLEDGE_USERS_IN_CONVERSATION,
      ]);
      expect(normalizeParticipantContextItem(result.contextItems[0] ?? null)).toEqual(original);
      expect(result.contextItems[0]?.participantTargetIndex).toEqual(item.participantTargetIndex);
    } finally {
      fixture.restoreRepositories();
    }
  });

  it("rehydrates memories and reminders for each active persona after shared discovery", async () => {
    const fixture = createParticipantContextFixture();
    const requestScope = createParticipantRequestScope();
    const alterPersona = fixture.personas.find(
      (persona) => persona.persona_id === PARTICIPANT_FIXTURE_IDS.historicalPersona,
    );
    if (!alterPersona) throw new Error("Alter persona fixture is missing");

    try {
      const mainItem = await buildPreparedParticipantContext(fixture, { requestScope });
      const alterItem = await buildPreparedParticipantContext(fixture, {
        activePersona: alterPersona,
        requestScope,
      });
      const mainText = mainItem.parts.find((part) => part.type === "text")?.text ?? "";
      const alterText = alterItem.parts.find((part) => part.type === "text")?.text ?? "";

      expect(fixture.counters.candidateQueries).toBe(1);
      expect(fixture.hydrationObservations.memoryLineages).toEqual([70, 70, 80, 80]);
      expect(fixture.hydrationObservations.reminderScopes.slice(0, 3)).toEqual(
        expect.arrayContaining([
          {
            discordId: PARTICIPANT_FIXTURE_IDS.human,
            personaId: PARTICIPANT_FIXTURE_IDS.activePersona,
            includeUnassignedForMainPersona: true,
          },
          {
            discordId: PARTICIPANT_FIXTURE_IDS.referencedHuman,
            personaId: PARTICIPANT_FIXTURE_IDS.activePersona,
            includeUnassignedForMainPersona: true,
          },
          {
            discordId: PARTICIPANT_FIXTURE_IDS.bot,
            personaId: PARTICIPANT_FIXTURE_IDS.activePersona,
            includeUnassignedForMainPersona: undefined,
          },
        ]),
      );
      expect(fixture.hydrationObservations.reminderScopes.slice(3)).toEqual(
        expect.arrayContaining([
          {
            discordId: PARTICIPANT_FIXTURE_IDS.human,
            personaId: PARTICIPANT_FIXTURE_IDS.historicalPersona,
            includeUnassignedForMainPersona: false,
          },
          {
            discordId: PARTICIPANT_FIXTURE_IDS.referencedHuman,
            personaId: PARTICIPANT_FIXTURE_IDS.historicalPersona,
            includeUnassignedForMainPersona: false,
          },
          {
            discordId: PARTICIPANT_FIXTURE_IDS.bot,
            personaId: PARTICIPANT_FIXTURE_IDS.historicalPersona,
            includeUnassignedForMainPersona: undefined,
          },
        ]),
      );
      expect(mainText).toContain("Alice likes archival maps.");
      expect(mainText).not.toContain("Alice remembers the alter's star chart.");
      expect(alterText).not.toContain("Alice likes archival maps.");
      expect(alterText).toContain("Alice remembers the alter's star chart.");
    } finally {
      fixture.restoreRepositories();
    }
  });

  it("retains participant metadata through strict-chat context normalization", async () => {
    const fixture = createParticipantContextFixture();
    try {
      const item = await buildPreparedParticipantContext(fixture);
      const original = normalizeParticipantContextItem(item);
      const normalized = relocateAssistantMediaContextItems([
        item,
        {
          role: "model",
          parts: [
            { type: "text", text: "Tomori: Here is the map." },
            { type: "image", uri: "https://example.test/map.png", mimeType: "image/png" },
          ],
          sender: { id: "Tomori", name: "Tomori", type: "persona" },
          metadataTag: ContextItemTag.DIALOGUE_HISTORY,
          conversationUsers: item.conversationUsers,
          participantTargetIndex: item.participantTargetIndex,
          personaMentionMap: item.personaMentionMap,
        },
      ]);

      expect(normalizeParticipantContextItem(normalized[0] ?? null)).toEqual(original);
      expect(normalized[0]?.participantTargetIndex).toEqual(item.participantTargetIndex);
      expect(normalized[2]).toMatchObject({
        conversationUsers: item.conversationUsers,
        participantTargetIndex: item.participantTargetIndex,
        personaMentionMap: item.personaMentionMap,
      });
      expect(normalized.map((contextItem) => contextItem.role)).toEqual(["user", "model", "user"]);
    } finally {
      fixture.restoreRepositories();
    }
  });

  it("drives stream, tool-target, and tool-reply resolution from the same participant metadata", async () => {
    const fixture = createParticipantContextFixture();
    try {
      const item = await buildPreparedParticipantContext(fixture);
      expect(item.participantTargetIndex?.targets.length).toBeGreaterThan(0);
      const indexedItem = {
        ...item,
        conversationUsers: [],
        personaMentionMap: undefined,
      };
      const lookup = buildMentionLookup([indexedItem]);
      const streamText = replaceMentionHandles(
        "Ask @{Alice Guild} and @{Ren}.",
        lookup.mentionMap,
        lookup.mentionIdSet,
        lookup.personaMentionMap,
      );
      expect(streamText).toBe(`Ask <@${PARTICIPANT_FIXTURE_IDS.human}> and @ren.`);

      const guild = fixture.client.guilds.cache.get(PARTICIPANT_FIXTURE_IDS.guild);
      if (!guild) throw new Error("Participant fixture guild is missing");
      const toolContext = {
        channel: { guild },
        client: fixture.client,
        tomoriState: fixture.activePersona,
        locale: "en-US",
        provider: "fixture",
        personaUsername: "Tomori",
        contextItems: [indexedItem],
      } as unknown as ToolContext;

      await expect(resolveUserTarget("Alice Guild", toolContext)).resolves.toMatchObject({
        status: "resolved",
        targetId: PARTICIPANT_FIXTURE_IDS.human,
        source: "conversation",
      });
      await expect(cleanToolReplyText("Ask @{Alice Guild} and @{Ren}.", toolContext)).resolves.toBe(
        `Ask <@${PARTICIPANT_FIXTURE_IDS.human}> and @ren.`,
      );

      tomoriStateCache.set(PARTICIPANT_FIXTURE_IDS.guild, {
        personas: fixture.personas,
        mainPersona: fixture.activePersona,
        cachedAt: Date.now(),
      });
      await expect(
        collectKnownSpeakerNames({
          ...toolContext,
          contextItems: [indexedItem],
          currentTurnModelParts: [],
        } as unknown as StreamContext),
      ).resolves.toEqual(expect.arrayContaining(["Alice Saved", "Alice Guild", "Ren"]));
      const copiedTarget = await resolveCopiedRenderModifierTarget(
        "Alice Guild",
        {
          ...toolContext,
          contextItems: [indexedItem],
          currentTurnModelParts: [],
        } as unknown as StreamContext,
        "Tomori",
      );
      expect(copiedTarget).toMatchObject({
        displayName: "Alice Saved",
        identity: { username: "Alice Saved (Tomori)" },
        contextLabel: "Tomori (Alice Saved)",
      });
    } finally {
      tomoriStateCache.delete(PARTICIPANT_FIXTURE_IDS.guild);
      fixture.restoreRepositories();
    }
  });
});
