import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type Interaction,
  type AutocompleteInteraction,
} from "discord.js";
import { enrichErrorContext, runWithErrorContext } from "@/utils/misc/errorContextStore";
import { replyInfoEmbed } from "../../utils/discord/interactionHelper";
import { ColorCode, log } from "../../utils/misc/logger";
import type { UserRow, ErrorContext } from "../../types/db/schema";
import { DatabaseUnavailableError } from "@/types/errors";
import { cooldownRepository, serverRepository, statRepository, userRepository } from "@/utils/db/repositories";
import {
  loadCommandData,
  ROOT_COMMAND_EXECUTION_KEY,
  type CommandExecutionMap,
  type CommandCooldownMap,
  type CommandAutocompleteMap,
} from "../../utils/discord/commandLoader";
import { resolvePreferredDiscordDisplayName } from "../../utils/discord/displayName";
import { dispatchGlobalInteraction, isGlobalRoutableInteraction } from "@/utils/discord/interactions/router";
import { getCachedBlacklistStatusOrThrow } from "@/utils/cache/userCache";
import { isBlacklistGatedCommand } from "@/utils/moderation/serverBlacklist";
import { rejectInteractionDuringShutdown } from "@/utils/discord/ui/interactionCore";
import { deferPrivatePanelReply, INTERACTION_ACK_WARN_MS } from "@/utils/discord/interactions/panelController";
import { interactionRejection } from "@/utils/discord/safeReply";

// Cooldown for any command whose category is listed below, in milliseconds.
const DEFAULT_COOLDOWN_MS = 1_600;

// Shared 3000 ms cooldown window because every category except `persona` uses the same duration.
const CATEGORY_COOLDOWN_MS = 3_000;
const COOLDOWN_PERSONA_MS = 10_000;

// Cooldown scaling uses one unitless multiplier so /persona stays proportionally longer than other categories, with 0
// disabling cooldowns.
function parseCooldownScale(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return 1;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 1;
}

const COMMAND_COOLDOWN_SCALE = parseCooldownScale(process.env.COMMAND_COOLDOWN_SCALE);

const COOLDOWN_MAP = new Map<string, number>([
  ["config", CATEGORY_COOLDOWN_MS],
  ["persona", COOLDOWN_PERSONA_MS],
  ["memory", CATEGORY_COOLDOWN_MS],
  ["learn", CATEGORY_COOLDOWN_MS],
  ["server", CATEGORY_COOLDOWN_MS],
  ["personal", CATEGORY_COOLDOWN_MS],
  ["scheduled-task", CATEGORY_COOLDOWN_MS],
  ["conditioning", CATEGORY_COOLDOWN_MS],
  ["punish", CATEGORY_COOLDOWN_MS],
  ["reward", CATEGORY_COOLDOWN_MS],
  ["nuke", CATEGORY_COOLDOWN_MS],
  ["setup", CATEGORY_COOLDOWN_MS],
]);

const READ_ONLY_PANEL_COMMANDS = new Set([
  "config",
  "context",
  "help",
  "memories",
  "moderation",
  "nudge-studio",
  "overrides",
  "personal config",
  "personal memories",
  "personal providers",
  "providers",
  "skills manage",
  "status",
]);

type LoadedCommandMaps = {
  executionMap: CommandExecutionMap;
  cooldownMap: CommandCooldownMap;
  autocompleteMap: CommandAutocompleteMap;
};

let executionMap: CommandExecutionMap | null = null;
let cooldownMap: CommandCooldownMap | null = null;

let autocompleteMap: CommandAutocompleteMap | null = null;

async function checkCooldown(userId: string, category: string): Promise<boolean> {
  return cooldownRepository.hasCommandCategoryCooldown(userId, category);
}

async function getRemainingCooldown(userId: string, category: string): Promise<number> {
  return cooldownRepository.getRemainingCommandCategoryCooldownSeconds(userId, category);
}

async function setCooldown(userId: string, category: string, duration: number): Promise<void> {
  await cooldownRepository.setCommandCategoryCooldown(userId, category, duration);
}

const handler = async (client: Client, interaction: Interaction): Promise<void> => {
  if (await rejectInteractionDuringShutdown(interaction)) return;
  if (interaction.isAutocomplete()) {
    await runWithErrorContext(
      {
        source: "command_autocomplete",
        sourceDetail: interaction.commandName,
        userDiscId: interaction.user.id,
        serverDiscId: interaction.guildId ?? undefined,
        channelDiscId: interaction.channelId ?? undefined,
      },
      () => runAutocompleteCommand(client, interaction),
    );
    return;
  }

  if (interaction.isChatInputCommand()) {
    await runWithErrorContext(
      {
        source: "command",
        sourceDetail: interaction.commandName,
        userDiscId: interaction.user.id,
        serverDiscId: interaction.guildId,
        channelDiscId: interaction.channelId,
      },
      () => runChatInputCommand(client, interaction),
    );
    return;
  }

  if (isGlobalRoutableInteraction(interaction)) {
    await runWithErrorContext(
      {
        source: "interaction",
        sourceDetail: interaction.customId,
        userDiscId: interaction.user.id,
        serverDiscId: interaction.guildId,
        channelDiscId: interaction.channelId,
      },
      () => dispatchGlobalInteraction(client, interaction),
    );
  }
};

// Maps are returned instead of a boolean because TypeScript cannot narrow module-level caches from a boolean result.
async function ensureCommandsLoaded(): Promise<LoadedCommandMaps | null> {
  if (executionMap && cooldownMap && autocompleteMap) {
    return { executionMap, cooldownMap, autocompleteMap };
  }

  log.info("Initializing command execution maps...");
  const loadedData = await loadCommandData();

  if (loadedData.executionMap.size === 0) {
    return null;
  }

  executionMap = loadedData.executionMap;
  cooldownMap = loadedData.cooldownMap;
  autocompleteMap = loadedData.autocompleteMap;

  if (cooldownMap.size === 0) {
    for (const [category, duration] of COOLDOWN_MAP.entries()) {
      cooldownMap.set(category, duration);
    }
  }

  log.success("Command execution maps initialized.");
  return { executionMap, cooldownMap, autocompleteMap };
}

export function resolveCommandCooldown(commandName: string, scale = COMMAND_COOLDOWN_SCALE): number {
  const baseMs = cooldownMap?.get(commandName) ?? COOLDOWN_MAP.get(commandName) ?? DEFAULT_COOLDOWN_MS;
  return Math.round(baseMs * scale);
}

const runChatInputCommand = async (client: Client, interaction: ChatInputCommandInteraction): Promise<void> => {
  const dispatchStartedAt = Date.now();
  const initialLocale = interaction.locale ?? interaction.guildLocale ?? "en-US";
  const commandName = interaction.commandName;
  const groupName = interaction.options.getSubcommandGroup(false);
  const subcommandName = interaction.options.getSubcommand(false);
  const fullCommandName = [commandName, groupName, subcommandName].filter(Boolean).join(" ");
  const readOnlyPanel = READ_ONLY_PANEL_COMMANDS.has(fullCommandName);
  let requestStartedAt: number | undefined;
  let acknowledgedAt: number | undefined;

  try {
    if (readOnlyPanel || ["setup", "voice join", "expressions manage"].includes(fullCommandName)) {
      if (interaction.deferred || interaction.replied) return;
      requestStartedAt = Date.now();
      if (readOnlyPanel) {
        if (!(await deferPrivatePanelReply(interaction))) return;
      } else {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      }
      acknowledgedAt = Date.now();
    }

    const maps = await ensureCommandsLoaded();
    if (!maps) {
      void log.error("Command load produced no commands; will retry on next interaction.", undefined, {
        errorType: "CommandRouteMissing",
        metadata: { commandName: interaction.commandName, userDiscordId: interaction.user.id },
      });
      await replyInfoEmbed(
        interaction,
        initialLocale,
        {
          titleKey: "general.errors.unknown_error_title",
          descriptionKey: "general.errors.unknown_error_description",
          color: ColorCode.ERROR,
        },
        MessageFlags.Ephemeral,
      );
      return;
    }

    const subcommandMap = maps.executionMap.get(commandName);
    if (!subcommandMap) {
      // Never awaited here or in sibling missing-route branches, because logging to error_logs would delay the reply.
      void log.error(`Command category not found: ${commandName}`, undefined, {
        errorType: "CommandRouteMissing",
        metadata: { commandName, userDiscordId: interaction.user.id },
      });
      await replyInfoEmbed(
        interaction,
        initialLocale,
        {
          titleKey: "general.errors.unknown_error_title",
          descriptionKey: "general.errors.unknown_error_description",
          color: ColorCode.ERROR,
        },
        MessageFlags.Ephemeral,
      );
      return;
    }

    const executionKey = subcommandName
      ? groupName
        ? `${groupName}.${subcommandName}`
        : subcommandName
      : ROOT_COMMAND_EXECUTION_KEY;

    const executeFunction = subcommandMap.get(executionKey);
    if (!executeFunction) {
      void log.error(`Subcommand not found: ${fullCommandName}`, undefined, {
        errorType: "CommandRouteMissing",
        metadata: { commandName: fullCommandName, userDiscordId: interaction.user.id },
      });
      await replyInfoEmbed(
        interaction,
        initialLocale,
        {
          titleKey: "general.errors.unknown_error_title",
          descriptionKey: "general.errors.unknown_error_description",
          color: ColorCode.ERROR,
        },
        MessageFlags.Ephemeral,
      );
      return;
    }

    const mainLogicPromise = async () => {
      if (
        interaction.guildId &&
        isBlacklistGatedCommand(commandName, groupName, subcommandName) &&
        (await getCachedBlacklistStatusOrThrow(interaction.guildId, interaction.user.id))
      ) {
        await replyInfoEmbed(
          interaction,
          initialLocale,
          {
            titleKey: "general.errors.blacklisted_title",
            descriptionKey: "general.errors.blacklisted_description",
            color: ColorCode.WARN,
          },
          MessageFlags.Ephemeral,
        );
        return;
      }

      const cooldownDuration = resolveCommandCooldown(commandName);

      const isOnCooldown = cooldownDuration > 0 && (await checkCooldown(interaction.user.id, commandName));
      if (isOnCooldown) {
        const remainingSeconds = await getRemainingCooldown(interaction.user.id, commandName);
        await replyInfoEmbed(
          interaction,
          initialLocale,
          {
            titleKey: "general.cooldown_title",
            descriptionKey: "general.cooldown",
            descriptionVars: {
              seconds: remainingSeconds,
              category: commandName,
            },
            color: ColorCode.WARN,
          },
          MessageFlags.Ephemeral,
        );
        return;
      }

      if (cooldownDuration > 0) {
        await setCooldown(interaction.user.id, commandName, cooldownDuration);
      }

      let userData: UserRow | undefined;
      const existingUser = await userRepository.loadByDiscordId(interaction.user.id);

      if (existingUser) {
        userData = existingUser;
      } else {
        const userLanguage = interaction.locale;
        const memberDisplayName =
          interaction.member && typeof interaction.member === "object"
            ? "displayName" in interaction.member
              ? interaction.member.displayName
              : "nick" in interaction.member && typeof interaction.member.nick === "string"
                ? interaction.member.nick
                : null
            : null;

        const registeredUser = await userRepository.register(
          interaction.user.id,
          resolvePreferredDiscordDisplayName({
            memberDisplayName,
            user: interaction.user,
          }),
          userLanguage,
        );

        if (registeredUser) {
          userData = registeredUser;
        }
      }

      const finalLocale = userData?.language_pref ?? interaction.guildLocale ?? "en-US";

      if (userData) {
        enrichErrorContext({ userId: userData.user_id });
        await executeFunction(client, interaction, userData, finalLocale);

        // Fire-and-forget under the lineage-0 sentinel (DM commands skip because server_id is NOT NULL), so stats never
        // delay replies.
        const statUserId = userData.user_id;
        if (interaction.guildId && statUserId) {
          const guildId = interaction.guildId;
          void (async () => {
            try {
              const internalServerId = await serverRepository.loadServerIdByDiscId(guildId);
              if (internalServerId) {
                statRepository.recordStat({
                  serverId: internalServerId,
                  userId: statUserId,
                  metric: "command_used",
                  metricKey: fullCommandName,
                });
              }
            } catch (statError) {
              log.warn(`Failed to record command_used stat for ${fullCommandName}: ${statError}`);
            }
          })();
        }
      } else {
        const context: ErrorContext = {
          errorType: "UserDataError",
          metadata: {
            userDiscordId: interaction.user.id,
            command: subcommandName ? `${commandName} ${subcommandName}` : commandName,
          },
        };
        await log.error("User data unavailable for command execution", undefined, context);

        await replyInfoEmbed(interaction, finalLocale, {
          titleKey: "general.errors.unknown_error_title",
          descriptionKey: "general.errors.unknown_error_description",
          color: ColorCode.ERROR,
        });
      }
    };

    await mainLogicPromise();
  } catch (error) {
    const context: ErrorContext = {
      errorType: "CommandHandlingError",
      metadata: {
        interactionId: interaction.id,
        commandName,
        groupName: groupName ?? "none",
        subcommandName,
        interactionAgeAtDispatchMs: dispatchStartedAt - interaction.createdTimestamp,
        dispatchDurationMs: Date.now() - dispatchStartedAt,
        userDiscordId: interaction.user.id,
        guildDiscordId: interaction.guild?.id ?? "DM",
      },
    };
    const rejection = interactionRejection(error);
    if (rejection) {
      log.warn("Discord rejected the slash command interaction", rejection, context, { retain: true });
      return;
    }
    if (requestStartedAt !== undefined && acknowledgedAt === undefined) {
      await log.error("Private command deferral failed", undefined, context);
      return;
    }
    await log.error(`Error in command handler for: ${interaction.commandName}`, error, context);

    try {
      const isDatabaseUnavailable = error instanceof DatabaseUnavailableError;
      await replyInfoEmbed(interaction, initialLocale, {
        titleKey: isDatabaseUnavailable
          ? "general.errors.database_unavailable_title"
          : "general.errors.unknown_error_title",
        descriptionKey: isDatabaseUnavailable
          ? "general.errors.database_unavailable_description"
          : "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
      });
    } catch (replyError) {
      log.error(
        "Command handler error reply failed completely:",
        {
          originalError: error,
          replyError: replyError,
          interactionState: {
            id: interaction.id,
            commandName: interaction.commandName,
            deferred: interaction.deferred,
            replied: interaction.replied,
            user: interaction.user.id,
          },
        },
        context,
      );
    }
  } finally {
    const finishedAt = Date.now();
    if (requestStartedAt !== undefined && finishedAt - interaction.createdTimestamp >= INTERACTION_ACK_WARN_MS) {
      log.rateLimit("Slow private command reply", {
        interactionId: interaction.id,
        commandName: fullCommandName,
        interactionAgeAtDispatchMs: dispatchStartedAt - interaction.createdTimestamp,
        interactionAgeAtRequestMs: requestStartedAt - interaction.createdTimestamp,
        acknowledgementDurationMs: (acknowledgedAt ?? finishedAt) - requestStartedAt,
        dispatchDurationMs: finishedAt - dispatchStartedAt,
      });
    }
  }
};

const runAutocompleteCommand = async (client: Client, interaction: AutocompleteInteraction): Promise<void> => {
  try {
    const maps = await ensureCommandsLoaded();
    if (!maps) {
      await interaction.respond([]);
      return;
    }

    const commandName = interaction.commandName;
    const groupName = interaction.options.getSubcommandGroup(false);
    const subcommandName = interaction.options.getSubcommand(false);

    const subcommandMap = maps.autocompleteMap.get(commandName);
    if (!subcommandMap) {
      await interaction.respond([]);
      return;
    }

    const executionKey = subcommandName
      ? groupName
        ? `${groupName}.${subcommandName}`
        : subcommandName
      : ROOT_COMMAND_EXECUTION_KEY;

    const autocompleteHandler = subcommandMap.get(executionKey);
    if (!autocompleteHandler) {
      await interaction.respond([]);
      return;
    }

    await autocompleteHandler(client, interaction);
  } catch (error) {
    const context: ErrorContext = {
      errorType: "AutocompleteHandlingError",
      metadata: {
        interactionId: interaction.id,
        commandName: interaction.commandName,
        groupName: interaction.options.getSubcommandGroup(false) ?? "none",
        subcommandName: interaction.options.getSubcommand(false),
        userDiscordId: interaction.user.id,
        guildDiscordId: interaction.guild?.id ?? "DM",
      },
    };
    const rejection = interactionRejection(error);
    if (rejection) {
      log.warn("Discord rejected the autocomplete interaction", rejection, context, { retain: true });
      return;
    }
    await log.error(`Error in autocomplete handler for: ${interaction.commandName}`, error, context);

    try {
      if (!interaction.responded) {
        await interaction.respond([]);
      }
    } catch {
      // The interaction is already gone or acknowledged; there is nothing further to answer with.
    }
  }
};

export default handler;
