import { afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import {
  MessageFlags,
  SlashCommandSubcommandBuilder,
  type ApplicationCommandOptionChoiceData,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type ModalSubmitInteraction,
  type Webhook,
} from "discord.js";
import { autocomplete, configureSubcommand, execute } from "@/commands/generate/image";
import { savedProviderConfigSchema, type TomoriState } from "@/types/db/schema";
import type { ModalOptions } from "@/types/discord/modal";
import type { WhitelistCheckResult } from "@/types/misc/channelWhitelist";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import * as spotlightCache from "@/utils/cache/personalSpotlightCache";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as planner from "@/utils/provider/hiddenImageTurn";
import * as credentials from "@/utils/provider/credentialResolver";
import * as webhooks from "@/utils/discord/webhook/webhookCore";
import * as quota from "@/utils/quota/imageQuotaManager";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { configRepository, llmProviderRepo, personaRepository, userRepository } from "@/utils/db/repositories";
import type { PersonalSpotlightStatus } from "@/utils/db/repositories/UserRepository";
import * as interactionCore from "@/utils/discord/ui/interactionCore";
import * as models from "@/utils/provider/generationModels";
import { generationPersonaOptionValue } from "@/utils/persona/personaOptionValue";
import { initializeLocalizer } from "@/utils/text/localizer";
import { callMethods, makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createLlmRow, createPersona, createUserRow } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";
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
const MODEL: models.GenerationModelChoice = {
  kind: "image",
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
let blockedId: number | null = null;
let forms: ModalOptions[] = [];
let started: Parameters<typeof planner.runHiddenImageTurn>[0][];
const webhook = { id: "fixture-webhook" } as Webhook;
const restores: Array<{ mockRestore(): void }> = [];

stubAllShardOwnership();
beforeAll(initializeLocalizer);
beforeEach(() => {
  useRoster(40);
  whitelist = OPEN_ACCESS;
  spotlight = null;
  blockedId = null;
  forms = [];
  started = [];
  restores.push(
    spyOn(stateCache, "getCachedAllPersonas").mockImplementation(async () => personas),
    spyOn(stateCache, "getCachedTomoriState").mockImplementation(async () => personas[0]),
    spyOn(personaRepository, "loadState").mockImplementation(async () => personas[0]),
    spyOn(whitelistCache, "getCachedWhitelistStatus").mockImplementation(async () => whitelist),
    spyOn(spotlightCache, "getCachedPersonalSpotlightStatus").mockImplementation(async () => spotlight),
    spyOn(blockCache, "getCachedActiveBlocksForUser").mockImplementation(async (serverId, userDiscId) =>
      blockedId && serverId === personas[0].server_id && userDiscId === user.user_disc_id
        ? [
            {
              server_id: serverId,
              persona_id: blockedId,
              user_disc_id: userDiscId,
              block_type: "block",
              reason: "fixture",
              expires_at: new Date(Date.now() + 60_000),
            },
          ]
        : [],
    ),
    spyOn(userRepository, "loadByDiscordId").mockResolvedValue(user),
    spyOn(models, "loadGenerationModelChoices").mockResolvedValue([MODEL]),
    spyOn(models, "validateGenerationModelSelection").mockResolvedValue(MODEL),
    spyOn(llmProviderRepo, "loadUserSavedProviderConfigs").mockResolvedValue([]),
    spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValue({
      isOnCooldown: false,
      remainingSeconds: 0,
      cooldownType: 0,
    }),
    spyOn(cooldownRepository, "setMessageTriggerCooldownWithWhitelist").mockResolvedValue(),
    spyOn(quota, "checkImageQuota").mockResolvedValue({ allowed: true }),
    spyOn(quota, "reserveImageQuota"),
    spyOn(webhooks, "resolveManagedChannelWebhook").mockResolvedValue(webhook),
    spyOn(planner, "runHiddenImageTurn").mockImplementation(async (input) => {
      started.push(input);
      return { success: true };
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
      llm: createLlmRow({ has_tools: true }),
      config: { imagegen_enabled: true, diffusion_model_id: 7 },
      persona_prompt: `Profile ${index + 1}`,
      webhook_avatar_url: `https://example.org/${index + 1}.png`,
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

async function suggestions(option: string, typed = "") {
  let choices: ApplicationCommandOptionChoiceData[] = [];
  const { interaction } = makeFakeInteraction({
    guildId: GUILD_ID,
    guild: { id: GUILD_ID, members: { cache: new Map() }, channels: { cache: new Map() } },
    channel: { id: CHANNEL_ID, isThread: () => false },
  });
  Object.assign(interaction.options, {
    getFocused: (full?: boolean) => (full ? { name: option, value: typed } : typed),
    getSubcommand: () => "image",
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
  return choices;
}

async function run(
  persona?: string,
  whileOpen?: () => void,
  { mode = "auto", cancel = false, styleSnippet }: { mode?: string; cancel?: boolean; styleSnippet?: string } = {},
) {
  const channel = {
    id: CHANNEL_ID,
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    messages: { fetch: async () => new Map() },
    fetchWebhooks: async () => [],
  };
  const command = makeFakeInteraction({
    guildId: GUILD_ID,
    guild: { id: GUILD_ID, members: { me: {} }, channels: { cache: new Map() } },
    channel,
  });
  const values: Record<string, string | undefined> = {
    mode,
    persona,
    model: models.generationModelValue(MODEL),
    style_snippet: styleSnippet,
  };
  Object.assign(command.interaction.options, {
    getString: (key: string) => values[key] ?? null,
    getSubcommand: () => "image",
  });
  const submission = makeFakeInteraction({ deferred: true });
  restores.push(
    spyOn(interactionCore, "promptWithRawModal").mockImplementation(async (_, __, options, defer) => {
      forms.push(options);
      if (mode === "auto") expect(defer).toBe(MessageFlags.Ephemeral);
      whileOpen?.();
      if (cancel) return { outcome: "timeout" };
      return {
        outcome: "submit",
        interaction: submission.interaction as unknown as ModalSubmitInteraction,
        values: { generate_image_auto_setting: "snapshot", generate_image_auto_prompt: "night sky" },
      };
    }),
  );
  await execute(client, command.interaction as unknown as ChatInputCommandInteraction, user, "en-US");
  return { command: command.calls, submission: submission.calls };
}

function noGeneration() {
  expect(started).toHaveLength(0);
  expect(quota.reserveImageQuota).not.toHaveBeenCalled();
  expect(cooldownRepository.setMessageTriggerCooldownWithWhitelist).not.toHaveBeenCalled();
}

describe("image options", () => {
  it("offers model, persona and saved style suggestions independently", async () => {
    const { options } = configureSubcommand(new SlashCommandSubcommandBuilder()).toJSON();
    for (const name of ["model", "persona", "style_snippet"])
      expect(options?.find((o) => o.name === name)).toMatchObject({ required: false, autocomplete: true });
    expect(await suggestions("model")).toMatchObject([{ value: models.generationModelValue(MODEL) }]);
    expect(await suggestions("persona", "40")).toMatchObject([{ value: generationPersonaOptionValue(40) }]);
    const style = { name: "Café", purpose: "Warm lighting ".repeat(10).trim(), prompt: "sepia" };
    const load = spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([
      style,
      { name: "Ink", purpose: "Portraits", prompt: "monochrome" },
    ]);
    restores.push(load);
    for (const query of [" CAFE\u0301 ", "LIGHTING"]) {
      const matches = await suggestions("style_snippet", query);
      expect(matches).toMatchObject([{ value: style.name }]);
      expect(matches[0].name).toContain("Warm lighting");
      expect(matches[0].name.length).toBeLessThanOrEqual(100);
      expect(JSON.stringify(matches)).not.toContain(style.prompt);
    }
    expect(await suggestions("style_snippet", style.prompt)).toEqual([]);
    expect(load).toHaveBeenCalledWith(personas[0].server_id);
    await run(undefined, undefined, { styleSnippet: "café" });
    expect(started[0].styleSnippet).toBe(style.name);
    expect(JSON.stringify(started[0])).not.toContain(style.prompt);
  });
  it.each(["manual", "auto"])("rejects an unknown %s style before opening the form", async (mode) => {
    restores.push(spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([]));
    const { command } = await run(undefined, undefined, { mode, styleSnippet: "Gone" });
    expect(command[0].args[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
    expect(JSON.stringify(command)).toContain(localizedCopy("en-US", "tools.generate_image.style_unavailable"));
    expect(forms).toHaveLength(0);
    noGeneration();
  });
  it("skips planning when the selected style disappears while the form is open", async () => {
    const style = { name: "Ink", purpose: "Portraits", prompt: "monochrome" };
    const load = spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([style]);
    restores.push(load);
    const { submission } = await run(undefined, () => load.mockResolvedValue([]), { styleSnippet: style.name });
    expect(JSON.stringify(submission)).toContain(localizedCopy("en-US", "tools.generate_image.style_unavailable"));
    noGeneration();
  });
  it.each([generationPersonaOptionValue(40), " persona 40 "])("plans and sends with %s", async (persona) => {
    await run(persona);
    expect(forms[0].components.map((c) => c.customId)).toEqual([
      "generate_image_auto_prompt",
      "generate_image_auto_setting",
    ]);
    expect(started[0]).toMatchObject({
      webhook,
      tomoriState: {
        persona_id: 40,
        persona_nickname: "Persona 40",
        persona_prompt: "Profile 40",
        persona_lineage_id: 140,
        webhook_avatar_url: personas[39].webhook_avatar_url,
        is_alter: true,
      },
      extraDirection: "night sky",
      aspectRatio: "1:1",
      imageModelSelection: MODEL,
    });
  });
  it.each(["42", "persona:42"])("distinguishes the typed nickname %s from a selected ID", async (nickname) => {
    useRoster(42);
    personas[6].persona_nickname = nickname;
    personas[41].persona_nickname = "Mira";
    const [mira] = await suggestions("persona", "Mira");

    await run(nickname);
    await run(String(mira.value));
    expect(started.map((run) => run.tomoriState.persona_nickname)).toEqual([nickname, "Mira"]);

    whitelistOnly(1, 7);
    const { command } = await run(String(mira.value));
    expect(callMethods(command)).toEqual(["reply"]);
    expect(command[0].args[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
    expect(JSON.stringify(command)).toContain(
      localizedCopy("en-US", "commands.generate.image.persona_unavailable_description"),
    );
    expect(forms).toHaveLength(2);
    expect(started).toHaveLength(2);
  });
  it.each([1, 3])("defaults to the first available persona %i", async (id) => {
    if (id !== 1) whitelistOnly(3, 4);
    await run();
    expect(started[0].tomoriState.persona_id).toBe(id);
  });
  it("omits jailed speakers and defaults to the first eligible Alter when the main persona is jailed", async () => {
    personas[0].jailed_until = new Date(Date.now() + 60_000);
    expect(await suggestions("persona")).not.toContainEqual(
      expect.objectContaining({ value: generationPersonaOptionValue(1) }),
    );
    await run();
    expect(started[0].tomoriState.persona_id).toBe(2);
  });
  it("omits a persona that blocked the invoker from suggestions and automatic selection", async () => {
    blockedId = 1;
    expect(await suggestions("persona")).not.toContainEqual(
      expect.objectContaining({ value: generationPersonaOptionValue(1) }),
    );
    await run();
    expect(started[0].tomoriState.persona_id).toBe(2);
  });
  it("does not start a paid image when the Alter cannot post in this channel", async () => {
    restores.push(spyOn(webhooks, "resolveManagedChannelWebhook").mockResolvedValue(null));
    const { submission } = await run("Persona 40");
    expect(JSON.stringify(submission)).toContain(
      localizedCopy("en-US", "commands.generate.image.webhook_unavailable_description"),
    );
    noGeneration();
  });
  it.each([
    "unknown",
    "ambiguous",
    "whitelist",
    "spotlight",
    "jailed",
    "blocked",
  ])("refuses %s privately before opening", async (reason) => {
    if (reason === "ambiguous") personas[1].persona_nickname = "Persona 40";
    if (reason === "whitelist") whitelistOnly(1);
    if (reason === "spotlight") spotlightOnly(1);
    if (reason === "jailed") personas[39].jailed_until = new Date(Date.now() + 60_000);
    if (reason === "blocked") blockedId = 40;
    const { command } = await run(reason === "unknown" ? "Missing" : "Persona 40");
    expect(callMethods(command)).toEqual(["reply"]);
    expect(command[0].args[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
    expect(JSON.stringify(command)).toContain(
      localizedCopy("en-US", "commands.generate.image.persona_unavailable_description"),
    );
    expect(forms).toHaveLength(0);
    noGeneration();
  });
  it.each([
    "removed",
    "restricted",
    "default",
    "jailed",
    "blocked",
  ])("rechecks the %s sender on submit", async (reason) => {
    const { submission } = await run(reason === "default" ? undefined : generationPersonaOptionValue(40), () => {
      if (reason === "removed") personas.pop();
      else if (reason === "jailed") personas[39] = { ...personas[39], jailed_until: new Date(Date.now() + 60_000) };
      else if (reason === "restricted") whitelistOnly(1);
      else if (reason === "blocked") blockedId = 40;
      else spotlightOnly(2);
    });
    expect(JSON.stringify(submission)).toContain(
      localizedCopy("en-US", "commands.generate.image.persona_changed_description"),
    );
    noGeneration();
  });
  it("does not charge or start cooldown after closing", async () => {
    await run(generationPersonaOptionValue(40), undefined, { cancel: true });
    expect(forms).toHaveLength(1);
    noGeneration();
  });
  it("ignores persona for manual prompts", async () => {
    restores.push(
      spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
        provider: "google",
        apiKey: "fixture",
        source: "server",
        keyVersion: 1,
        modelId: 7,
        savedConfig: savedProviderConfigSchema.parse({
          server_id: 1,
          provider: "google",
          api_key: null,
          llm_id: null,
          diffusion_model_id: 7,
          embedding_model_id: null,
          nai_diffusion_model_id: null,
          nai_preset_name: null,
        }),
      }),
    );
    await run(undefined, undefined, { mode: "manual", cancel: true });
    await run("Missing", undefined, { mode: "manual", cancel: true });
    expect(forms).toHaveLength(2);
    expect(forms[0]).toEqual(forms[1]);
    expect(stateCache.getCachedAllPersonas).not.toHaveBeenCalled();
  });
});
