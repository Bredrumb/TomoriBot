import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { MessageFlags, type ChatInputCommandInteraction, type Client } from "discord.js";
import { DEFAULT_HUMANIZER_SETTINGS } from "@/constants/humanizer";
import { CooldownType } from "@/types/db/schema";
import { PERSONA_NICKNAME_MAX_LENGTH } from "@/types/personaNaming";
import * as channelLlmCacheStore from "@/utils/cache/channelLlmCacheStore";
import * as tomoriStateCacheStore from "@/utils/cache/tomoriStateCacheStore";
import { llmOverrideRepo } from "@/utils/db/repositories";
import type { ServerOverride, ServerOverrides } from "@/utils/db/repositories/ServerOverrideRepository";
import { createOverridesInteractionRoute, executeOverridesCommand } from "@/utils/discord/interactions/overridesRoutes";
import { parseInteractionRoute, type GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { setTextModelOverride } from "@/utils/discord/interactions/textModelOverrideOperations";
import {
  OVERRIDE_PAGES,
  overrideId,
  parseOverrideRoute,
  selectOverrideGroups,
  type OverridePage,
} from "@/utils/discord/overridesPanelCatalog";
import type { RawModalPayload } from "@/utils/discord/ui/configModals";
import { buildOverridesPanelPayload, removalReceipt } from "@/utils/discord/ui/overridesPanel";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy, localizedProse, RUNTIME_LOCALES } from "../../helpers/localeCases";
import { collectTextDisplays, expectSafePanelPayload } from "../../helpers/panelLimits";
import { assertWithinDiscordLimits } from "../../helpers/rawModalLimits";
import { createRouteInteraction, type RouteInteractionOptions } from "../../helpers/routeInteraction";

beforeAll(async () => initializeLocalizer());

const locale = "en-US";
const channel = { scope: "channel", id: "111111111111111111" } as const;
const otherChannel = { scope: "channel", id: "222222222222222222" } as const;
const persona = { scope: "persona", id: 31, name: "Kiri", main: true } as const;
const model = { llm_id: 44, llm_provider: "openrouter", llm_codename: "iris" };

function inventory(): ServerOverrides {
  return {
    serverId: 7,
    guildId: "333333333333333333",
    mainName: persona.name,
    model,
    style: DEFAULT_HUMANIZER_SETTINGS,
    cooldown: { cooldown_type: CooldownType.OFF, cooldown_length: 5 },
    entries: [
      { kind: "model", target: channel, model },
      { kind: "model", target: persona, model },
      { kind: "prompt", target: otherChannel, mode: "replace", text: "Use short replies." },
      { kind: "note", target: channel, depth: 0, text: "Channel note" },
      { kind: "note", target: persona, depth: 2, text: "Persona note" },
      { kind: "auto", target: channel, name: "Rin", personaId: 32 },
      { kind: "cooldown", target: channel, type: CooldownType.PER_USER, seconds: 30 },
      {
        kind: "style",
        target: persona,
        settings: { ...DEFAULT_HUMANIZER_SETTINGS, humanizer_lowercase_enabled: true },
      },
    ],
  };
}

function panel(state: ServerOverrides | null, page: OverridePage = "overview", range = 0) {
  return buildOverridesPanelPayload(state, { locale, page, range }, null);
}

function controls(payload: unknown, action: string): string[] {
  return Array.from(JSON.stringify(payload).matchAll(/"customId":"([^"]+)"/g), ([, id]) => id).filter(
    (id) => parseInteractionRoute(id)?.segments[0] === action,
  );
}

function harness(state = inventory(), overrides: Parameters<typeof createOverridesInteractionRoute>[0] = {}) {
  const writes: ServerOverride[][] = [];
  const modals: RawModalPayload[] = [];
  const kept: (string[] | undefined)[] = [];
  const route = createOverridesInteractionRoute({
    load: async () => state,
    remove: async (_, entries) => {
      writes.push([...entries]);
      state.entries = state.entries.filter((entry) => !entries.includes(entry));
      return true;
    },
    show: async (interaction, modal) => {
      expect(interaction.deferred).toBe(false);
      modals.push(modal);
    },
    takeValues: () => kept.shift(),
    record: async () => {},
    ...overrides,
  });
  const press = async (customId: string, options: RouteInteractionOptions = {}) => {
    const interaction = createRouteInteraction({ customId, guildId: state.guildId, ...options });
    const parsed = parseInteractionRoute(customId);
    if (!parsed) throw new Error("Invalid custom ID");
    await route.execute({} as Client, interaction as unknown as GlobalRoutableInteraction, parsed);
    return interaction;
  };
  return { state, writes, modals, kept, press };
}

describe("/overrides panel", () => {
  it("counts each setting and each distinct target with compact quoted bullets", () => {
    const payload = panel(inventory());
    const [body] = collectTextDisplays(payload);
    expect(controls(payload, "tab")).toHaveLength(5);
    expect(body).toMatch(
      localizedProse(locale, "commands.overrides.summary", {
        total: localizedCopy(locale, "commands.overrides.override_many", { count: 8 }),
        channels: localizedCopy(locale, "commands.overrides.channel_many", { count: 2 }),
        personas: localizedCopy(locale, "commands.overrides.persona_one"),
      }),
    );
    expect(body.match(/^### .+ \(\d+\)$/gm)?.map((line) => line.slice(-3))).toEqual(["(2)", "(1)", "(2)", "(3)"]);
    expect(body.match(/^> - /gm)).toHaveLength(7);
    expect(body).toContain(
      `> - ${localizedCopy(locale, "commands.config.panel.channels_overrides_prompt_mode_append")} · ${localizedCopy(locale, "commands.overrides.channel_many", { count: 0 })}`,
    );
    expect(body).not.toContain("\n\n");
  });

  it("distinguishes an empty server from a failed read and shows no destructive controls", () => {
    const empty = panel({ ...inventory(), entries: [] });
    const failed = panel(null);
    expect(collectTextDisplays(empty).join("\n")).toMatch(localizedProse(locale, "commands.overrides.empty"));
    expect(controls(empty, "page")).toHaveLength(0);
    expect(collectTextDisplays(failed).join("\n")).toMatch(localizedProse(locale, "commands.overrides.unavailable"));
    expect(controls(failed, "page")).toHaveLength(1);
    expect(controls(failed, "tab")).toHaveLength(0);
  });

  it("checks permissions before reading, treats missing setup separately, and retries a failed read", async () => {
    const state = inventory();
    let reads = 0;
    const { press } = harness(state, {
      load: async () => {
        reads++;
        if (reads === 1) return null;
        if (reads === 2) throw new Error("Inventory unavailable");
        return state;
      },
    });
    const page = overrideId({ locale, page: "notes", range: 0, action: "tab" });
    await press(page, { isManager: false });
    await press(page, { guildId: null });
    expect(reads).toBe(0);
    const missing = await press(page);
    expect(collectTextDisplays(missing.edits).join("\n")).toContain(
      localizedCopy(locale, "general.errors.tomori_not_setup_title"),
    );
    const failed = await press(page);
    expect(collectTextDisplays(failed.edits).join("\n")).toMatch(
      localizedProse(locale, "commands.overrides.unavailable"),
    );
    const recovered = await press(controls(failed.edits[0], "page")[0]);
    expect(controls(recovered.edits[0], "view")).toHaveLength(2);
    expect(reads).toBe(3);
  });

  it("reports a failed removal without a success receipt and keeps the current list", async () => {
    const state = inventory();
    const { press, modals, kept } = harness(state, {
      remove: async () => {
        throw new Error("Write failed");
      },
    });
    await press(controls(panel(state, "models"), "models")[0]);
    kept.push([]);
    const result = await press(modals[0].custom_id, { kind: "modal" });
    expect(controls(result.edits[0], "models")).toHaveLength(1);
    expect(collectTextDisplays(result.edits).join("\n")).toMatch(localizedProse(locale, "commands.overrides.failed"));
    expect(collectTextDisplays(result.edits).at(-1)?.split("\n")[0]).toBe(
      `### ${localizedCopy(locale, "commands.overrides.unchanged_title")}`,
    );
  });

  it("groups behavior by target, keeps the rows compact and clears only the selected setting", async () => {
    const { state, press, writes } = harness();
    const list = panel(state, "behavior");
    const buttons = controls(list, "view");
    expect(buttons).toHaveLength(2);
    const lines = collectTextDisplays(list).find((line) => line.includes(channel.id));
    expect(lines).toMatch(/^> <#\d+>\n> - .+\n> - .+$/u);
    const detail = await press(buttons[0]);
    expect(detail.calls[0].method).toBe("deferUpdate");
    const asks = controls(detail.edits[0], "ask");
    expect(asks).toHaveLength(2);
    const confirmation = await press(asks[1]);
    expect(writes).toHaveLength(0);
    const cancel = await press(controls(confirmation.edits[0], "view")[0]);
    expect(controls(cancel.edits[0], "ask")).toHaveLength(2);
    expect(writes).toHaveLength(0);
    const result = await press(controls(confirmation.edits[0], "confirm")[0]);
    expect(writes).toEqual([[expect.objectContaining({ kind: "cooldown", target: channel })]]);
    expect(collectTextDisplays(result.edits).join("\n")).toMatch(localizedProse(locale, "commands.overrides.removed"));
    expect(state.entries.some((entry) => entry.kind === "auto")).toBe(true);
  });

  it("checks permission again and refuses to clear an edited prompt from a stale confirmation", async () => {
    const { state, press, writes } = harness();
    const detail = await press(controls(panel(state, "prompts"), "view")[0]);
    const confirm = await press(controls(detail.edits[0], "ask")[0]);
    const id = controls(confirm.edits[0], "confirm")[0];
    await press(id, { isManager: false });
    await press(id, { guildId: null });
    const prompt = state.entries.find((entry) => entry.kind === "prompt");
    if (!prompt) throw new Error("Missing prompt");
    prompt.text += " Avoid spoilers.";
    const stale = await press(id);
    expect(collectTextDisplays(stale.edits).join("\n")).toMatch(localizedProse(locale, "commands.overrides.stale"));
    expect(writes).toHaveLength(0);
  });

  it("opens a private page, switches targets, and goes back to Overview after the last note is removed", async () => {
    const { state, press } = harness();
    state.entries = state.entries.filter((entry) => entry.kind !== "note");
    const first = { kind: "note", target: channel, text: "One", depth: 1 } as const;
    state.entries.push(first, { ...first, target: otherChannel, text: "Two" });
    const command = createRouteInteraction({ guildId: state.guildId });
    await executeOverridesCommand(
      command as unknown as ChatInputCommandInteraction,
      locale,
      "notes",
      async () => state,
    );
    expect(command.calls[0]).toMatchObject({ method: "deferReply", payload: { flags: MessageFlags.Ephemeral } });
    const firstView = await press(controls(command.edits[0], "view")[0]);
    const next = await press(controls(firstView.edits[0], "pick")[0], {
      kind: "string-select",
      values: [`c${otherChannel.id}`],
    });
    expect(collectTextDisplays(next.edits).join("\n")).toContain("Two");
    state.entries = state.entries.filter((entry) => entry !== first);
    const ask = await press(controls(next.edits[0], "ask")[0]);
    const result = await press(controls(ask.edits[0], "confirm")[0]);
    expect(collectTextDisplays(result.edits).join("\n")).toContain(localizedCopy(locale, "commands.overrides.title"));
  });

  it("shows the combined checked model checklist and leaves additions made while it was open intact", async () => {
    const { state, writes, press, modals, kept } = harness();
    const id = controls(panel(state, "models"), "models")[0];
    const opening = await press(id);
    expect(opening.calls).toHaveLength(0);
    const modal = modals[0];
    assertWithinDiscordLimits(modal, "models");
    expect(modal.components[0].component?.options).toMatchObject([
      { default: true, value: "0", description: "iris (OpenRouter)" },
      { default: true, value: "1", description: "iris (OpenRouter)" },
    ]);
    state.entries.unshift({ kind: "model", target: otherChannel, model });
    kept.push(["0"], []);
    await press(modal.custom_id, { kind: "modal" });
    await press(modal.custom_id, { kind: "modal" });
    expect(writes).toEqual([[expect.objectContaining({ kind: "model", target: persona })]]);
    expect(state.entries.filter((entry) => entry.kind === "model")).toHaveLength(2);
  });

  it("does not write on missing, malformed, unchanged, denied, or stale checklist submissions", async () => {
    const { state, writes, press, modals, kept } = harness();
    const id = controls(panel(state, "models"), "models")[0];
    await press(id, { isManager: false });
    expect(modals).toHaveLength(0);
    for (const values of [undefined, ["99"], ["0", "0"], ["0", "1"]]) {
      await press(id);
      kept.push(values);
      await press(modals[modals.length - 1].custom_id, { kind: "modal" });
    }
    await press(id);
    const last = modals[modals.length - 1].custom_id;
    await press(last, { kind: "modal", isManager: false });
    state.entries[0] = { kind: "model", target: channel, model: { ...model, llm_id: 83 } };
    kept.push([]);
    await press(last, { kind: "modal" });
    expect(writes).toHaveLength(0);
  });

  it("can clear the final page without touching models on earlier pages", async () => {
    const { state, writes, press, modals, kept } = harness();
    state.entries = Array.from({ length: 33 }, (_, i) => ({
      kind: "model",
      model,
      target: { scope: "persona", id: i + 1, name: `Iris ${i}`, main: i === 0 },
    }));
    const page = await press(overrideId({ locale, page: "models", range: 3, action: "page" }));
    await press(controls(page.edits[0], "models")[0]);
    kept.push([]);
    await press(modals[0].custom_id, { kind: "modal" });
    expect(writes[0]).toHaveLength(3);
    expect(state.entries).toHaveLength(30);
  });

  it("rejects malformed or cross-category control IDs", () => {
    for (const segments of [
      ["confirm", locale, "overview", "0", "abcdefgh"],
      ["view", locale, "models", "0", "p1"],
      ["submit", locale, "behavior", "0", "abcdefgh"],
      ["page", locale, "notes", "-1"],
      ["page", "xx", "models", "0"],
      ["page", locale, "models", "0", "extra"],
    ]) {
      expect(parseOverrideRoute({ namespace: "overrides", version: "v1", segments })).toBeNull();
    }
  });

  it("fits Discord limits with paged lists, escaped previews and receipts across locales", () => {
    const state = inventory();
    state.model = { ...model, llm_codename: "_".repeat(100) };
    for (let index = 0; index < 31; index++) {
      const target = {
        ...persona,
        main: false,
        name: "_".repeat(PERSONA_NICKNAME_MAX_LENGTH - 2) + String(index).padStart(2, "0"),
        id: 100 + index,
      };
      state.entries.push(
        { kind: "model", target, model: { ...model, llm_codename: "_".repeat(100) } },
        { kind: "note", target, depth: 1, text: "````\n🙂".repeat(800) },
        { kind: "style", target, settings: DEFAULT_HUMANIZER_SETTINGS },
      );
    }
    for (const language of RUNTIME_LOCALES) {
      for (const page of OVERRIDE_PAGES) {
        const location = { locale: language, page, range: 1 };
        const receipt = removalReceipt(language, state.entries.filter((entry) => entry.kind === "model").slice(-10));
        const payload = buildOverridesPanelPayload(state, location, null, { receipt });
        expectSafePanelPayload(payload, `${language} ${page}`);
        if (page === "notes") {
          const [selected] = selectOverrideGroups(state, page, 1).visibleItems;
          expectSafePanelPayload(buildOverridesPanelPayload(state, location, null, { selected }), language);
          const confirmation = selected.entries[0];
          if (confirmation.kind !== "note") throw new Error("Expected a note");
          expectSafePanelPayload(buildOverridesPanelPayload(state, location, null, { confirmation }), language);
        }
      }
    }
  });
});

describe("setTextModelOverride cache invalidation behavior", () => {
  it("does not invalidate cache when channel repository write fails, and invalidates both channel and tomoriState cache on success", async () => {
    const channelCacheSpy = spyOn(channelLlmCacheStore, "invalidateChannelLlmCache");
    const stateCacheSpy = spyOn(tomoriStateCacheStore, "invalidateTomoriStateCache");

    const sqlSpy = spyOn(
      llmOverrideRepo as unknown as { deleteChannelOverrideSql: () => Promise<boolean> },
      "deleteChannelOverrideSql",
    );

    sqlSpy.mockResolvedValue(false);
    const failResult = await setTextModelOverride({
      scope: "channel",
      serverId: 42,
      channelId: channel.id,
      llmId: null,
      serverDiscId: "333333333333333333",
    });
    expect(failResult).toBe(false);
    expect(channelCacheSpy).not.toHaveBeenCalled();
    expect(stateCacheSpy).not.toHaveBeenCalled();

    sqlSpy.mockResolvedValue(true);
    const successResult = await setTextModelOverride({
      scope: "channel",
      serverId: 42,
      channelId: channel.id,
      llmId: null,
      serverDiscId: "333333333333333333",
    });
    expect(successResult).toBe(true);
    expect(channelCacheSpy).toHaveBeenCalledWith(42, channel.id);
    expect(stateCacheSpy).toHaveBeenCalledWith("333333333333333333");

    sqlSpy.mockRestore();
    channelCacheSpy.mockRestore();
    stateCacheSpy.mockRestore();
  });

  it("does not invalidate cache when persona repository write fails, and invalidates tomoriState cache on success", async () => {
    const stateCacheSpy = spyOn(tomoriStateCacheStore, "invalidateTomoriStateCache");

    const sqlSpy = spyOn(
      llmOverrideRepo as unknown as { writePersonaOverrideSql: () => Promise<boolean> },
      "writePersonaOverrideSql",
    );

    sqlSpy.mockResolvedValue(false);
    const failResult = await setTextModelOverride({
      scope: "persona",
      personaId: 77,
      llmId: null,
      serverDiscId: "333333333333333333",
    });
    expect(failResult).toBe(false);
    expect(stateCacheSpy).not.toHaveBeenCalled();

    sqlSpy.mockResolvedValue(true);
    const successResult = await setTextModelOverride({
      scope: "persona",
      personaId: 77,
      llmId: null,
      serverDiscId: "333333333333333333",
    });
    expect(successResult).toBe(true);
    expect(stateCacheSpy).toHaveBeenCalledWith("333333333333333333");

    sqlSpy.mockRestore();
    stateCacheSpy.mockRestore();
  });
});
