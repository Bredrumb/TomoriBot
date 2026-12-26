import type { ApplicationCommandOptionChoiceData, AutocompleteInteraction, Client } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { userRepository } from "@/utils/db/repositories";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import { loadAvailablePersonas } from "@/utils/persona/availablePersonas";
import { filterPersonasForTrigger } from "@/utils/persona/personaAccess";
import { generationPersonaOptionValue } from "@/utils/persona/personaOptionValue";
import { safeSelectOptionText } from "@/utils/discord/ui/interactionCore";
import type { CommandAutocompleteFunction } from "@/utils/discord/commandLoader";

import { getCachedTomoriState, getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";

function rankPersonasByNickname<T extends { persona_nickname?: string | null }>(
  personas: readonly T[],
  focusedValue: string,
): readonly T[] {
  if (!focusedValue) {
    return personas;
  }

  const exact: T[] = [];
  const prefix: T[] = [];
  const substring: T[] = [];

  for (const p of personas) {
    const nickname = (p.persona_nickname ?? "").toLowerCase();
    if (nickname === focusedValue) {
      exact.push(p);
    } else if (nickname.startsWith(focusedValue)) {
      prefix.push(p);
    } else if (nickname.includes(focusedValue)) {
      substring.push(p);
    }
  }

  return [...exact, ...prefix, ...substring];
}

export function rankedPersonaChoices(
  interaction: AutocompleteInteraction,
  personas: readonly TomoriState[],
  formatValue: (personaId: number) => string,
  leadingChoices: readonly ApplicationCommandOptionChoiceData<string>[] = [],
): ApplicationCommandOptionChoiceData<string>[] {
  const focusedValue = (interaction.options.getFocused() || "").toLowerCase();
  const leading = leadingChoices.filter((choice) => choice.name.toLowerCase().includes(focusedValue));
  const choices = rankPersonasByNickname(personas, focusedValue).flatMap((p) =>
    p.persona_id === undefined
      ? []
      : [
          {
            name: safeSelectOptionText(p.persona_nickname ?? "Unknown Persona", 100),
            value: formatValue(p.persona_id),
          },
        ],
  );
  return [...leading, ...choices].slice(0, 25);
}

export async function respondWithGenerationPersonaChoices(interaction: AutocompleteInteraction): Promise<void> {
  const { channel, guildId, user } = interaction;
  if (!channel) return interaction.respond([]);
  const [state, invoker] = await Promise.all([
    getCachedTomoriState(guildId ?? user.id),
    userRepository.loadByDiscordId(user.id),
  ]);
  if (!state) return interaction.respond([]);
  const personas = await loadAvailablePersonas({
    guildId,
    userDiscId: user.id,
    serverId: state.server_id,
    userId: invoker?.user_id,
    channelId: channel.id,
    parentChannelId: channel.isThread() ? channel.parent?.id : undefined,
    member: interaction.guild?.members.cache.get(user.id) ?? null,
  });
  await interaction.respond(rankedPersonaChoices(interaction, personas, generationPersonaOptionValue));
}

export async function respondWithPersonaChoices(
  interaction: AutocompleteInteraction,
  serverDiscId: string | undefined,
  include: (persona: TomoriState) => boolean = () => true,
  leadingChoices: readonly ApplicationCommandOptionChoiceData<string>[] = [],
): Promise<void> {
  let responded = false;
  try {
    if (!serverDiscId) {
      responded = true;
      await interaction.respond([]);
      return;
    }

    const personas = (await getCachedAllPersonas(serverDiscId)).filter(include);
    const choices = rankedPersonaChoices(interaction, personas, String, leadingChoices);
    responded = true;
    await interaction.respond(choices);
  } catch {
    if (!responded) {
      try {
        await interaction.respond([]);
      } catch {}
    }
  }
}

export const handleServerPersonaAutocomplete: CommandAutocompleteFunction = async (
  _client: Client,
  interaction: AutocompleteInteraction,
): Promise<void> => respondWithPersonaChoices(interaction, interaction.guild?.id);

export const handleWorkspacePersonaAutocomplete: CommandAutocompleteFunction = async (
  _client: Client,
  interaction: AutocompleteInteraction,
): Promise<void> => respondWithPersonaChoices(interaction, interaction.guild?.id ?? interaction.user.id);

// Unused `_client` parameter must stay because TypeScript allows a shorter function to assign here and silently pass
// `client` as `interaction`.
export async function handlePersonaAutocomplete(
  _client: Client,
  interaction: AutocompleteInteraction,
  formatValue: (personaId: number) => string = String,
  include?: (persona: TomoriState) => boolean,
): Promise<void> {
  try {
    if (!interaction.channel) {
      await interaction.respond([]);
      return;
    }

    const serverDiscId = interaction.guildId ?? interaction.user.id;
    const tomoriState = await getCachedTomoriState(serverDiscId);
    if (!tomoriState) {
      await interaction.respond([]);
      return;
    }

    const allPersonas = await getCachedAllPersonas(serverDiscId);
    if (allPersonas.length === 0) {
      await interaction.respond([]);
      return;
    }

    const invokingMember = interaction.guild?.members.cache.get(interaction.user.id);
    const memberRoleDiscIds = invokingMember?.roles.cache.map((role) => role.id);

    const guildChannel = interaction.guild?.channels.cache.get(interaction.channel.id) ?? interaction.channel;
    const isThread =
      "isThread" in guildChannel && typeof guildChannel.isThread === "function" && guildChannel.isThread();
    const parentChannelId = isThread && "parent" in guildChannel ? guildChannel.parent?.id : undefined;

    const whitelistStatus = await getCachedWhitelistStatus(
      serverDiscId,
      interaction.channel.id,
      memberRoleDiscIds,
      parentChannelId,
    );

    const userRow = await userRepository.loadByDiscordId(interaction.user.id);
    const personalSpotlightStatus = userRow?.user_id
      ? await getCachedPersonalSpotlightStatus(
          tomoriState.server_id,
          userRow.user_id,
          parentChannelId ?? interaction.channel.id,
        )
      : null;

    const eligiblePersonas = filterPersonasForTrigger(allPersonas, whitelistStatus, personalSpotlightStatus);

    const personas = include ? eligiblePersonas.filter(include) : eligiblePersonas;
    await interaction.respond(rankedPersonaChoices(interaction, personas, formatValue));
  } catch (error) {
    try {
      await interaction.respond([]);
    } catch {
      // Ignore respond() errors here so the original failure still reaches the dispatcher.
    }
    throw error;
  }
}
