import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import {
  Collection,
  DiscordAPIError,
  escapeMarkdown,
  type EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Message,
} from "discord.js";
import { execute } from "@/commands/respond";
import { autocomplete as completeSkill, execute as executeSkill } from "@/commands/skill";
import * as chat from "@/events/messageCreate/tomoriChat";
import { type ServerSkill, SERVER_SKILL_LENGTHS } from "@/types/serverSkill";
import * as personaCache from "@/utils/cache/tomoriStateCache";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { invalidateWhitelistCache } from "@/utils/cache/channelWhitelistCache";
import { invalidatePersonalSpotlightCache } from "@/utils/cache/personalSpotlightCache";
import { invalidateAllPersonaUserBlockCacheForServer } from "@/utils/cache/personaUserBlockCache";
import {
  cooldownRepository,
  llmModelRepo,
  personaRepository,
  personaUserBlockRepository,
  userRepository,
  whitelistRepository,
} from "@/utils/db/repositories";
import { getStarterSkills } from "@/utils/skills/starterSkills";
import { getDiscordTextLength } from "@/utils/text/discordTextLimits";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createLlmRow, createPersona, createUserRow } from "../../helpers/fixtures";
import { makeFakeInteraction, type FakeCall } from "../../helpers/fakeInteraction";
import { expectForEveryLocale, localizedCopy, RUNTIME_LOCALES } from "../../helpers/localeCases";

const guildId = "100000000000000001";
const channelId = "100000000000000002";
const persona = createPersona({ persona_id: 1 });

beforeAll(initializeLocalizer);
beforeEach(() => {
  invalidateWhitelistCache(guildId);
  invalidateWhitelistCache("fake_user_id");
  invalidatePersonalSpotlightCache(persona.server_id);
  invalidateAllPersonaUserBlockCacheForServer(persona.server_id);
  spyOn(personaUserBlockRepository, "loadActiveBlocksForUser").mockResolvedValue([]);
  spyOn(personaRepository, "loadState").mockResolvedValue(persona);
  spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona]);
  spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValue({
    isOnCooldown: false,
    remainingSeconds: 0,
    cooldownType: 0,
  });
  spyOn(userRepository, "serverHasPersonalSpotlights").mockResolvedValue(false);
  spyOn(chat, "tomoriChat").mockResolvedValue("ignore");
  spyOn(cooldownRepository, "setMessageTriggerCooldownWithWhitelist").mockResolvedValue(undefined);
  spyOn(whitelistRepository, "checkChannelWhitelist").mockResolvedValue({
    hasActiveWhitelist: false,
    hasActiveChannelWhitelist: false,
    isChannelWhitelisted: false,
    hasActiveRoleWhitelist: false,
    isRoleWhitelisted: false,
    hasActivePersonaWhitelist: false,
    isTriggerAllowed: true,
    hasChannelCooldownOverride: false,
  });
});
afterEach(() => {
  mock.restore();
  invalidateWhitelistCache(guildId);
  invalidateWhitelistCache("fake_user_id");
  invalidatePersonalSpotlightCache(persona.server_id);
});

function invocation(
  voice: boolean,
  connect: boolean,
  error?: Error,
  me: object = { isCommunicationDisabled: () => false },
) {
  const fetch = mock(async (): Promise<Collection<string, Message>> => {
    if (error) throw error;
    return new Collection();
  });
  const channel = {
    id: channelId,
    isThread: () => false,
    isVoiceBased: () => voice,
    permissionsFor: () => ({ has: (bit: bigint) => bit !== PermissionFlagsBits.Connect || connect }),
    messages: { fetch },
  };
  const fake = makeFakeInteraction({
    channel,
    channelId,
    guildId,
    guild: { id: guildId, members: { me }, channels: { cache: new Map([[channelId, channel]]) } },
  });
  const editReply = fake.interaction.editReply;
  fake.interaction.editReply = async (...args) => {
    await editReply(...args);
    fake.interaction.replied = true;
  };
  const deleteReply = mock(async () => {
    fake.calls.push({ method: "deleteReply", args: [] });
  });
  return {
    ...fake,
    fetch,
    deleteReply,
    interaction: Object.assign(fake.interaction, { deleteReply }) as unknown as ChatInputCommandInteraction,
  };
}

function description(calls: FakeCall[]): string | undefined {
  const payload = calls.find((call) => call.method === "reply" || call.method === "editReply")?.args[0] as {
    embeds: EmbedBuilder[];
  };
  return payload?.embeds[0]?.toJSON().description;
}

describe("/respond history permissions", () => {
  it("explains missing Connect before fetching voice-channel history", async () => {
    const { interaction, calls, fetch } = invocation(true, false);
    await execute({} as Client, interaction, createUserRow(), "en-US");
    expect(fetch).not.toHaveBeenCalled();
    expect(description(calls)).toBe(localizedCopy("en-US", "general.errors.channel_missing_permissions_description"));
  });

  it("fetches text history without Connect and voice history with Connect", async () => {
    for (const voice of [false, true]) {
      const { interaction, calls, fetch } = invocation(voice, voice);
      await execute({} as Client, interaction, createUserRow(), "en-US");
      expect(fetch).toHaveBeenCalled();
      expect(description(calls)).toBe(localizedCopy("en-US", "commands.respond.no_messages_description"));
    }
  });

  it("explains REST access rejections even when cached permissions allow history", async () => {
    for (const code of [50001, 50013]) {
      const error = new DiscordAPIError(
        { code, message: "Rejected" },
        code,
        403,
        "GET",
        "https://discord.com/api/v10/channels/100000000000000002/messages",
        {},
      );
      const { interaction, calls } = invocation(true, true, error);
      await execute({} as Client, interaction, createUserRow(), "en-US");
      expect(description(calls)).toBe(localizedCopy("en-US", "general.errors.channel_missing_permissions_description"));
    }
  });

  it("leaves unrelated fetch failures to the command error handler", async () => {
    const error = new Error("Network failure");
    const { interaction } = invocation(false, false, error);
    await expect(execute({} as Client, interaction, createUserRow(), "en-US")).rejects.toBe(error);
  });
});

describe("/respond delivery blocks", () => {
  it("tells the invoker the bot is timed out instead of starting a turn admission would drop", async () => {
    const until = Date.now() + 3_600_000;
    const { interaction, calls, fetch } = invocation(false, true, undefined, {
      isCommunicationDisabled: () => true,
      communicationDisabledUntilTimestamp: until,
    });

    await execute({} as Client, interaction, createUserRow(), "en-US");

    expect(calls.map((call) => call.method)).not.toContain("deferReply");
    expect(fetch).not.toHaveBeenCalled();
    expect(chat.tomoriChat).not.toHaveBeenCalled();
    expect(description(calls)).toBe(
      localizedCopy("en-US", "commands.shared.send_blocked.timed_out_description", {
        time: `<t:${Math.floor(until / 1000)}:f>`,
      }),
    );
  });
});

describe("/respond and /skill invocation options", () => {
  const alter = createPersona({ persona_id: 2, persona_nickname: "Juno", is_alter: true });
  const latestMessage = {
    id: "latest-message",
    author: { id: "bot", username: "Mirri", bot: true },
    content: "A reply to continue.",
    embeds: [],
    webhookId: null,
  } as unknown as Message;
  const client = { user: { id: "bot" } } as Client;

  function responseInvocation(strings: Record<string, string> = {}, reasoning: boolean | null = null) {
    const fixture = invocation(false, true);
    fixture.fetch.mockResolvedValue(new Collection([[latestMessage.id, latestMessage]]));
    Object.assign(fixture.interaction, {
      options: {
        getString: (name: string) => strings[name] ?? null,
        getBoolean: (name: string) => (name === "reasoning" ? reasoning : null),
      },
    });
    return fixture;
  }

  const skill: ServerSkill = { skill_id: 52, name: "Catch Up", purpose: "", prompt: "Recap this chat. {input}" };

  it("finds skills beyond the first 25 options and rechecks the selected ID before running", async () => {
    spyOn(personaCache, "getCachedTomoriState").mockResolvedValue(persona);
    const skills = Array.from({ length: 30 }, (_, i) => ({
      ...skill,
      skill_id: i + 1,
      name: `Catch up ${i + 1}`,
      purpose: "x".repeat(SERVER_SKILL_LENGTHS.purpose),
    }));
    const list = spyOn(skillRepository, "list").mockResolvedValue([...skills, skill]);
    const respond = mock(async (_choices: { name: string; value: string }[]) => {});
    const picker = {
      guildId,
      locale: "en-US",
      options: { getFocused: (full: boolean) => (full ? { name: "skill" } : "CATCH UP") },
      respond,
    } as unknown as AutocompleteInteraction;
    await completeSkill(client, picker);
    const choices = respond.mock.calls[0][0];
    expect(choices).toHaveLength(25);
    expect(choices[0].value).toBe(`skill:${skill.skill_id}`);

    list.mockResolvedValue([{ ...skill, skill_id: 99 }]);
    const { interaction, calls, fetch } = responseInvocation({ skill: choices[0].value });
    await executeSkill(client, interaction, createUserRow(), "en-US");
    expect(description(calls)).toBe(localizedCopy("en-US", "commands.skills.stale_description"));
    expect(fetch).not.toHaveBeenCalled();
    expect(chat.tomoriChat).not.toHaveBeenCalled();
  });

  it("starts each skill choice with its name and prompt within Discord's choice limit in every locale", async () => {
    spyOn(personaCache, "getCachedTomoriState").mockResolvedValue(persona);
    const longest: ServerSkill = {
      skill_id: 99,
      name: "名".repeat(SERVER_SKILL_LENGTHS.name),
      purpose: "",
      prompt: `{input}\n\n${"語".repeat(SERVER_SKILL_LENGTHS.prompt - 9)}`,
    };
    const list = spyOn(skillRepository, "list");
    const choicesByLocale = new Map<string, { name: string; value: string }[]>();
    for (const locale of RUNTIME_LOCALES) {
      const starters = getStarterSkills(locale).map((starter, i) => ({ ...starter, skill_id: i + 1 }));
      list.mockResolvedValue([...starters, longest]);
      const respond = mock(async (_choices: { name: string; value: string }[]) => {});
      const picker = {
        guildId,
        locale,
        options: { getFocused: (full: boolean) => (full ? { name: "skill" } : "") },
        respond,
      } as unknown as AutocompleteInteraction;
      await completeSkill(client, picker);
      choicesByLocale.set(locale, respond.mock.calls[0][0]);
    }

    expectForEveryLocale((locale) => {
      const separator = localizedCopy(locale, "commands.skill.choice_separator");
      const skills = [...getStarterSkills(locale), longest];
      const choices = choicesByLocale.get(locale) ?? [];
      expect(choices).toHaveLength(skills.length);
      for (const [i, choice] of choices.entries()) {
        expect(getDiscordTextLength(choice.name)).toBeLessThanOrEqual(100);
        expect(choice.name.startsWith(`${skills[i].name}${separator}`)).toBe(true);
        expect(choice.name).not.toMatch(/\{input\}|\n/);
      }
    });
  });

  it("runs the saved prompt with the invoker's quota, optional input and selected or automatic persona", async () => {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona, alter]);
    const list = spyOn(skillRepository, "list").mockResolvedValue([skill]);
    for (const explicit of [false, true]) {
      const { interaction, calls } = responseInvocation(
        explicit ? { skill: "skill:52", persona: "Juno", input: " Focus on $&. " } : { skill: "catch UP" },
      );
      await executeSkill(client, interaction, createUserRow(), "en-US");
      expect(list).toHaveBeenCalledWith(persona.server_id);
      expect(calls[0]?.method).toBe("deferReply");
      expect(chat.tomoriChat).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: latestMessage,
          selectedPersonaId: explicit ? alter.persona_id : persona.persona_id,
          isManuallyTriggered: true,
          manualSkill: true,
          manualSystemPrompt: explicit ? "Recap this chat. Focus on $&." : "Recap this chat.",
          textQuotaUserDiscId: interaction.user.id,
          textQuotaTriggerKey: interaction.id,
          manualTriggerInvoker: expect.objectContaining({ userDiscId: interaction.user.id }),
        }),
      );
      expect(cooldownRepository.setMessageTriggerCooldownWithWhitelist).toHaveBeenCalled();
    }
  });

  it("keeps input literal when appending it or filling more than one placeholder", async () => {
    const list = spyOn(skillRepository, "list");
    const input = "$& {input}";
    for (const [prompt, expected] of [
      ["Discuss this topic.", expect.stringMatching(/^Discuss this topic\.[\s\S]+\$& \{input\}$/u)],
      ["Compare {input} to {input}.", `Compare ${input} to ${input}.`],
    ] as const) {
      list.mockResolvedValue([{ ...skill, prompt }]);
      const { interaction } = responseInvocation({ skill: skill.name, input });
      await executeSkill(client, interaction, createUserRow(), "en-US");
      expect(chat.tomoriChat).toHaveBeenLastCalledWith(expect.objectContaining({ manualSystemPrompt: expected }));
    }
  });

  it("declines empty, partial, missing-input and oversized skill selections without charging a turn", async () => {
    const list = spyOn(skillRepository, "list");
    for (const [rows, value, input, key] of [
      [[], "skill:52", "", "commands.skills.empty_description"],
      [[skill], "cat", "", "commands.skills.stale_description"],
      [[{ ...skill, prompt: "{input}" }], "skill:52", " ", "commands.skill.input_required_description"],
      [
        [{ ...skill, prompt: "{input} {input}" }],
        "skill:52",
        "x".repeat(SERVER_SKILL_LENGTHS.input),
        "commands.skill.prompt_too_long_description",
      ],
    ] as const) {
      list.mockResolvedValue([...rows]);
      const { interaction, calls, fetch } = responseInvocation({ skill: value, input });
      await executeSkill(client, interaction, createUserRow(), "en-US");
      expect(description(calls)).toBe(localizedCopy("en-US", key));
      expect(fetch).not.toHaveBeenCalled();
    }
    expect(chat.tomoriChat).not.toHaveBeenCalled();
    expect(cooldownRepository.setMessageTriggerCooldownWithWhitelist).not.toHaveBeenCalled();
  });

  it("passes persona, prompt, prefill, and reasoning directly to the manual turn", async () => {
    const reasoningModel = createLlmRow({ llm_codename: "reasoning-model", is_smartest: true });
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona, alter]);
    const loadSmartestModel = spyOn(llmModelRepo, "loadSmartestModel").mockResolvedValue(reasoningModel);

    for (const personaOption of [String(alter.persona_id), "jUnO"]) {
      const { interaction, calls, deleteReply } = responseInvocation(
        {
          persona: personaOption,
          prompt: "  Focus on the mystery.  ",
          prefill: "  I suspect  ",
        },
        true,
      );
      spyOn(personaRepository, "loadState").mockImplementation(async () => {
        expect(calls[0]?.method).toBe("deferReply");
        return persona;
      });

      await execute(client, interaction, createUserRow(), "en-US");

      expect(loadSmartestModel).toHaveBeenCalledWith(persona.llm.llm_provider);
      expect(chat.tomoriChat).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: latestMessage,
          selectedPersonaId: alter.persona_id,
          isManuallyTriggered: true,
          restartsPersonaChain: true,
          forceReason: true,
          llmOverrideCodename: reasoningModel.llm_codename,
          reasoningQuery: "Focus on the mystery.",
          manualSystemPrompt: "Focus on the mystery.",
          manualPrefill: "I suspect",
          textQuotaUserDiscId: interaction.user.id,
          textQuotaTriggerKey: interaction.id,
          manualTriggerInvoker: expect.objectContaining({ userDiscId: interaction.user.id }),
        }),
      );
      expect(deleteReply).toHaveBeenCalled();
      expect(calls.findIndex((call) => call.method === "deleteReply")).toBeLessThan(
        calls.findIndex((call) => call.method === "followUp"),
      );
      expect(calls.find((call) => call.method === "followUp")?.args[0]).toMatchObject({
        flags: MessageFlags.SuppressNotifications,
      });
      expect(calls.some((call) => call.method === "showModal")).toBe(false);
    }
  });

  it.each([
    "respond",
    "skill",
  ])("uses automatic persona selection and the shared notice setting for /%s", async (command) => {
    const loadSmartestModel = spyOn(llmModelRepo, "loadSmartestModel");
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona, alter]);
    const marked = { ...skill, name: "Catch $& *Up*" };
    spyOn(skillRepository, "list").mockResolvedValue([marked]);
    const run = command === "skill" ? executeSkill : execute;

    for (const hidden of [false, true]) {
      spyOn(personaRepository, "loadState").mockResolvedValue(
        createPersona({
          config: { tool_notice_hidden_keys: hidden ? ["respond_embed"] : [] },
        }),
      );
      const { interaction, calls, deleteReply } = responseInvocation(
        command === "skill" ? { skill: marked.name } : { prompt: "  ", prefill: "  " },
        false,
      );

      await run(client, interaction, createUserRow(), "en-US");

      expect(chat.tomoriChat).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: latestMessage,
          selectedPersonaId: persona.persona_id,
          forceReason: undefined,
          llmOverrideCodename: undefined,
          manualSystemPrompt: command === "skill" ? "Recap this chat." : undefined,
          manualPrefill: undefined,
        }),
      );
      expect(loadSmartestModel).not.toHaveBeenCalled();
      expect(calls[0]).toMatchObject({
        method: "deferReply",
        args: [{ flags: MessageFlags.Ephemeral | MessageFlags.SuppressNotifications }],
      });
      expect(calls.some((call) => call.method === "editReply")).toBe(hidden);
      expect(calls.some((call) => call.method === "followUp")).toBe(!hidden);
      const notice = calls.find((call) => call.method === (hidden ? "editReply" : "followUp"))?.args[0] as {
        embeds: EmbedBuilder[];
        flags?: number;
      };
      const embed = notice.embeds[0].toJSON();
      if (command === "skill") expect(embed.description).toContain(escapeMarkdown(marked.name));
      else expect(embed.description).toBe(localizedCopy("en-US", "commands.respond.success_description"));
      if (hidden) {
        expect(embed.footer).toBeUndefined();
      } else {
        expect(notice.flags).toBe(MessageFlags.SuppressNotifications);
        expect(embed.footer?.text).toStartWith(
          localizedCopy("en-US", "commands.respond.notice_footer", { user: interaction.user.username }),
        );
        expect(embed.footer?.icon_url).toBe(interaction.user.displayAvatarURL());
      }
      expect(deleteReply.mock.calls.length > 0).toBe(!hidden);
      expect(cooldownRepository.setMessageTriggerCooldownWithWhitelist).toHaveBeenCalled();
    }
  });

  it("rejects stale, malformed, partial, and ambiguous persona selections", async () => {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([
      persona,
      alter,
      createPersona({ persona_id: 3, persona_nickname: alter.persona_nickname, is_alter: true }),
    ]);
    for (const value of ["999", "2junk", "Ju", "Juno"]) {
      const { interaction, calls, fetch } = responseInvocation({ persona: value });
      await execute(client, interaction, createUserRow(), "en-US");
      expect(description(calls)).toBe(localizedCopy("en-US", "commands.respond.invalid_persona_description"));
      expect(fetch).not.toHaveBeenCalled();
    }
    expect(chat.tomoriChat).not.toHaveBeenCalled();
    expect(cooldownRepository.setMessageTriggerCooldownWithWhitelist).not.toHaveBeenCalled();
  });

  it("rejects a selected persona excluded by a whitelist or personal spotlight", async () => {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona, alter]);
    const whitelist = await whitelistRepository.checkChannelWhitelist(guildId, channelId);
    for (const restriction of ["whitelist", "spotlight"]) {
      invalidateWhitelistCache(guildId);
      invalidatePersonalSpotlightCache(persona.server_id);
      spyOn(whitelistRepository, "checkChannelWhitelist").mockResolvedValue({
        ...whitelist,
        hasActivePersonaWhitelist: restriction === "whitelist",
        restrictedPersonaIds: [2],
        whitelistedPersonaIds: [],
      });
      spyOn(userRepository, "serverHasPersonalSpotlights").mockResolvedValue(restriction === "spotlight");
      const user = createUserRow({ user_id: 1 });
      spyOn(userRepository, "getPersonalSpotlightStatus").mockResolvedValue({
        serverId: persona.server_id,
        userId: 1,
        channelDiscId: channelId,
        personaIds: [1],
        autoTriggerPersonaId: null,
        expiresAt: null,
        createdAt: null,
        updatedAt: null,
      });
      const { interaction, calls } = responseInvocation({ persona: String(alter.persona_id) });
      await execute(client, interaction, user, "en-US");
      expect(description(calls)).toBe(localizedCopy("en-US", "commands.respond.invalid_persona_description"));
    }
    expect(chat.tomoriChat).not.toHaveBeenCalled();
  });

  it("reports the release time privately when the selected persona is jailed", async () => {
    const until = new Date(Date.now() + 3_600_000);
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona, { ...alter, jailed_until: until }]);
    const { interaction, calls } = responseInvocation({ persona: String(alter.persona_id) });
    await execute(client, interaction, createUserRow(), "en-US");
    expect(description(calls)).toBe(
      localizedCopy("en-US", "commands.respond.jailed_description", {
        bot: alter.persona_nickname,
        time: `<t:${Math.floor(until.getTime() / 1000)}:R>`,
      }),
    );
    expect(calls.some((call) => call.method === "followUp")).toBe(false);
    expect(chat.tomoriChat).not.toHaveBeenCalled();
    expect(cooldownRepository.setMessageTriggerCooldownWithWhitelist).not.toHaveBeenCalled();
  });

  it("explains a persona block privately instead of reporting success", async () => {
    spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona, alter]);
    const expiresAt = new Date(Date.now() + 3_600_000);
    for (const [blockedPersona, strings] of [
      [alter, { persona: String(alter.persona_id) }],
      [persona, {}],
    ] as const) {
      invalidateAllPersonaUserBlockCacheForServer(persona.server_id);
      spyOn(personaUserBlockRepository, "loadActiveBlocksForUser").mockResolvedValue([
        {
          server_id: persona.server_id,
          persona_id: blockedPersona.persona_id as number,
          user_disc_id: "fake_user_id",
          block_type: "mute",
          reason: "Spam",
          expires_at: expiresAt,
        },
      ]);
      const { interaction, calls } = responseInvocation(strings);
      await execute(client, interaction, createUserRow(), "en-US");
      expect(description(calls)).toBe(
        localizedCopy("en-US", "commands.respond.persona_blocked_description", {
          bot: blockedPersona.persona_nickname,
          time: `<t:${Math.floor(expiresAt.getTime() / 1000)}:R>`,
        }),
      );
      expect(calls.some((call) => call.method === "followUp")).toBe(false);
    }
    expect(chat.tomoriChat).not.toHaveBeenCalled();
    expect(cooldownRepository.setMessageTriggerCooldownWithWhitelist).not.toHaveBeenCalled();
  });

  it("reports a missing reasoning model without triggering a turn", async () => {
    spyOn(llmModelRepo, "loadSmartestModel").mockResolvedValue(null);
    const { interaction, calls } = responseInvocation({}, true);
    await execute(client, interaction, createUserRow(), "en-US");
    expect(description(calls)).toBe(localizedCopy("en-US", "commands.respond.no_smart_model_description"));
    expect(chat.tomoriChat).not.toHaveBeenCalled();
    expect(cooldownRepository.setMessageTriggerCooldownWithWhitelist).not.toHaveBeenCalled();
  });

  it("settles the deferred reply when the shared cooldown sends a DM or falls back to a private reply", async () => {
    spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValue({
      isOnCooldown: true,
      remainingSeconds: 3,
      expiresAt: Date.now() + 3_000,
      cooldownType: 1,
    });
    for (const dmFails of [false, true]) {
      const { interaction, calls, deleteReply, fetch } = responseInvocation();
      Object.assign(interaction.user, {
        send: mock(async () => {
          if (dmFails) throw new Error("DM delivery rejected");
        }),
      });
      await execute(client, interaction, createUserRow(), "en-US");
      expect(calls[0]?.method).toBe("deferReply");
      if (dmFails) {
        expect(description(calls)).toBe(
          localizedCopy("en-US", "commands.respond.cooldown_active", {
            seconds: "3",
            botName: persona.persona_nickname,
          }),
        );
        expect(deleteReply).not.toHaveBeenCalled();
      } else {
        expect(deleteReply).toHaveBeenCalled();
      }
      expect(fetch).not.toHaveBeenCalled();
      expect(chat.tomoriChat).not.toHaveBeenCalled();
    }
  });

  it("uses the invoker's workspace for an explicit persona in DMs", async () => {
    const { interaction } = responseInvocation({ persona: String(persona.persona_id) });
    Object.assign(interaction, { guild: null, guildId: null });
    await execute(client, interaction, createUserRow(), "en-US");
    expect(personaRepository.loadAllForServer).toHaveBeenCalledWith(interaction.user.id);
    expect(chat.tomoriChat).toHaveBeenCalledWith(expect.objectContaining({ selectedPersonaId: persona.persona_id }));
  });
});
