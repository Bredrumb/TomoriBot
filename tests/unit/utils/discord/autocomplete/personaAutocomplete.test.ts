import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { AutocompleteInteraction, Client } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import type { PersonalSpotlightStatus } from "@/utils/db/repositories/UserRepository";
import { personaRepository, userRepository } from "@/utils/db/repositories";
import { clearTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import * as spotlightCache from "@/utils/cache/personalSpotlightCache";
import { handlePersonaAutocomplete, respondWithPersonaChoices } from "@/utils/discord/autocomplete/personaAutocomplete";
import { createPersona as createPersonaFixture } from "../../../../helpers/fixtures";

type AutocompleteChoice = { name: string; value: string };

type MockInteraction = {
  guild: unknown;
  guildId: string | null;
  channel: unknown;
  user: { id: string };
  options: { getFocused: () => string };
  respond: (choices: AutocompleteChoice[]) => Promise<void>;
  getRespondChoices: () => AutocompleteChoice[];
};

function createMockInteraction(focusedValue = "", guildId = "123"): MockInteraction {
  let respondChoices: AutocompleteChoice[] = [];
  return {
    guildId,
    guild: {
      id: guildId,
      members: { cache: { get: () => ({ roles: { cache: [] } }) } },
      channels: { cache: { get: () => ({ parent: null }) } },
    },
    channel: { id: "456", isThread: () => false },
    user: { id: "789" },
    options: { getFocused: () => focusedValue },
    respond: async (choices: AutocompleteChoice[]) => {
      respondChoices = choices;
    },
    getRespondChoices: () => respondChoices,
  };
}

function createPersona(personaId: number, nickname: string, isAlter = true): TomoriState {
  return {
    persona_id: personaId,
    persona_nickname: nickname,
    is_alter: isAlter,
    config: { tool_use_enabled: true },
    llm: {},
  } as unknown as TomoriState;
}

const spies: { mockRestore: () => void }[] = [];

function trackSpy<T extends { mockRestore: () => void }>(spy: T): T {
  spies.push(spy);
  return spy;
}

function stubPersonaLoad(personas: TomoriState[]): void {
  trackSpy(spyOn(personaRepository, "loadAllForServer").mockResolvedValue(personas));
}

function stubUser(userId: number | null): void {
  const row =
    userId === null ? null : ({ user_id: userId } as Awaited<ReturnType<typeof userRepository.loadByDiscordId>>);
  trackSpy(spyOn(userRepository, "loadByDiscordId").mockResolvedValue(row));
}

function stubWhitelist(status: Record<string, unknown>): void {
  trackSpy(
    spyOn(whitelistCache, "getCachedWhitelistStatus").mockResolvedValue(
      status as unknown as Awaited<ReturnType<typeof whitelistCache.getCachedWhitelistStatus>>,
    ),
  );
}

function stubSpotlight(status: Partial<PersonalSpotlightStatus>): void {
  trackSpy(
    spyOn(spotlightCache, "getCachedPersonalSpotlightStatus").mockResolvedValue(
      status as unknown as PersonalSpotlightStatus,
    ),
  );
}

const client = { user: { id: "bot" } } as unknown as Client;

async function runAutocomplete(interaction: MockInteraction): Promise<AutocompleteChoice[]> {
  await handlePersonaAutocomplete(client, interaction as unknown as AutocompleteInteraction);
  return interaction.getRespondChoices();
}

beforeEach(() => {
  clearTomoriStateCache();
});

// mockClear leaves the stub installed, which leaks into every later file in the same lane.
afterEach(() => {
  for (const spy of spies.splice(0)) {
    spy.mockRestore();
  }
});

describe("handlePersonaAutocomplete", () => {
  it("loads the invoker's DM workspace and keeps persona restrictions", async () => {
    const main = createPersonaFixture({ persona_id: 1, persona_nickname: "Mirri" });
    const alter = createPersonaFixture({ persona_id: 2, persona_nickname: "Juno", is_alter: true });
    const loadPersonas = trackSpy(spyOn(personaRepository, "loadAllForServer").mockResolvedValue([main, alter]));
    stubUser(999);
    stubWhitelist({ isTriggerAllowed: true });
    stubSpotlight({ personaIds: [2] });
    const interaction = createMockInteraction();
    interaction.guild = null;
    interaction.guildId = null;

    const choices = await runAutocomplete(interaction);

    expect(loadPersonas).toHaveBeenCalledWith(interaction.user.id);
    expect(choices).toEqual([{ name: alter.persona_nickname, value: String(alter.persona_id) }]);
    expect(spotlightCache.getCachedPersonalSpotlightStatus).toHaveBeenCalledWith(main.server_id, 999, "456");
  });

  it.each([40, 200])("finds every one of %i names before capping both suggestion lists", async (count) => {
    const personas = Array.from({ length: count }, (_, index) =>
      createPersonaFixture({
        persona_id: index + 1,
        persona_nickname: `Rose ${index + 1}`,
        is_alter: index !== 0,
      }),
    );
    stubPersonaLoad(personas);
    stubUser(null);
    stubWhitelist({ isTriggerAllowed: true });
    for (const persona of personas) {
      const query = persona.persona_nickname.toLowerCase();
      const expected = { name: persona.persona_nickname, value: String(persona.persona_id) };
      const filtered = await runAutocomplete(createMockInteraction(query));
      const all = createMockInteraction(query);
      await respondWithPersonaChoices(all as unknown as AutocompleteInteraction, all.guildId ?? undefined);
      for (const choices of [filtered, all.getRespondChoices()]) {
        expect(choices.length).toBeLessThanOrEqual(25);
        expect(choices[0]).toEqual(expected);
      }
    }
  });

  it("caps the response at Discord's 25-choice limit", async () => {
    stubPersonaLoad(Array.from({ length: 30 }, (_, i) => createPersona(i + 1, `Persona ${i + 1}`, i !== 0)));
    stubUser(null);
    stubWhitelist({ isTriggerAllowed: true });

    const choices = await runAutocomplete(createMockInteraction("", "guild_25"));

    expect(choices.length).toBe(25);
  });

  it("returns an empty array rather than a selectable sentinel when nothing matches", async () => {
    stubPersonaLoad([createPersona(1, "Alice", false), createPersona(2, "Bob")]);
    stubUser(null);
    stubWhitelist({ isTriggerAllowed: true });

    const choices = await runAutocomplete(createMockInteraction("Charlie", "guild_empty"));

    expect(choices).toEqual([]);
  });

  it("ranks exact before prefix before substring", async () => {
    stubPersonaLoad([createPersona(1, "Not Bob", false), createPersona(2, "Bob"), createPersona(3, "Bobby")]);
    stubUser(null);
    stubWhitelist({ isTriggerAllowed: true });

    const choices = await runAutocomplete(createMockInteraction("bob", "guild_rank"));

    expect(choices.map((choice) => choice.name)).toEqual(["Bob", "Bobby", "Not Bob"]);
  });

  it("carries the stable persona id as the choice value, never a list position", async () => {
    stubPersonaLoad([createPersona(41, "Alice", false), createPersona(42, "Bob")]);
    stubUser(null);
    stubWhitelist({ isTriggerAllowed: true });

    const choices = await runAutocomplete(createMockInteraction("bob", "guild_value"));

    expect(choices).toEqual([{ name: "Bob", value: "42" }]);
  });

  it("excludes personas the whitelist excludes and personas the personal spotlight excludes", async () => {
    stubPersonaLoad([
      createPersona(1, "Allowed", false),
      createPersona(2, "Blocked by whitelist"),
      createPersona(3, "Blocked by spotlight"),
    ]);
    stubUser(999);
    stubWhitelist({
      isTriggerAllowed: true,
      hasActivePersonaWhitelist: true,
      restrictedPersonaIds: [2],
      whitelistedPersonaIds: [],
    });
    stubSpotlight({ personaIds: [1, 2] });

    const choices = await runAutocomplete(createMockInteraction("", "guild_filter"));

    expect(choices.map((choice) => choice.name)).toEqual(["Allowed"]);
  });
});

describe("respondWithPersonaChoices", () => {
  const leadingChoices = [
    { name: "Automatic (each persona that spoke learns it)", value: "automatic" },
    { name: "Global (all personas share it)", value: "global" },
  ];

  async function runWorkspaceAutocomplete(focusedValue: string, guildId: string): Promise<AutocompleteChoice[]> {
    const interaction = createMockInteraction(focusedValue, guildId);
    await respondWithPersonaChoices(
      interaction as unknown as AutocompleteInteraction,
      guildId,
      undefined,
      leadingChoices,
    );
    return interaction.getRespondChoices();
  }

  it("lists leading choices ahead of personas and keeps them inside the 25-choice limit", async () => {
    stubPersonaLoad(Array.from({ length: 30 }, (_, i) => createPersona(i + 1, `Persona ${i + 1}`, i !== 0)));

    const choices = await runWorkspaceAutocomplete("", "guild_leading");

    expect(choices).toHaveLength(25);
    expect(choices.slice(0, 2).map((choice) => choice.value)).toEqual(["automatic", "global"]);
  });

  it("drops a leading choice whose name does not contain the typed text", async () => {
    stubPersonaLoad([createPersona(1, "Glory", false)]);

    const choices = await runWorkspaceAutocomplete("glo", "guild_leading_filter");

    expect(choices.map((choice) => choice.value)).toEqual(["global", "1"]);
  });
});
