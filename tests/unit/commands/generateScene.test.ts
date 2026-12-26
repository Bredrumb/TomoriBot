import { afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import {
  MessageFlags,
  SlashCommandSubcommandBuilder,
  type ApplicationCommandOptionChoiceData,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type EmbedBuilder,
  type Message,
  type ModalSubmitInteraction,
} from "discord.js";
import { autocomplete, configureSubcommand, execute } from "@/commands/generate/scene";
import * as chat from "@/events/messageCreate/tomoriChat";
import { PrivacyLevel, savedProviderConfigSchema, type TomoriState } from "@/types/db/schema";
import type { ModalOptions } from "@/types/discord/modal";
import type { WhitelistCheckResult } from "@/types/misc/channelWhitelist";
import { PERSONA_NICKNAME_MAX_LENGTH } from "@/types/personaNaming";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import * as spotlightCache from "@/utils/cache/personalSpotlightCache";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as userCache from "@/utils/cache/userCache";
import { normalizeChatInvocation } from "@/utils/chat/admission";
import * as guards from "@/utils/chat/admissionGuards";
import { channelLocks, getOrCreateChannelLockEntry } from "@/utils/chat/channelQueue";
import { planChatTurns } from "@/utils/chat/turnPlanner";
import type { TomoriChatInput } from "@/utils/chat/types";
import { personaRepository, userRepository } from "@/utils/db/repositories";
import type { PersonalSpotlightStatus } from "@/utils/db/repositories/UserRepository";
import { userNamingRepository } from "@/utils/db/repositories/UserNamingRepository";
import * as interactionCore from "@/utils/discord/ui/interactionCore";
import * as credentialResolver from "@/utils/provider/credentialResolver";
import * as models from "@/utils/provider/generationModels";
import * as textModels from "@/utils/provider/textModelSelection";
import { generationPersonaOptionValue } from "@/utils/persona/personaOptionValue";
import { initializeLocalizer } from "@/utils/text/localizer";
import { callMethods, makeFakeInteraction, type FakeCall } from "../../helpers/fakeInteraction";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";
import { stubLogMembers } from "../../helpers/mockSurface";
import { stubAllShardOwnership } from "../../helpers/shardOwnership";

const GUILD_ID = "fixture-guild";
const CHANNEL_ID = "fixture-channel";
const OPEN_ACCESS: WhitelistCheckResult = {
  isTriggerAllowed: true,
  hasActiveWhitelist: false,
  hasActiveChannelWhitelist: false,
  isChannelWhitelisted: false,
  hasActiveRoleWhitelist: false,
  isRoleWhitelisted: false,
  hasActivePersonaWhitelist: false,
  hasChannelCooldownOverride: false,
};
const TEXT_MODEL: models.GenerationModelChoice = {
  kind: "text",
  source: "server",
  provider: "google",
  modelId: 7,
  name: "fixture-model",
};

const user = createUserRow({ user_disc_id: "fake_user_id" });
const client = { user: { id: "fixture-bot" } } as Client;
let personas: TomoriState[] = [];
let whitelist = OPEN_ACCESS;
let spotlight: PersonalSpotlightStatus | null = null;
let muted = false;
let forms: ModalOptions[] = [];
let started: TomoriChatInput[] = [];
const restores: Array<{ mockRestore(): void }> = [];

stubAllShardOwnership();
stubLogMembers({ info: () => undefined, warn: () => undefined });
beforeAll(initializeLocalizer);
beforeEach(() => {
  useRoster(40);
  whitelist = OPEN_ACCESS;
  spotlight = null;
  muted = false;
  forms = [];
  started = [];
  restores.push(
    spyOn(stateCache, "getCachedAllPersonas").mockImplementation(async () => personas),
    spyOn(stateCache, "getCachedTomoriState").mockImplementation(async () => personas[0]),
    spyOn(personaRepository, "loadState").mockImplementation(async () => personas[0]),
    spyOn(whitelistCache, "getCachedWhitelistStatus").mockImplementation(async () => whitelist),
    spyOn(spotlightCache, "getCachedPersonalSpotlightStatus").mockImplementation(async () => spotlight),
    spyOn(blockCache, "getCachedActiveBlocksForUser").mockImplementation(async (serverId, userDiscId) =>
      muted && serverId === personas[0].server_id && userDiscId === user.user_disc_id
        ? [
            {
              server_id: serverId,
              persona_id: 40,
              user_disc_id: userDiscId,
              block_type: "mute",
              reason: "fixture",
              expires_at: new Date(Date.now() + 60_000),
            },
          ]
        : [],
    ),
    spyOn(userRepository, "loadByDiscordId").mockResolvedValue(user),
    spyOn(models, "loadGenerationModelChoices").mockResolvedValue([TEXT_MODEL]),
    spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
      started.push(input);
      return "run";
    }),
  );
});
afterEach(() => {
  for (const spy of restores.splice(0).reverse()) spy.mockRestore();
});

function useRoster(count: number): void {
  personas = Array.from({ length: count }, (_, index) =>
    createPersona({
      persona_id: index + 1,
      persona_lineage_id: index + 101,
      persona_nickname: `Persona ${index + 1}`,
      is_alter: index > 0,
    }),
  );
}

function whitelistOnly(...allowedIds: number[]): void {
  whitelist = {
    ...OPEN_ACCESS,
    hasActivePersonaWhitelist: true,
    restrictedPersonaIds: personas.flatMap(({ persona_id }) =>
      persona_id && !allowedIds.includes(persona_id) ? [persona_id] : [],
    ),
    whitelistedPersonaIds: [],
  };
}

function spotlightOnly(...personaIds: number[]): void {
  spotlight = {
    serverId: 1,
    userId: 1,
    channelDiscId: CHANNEL_ID,
    personaIds,
    autoTriggerPersonaId: null,
    expiresAt: null,
    createdAt: null,
    updatedAt: null,
  };
}

const latestMessage = {
  id: "fixture-message",
  channelId: CHANNEL_ID,
  channel: { id: CHANNEL_ID, isThread: () => false },
  client,
  guildId: GUILD_ID,
  guild: { id: GUILD_ID, members: { fetch: async () => null } },
  author: { id: "fixture-author", username: "Rin", bot: false },
  webhookId: null,
  content: "Nice weather",
  embeds: [],
  attachments: new Map(),
  mentions: { users: new Map() },
} as unknown as Message;

async function runScene(input: { speakers: string[]; cycles?: string; model?: string; whileOpen?: () => void }) {
  const [persona_1, persona_2, persona_3] = input.speakers;
  const values: Record<string, string | undefined> = { persona_1, persona_2, persona_3, model: input.model };
  const channel = {
    id: CHANNEL_ID,
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    messages: { fetch: async () => ({ first: () => latestMessage }) },
  };
  const command = makeFakeInteraction({
    guildId: GUILD_ID,
    guild: { id: GUILD_ID, members: { me: {} }, channels: { cache: new Map([[CHANNEL_ID, channel]]) } },
    channel,
  });
  Object.assign(command.interaction.options, {
    getString: (name: string) => values[name] ?? null,
    getSubcommand: () => "scene",
  });
  const submission = makeFakeInteraction({ id: "fixture-submission" });
  restores.push(
    spyOn(interactionCore, "promptWithRawModal").mockImplementation(async (_interaction, _locale, options) => {
      forms.push(options);
      input.whileOpen?.();
      return {
        outcome: "submit",
        interaction: submission.interaction as unknown as ModalSubmitInteraction,
        values: { generate_scene_cycles: input.cycles ?? "1" },
      };
    }),
  );
  await execute(client, command.interaction as unknown as ChatInputCommandInteraction, user, "en-US");
  return { command: command.calls, submission: submission.calls };
}

function answer(calls: FakeCall[]) {
  expect(callMethods(calls)).toEqual(["reply"]);
  const payload = calls[0].args[0] as { embeds: EmbedBuilder[]; flags?: MessageFlags };
  return { isPrivate: payload.flags === MessageFlags.Ephemeral, description: payload.embeds[0].data.description };
}

function refusal(key: string, variables?: Record<string, string>) {
  return { isPrivate: true, description: localizedCopy("en-US", `commands.generate.scene.${key}`, variables) };
}

async function suggest(option: string, typed = ""): Promise<string[]> {
  let choices: ApplicationCommandOptionChoiceData[] = [];
  const { interaction } = makeFakeInteraction({
    guildId: GUILD_ID,
    guild: { id: GUILD_ID, members: { cache: new Map() }, channels: { cache: new Map() } },
    channel: { id: CHANNEL_ID, isThread: () => false },
  });
  Object.assign(interaction.options, {
    getFocused: (full?: boolean) => (full ? { name: option, value: typed } : typed),
    getSubcommand: () => "scene",
  });
  Object.assign(interaction, {
    locale: "en-US",
    commandName: "generate",
    isAutocomplete: () => true,
    respond: async (data: ApplicationCommandOptionChoiceData[]) => {
      choices = data;
    },
  });
  await autocomplete(client, interaction as unknown as AutocompleteInteraction);
  return choices.map((choice) => String(choice.value));
}

async function planFirstTurn(input: TomoriChatInput) {
  restores.push(
    spyOn(userCache, "getCachedUserRow").mockResolvedValue(user),
    spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false),
    spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL),
    spyOn(guards, "enforceGlobalRateLimit").mockResolvedValue(true),
    spyOn(guards, "enforceServerTriggerCooldownForAdmission").mockResolvedValue(true),
    spyOn(guards, "checkTextQuotaForAdmission").mockResolvedValue({ allowed: true, state: null }),
    spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map()),
    spyOn(textModels, "resolveServerTextModel").mockImplementation(async (state) => state.persona_llm ?? state.llm),
    spyOn(credentialResolver, "resolvePersonalCapabilityCredentials").mockResolvedValue(null),
    spyOn(credentialResolver, "resolveCapabilityCredentials").mockResolvedValue({
      source: "server",
      provider: "google",
      apiKey: "fixture-key",
      keyVersion: 1,
      savedConfig: savedProviderConfigSchema.parse({
        server_id: 1,
        provider: "google",
        llm_disabled_params: [],
        llm_logit_biases: [],
        fallback_model_refs: [],
        api_key: Buffer.from("fixture-encrypted-key"),
        llm_id: 1,
        diffusion_model_id: null,
        embedding_model_id: null,
        nai_diffusion_model_id: null,
        nai_preset_name: null,
      }),
    }),
  );
  const lock = getOrCreateChannelLockEntry(CHANNEL_ID, GUILD_ID);
  try {
    const plan = await planChatTurns({
      channelId: CHANNEL_ID,
      lockedAt: Date.now(),
      queueDepth: 0,
      skipLock: false,
      admission: {
        incoming: normalizeChatInvocation(input),
        disposition: "run",
        client,
        message: input.message,
        channel: input.message.channel,
        locale: "en-US",
        isDMChannel: false,
        tomoriState: personas[0],
        allPersonas: personas,
        referencedMessage: null,
      },
    });
    return { turns: plan.turns, queue: [...lock.messageQueue] };
  } finally {
    channelLocks.delete(CHANNEL_ID);
  }
}

describe("/generate scene options", () => {
  it("registers the speakers in speaking order before the model, with the first two required", () => {
    const { options } = configureSubcommand(new SlashCommandSubcommandBuilder()).toJSON();
    expect(options?.map(({ name, required }) => [name, required])).toEqual([
      ["persona_1", true],
      ["persona_2", true],
      ["persona_3", false],
      ["model", false],
    ]);
  });

  it("suggests models for the model option", async () => {
    expect(await suggest("model")).toEqual([models.generationModelValue(TEXT_MODEL)]);
  });

  it("keeps every suggestion list within 25 entries and finds the last persona by name", async () => {
    for (const count of [25, 26, 40]) {
      useRoster(count);
      const last = generationPersonaOptionValue(count);
      for (const option of ["persona_1", "persona_2", "persona_3"]) {
        whitelist = OPEN_ACCESS;
        const choices = await suggest(option);
        expect(choices).toHaveLength(25);
        expect(choices[0].length).toBeGreaterThan(PERSONA_NICKNAME_MAX_LENGTH);
        expect(choices[24].length).toBeLessThanOrEqual(100);
        expect((await suggest(option, `persona ${count}`))[0]).toBe(last);

        whitelistOnly(2, 3, count);
        expect(await suggest(option)).toEqual([generationPersonaOptionValue(2), generationPersonaOptionValue(3), last]);
        expect(await suggest(option, `persona ${count}`)).toEqual([last]);

        whitelistOnly(2, 3);
        expect(await suggest(option, `persona ${count}`)).toEqual([]);
      }
    }
  });
});

describe("/generate scene", () => {
  it("hides a persona that muted the invoker and refuses a typed name before opening the form", async () => {
    muted = true;
    expect(await suggest("persona_2", "Persona 40")).toEqual([]);
    const calls = await runScene({ speakers: ["Persona 1", "Persona 40"] });
    expect(answer(calls.command)).toEqual(refusal("persona_unavailable_description", { option: "persona_2" }));
    expect(forms).toEqual([]);
    expect(started).toEqual([]);
  });

  it("hides a jailed first speaker and refuses their selected ID before opening the form", async () => {
    personas[39].jailed_until = new Date(Date.now() + 60_000);
    expect(await suggest("persona_1", "Persona 40")).toEqual([]);
    const calls = await runScene({ speakers: [40, 1].map(generationPersonaOptionValue) });
    expect(answer(calls.command)).toEqual(refusal("persona_unavailable_description", { option: "persona_1" }));
    expect(forms).toEqual([]);
    expect(started).toEqual([]);
  });

  it("runs 40 personas in the chosen order with one quota key per turn", async () => {
    const calls = await runScene({ speakers: [40, 1, 26].map(generationPersonaOptionValue), cycles: "2" });
    const order = [40, 1, 26, 40, 1, 26];

    expect(calls.command).toEqual([]);
    expect(answer(calls.submission).isPrivate).toBe(false);
    expect(started).toHaveLength(1);
    expect(started[0].sceneTurn?.sequence.map((speaker) => speaker.personaId)).toEqual(order);

    const { turns, queue } = await planFirstTurn(started[0]);
    expect(turns.map((turn) => turn.persona.persona_id)).toEqual([40]);
    expect(queue.map((job) => job.selectedPersonaId)).toEqual(order.slice(1));
    const quotaKeys = [started[0], ...queue].map((turn) => turn.textQuotaTriggerKey);
    expect(quotaKeys).not.toContain(undefined);
    expect(new Set(quotaKeys).size).toBe(6);
  });

  it("accepts two speakers, a typed name and a model, and asks only for rounds and instructions", async () => {
    await runScene({
      speakers: [" persona 40 ", generationPersonaOptionValue(2)],
      model: models.generationModelValue(TEXT_MODEL),
    });
    expect(forms.map((form) => form.components.map((field) => field.customId))).toEqual([
      ["generate_scene_cycles", "generate_scene_instructions"],
    ]);
    expect(started).toHaveLength(1);
    expect(started[0].sceneTurn?.sequence).toEqual([
      { personaId: 40, personaName: "Persona 40" },
      { personaId: 2, personaName: "Persona 2" },
    ]);
    expect(started[0].sceneTurn?.modelSelection).toEqual(TEXT_MODEL);
  });

  it.each(["42", "persona:42"])("distinguishes the typed nickname %s from a selected ID", async (nickname) => {
    useRoster(42);
    personas[6].persona_nickname = nickname;
    personas[41].persona_nickname = "Mira";
    const [mira] = await suggest("persona_1", "Mira");

    await runScene({ speakers: [nickname, "Persona 1"] });
    await runScene({ speakers: [mira, "Persona 1"] });
    expect(started.map((run) => run.sceneTurn?.sequence[0].personaId)).toEqual([7, 42]);

    whitelistOnly(1, 7);
    const calls = await runScene({ speakers: [mira, "Persona 1"] });
    expect(answer(calls.command)).toEqual(refusal("persona_unavailable_description", { option: "persona_1" }));
    expect(forms).toHaveLength(2);
    expect(started).toHaveLength(2);
  });

  it.each<[string, string[], () => void, string]>([
    ["a repeated persona", ["Persona 40", "Persona 1", "persona 40"], () => undefined, "invalid_personas_description"],
    ["an unknown name", ["Persona 1", "Nobody"], () => undefined, "persona_unavailable_description"],
    [
      "a persona hidden by the whitelist",
      ["Persona 1", generationPersonaOptionValue(40)],
      () => whitelistOnly(1, 2),
      "persona_unavailable_description",
    ],
    [
      "a name hidden by a spotlight",
      ["Persona 1", "Persona 40"],
      () => spotlightOnly(1, 2),
      "persona_unavailable_description",
    ],
    [
      "a channel with one usable persona",
      ["Persona 1", "Persona 2"],
      () => whitelistOnly(1),
      "not_enough_personas_description",
    ],
  ])("refuses %s before the form opens", async (_case, speakers, restrict, key) => {
    restrict();
    const calls = await runScene({ speakers });
    expect(answer(calls.command)).toEqual(refusal(key, { option: "persona_2" }));
    expect(forms).toEqual([]);
    expect(started).toEqual([]);
  });

  it.each<[string, () => void]>([
    ["removed", () => useRoster(39)],
    [
      "muting the invoker",
      () => {
        muted = true;
      },
    ],
    [
      "jailed",
      () => {
        personas[39] = { ...personas[39], jailed_until: new Date(Date.now() + 60_000) };
      },
    ],
    ["restricted by the whitelist", () => whitelistOnly(1, 2)],
    ["left out of a new spotlight", () => spotlightOnly(1, 2)],
    [
      "in a channel that closes",
      () => {
        whitelist = { ...OPEN_ACCESS, hasActiveWhitelist: true, isTriggerAllowed: false };
      },
    ],
  ])("posts nothing when a speaker is %s while the form is open", async (_case, whileOpen) => {
    const calls = await runScene({ speakers: [1, 40].map(generationPersonaOptionValue), whileOpen });
    expect(forms).toHaveLength(1);
    expect(answer(calls.submission)).toEqual(refusal("speakers_changed_description"));
    expect(started).toEqual([]);
  });

  it("keeps the chosen persona when another one takes its name while the form is open", async () => {
    await runScene({
      speakers: ["Persona 40", "Persona 1"],
      whileOpen: () => {
        personas = personas.map((persona) =>
          persona.persona_id === 40
            ? { ...persona, persona_nickname: "Juno" }
            : persona.persona_id === 2
              ? { ...persona, persona_nickname: "Persona 40" }
              : persona,
        );
      },
    });
    expect(started[0].sceneTurn?.sequence[0]).toEqual({ personaId: 40, personaName: "Juno" });
  });
});
