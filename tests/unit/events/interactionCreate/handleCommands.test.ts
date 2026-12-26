import { describe, expect, it, spyOn } from "bun:test";
import {
  MessageFlags,
  MessageFlagsBitField,
  RESTJSONErrorCodes,
  type Client,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { PrivacyLevel, type TomoriState } from "@/types/db/schema";
import { cooldownRepository, personaRepository, statRepository, userRepository } from "@/utils/db/repositories";
import { clearTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import { DatabaseUnavailableError } from "@/types/errors";
import { invalidateUserCache } from "@/utils/cache/userCache";
import * as interactionHelper from "@/utils/discord/interactionHelper";
import { log } from "@/utils/misc/logger";
import { providerPanelOperations } from "@/utils/provider/providerPanelOperations";
import { makeFakeInteraction } from "../../../helpers/fakeInteraction";
import { createUserRow } from "../../../helpers/fixtures";
import handler, { resolveCommandCooldown } from "@/events/interactionCreate/handleCommands";

describe("handleCommands", () => {
  it("keeps /punish and /reward on the configured conditioning cooldown after leaving that category", () => {
    const conditioningCooldown = 3000;
    const defaultCooldown = 1600;

    expect(resolveCommandCooldown("conditioning", 1)).toBe(conditioningCooldown);
    expect(resolveCommandCooldown("punish", 1)).toBe(conditioningCooldown);
    expect(resolveCommandCooldown("reward", 1)).toBe(conditioningCooldown);

    expect(resolveCommandCooldown("unknown-command", 1)).toBe(defaultCooldown);
  });

  it("scales every cooldown by COMMAND_COOLDOWN_SCALE, keeping /persona proportionally longer", () => {
    expect(resolveCommandCooldown("persona", 0.1)).toBe(1000);
    expect(resolveCommandCooldown("config", 0.1)).toBe(300);
    expect(resolveCommandCooldown("persona", 0)).toBe(0);
  });

  it("should respond with empty array for autocomplete when no autocomplete map matches", async () => {
    type MockAutocompleteInteraction = {
      isAutocomplete: () => boolean;
      isChatInputCommand: () => boolean;
      commandName: string;
      options: {
        getSubcommandGroup: () => string | null;
        getSubcommand: () => string | null;
      };
      respond: (choices: unknown[]) => Promise<void>;
      user: { id: string };
    };

    const mockInteraction: MockAutocompleteInteraction = {
      isAutocomplete: () => true,
      isChatInputCommand: () => false,
      commandName: "unknown-command",
      options: {
        getSubcommandGroup: () => null,
        getSubcommand: () => null,
      },
      respond: async () => {},
      user: { id: "123" },
    };

    const respondSpy = spyOn(mockInteraction, "respond");
    await handler({} as Client, mockInteraction as unknown as AutocompleteInteraction);
    expect(respondSpy).toHaveBeenCalledWith([]);
  });

  it.each([
    RESTJSONErrorCodes.UnknownInteraction,
    RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged,
  ])("stops after Discord error %i for a command or autocomplete", async (code) => {
    const expired = Object.assign(new Error(), { code });
    const replySpy = spyOn(interactionHelper, "replyInfoEmbed").mockResolvedValue(undefined);
    const warningSpy = spyOn(log, "warn").mockImplementation(() => {});
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    const options = { getSubcommandGroup: () => null, getSubcommand: () => null };
    const { interaction } = makeFakeInteraction();
    const command = Object.assign(interaction, {
      commandName: "setup",
      isAutocomplete: () => false,
      isChatInputCommand: () => true,
      options,
      deferReply: async () => {
        throw expired;
      },
    }) as unknown as ChatInputCommandInteraction;
    const autocomplete = {
      commandName: "unknown-command",
      user: interaction.user,
      isAutocomplete: () => true,
      options,
      respond: async () => {
        throw expired;
      },
    } as unknown as AutocompleteInteraction;
    const respondSpy = spyOn(autocomplete, "respond");
    try {
      await handler({} as Client, command);
      await handler({} as Client, autocomplete);

      expect(replySpy).not.toHaveBeenCalled();
      expect(respondSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(warningSpy).toHaveBeenCalledTimes(2);
      for (const [, error] of warningSpy.mock.calls) expect(error).toMatchObject({ code });
    } finally {
      replySpy.mockRestore();
      warningSpy.mockRestore();
      errorSpy.mockRestore();
      respondSpy.mockRestore();
    }
  });

  it("should respond with an empty array when the autocomplete handler throws, and not double-respond", async () => {
    type MockAutocompleteInteraction = {
      isAutocomplete: () => boolean;
      isChatInputCommand: () => boolean;
      commandName: string;
      options: {
        getSubcommandGroup: () => string | null;
        getSubcommand: () => string | null;
      };
      respond: (choices: unknown[]) => Promise<void>;
      responded: boolean;
      user: { id: string };
    };

    const mockInteraction: MockAutocompleteInteraction = {
      isAutocomplete: () => true,
      isChatInputCommand: () => false,
      commandName: "conditioning",
      options: {
        getSubcommandGroup: () => null,
        getSubcommand: () => "punish",
      },
      respond: async () => {
        mockInteraction.responded = true;
      },
      responded: false,
      user: { id: "123" },
    };

    const respondSpy = spyOn(mockInteraction, "respond");
    const cooldownSpy = spyOn(cooldownRepository, "setCommandCategoryCooldown");
    const userSpy = spyOn(userRepository, "register");
    const statSpy = spyOn(statRepository, "recordStat");

    // Reading the channel is the first thing the persona helper does, so throwing here exercises
    // the dispatcher's catch without stubbing the helper itself.
    Object.defineProperty(mockInteraction, "channel", {
      get: () => {
        throw new Error("Mock error in handler");
      },
    });

    await handler({} as Client, mockInteraction as unknown as AutocompleteInteraction);

    expect(respondSpy).toHaveBeenCalledWith([]);
    expect(cooldownSpy).not.toHaveBeenCalled();
    expect(userSpy).not.toHaveBeenCalled();
    expect(statSpy).not.toHaveBeenCalled();

    cooldownSpy.mockRestore();
    userSpy.mockRestore();
    statSpy.mockRestore();
  });
});

// Must dispatch through the router instead of calling the handler directly because TypeScript lets a one-arg handler
// compile while receiving client first.
describe("autocomplete dispatch reaches its handler with the interaction", () => {
  it("passes the interaction, not the client, to a registered autocomplete handler", async () => {
    const persona = {
      persona_id: 42,
      persona_nickname: "Nerine",
      is_alter: false,
      config: {},
      llm: {},
    } as unknown as TomoriState;

    const personaSpy = spyOn(personaRepository, "loadAllForServer").mockResolvedValue([persona]);
    const userSpy = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(null);
    const whitelistSpy = spyOn(whitelistCache, "getCachedWhitelistStatus").mockResolvedValue({
      isTriggerAllowed: true,
    } as unknown as Awaited<ReturnType<typeof whitelistCache.getCachedWhitelistStatus>>);
    clearTomoriStateCache();

    let received: { name: string; value: string }[] | null = null;
    const channel = { id: "channel-1", isThread: () => false };
    const mockInteraction = {
      isAutocomplete: () => true,
      isChatInputCommand: () => false,
      commandName: "punish",
      guild: {
        id: "guild-1",
        members: { cache: { get: () => ({ roles: { cache: [] } }) } },
        channels: { cache: { get: () => channel } },
      },
      channel,
      user: { id: "user-1" },
      options: {
        getSubcommandGroup: () => null,
        getSubcommand: () => "bite",
        getFocused: () => "ner",
      },
      responded: false,
      respond: async (choices: { name: string; value: string }[]) => {
        received = choices;
      },
    };

    await handler({} as Client, mockInteraction as unknown as AutocompleteInteraction);

    expect<{ name: string; value: string }[] | null>(received).toEqual([{ name: "Nerine", value: "42" }]);

    personaSpy.mockRestore();
    userSpy.mockRestore();
    whitelistSpy.mockRestore();
  });
});

describe("slash command blacklist read failures", () => {
  it("distinguishes an unreadable blacklist from a confirmed block on repeated /refresh calls", async () => {
    const { interaction } = makeFakeInteraction({ guildId: "guild-refresh" });
    const commandInteraction = Object.assign(interaction, {
      commandName: "refresh",
      locale: "en-US",
      isAutocomplete: () => false,
      isChatInputCommand: () => true,
      options: {
        ...interaction.options,
        getSubcommandGroup: () => null,
        getSubcommand: () => null,
      },
    }) as unknown as ChatInputCommandInteraction;
    invalidateUserCache(interaction.user.id);
    const rowSpy = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(null);
    const privacySpy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const blacklistSpy = spyOn(userRepository, "isBlacklisted").mockRejectedValue(
      new DatabaseUnavailableError("Blacklist read unavailable"),
    );
    const replySpy = spyOn(interactionHelper, "replyInfoEmbed").mockResolvedValue(undefined);
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    const cooldownSpy = spyOn(cooldownRepository, "hasCommandCategoryCooldown").mockResolvedValue(true);
    const remainingSpy = spyOn(cooldownRepository, "getRemainingCommandCategoryCooldownSeconds").mockResolvedValue(1);
    try {
      await handler({} as Client, commandInteraction);
      expect(replySpy.mock.calls.at(-1)?.[2]).toMatchObject({
        titleKey: "general.errors.database_unavailable_title",
        descriptionKey: "general.errors.database_unavailable_description",
      });
      expect(cooldownSpy).not.toHaveBeenCalled();

      blacklistSpy.mockResolvedValue(false);
      await handler({} as Client, commandInteraction);
      expect(replySpy.mock.calls.at(-1)?.[2]).toMatchObject({
        titleKey: "general.cooldown_title",
        descriptionKey: "general.cooldown",
      });

      invalidateUserCache(interaction.user.id);
      blacklistSpy.mockResolvedValue(true);
      await handler({} as Client, commandInteraction);
      expect(replySpy.mock.calls.at(-1)?.[2]).toMatchObject({
        titleKey: "general.errors.blacklisted_title",
        descriptionKey: "general.errors.blacklisted_description",
      });
    } finally {
      for (const spy of [rowSpy, privacySpy, blacklistSpy, replySpy, errorSpy, cooldownSpy, remainingSpy]) {
        spy.mockRestore();
      }
      invalidateUserCache(interaction.user.id);
    }
  });
});

describe("panel command acknowledgement", () => {
  function panelCommand(path: string) {
    const [commandName, subcommand] = path.split(" ");
    const { interaction, calls } = makeFakeInteraction();
    const command = Object.assign(interaction, {
      commandName,
      locale: "en-US",
      isAutocomplete: () => false,
      isChatInputCommand: () => true,
      options: {
        ...interaction.options,
        getSubcommandGroup: () => null,
        getSubcommand: () => subcommand ?? null,
      },
    }) as unknown as ChatInputCommandInteraction;
    return { command, calls };
  }

  const actions = ["setup", "expressions manage", "voice join"];
  it.each([
    "help",
    "config",
    "providers",
    "personal providers",
    "personal config",
    "context",
    "memories",
    "personal memories",
    "moderation",
    "nudge-studio",
    "overrides",
    "skills manage",
    "status",
    ...actions,
  ])("defers /%s privately before dispatcher I/O and edits a cooldown notice", async (path) => {
    const { command, calls } = panelCommand(path);
    let deferredAtRead = false;
    const cooldown = spyOn(cooldownRepository, "hasCommandCategoryCooldown").mockImplementation(async () => {
      deferredAtRead = command.deferred;
      return true;
    });
    const remaining = spyOn(cooldownRepository, "getRemainingCommandCategoryCooldownSeconds").mockResolvedValue(1);
    try {
      await handler({} as Client, command);
      expect(deferredAtRead).toBe(true);
      expect(calls.map(({ method }) => method)).toEqual(["deferReply", "editReply"]);
      expect(calls[0].args).toEqual([
        {
          flags: MessageFlags.Ephemeral,
          ...(!actions.includes(path) && { withResponse: true }),
        },
      ]);
    } finally {
      cooldown.mockRestore();
      remaining.mockRestore();
    }
  });

  it.each([
    "providers",
    "personal providers",
  ])("edits the dispatcher's private /%s reply exactly once", async (path) => {
    const { command, calls } = panelCommand(path);
    const cooldown = spyOn(cooldownRepository, "hasCommandCategoryCooldown").mockResolvedValue(false);
    const set = spyOn(cooldownRepository, "setCommandCategoryCooldown").mockResolvedValue(undefined);
    const user = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(createUserRow());
    const scope = spyOn(
      providerPanelOperations,
      path === "providers" ? "loadServerProviderPanelScope" : "loadPersonalProviderPanelScope",
    ).mockResolvedValue(null);
    try {
      await handler({} as Client, command);
      expect(command.ephemeral).toBe(true);
      expect(scope).toHaveBeenCalledTimes(1);
      expect(calls.map(({ method }) => method)).toEqual(["deferReply", "editReply"]);
    } finally {
      for (const spy of [cooldown, set, user, scope]) spy.mockRestore();
    }
  });

  it.each([
    ["help", MessageFlags.Ephemeral | MessageFlags.Loading, true],
    ["help", MessageFlags.Ephemeral, false],
    ["help", MessageFlags.Loading, false],
    ["help", null, false],
    ...actions.map((path) => [path, MessageFlags.Ephemeral | MessageFlags.Loading, false] as const),
  ] as const)("handles a deferral conflict for /%s with original flags %s", async (path, flags, resume) => {
    const { command, calls } = panelCommand(path);
    const defer = spyOn(command, "deferReply").mockRejectedValue(
      Object.assign(new Error(), { code: RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged }),
    );
    const fetch = spyOn(command, "fetchReply").mockImplementation(async () => {
      if (flags === null) throw new Error();
      return { flags: new MessageFlagsBitField(flags) } as Awaited<ReturnType<typeof command.fetchReply>>;
    });
    const cooldown = spyOn(cooldownRepository, "hasCommandCategoryCooldown").mockResolvedValue(false);
    const set = spyOn(cooldownRepository, "setCommandCategoryCooldown").mockResolvedValue(undefined);
    const user = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(createUserRow());
    const warning = spyOn(log, "warn").mockImplementation(() => {});
    try {
      await handler({} as Client, command);
      expect(defer).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledTimes(actions.includes(path) ? 0 : 1);
      expect(set).toHaveBeenCalledTimes(resume ? 1 : 0);
      expect(user).toHaveBeenCalledTimes(resume ? 1 : 0);
      expect(calls.map(({ method }) => method)).toEqual(resume ? ["editReply"] : []);
    } finally {
      for (const spy of [defer, fetch, cooldown, set, user, warning]) spy.mockRestore();
    }
  });

  it("separates dispatch age, callback latency and command work in slow panel diagnostics", async () => {
    const { command } = panelCommand("help");
    let now = command.createdTimestamp + 200;
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    const record = spyOn(log, "rateLimit").mockImplementation(() => {});
    const cooldown = spyOn(cooldownRepository, "hasCommandCategoryCooldown").mockImplementation(async () => {
      now += 1_300;
      return true;
    });
    const remaining = spyOn(cooldownRepository, "getRemainingCommandCategoryCooldownSeconds").mockResolvedValue(1);
    const defer = command.deferReply.bind(command);
    Object.assign(command, {
      deferReply: async () => {
        now += 300;
        await defer({ flags: MessageFlags.Ephemeral });
      },
    });
    try {
      await handler({} as Client, command);
      expect(record.mock.calls[0]?.[1]).toEqual({
        commandName: "help",
        interactionId: command.id,
        interactionAgeAtDispatchMs: 200,
        interactionAgeAtRequestMs: 200,
        acknowledgementDurationMs: 300,
        dispatchDurationMs: 1_600,
      });
    } finally {
      for (const spy of [clock, record, cooldown, remaining]) spy.mockRestore();
    }
  });

  it("does not issue another callback after an uncertain deferral failure", async () => {
    const { command, calls } = panelCommand("config");
    const defer = spyOn(command, "deferReply").mockRejectedValue(new Error("Lost connection"));
    const errors = spyOn(log, "error").mockResolvedValue(undefined);
    try {
      await handler({} as Client, command);
      expect(defer).toHaveBeenCalledTimes(1);
      expect(calls).toEqual([]);
      expect(errors).toHaveBeenCalledTimes(1);
    } finally {
      defer.mockRestore();
      errors.mockRestore();
    }
  });
});
