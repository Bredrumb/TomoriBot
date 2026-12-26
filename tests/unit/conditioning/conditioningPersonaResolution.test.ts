// Discord submits arbitrary user input rather than only autocomplete suggestions, so execute-side checks must reject
// unauthorized personas before any write.
import { afterEach, beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import {
  ChannelType,
  Collection,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandSubcommandBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type EmbedBuilder,
  type Message,
} from "discord.js";
import type { TomoriState, UserRow } from "@/types/db/schema";
import { configRepository, personaRepository, userRepository } from "@/utils/db/repositories";
import { conditioningMemoryRepository } from "@/utils/db/repositories/ConditioningMemoryRepository";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import * as spotlightCache from "@/utils/cache/personalSpotlightCache";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as tomoriChatModule from "@/events/messageCreate/tomoriChat";
import { createConditioningInteractionCommand } from "@/utils/conditioning/conditioningInteractionCommand";
import { initializeLocalizer } from "@/utils/text/localizer";
import { execute as executeJail } from "@/commands/punish/jail";
import { execute as executePardon, autocomplete as autocompletePardon } from "@/commands/reward/pardon";
import { personaJailRepository } from "@/utils/db/repositories/PersonaJailRepository";
import { formatLocalizedDuration } from "@/utils/text/processors/formatters";
import { execute as executeFeed } from "@/commands/reward/feed";
import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import { IMAGE_STYLE_LENGTHS } from "@/types/imageStyleSnippet";
import * as tomoriStateCache from "@/utils/cache/tomoriStateCache";
import * as illustrations from "@/utils/conditioning/conditioningImage";
import * as userCache from "@/utils/cache/userCache";
import * as generatedImages from "@/utils/discord/generatedImageMessage";
import * as notices from "@/utils/discord/minimalNoticeBodies";
import { buildConditioningRouteId } from "@/utils/discord/conditioningPanelCatalog";
import { createConditioningInteractionRoute } from "@/utils/discord/interactions/conditioningRoutes";
import { InteractionRouteRegistry } from "@/utils/discord/interactions/routeRegistry";
import { buildRestrictedErrorDetail } from "@/utils/discord/stream/errorUi";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import type { ConditioningPost } from "@/utils/conditioning/conditioningEmbed";
import { createPersona as createPersonaFixture, createUserRow } from "../../helpers/fixtures";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createRouteInteraction } from "../../helpers/routeInteraction";
import { collectCaseFailures, localizedCopy, RUNTIME_LOCALES } from "../../helpers/localeCases";
import { CONDITIONING_ACTION_LOCALE_KEYS, type ConditioningActionKey } from "@/utils/conditioning/conditioning";
import { CONDITIONING_ACTION_TYPES } from "@/utils/conditioning/conditioning";
import { buildConditioningInteractionEmbed } from "@/utils/conditioning/conditioningEmbed";
import { classifyProtocolTitle } from "@/utils/discord/embedProtocol";
import {
  clearWebhookIdentityCache,
  getCachedImpersonatedUserIdForWebhook,
  resolveReferencedWebhookTarget,
  verifyMessageWebhook,
} from "@/utils/chat/webhookIdentity";

beforeAll(async () => initializeLocalizer());

function createPersona(personaId: number, lineageId: number, nickname: string, isAlter: boolean): TomoriState {
  return createPersonaFixture({
    persona_id: personaId,
    persona_lineage_id: lineageId,
    persona_nickname: nickname,
    is_alter: isAlter,
    server_id: 7,
    config: { autoch_disc_ids: [], autoch_persona_overrides: [], message_fetch_limit: 80 },
  });
}

const MAIN = createPersona(1, 101, "Main", false);
const ALTER = createPersona(2, 102, "Alter", true);
const HIDDEN = createPersona(3, 103, "Hidden", true);

const spies: { mockRestore: () => void }[] = [];

function track<T extends { mockRestore: () => void }>(spy: T): T {
  spies.push(spy);
  return spy;
}

afterEach(() => {
  for (const spy of spies.splice(0)) {
    spy.mockRestore();
  }
  clearWebhookIdentityCache();
});

describe("conditioning user targets", () => {
  it("offers optional image generation and style autocomplete for every gesture after required food", () => {
    for (const [key, type] of Object.entries(CONDITIONING_ACTION_TYPES)) {
      const command = createConditioningInteractionCommand(type, key as ConditioningActionKey);
      const { options } = command.configureSubcommand(new SlashCommandSubcommandBuilder()).toJSON();
      if (key === "feed") expect(options?.[0]).toMatchObject({ name: "food", required: true });
      if (key === "jail")
        expect(options?.[0]).toMatchObject({
          name: "hours",
          required: false,
          min_value: 1,
          max_value: 48,
          description: localizedCopy("en-US", "commands.punish.jail.hours_description"),
        });
      expect(options?.find(({ name }) => name === "generate_image")).toMatchObject({
        description: localizedCopy("en-US", `commands.${type}.${key}.generate_image_description`),
        required: false,
      });
      expect(options?.find(({ name }) => name === "style_snippet")).toMatchObject({
        description: localizedCopy("en-US", `commands.${type}.${key}.style_snippet_description`),
        autocomplete: true,
        required: false,
        max_length: IMAGE_STYLE_LENGTHS.name,
      });
    }
  });

  it("searches saved styles by purpose without exposing their prompt", async () => {
    const { interaction } = makeFakeInteraction({ guildId: "guild-1" });
    const respond = mock(async () => undefined);
    Object.assign(interaction, { respond });
    Object.assign(interaction.options, {
      getFocused: (full?: boolean) => (full ? { name: "style_snippet", value: "sketch" } : "sketch"),
    });
    const state = createPersonaFixture();
    track(spyOn(tomoriStateCache, "getCachedTomoriState").mockResolvedValue(state));
    const load = track(
      spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([
        { name: "Ink", purpose: "Sketches", prompt: "blue hatching" },
        { name: "Oil", purpose: "Portraits", prompt: "sketch" },
      ]),
    );
    const command = createConditioningInteractionCommand("punish", "bonk");
    await command.autocomplete(client, interaction as unknown as AutocompleteInteraction);
    expect(load).toHaveBeenCalledWith(state.server_id);
    expect(respond).toHaveBeenCalledWith([{ name: "Ink (Sketches)", value: "Ink" }]);
  });

  it("rejects a style when the user explicitly disables image generation before loading state or posting a gesture", async () => {
    const { interaction, calls } = makeFakeInteraction({ guild: { id: "guild-1" }, channel: { messages: {} } });
    Object.assign(interaction.options, {
      getUser: () => ({ id: "target-1" }),
      getBoolean: () => false,
      getString: (name: string) => (name === "style_snippet" ? "Ink" : null),
    });
    const load = track(spyOn(personaRepository, "loadState").mockResolvedValue(null));
    await createConditioningInteractionCommand("reward", "hug").execute(
      client,
      interaction as unknown as ChatInputCommandInteraction,
      createUserRow(),
      "en-US",
    );
    expect(load).not.toHaveBeenCalled();
    expect(calls.map(({ method }) => method)).toEqual(["reply"]);
    const reply = calls[0].args[0] as { flags: number; embeds: EmbedBuilder[] };
    expect(reply.flags).toBe(MessageFlags.Ephemeral);
    expect(reply.embeds[0].data.description).toBe(
      localizedCopy("en-US", "commands.conditioning.shared.style_requires_image"),
    );
  });

  it("renders every random title variant in every locale without losing embed classification", () => {
    const random = track(spyOn(Math, "random"));
    const failures = collectCaseFailures();
    for (const locale of RUNTIME_LOCALES) {
      for (const [actionKey, type] of Object.entries(CONDITIONING_ACTION_TYPES)) {
        const action = actionKey as keyof typeof CONDITIONING_ACTION_TYPES;
        const keys = CONDITIONING_ACTION_LOCALE_KEYS[action];
        const titleKeys = keys.embed_titles;
        titleKeys.forEach((key, index) => {
          random.mockReturnValue((index + 0.5) / titleKeys.length);
          failures.check(`${locale}/${action}/${key}`, () => {
            const embed = buildConditioningInteractionEmbed({
              locale,
              type,
              actionKey: action,
              actorLabel: "Juno",
              targetName: "Mirri",
              reasonText: "",
              footerKey: null,
            });
            expect(embed.data.title).toBe(localizedCopy(locale, key));
            expect(classifyProtocolTitle(embed.data.title)).toBe(type);
          });
        });
      }
    }
    failures.expectNoFailures();
  });
  it("posts text-only user gestures without loading personas, recording events, or triggering chat", async () => {
    const notice = track(spyOn(notices, "recordMinimalNoticeRef").mockResolvedValue(undefined));
    const loadSpy = track(spyOn(personaRepository, "loadState").mockResolvedValue(null));
    const recordSpy = track(spyOn(conditioningMemoryRepository, "recordEvent").mockResolvedValue(null));
    const chatSpy = track(spyOn(tomoriChatModule, "tomoriChat").mockResolvedValue("run"));
    const cases = [
      {
        execute: createConditioningInteractionCommand("reward", "headpat").execute,
        key: "commands.reward.headpat",
        member: { displayName: "Mirri" },
        name: "Mirri",
        withReason: true,
      },
      {
        execute: createConditioningInteractionCommand("punish", "bonk").execute,
        key: "commands.punish.bonk",
        member: { nick: "Juno" },
        name: "Juno",
        withReason: true,
      },
      { execute: executeFeed, key: "commands.reward.feed", member: null, name: "Bau", withReason: true },
      { execute: executeJail, key: "commands.punish.jail", member: null, name: "Bau", withReason: true },
      { execute: executePardon, key: "commands.reward.pardon", member: null, name: "Bau", withReason: true },
      {
        execute: createConditioningInteractionCommand("punish", "bite").execute,
        key: "commands.punish.bite",
        member: null,
        name: "Bau",
        withReason: false,
      },
    ];

    for (const testCase of cases) {
      notice.mockClear();
      const { interaction, calls } = makeFakeInteraction({ guild: { id: "guild-1" }, channel: { messages: {} } });
      Object.assign(interaction.options, {
        getUser: () => ({ id: "target-1", displayName: "Bau" }),
        getMember: () => testCase.member,
        getBoolean: () => false,
        getString: (name: string) =>
          name === "reason" && testCase.withReason ? "  being   helpful  " : name === "food" ? "cookies" : null,
      });

      await testCase.execute(client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");

      expect(calls.map((call) => call.method)).toEqual(["reply"]);
      const payload = calls[0].args[0] as ConditioningPost & { flags: number };
      const embed = payload.embeds[0].toJSON();
      const actionKey = testCase.key.split(".").pop() as ConditioningActionKey;
      expect(
        CONDITIONING_ACTION_LOCALE_KEYS[actionKey].embed_titles.map((key) => localizedCopy("en-US", key)),
      ).toContain(embed.title ?? "");
      const actionDescription = localizedCopy("en-US", `${testCase.key}.embed_description`, {
        user: `<@${interaction.user.id}>`,
        bot: "<@target-1>",
        food_text: " `cookies`",
      });
      expect(embed.description).toBe(actionDescription);
      if (testCase.withReason) {
        expect(notice).toHaveBeenCalledWith((await interaction.fetchReply()).id, {
          kind: "interaction_reason",
          body: "being helpful",
        });
      } else {
        expect(payload.components).toBeUndefined();
        expect(notice).not.toHaveBeenCalled();
      }
      expect(embed.footer?.text).toBe(
        testCase.withReason
          ? localizedCopy("en-US", "commands.conditioning.shared.user_footer", { bot: testCase.name })
          : undefined,
      );
      expect(payload.flags).toBe(MessageFlags.SuppressNotifications);
    }

    expect(loadSpy).not.toHaveBeenCalled();
    expect(recordSpy).not.toHaveBeenCalled();
    expect(chatSpy).not.toHaveBeenCalled();
  });

  it("keeps text-only reasons in the Reason button for every action and locale", async () => {
    track(spyOn(notices, "recordMinimalNoticeRef").mockResolvedValue(undefined));
    const failures = collectCaseFailures();
    const reason = "because of *kindness*.";
    for (const locale of RUNTIME_LOCALES) {
      for (const [actionKey, keys] of Object.entries(CONDITIONING_ACTION_LOCALE_KEYS)) {
        const { interaction, calls } = makeFakeInteraction({ guild: { id: "guild-1" }, channel: { messages: {} } });
        Object.assign(interaction.options, {
          getInteger: () => null,
          getBoolean: () => false,
          getUser: () => ({ id: "target-1", displayName: "Mirri" }),
          getMember: () => null,
          getString: (name: string) => (name === "reason" ? `  ${reason}  ` : name === "food" ? "cookies" : null),
        });
        const execute =
          actionKey === "feed"
            ? executeFeed
            : createConditioningInteractionCommand(
                keys.description.includes(".reward.") ? "reward" : "punish",
                actionKey as keyof typeof CONDITIONING_ACTION_LOCALE_KEYS,
              ).execute;
        await execute(client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), locale);

        failures.check(`${locale}/${actionKey}`, () => {
          const payload = calls[0].args[0] as ConditioningPost;
          const embed = payload.embeds[0].toJSON();
          expect(embed.description).toBe(
            localizedCopy(locale, keys.embed_description, {
              user: `<@${interaction.user.id}>`,
              bot: "<@target-1>",
              food_text: " `cookies`",
            }),
          );
          expect(payload.components?.[0].toJSON().components[0]).toMatchObject({
            custom_id: buildConditioningRouteId({ action: "reason", locale }),
          });
          expect(embed.footer?.text).toBe(
            localizedCopy(locale, "commands.conditioning.shared.user_footer", { bot: "Mirri" }),
          );
        });
      }
    }
    failures.expectNoFailures();
  });

  it("rejects selecting a user and persona together before recording or triggering chat", async () => {
    const recordSpy = track(spyOn(conditioningMemoryRepository, "recordEvent").mockResolvedValue(null));
    const chatSpy = track(spyOn(tomoriChatModule, "tomoriChat").mockResolvedValue("run"));
    const { interaction, calls } = makeFakeInteraction({ guild: { id: "guild-1" }, channel: { messages: {} } });
    Object.assign(interaction.options, {
      getUser: () => ({ id: "target-1", displayName: "Mirri" }),
      getString: (name: string) => (name === "persona" ? "1" : null),
    });

    await createConditioningInteractionCommand("punish", "bonk").execute(
      client,
      interaction as unknown as ChatInputCommandInteraction,
      createUserRow(),
      "en-US",
    );

    expect(calls.map((call) => call.method)).toEqual(["reply"]);
    const payload = calls[0].args[0] as { embeds: EmbedBuilder[]; flags: number };
    expect(payload.embeds[0].toJSON().description).toBe(
      localizedCopy("en-US", "commands.conditioning.shared.target_conflict_description"),
    );
    expect(payload.flags).toBe(MessageFlags.Ephemeral);
    expect(recordSpy).not.toHaveBeenCalled();
    expect(chatSpy).not.toHaveBeenCalled();
  });
});

function createInteraction(personaOption: string | null) {
  const replies: unknown[] = [];
  const channel = {
    id: "channel-1",
    messages: { fetch: async () => new Map() },
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
  };

  const { interaction } = makeFakeInteraction({
    channel,
    channelId: channel.id,
    guildId: "guild-1",
    memberPermissions: { has: (flag) => flag === PermissionFlagsBits.ManageGuild },
    guild: {
      id: "guild-1",
      members: { me: { id: "bot" }, cache: { get: () => ({ roles: { cache: [] } }) } },
      channels: { cache: { get: () => channel } },
    },
    options: {
      getString: (name: string) => (name === "persona" ? personaOption : null),
      getBoolean: () => false,
    },
    fetchReply: async () => ({
      id: "interaction-reply",
      channelId: channel.id,
      createdTimestamp: Date.now(),
      url: "https://discord.com/channels/guild-1/channel-1/interaction-reply",
      channel,
    }),
  });
  interaction.user.id = "user-1";
  Object.assign(interaction.options, { getUser: () => null });
  Object.assign(interaction, {
    deleteReply: async () => undefined,
    editReply: async (payload: unknown) => {
      replies.push(payload);
      return await interaction.fetchReply();
    },
    followUp: async (payload: unknown) => {
      replies.push(payload);
      return await interaction.fetchReply();
    },
  });
  return { replies, channel, interaction: interaction as unknown as ChatInputCommandInteraction };
}

// restrictedPersonaIds acts as the exclusion list when whitelistedPersonaIds is empty, so personas absent from it
// remain allowed.
function stubWorkspace(available: TomoriState[], blockedPersonaIds: number[] = []): ReturnType<typeof spyOn> {
  const availableIds = new Set(available.map((persona) => persona.persona_id));
  const restricted = [MAIN, ALTER, HIDDEN]
    .map((persona) => persona.persona_id)
    .filter((personaId) => !availableIds.has(personaId));

  track(spyOn(personaRepository, "loadState").mockResolvedValue(MAIN));
  track(spyOn(personaRepository, "loadAllForServer").mockResolvedValue([MAIN, ALTER, HIDDEN]));
  track(
    spyOn(whitelistCache, "getCachedWhitelistStatus").mockResolvedValue({
      isTriggerAllowed: true,
      hasActivePersonaWhitelist: true,
      whitelistedPersonaIds: [],
      restrictedPersonaIds: restricted,
    } as unknown as Awaited<ReturnType<typeof whitelistCache.getCachedWhitelistStatus>>),
  );
  track(
    spyOn(spotlightCache, "getCachedPersonalSpotlightStatus").mockResolvedValue(
      null as unknown as Awaited<ReturnType<typeof spotlightCache.getCachedPersonalSpotlightStatus>>,
    ),
  );
  track(
    spyOn(blockCache, "getCachedActiveBlocksForUser").mockResolvedValue(
      blockedPersonaIds.map((personaId) => ({
        server_id: 7,
        persona_id: personaId,
        user_disc_id: "user-1",
        block_type: "block",
        reason: "fixture",
        expires_at: new Date(Date.now() + 60 * 60 * 1000),
      })),
    ),
  );
  track(spyOn(tomoriChatModule, "tomoriChat").mockResolvedValue("run"));
  return track(spyOn(conditioningMemoryRepository, "recordEvent").mockResolvedValue(null));
}

const userData = { user_id: 55 } as UserRow;
const client = { user: { id: "bot" } } as unknown as Client;

describe("jail and pardon", () => {
  const releaseAt = new Date(Date.now() + 48 * 3_600_000);

  it.each([
    ["jail", 1, false, false, "general.errors.permission_denied_description"],
    ["pardon", null, false, false, "general.errors.permission_denied_description"],
    ["jail", 1, true, true, "commands.punish.jail.user_hours"],
    ["jail", 0, true, false, "commands.punish.jail.hours_description"],
    ["jail", 49, true, false, "commands.punish.jail.hours_description"],
  ] as const)("rejects %s with hours %p, manager %p and member target %p privately", async (action, hours, manager, member, key) => {
    const { interaction, calls } = makeFakeInteraction({
      guild: { id: "guild-1" },
      channel: { messages: {} },
      memberPermissions: { has: () => manager },
    });
    Object.assign(interaction.options, { getInteger: () => hours, getUser: () => (member ? { id: "member" } : null) });
    const load = track(spyOn(personaRepository, "loadState").mockResolvedValue(null));
    const execute = action === "jail" ? executeJail : executePardon;
    await execute(client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
    expect(load).not.toHaveBeenCalled();
    expect(calls.map((call) => call.method)).toEqual(["reply"]);
    const payload = calls[0].args[0] as { flags: number; embeds: EmbedBuilder[] };
    expect(payload.flags).toBe(MessageFlags.Ephemeral);
    expect(payload.embeds[0].data.description).toBe(localizedCopy("en-US", key));
  });

  it("lets any member make an untimed arrest with conditioning and a normal response", async () => {
    track(spyOn(notices, "recordMinimalNoticeRef").mockResolvedValue(undefined));
    const record = stubWorkspace([MAIN, ALTER]);
    record.mockResolvedValue({
      server_id: MAIN.server_id,
      persona_lineage_id: 102,
      conditioning_type: "punish",
      action_key: "jail",
      reason_text: "hiding snacks",
      reason_normalized: "hiding snacks",
      user_id: userData.user_id,
      actor_persona_id: null,
      count: 1,
    });
    const { interaction, replies } = createInteraction("2");
    Object.assign(interaction, { memberPermissions: null });
    Object.assign(interaction.options, {
      getInteger: () => null,
      getString: (key: string) => (key === "persona" ? "2" : key === "reason" ? "hiding snacks" : null),
    });
    const jail = track(spyOn(personaJailRepository, "jail").mockResolvedValue({ created: true, releaseAt }));
    await executeJail(client, interaction, userData, "en-US");
    expect(jail).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ actionKey: "jail", reason: "hiding snacks" }));
    expect(tomoriChatModule.tomoriChat).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedPersonaId: 2,
        conditioningInteraction: { actorType: "user", type: "punish", action: "jail", textOnly: true },
      }),
    );
    expect((replies[0] as ConditioningPost).embeds[0].data.footer?.text).toBe(
      localizedCopy("en-US", "commands.conditioning.shared.punish_footer", { bot: ALTER.persona_nickname }),
    );
  });

  it("rejects partial persona IDs before starting a sentence", async () => {
    const record = stubWorkspace([MAIN, ALTER]);
    const { interaction, replies } = createInteraction("2more");
    Object.assign(interaction.options, { getInteger: () => 1 });
    const jail = track(spyOn(personaJailRepository, "jail").mockResolvedValue({ created: true, releaseAt }));
    await executeJail(client, interaction, userData, "en-US");
    expect(jail).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect((replies[0] as ConditioningPost).embeds[0].data.description).toBe(
      localizedCopy("en-US", "general.errors.invalid_option_description"),
    );
  });

  it.each([false, true])("jails silently with a duration footer and illustration %p", async (illustrated) => {
    const record = stubWorkspace([MAIN, ALTER]);
    const { interaction, webhook } = createWebhookInteraction(async () => ({ id: "arrest", channelId: "channel-1" }));
    Object.assign(interaction, { appPermissions: { has: () => true } });
    Object.assign(interaction.options, {
      getInteger: () => 48,
      getBoolean: () => illustrated,
      getString: (key: string) => (key === "persona" ? "2" : key === "reason" && illustrated ? "hiding snacks" : null),
    });
    const jail = track(spyOn(personaJailRepository, "jail").mockResolvedValue({ created: true, releaseAt }));
    const illustrate = track(
      spyOn(illustrations, "illustrateInteraction").mockResolvedValue({
        image: {
          buffer: Buffer.from("drawing"),
          filename: "arrest.png",
          source: { provider: "google", model: "illustrator" },
          prompt: "arrest",
          metricKey: "illustrator",
          referencedIdentities: [],
        },
      }),
    );
    track(spyOn(generatedImages, "recordGeneratedImage").mockResolvedValue(undefined));
    await executeJail(client, interaction, userData, "en-US");
    expect(jail).toHaveBeenCalledWith("guild-1", 2, "channel-1", 55, 48, illustrated ? "hiding snacks" : "");
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ actionKey: "jail", personaLineageId: 102 }));
    expect(tomoriChatModule.tomoriChat).not.toHaveBeenCalled();
    const post = (webhook.send.mock.calls[0] as unknown[])[0] as ConditioningPost;
    expect(post.embeds[0].data.footer?.text).toBe(
      localizedCopy("en-US", "commands.punish.jail.footer", {
        duration: formatLocalizedDuration(48 * 3_600_000, "en-US"),
      }),
    );
    expect(illustrate).toHaveBeenCalledTimes(illustrated ? 1 : 0);
    expect(post.embeds[0].data.image?.url).toBe(illustrated ? "attachment://arrest.png" : undefined);
  });

  it.each([
    "jail",
    "pardon",
  ])("rejects a duplicate %s before spending quota or recording conditioning", async (action) => {
    const record = stubWorkspace([MAIN, ALTER]);
    const { interaction, calls, webhook } = createWebhookInteraction(async () => ({ id: "unexpected" }));
    Object.assign(interaction.options, { getInteger: () => 48, getBoolean: () => true });
    track(spyOn(personaJailRepository, "jail").mockResolvedValue({ created: false, releaseAt }));
    track(spyOn(personaJailRepository, "release").mockResolvedValue(null));
    const illustrate = track(spyOn(illustrations, "illustrateInteraction"));
    await (action === "jail" ? executeJail : executePardon)(client, interaction, userData, "en-US");
    expect(calls[0]).toMatchObject({ method: "deferReply", payload: { flags: MessageFlags.Ephemeral } });
    expect((calls[1].payload as ConditioningPost).embeds[0].data.description).toBe(
      localizedCopy(
        "en-US",
        action === "jail" ? "commands.punish.jail.duplicate_description" : "commands.reward.pardon.free_description",
        { bot: ALTER.persona_nickname, time: `<t:${Math.floor(releaseAt.getTime() / 1000)}:R>` },
      ),
    );
    expect(illustrate).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(webhook.send).not.toHaveBeenCalled();
    expect(tomoriChatModule.tomoriChat).not.toHaveBeenCalled();
  });

  it("suggests only jailed accessible personas and releases the selected persona without a reward memory", async () => {
    const record = stubWorkspace([MAIN, ALTER]);
    const { interaction } = createInteraction("2");
    const respond = mock(async () => undefined);
    Object.assign(interaction, { respond });
    Object.assign(interaction.options, { getFocused: (full: boolean) => (full ? { name: "persona" } : "") });
    track(spyOn(tomoriStateCache, "getCachedTomoriState").mockResolvedValue(MAIN));
    track(
      spyOn(tomoriStateCache, "getCachedAllPersonas")
        .mockResolvedValueOnce([MAIN, { ...ALTER, jailed_until: releaseAt }, { ...HIDDEN, jailed_until: releaseAt }])
        .mockResolvedValue([MAIN, ALTER]),
    );
    track(spyOn(userRepository, "loadByDiscordId").mockResolvedValue(createUserRow()));
    await autocompletePardon(client, interaction as unknown as AutocompleteInteraction);
    expect(respond).toHaveBeenCalledWith([{ name: ALTER.persona_nickname, value: "2" }]);
    track(
      spyOn(personaJailRepository, "release").mockResolvedValue({
        persona_id: 2,
        channel_disc_id: interaction.channelId,
        jailed_by_disc_id: "warden",
        reason: "hiding snacks",
        jailed_at: new Date(releaseAt.getTime() - 48 * 3_600_000),
        release_at: releaseAt,
        released_at: new Date(releaseAt.getTime() - 45 * 3_600_000),
      }),
    );
    await executePardon(client, interaction, userData, "en-US");
    expect(record).not.toHaveBeenCalled();
    expect(tomoriChatModule.tomoriChat).toHaveBeenCalledTimes(1);
    expect(tomoriChatModule.tomoriChat).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedPersonaId: 2,
        message: expect.objectContaining({ channelId: interaction.channelId }),
        manualSystemPrompt: expect.stringMatching(/user-1.*3.*2.*warden.*hiding snacks/),
      }),
    );
  });
});

describe("conditioning persona resolution", () => {
  it("rejects a deleted style before saving conditioning, generating an image or starting chat", async () => {
    const record = stubWorkspace([MAIN, ALTER]);
    const { interaction, replies } = createInteraction("2");
    Object.assign(interaction.options, {
      getBoolean: (name: string) => name === "generate_image",
      getString: (name: string) => (name === "style_snippet" ? "Ink" : name === "persona" ? "2" : null),
    });
    track(spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([]));
    const illustrate = track(spyOn(illustrations, "illustrateInteraction"));
    await createConditioningInteractionCommand("reward", "hug").execute(client, interaction, createUserRow(), "en-US");
    expect(record).not.toHaveBeenCalled();
    expect(illustrate).not.toHaveBeenCalled();
    expect(tomoriChatModule.tomoriChat).not.toHaveBeenCalled();
    expect(replies).toHaveLength(1);
    expect((replies[0] as { embeds: EmbedBuilder[] }).embeds[0].data.description).toBe(
      localizedCopy("en-US", "tools.generate_image.style_unavailable"),
    );
  });

  it("acknowledges before persona reads and conditioning writes", async () => {
    const record = stubWorkspace([MAIN, ALTER]);
    const { interaction } = createInteraction("2");
    track(
      spyOn(personaRepository, "loadState").mockImplementation(async () => {
        expect(interaction.deferred).toBe(true);
        return MAIN;
      }),
    );
    record.mockImplementation(async () => {
      expect(interaction.deferred).toBe(true);
      return null;
    });

    await createConditioningInteractionCommand("reward", "headpat").execute(client, interaction, userData, "en-US");
    expect(record).toHaveBeenCalledTimes(1);
  });
  it("anchors human reward and punish turns to their interaction rather than later channel messages", async () => {
    stubWorkspace([MAIN, ALTER]);
    const chatSpy = track(spyOn(tomoriChatModule, "tomoriChat").mockResolvedValue("run"));
    for (const type of ["reward", "punish"] as const) {
      const { interaction, channel } = createInteraction("2");
      const message = { id: "unrelated-later-message", channel };
      Object.assign(channel.messages, {
        fetch: async () => new Collection([[message.id, message]]),
      });
      await createConditioningInteractionCommand(type, type === "reward" ? "headpat" : "bonk").execute(
        client,
        interaction,
        userData,
        "en-US",
      );
      expect(chatSpy.mock.calls.at(-1)?.[0]).toMatchObject({
        message: { id: "interaction-reply" },
        selectedPersonaId: 2,
        conditioningInteraction: { actorType: "user", type, textOnly: true },
      });
      const item = chatSpy.mock.calls.at(-1)?.[0].injectedContextItems?.[0];
      const text = item?.parts.map((part) => (part.type === "text" ? part.text : "")).join("") ?? "";
      expect(item?.role).toBe("user");
      expect(text).toContain(interaction.user.id);
      expect(text).toContain(ALTER.persona_nickname);
      expect(item?.messageId).toBe((await interaction.fetchReply()).id);
      expect(text).not.toContain(message.id);
    }
  });
  it("records against the named persona when the submitted id is eligible", async () => {
    const recordSpy = stubWorkspace([MAIN, ALTER]);
    const { execute } = createConditioningInteractionCommand("punish", "bite");
    const { interaction } = createInteraction("2");

    await execute(client, interaction, userData, "en-US");

    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy.mock.calls[0][0]).toMatchObject({ personaLineageId: 102, conditioningType: "punish" });
  });

  it("writes nothing when the submitted value is not a number", async () => {
    const recordSpy = stubWorkspace([MAIN, ALTER]);
    const { execute } = createConditioningInteractionCommand("punish", "bite");
    const { interaction } = createInteraction("not-an-id");

    await execute(client, interaction, userData, "en-US");

    expect(recordSpy).not.toHaveBeenCalled();
  });

  it("writes nothing when the submitted id does not exist", async () => {
    const recordSpy = stubWorkspace([MAIN, ALTER]);
    const { execute } = createConditioningInteractionCommand("punish", "bite");
    const { interaction } = createInteraction("9999");

    await execute(client, interaction, userData, "en-US");

    expect(recordSpy).not.toHaveBeenCalled();
  });

  it("writes nothing when the submitted id names a persona the actor may not trigger", async () => {
    // HIDDEN exists in the workspace but is outside this actor's whitelist, so a hand-typed id
    // for it must be refused rather than silently accepted or downgraded to the main persona.
    const recordSpy = stubWorkspace([MAIN, ALTER]);
    const { execute } = createConditioningInteractionCommand("punish", "bite");
    const { interaction } = createInteraction("3");

    await execute(client, interaction, userData, "en-US");

    expect(recordSpy).not.toHaveBeenCalled();
  });

  it("resolves through the fallback chain when the option is omitted", async () => {
    const recordSpy = stubWorkspace([MAIN, ALTER]);
    const { execute } = createConditioningInteractionCommand("reward", "headpat");
    const { interaction } = createInteraction(null);

    await execute(client, interaction, userData, "en-US");

    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy.mock.calls[0][0]).toMatchObject({ personaLineageId: 101, conditioningType: "reward" });
  });

  it("answers a blocked user publicly with the persona ignoring them until the block ends, recording and triggering nothing", async () => {
    const recordSpy = stubWorkspace([MAIN, ALTER], [ALTER.persona_id as number]);
    const chatSpy = track(spyOn(tomoriChatModule, "tomoriChat").mockResolvedValue("run"));
    const blocks = await blockCache.getCachedActiveBlocksForUser(7, "user-1");
    const expiresAt = Math.floor(blocks[0].expires_at.getTime() / 1000);
    const { interaction, replies } = createInteraction("2");

    await createConditioningInteractionCommand("reward", "headpat").execute(client, interaction, userData, "en-US");

    expect(replies).toHaveLength(1);
    const payload = replies[0] as { embeds: EmbedBuilder[]; flags: number };
    const embed = payload.embeds[0].toJSON();
    const bot = ALTER.persona_nickname;
    expect(embed.title).toBe(localizedCopy("en-US", "commands.conditioning.shared.ignored_title", { bot }));
    expect(embed.description).toBe(
      `${localizedCopy("en-US", CONDITIONING_ACTION_LOCALE_KEYS.headpat.ignored_description, { bot })}\n-# ${localizedCopy(
        "en-US",
        "commands.conditioning.shared.ignored_until",
        { bot, time: `<t:${expiresAt}:R>` },
      )}`,
    );
    expect(payload.flags).toBe(MessageFlags.SuppressNotifications);
    expect(recordSpy).not.toHaveBeenCalled();
    expect(chatSpy).not.toHaveBeenCalled();
  });
});

function createWebhookInteraction(send: () => Promise<unknown>) {
  const base = createInteraction("2");
  const webhook = { id: "invoker-hook", send: mock(send), delete: mock(async () => undefined) };
  const member = {
    displayName: "Juno",
    roles: { cache: [] },
    user: {},
    displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png",
  };
  const guild = base.interaction.guild as unknown as { members: { cache: { get: () => unknown } } };
  guild.members.cache.get = () => member;
  Object.assign(base.channel, {
    type: ChannelType.GuildText,
    guild: base.interaction.guild,
    guildId: "guild-1",
    createWebhook: mock(async () => webhook),
  });
  const calls: { method: string; payload?: unknown }[] = [];
  Object.assign(base.interaction, {
    deferReply: async (payload: unknown) => {
      calls.push({ method: "deferReply", payload });
      Object.assign(base.interaction, { deferred: true });
    },
    editReply: async (payload: unknown) => {
      calls.push({ method: "editReply", payload });
      return { id: "ack" };
    },
    deleteReply: async () => {
      calls.push({ method: "deleteReply" });
    },
    followUp: async (payload: unknown) => {
      calls.push({ method: "followUp", payload });
      return { id: "fallback-follow-up", channel: base.channel };
    },
  });
  return { ...base, webhook, calls };
}

describe("conditioning delivery as the invoker", () => {
  it("illustrates each new manual gesture and keeps the receiving persona's reply text-only", async () => {
    stubWorkspace([MAIN, ALTER]);
    const illustrate = track(
      spyOn(illustrations, "illustrateInteraction").mockResolvedValue({
        image: {
          buffer: Buffer.from("drawing"),
          filename: "hug.png",
          source: { provider: "google", model: "illustrator" },
          prompt: "hug",
          metricKey: "illustrator",
          referencedIdentities: [],
        },
      }),
    );
    track(spyOn(generatedImages, "recordGeneratedImage").mockResolvedValue(undefined));
    const command = createConditioningInteractionCommand("reward", "hug");
    for (const id of ["first-hug", "second-hug"]) {
      const { interaction, webhook } = createWebhookInteraction(async () => ({ id, channelId: "channel-1" }));
      Object.assign(interaction, { id: `command-${id}`, appPermissions: { has: () => true } });
      Object.assign(interaction.options, { getBoolean: () => null });
      await command.execute(client, interaction, userData, "en-US");
      expect(webhook.send).toHaveBeenCalledWith(expect.objectContaining({ files: [expect.anything()] }));
      expect(tomoriChatModule.tomoriChat).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.objectContaining({ id }),
          conditioningInteraction: expect.objectContaining({ textOnly: true }),
        }),
      );
    }
    expect(illustrate).toHaveBeenCalledTimes(2);
  });

  it("offers Reason next to Image Error and restricts the image provider detail to its owner", async () => {
    stubWorkspace([MAIN, ALTER]);
    const notice = track(spyOn(notices, "recordMinimalNoticeRef").mockResolvedValue(undefined));
    const locale = "en-US";
    const reason = "sharing snacks";
    const raw = "private upstream diagnostic";
    const id = "300000000000000003";
    const { interaction, webhook, calls } = createWebhookInteraction(async () => ({ id, channelId: "channel-1" }));
    Object.assign(interaction, { appPermissions: { has: () => true } });
    Object.assign(interaction.options, {
      getBoolean: (key: string) => key === "generate_image",
      getString: (key: string) => (key === "persona" ? "2" : key === "reason" ? reason : null),
    });
    track(spyOn(userCache, "getCachedUserRow").mockResolvedValue(null));
    track(
      spyOn(GenerateImageTool.prototype, "generate").mockImplementation(async (_input, context, onDetail) => {
        onDetail?.(
          buildRestrictedErrorDetail(raw, { textCredentialSource: "personal", triggererDiscId: context.userId }),
        );
        return createProviderToolFailure(new Error(raw), { locale, provider: "google", credentialScope: "personal" });
      }),
    );
    await createConditioningInteractionCommand("reward", "hug").execute(client, interaction, createUserRow(), locale);
    expect(tomoriChatModule.tomoriChat).toHaveBeenCalledWith(
      expect.objectContaining({ conditioningInteraction: expect.objectContaining({ textOnly: false }) }),
    );
    const post = (webhook.send.mock.calls[0] as unknown[])[0] as ConditioningPost;
    expect(post.embeds[0].data.description).not.toContain(reason);
    expect(notice).toHaveBeenCalledWith(id, { kind: "interaction_reason", body: reason });
    expect(post.embeds[0].data.description).toContain(
      localizedCopy(locale, "commands.conditioning.shared.image_unavailable"),
    );
    expect(post.embeds[0].data.image).toBeUndefined();
    expect(post.files).toBeUndefined();
    expect(post.withComponents).toBe(true);
    expect(JSON.stringify({ post, calls })).not.toContain(raw);
    const [reasonButton, button] = post.components?.[0].toJSON().components ?? [];
    expect(reasonButton).toMatchObject({
      custom_id: buildConditioningRouteId({ action: "reason", locale }),
      label: localizedCopy(locale, "commands.conditioning.shared.reason_button"),
    });
    if (!button || !("custom_id" in button)) throw new Error("Missing image error button");
    expect(button.label).toBe(localizedCopy(locale, "commands.conditioning.shared.image_error_button"));

    const registry = new InteractionRouteRegistry([createConditioningInteractionRoute()]);
    for (const viewer of [interaction.user.id, "other-viewer"]) {
      const click = createRouteInteraction({ customId: button.custom_id, isManager: false });
      click.user.id = viewer;
      Object.assign(click.message, { id });
      const detail = createRouteInteraction({ customId: "error_full_detail", isManager: false });
      detail.user.id = viewer;
      const open = detail as unknown as ButtonInteraction;
      const handlers: Array<(interaction: ButtonInteraction) => Promise<void>> = [];
      click.fetchReply = async () => ({
        id: "error-reply",
        createdTimestamp: Date.now(),
        createMessageComponentCollector: ({ filter }: { filter: (interaction: ButtonInteraction) => boolean }) => ({
          on(event: string, listener: (interaction: ButtonInteraction) => Promise<void>) {
            if (event === "collect" && filter(open)) handlers.push(listener);
          },
        }),
      });
      await registry.dispatch(client, click as unknown as ButtonInteraction);
      expect(click.replies[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
      const reply = click.replies[0] as ConditioningPost;
      expect(reply.embeds[0].data.description).toBeTruthy();
      expect(JSON.stringify(reply)).not.toContain(raw);
      expect(reply.components?.[0].toJSON().components).toContainEqual(
        expect.objectContaining({
          custom_id: detail.customId,
          label: localizedCopy(locale, "genai.error_detail.button"),
        }),
      );
      expect(handlers).toHaveLength(1);
      await handlers[0](open);
      if (viewer === interaction.user.id) {
        expect(detail.calls[0].method).toBe("showModal");
        expect(JSON.stringify(detail.calls[0].payload)).toContain(raw);
      } else {
        expect(detail.replies[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
        expect(JSON.stringify(detail.calls)).not.toContain(raw);
      }
    }
  });

  it("illustrates food by default with the invoker's credentials and chosen style", async () => {
    const actor = createUserRow();
    const target = createUserRow({ user_disc_id: "200000000000000003" });
    const { interaction, webhook, calls } = createWebhookInteraction(async () => ({ id: "illustration" }));
    Object.assign(interaction.options, {
      getBoolean: () => null,
      getString: (name: string) => (name === "food" ? "cookies" : name === "style_snippet" ? "ink" : null),
      getUser: () => ({ id: target.user_disc_id, displayName: "Juno" }),
      getMember: () => null,
    });
    Object.assign(interaction, {
      appPermissions: { has: (permission: bigint) => permission === PermissionFlagsBits.AttachFiles },
    });
    track(spyOn(personaRepository, "loadState").mockResolvedValue(createPersonaFixture()));
    track(spyOn(userCache, "getCachedUserRow").mockResolvedValue(target));
    track(
      spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([
        { name: "Ink", purpose: "Sketches", prompt: "blue hatching" },
      ]),
    );
    const illustrate = track(spyOn(illustrations, "illustrateInteraction"));
    const record = track(spyOn(conditioningMemoryRepository, "recordEvent").mockResolvedValue(null));
    const chat = track(spyOn(tomoriChatModule, "tomoriChat").mockResolvedValue("run"));
    const usage = track(spyOn(generatedImages, "recordGeneratedImage").mockResolvedValue(undefined));
    const generate = track(
      spyOn(GenerateImageTool.prototype, "generate").mockResolvedValue({
        buffer: Buffer.from("drawing"),
        filename: "art.png",
        source: { provider: "google", model: "illustrator" },
        prompt: "cookies",
        metricKey: "illustrator",
        referencedIdentities: [],
      }),
    );
    await executeFeed(client, interaction, actor, "en-US");
    expect(calls.map(({ method }) => method)).toEqual(["deferReply", "editReply"]);
    expect(illustrate.mock.calls[0][1].styleSnippet).toBe("Ink");
    const [request, context] = generate.mock.calls[0];
    expect(request).not.toHaveProperty("model");
    expect(context.userId).toBe(interaction.user.id);
    expect(context.internalUserId).toBe(actor.user_id);
    const post = (webhook.send.mock.calls[0] as unknown[])[0] as ConditioningPost;
    expect(post.embeds[0].data.image?.url).toBe("attachment://art.png");
    expect(post.files?.[0].name).toBe("art.png");
    expect(post.components).toBeUndefined();
    expect(usage.mock.calls[0][1]).toBe("illustration");
    expect(record).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
  });

  it("posts through a deleted single-use webhook credited to the invoker and anchors the turn to it", async () => {
    stubWorkspace([MAIN, ALTER]);
    const chatSpy = track(spyOn(tomoriChatModule, "tomoriChat").mockResolvedValue("run"));
    const { interaction, channel, webhook, calls } = createWebhookInteraction(async () => ({
      id: "webhook-message",
      channel,
    }));

    await createConditioningInteractionCommand("punish", "bonk").execute(client, interaction, userData, "en-US");

    expect(calls.map((call) => call.method)).toEqual(["deferReply", "editReply"]);
    expect(calls[0].payload).toEqual({ flags: MessageFlags.Ephemeral });
    const ack = calls[1].payload as { embeds: EmbedBuilder[] };
    expect(ack.embeds[0].toJSON().description).toBe(
      localizedCopy("en-US", "commands.conditioning.shared.sent_description"),
    );
    expect(webhook.send).toHaveBeenCalledTimes(1);
    expect(webhook.delete).toHaveBeenCalledTimes(1);
    expect(getCachedImpersonatedUserIdForWebhook(webhook.id)).toBe("user-1");
    expect(chatSpy.mock.calls.at(-1)?.[0]).toMatchObject({ message: { id: "webhook-message" } });

    const posted = {
      webhookId: webhook.id,
      guildId: "guild-1",
      channelId: channel.id,
      channel,
      author: { username: "Juno" },
    } as unknown as Message;
    expect(await verifyMessageWebhook(posted)).toBe(true);
    const personaByNickname = new Map([
      ["main", MAIN],
      ["alter", ALTER],
    ]);
    expect(resolveReferencedWebhookTarget(posted, personaByNickname)).toEqual({
      replyPersona: null,
      impersonatedUserId: null,
    });
  });

  it("falls back to a public follow-up and still deletes the webhook when the webhook cannot post", async () => {
    stubWorkspace([MAIN, ALTER]);
    const chatSpy = track(spyOn(tomoriChatModule, "tomoriChat").mockResolvedValue("run"));
    const { interaction, webhook, calls } = createWebhookInteraction(async () => {
      throw new Error("fixture send failure");
    });

    await createConditioningInteractionCommand("reward", "headpat").execute(client, interaction, userData, "en-US");

    expect(calls.map((call) => call.method)).toEqual(["deferReply", "deleteReply", "followUp"]);
    expect((calls[2].payload as { flags: number }).flags).toBe(MessageFlags.SuppressNotifications);
    expect(webhook.delete).toHaveBeenCalledTimes(1);
    expect(chatSpy.mock.calls.at(-1)?.[0]).toMatchObject({ message: { id: "fallback-follow-up" } });
  });
});
