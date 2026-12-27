import { describe, expect, it } from "bun:test";
import type { Client } from "discord.js";
import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import type { AssembledServerConfig } from "@/types/db/schema";
import type { StructuredContextItem } from "@/types/misc/context";
import { appendDialogueHistoryContext, DOCUMENT_HINT_TEMPLATE } from "@/utils/text/context/dialogueHistory";
import { buildDateSpacer, buildReunionNote, SPACER_TEMPLATE } from "@/utils/text/context/timeAwareness";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { getCalendarDayWithOffset } from "@/utils/text/timezoneHelper";

const NOW = Date.parse("2026-07-15T12:00:00Z");
const EXPANDED_TEMPLATE = SPACER_TEMPLATE.replace("{{if tool:reveal_message_metadata}}", "")
  .replace("{{/if}}", "")
  .replace("{message_metadata_tool}", "`reveal_message_metadata`");

function makeMessage(id: string, createdAt?: number): SimplifiedMessageForContext {
  return {
    id,
    authorId: `user-${id}`,
    authorName: "Alice",
    authorType: "user",
    content: id,
    createdAt,
    imageAttachments: [],
    videoAttachments: [],
  };
}

function makeConfig(timezoneOffset = 0): AssembledServerConfig {
  return {
    message_fetch_limit: 80,
    context_note: null,
    context_note_depth: 0,
    ...humanizerSettingsFromDegree(0),
    personal_memories_enabled: true,
    uncensor_unicode_space_enabled: false,
    uncensor_sanitize_enabled: false,
    timezone_offset: timezoneOffset,
    time_awareness_enabled: true,
  } as AssembledServerConfig;
}

function itemText(item: { parts: Array<{ type: string; text?: string }> }): string {
  return item.parts.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");
}

describe("time awareness calendar helpers", () => {
  it("computes calendar-day differences across month and year boundaries", () => {
    const dec31 = getCalendarDayWithOffset(Date.parse("2025-12-31T23:30:00Z"), 0);
    const jan1 = getCalendarDayWithOffset(Date.parse("2026-01-01T00:30:00Z"), 0);
    expect(jan1 - dec31).toBe(1);
  });

  it("applies negative offsets before choosing the calendar day", () => {
    const beforeMidnight = getCalendarDayWithOffset(Date.parse("2026-01-01T00:30:00Z"), -1);
    const afterMidnight = getCalendarDayWithOffset(Date.parse("2026-01-01T02:00:00Z"), -1);
    expect(afterMidnight - beforeMidnight).toBe(1);
  });
});

describe("buildReunionNote", () => {
  const args = {
    displayName: "Juno",
    nowMs: NOW,
    reunionDays: 3,
    seenToday: false,
    lastPreviousDayAt: new Date("2026-07-12T12:00:00Z"),
  };

  it("distinguishes a first meeting with a member from a first meeting with the account", () => {
    const first = { ...args, lastPreviousDayAt: null };
    const direct = buildReunionNote(first);
    const shared = buildReunionNote({ ...first, isSharedAccount: true });
    for (const note of [direct, shared]) {
      expect(note).toContain(first.displayName);
      expect(note).toMatch(/first/i);
    }
    expect(direct).not.toMatch(/account/i);
    expect(shared).toMatch(/account/i);
  });

  it("suppresses recent or already acknowledged reunions", () => {
    expect(buildReunionNote({ ...args, lastPreviousDayAt: new Date("2026-07-14T12:00:00Z") })).toBeNull();
    expect(buildReunionNote({ ...args, seenToday: true })).toBeNull();
  });

  it("attributes a gap to the returning speaker without claiming the shared account was absent", () => {
    const direct = buildReunionNote(args);
    const shared = buildReunionNote({ ...args, isSharedAccount: true });
    for (const note of [direct, shared]) {
      expect(note).toContain(args.displayName);
      expect(note).toContain("July 12, 2026");
      expect(note).toContain("3 days ago");
    }
    expect(shared).not.toMatch(/account|server/i);
    expect(shared).not.toBe(direct);
  });

  it("uses personal, then server, then UTC timezone fallback", () => {
    const nearMidnight = {
      ...args,
      lastPreviousDayAt: new Date("2026-07-12T23:30:00Z"),
      nowMs: Date.parse("2026-07-15T00:30:00Z"),
    };

    expect(buildReunionNote({ ...nearMidnight, personalOffset: 2, serverOffset: 0 })).toBeNull();
    expect(buildReunionNote({ ...nearMidnight, personalOffset: null, serverOffset: 2 })).toBeNull();
    expect(buildReunionNote({ ...nearMidnight, personalOffset: null, serverOffset: null })).toContain("July 12, 2026");
  });
});

describe("buildDateSpacer", () => {
  it("returns null within one server calendar day", () => {
    expect(
      buildDateSpacer(
        Date.parse("2026-07-12T10:00:00Z"),
        Date.parse("2026-07-12T23:00:00Z"),
        0,
        EXPANDED_TEMPLATE,
        NOW,
      ),
    ).toBeNull();
  });

  it("emits an absolute date and preserves the already-expanded tool macro", () => {
    const spacer = buildDateSpacer(
      Date.parse("2026-07-12T23:30:00Z"),
      Date.parse("2026-07-13T00:30:00Z"),
      0,
      EXPANDED_TEMPLATE,
      NOW,
    );
    expect(spacer).toContain("July 12, 2026");
    expect(spacer).toContain("3 days ago");
    expect(spacer).toContain("`reveal_message_metadata`");
    expect(spacer).not.toContain("{message_metadata_tool}");
  });

  it("detects a boundary caused only by the server offset", () => {
    const previous = Date.parse("2026-07-12T14:30:00Z");
    const next = Date.parse("2026-07-12T15:30:00Z");
    expect(buildDateSpacer(previous, next, 0, EXPANDED_TEMPLATE, NOW)).toBeNull();
    expect(buildDateSpacer(previous, next, 9, EXPANDED_TEMPLATE, NOW)).toContain("July 12, 2026");
  });
});

describe("appendDialogueHistoryContext — time-awareness injections", () => {
  it("injects the producer-supplied reunion note above the newest messages", async () => {
    const reunionNote = "Juno returned from the observatory.";
    const contextItems: StructuredContextItem[] = [];
    await appendDialogueHistoryContext({
      contextItems,
      client: {} as Client,
      guildId: "guild-1",
      simplifiedMessageHistory: [
        makeMessage("one"),
        makeMessage("two"),
        makeMessage("three"),
        makeMessage("four"),
        makeMessage("five"),
      ],
      botName: "Tomori",
      tomoriConfig: makeConfig(),
      tomoriState: null,
      reunionNote,
      documentHintTemplate: DOCUMENT_HINT_TEMPLATE,
      includeTimestamps: false,
      isUserImpersonation: false,
      triggererFormattedName: "Alice",
      uncensorInputOptions: { unicodeSpacesEnabled: false, sanitizeEnabled: false },
      convertMentions: async (text) => text,
    });

    // TIME_AWARENESS_NOTE_DEPTH (3) targets the 3rd-from-last message, so the note
    // lands above it rather than directly against the triggering prompt.
    const noteIndex = contextItems.findIndex((item) => itemText(item).includes(reunionNote));
    expect(noteIndex).toBeGreaterThanOrEqual(0);
    const depthTargetIndex = contextItems.findIndex((item) => item.messageId === "three");
    expect(noteIndex).toBe(depthTargetIndex - 1);

    const noteText = itemText(contextItems[noteIndex]);
    expect(noteText).toBe(`[System: ${reunionNote}]`);
    expect(contextItems.filter((item) => itemText(item).includes(reunionNote))).toHaveLength(1);
  });

  it("emits exactly one spacer per boundary across a multi-day history", async () => {
    const contextItems: StructuredContextItem[] = [];
    await appendDialogueHistoryContext({
      contextItems,
      client: {} as Client,
      guildId: "guild-1",
      simplifiedMessageHistory: [
        makeMessage("one", Date.parse("2026-07-11T10:00:00Z")),
        makeMessage("two", Date.parse("2026-07-11T20:00:00Z")),
        makeMessage("three", Date.parse("2026-07-12T10:00:00Z")),
        makeMessage("four", Date.parse("2026-07-13T10:00:00Z")),
      ],
      botName: "Tomori",
      tomoriConfig: makeConfig(),
      tomoriState: null,
      dateSpacerTemplate: EXPANDED_TEMPLATE,
      documentHintTemplate: DOCUMENT_HINT_TEMPLATE,
      includeTimestamps: false,
      isUserImpersonation: false,
      triggererFormattedName: "Alice",
      uncensorInputOptions: { unicodeSpacesEnabled: false, sanitizeEnabled: false },
      convertMentions: async (text) => text,
    });

    const spacers = contextItems.filter((item) => item.messageId?.startsWith("date_spacer_"));
    expect(spacers).toHaveLength(2);
    expect(itemText(spacers[0])).toContain("July 11, 2026");
    expect(itemText(spacers[1])).toContain("July 12, 2026");
  });
});
