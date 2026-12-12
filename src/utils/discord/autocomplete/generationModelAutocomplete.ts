import { findProviderOption, findProviderOptionByActiveProvider } from "@/utils/provider/providerOptionRegistry";
import {
  MessageFlags,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type ModalSubmitInteraction,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { loadUsableImageModels } from "@/utils/provider/usableImageModels";
import type { GenerationModelCapability } from "@/types/provider/generationModels";
import type { StandardEmbedOptions } from "@/types/discord/embed";
import { getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { userRepository } from "@/utils/db/repositories";
import { replyInfoEmbed, safeSelectOptionText } from "@/utils/discord/ui/interactionCore";
import { ColorCode } from "@/utils/misc/logger";
import {
  generationModelValue,
  GENERATION_MODEL_CHOICE_MAX_LENGTH,
  loadGenerationModelChoices,
  type GenerationModelChoice,
} from "@/utils/provider/generationModels";
import { getProviderDisplayName } from "@/utils/provider/providerInfoRegistry";
import type { VoiceSourceMode } from "@/utils/speech/voiceSourceCapabilities";
import { localizer } from "@/utils/text/localizer";

// Discord rejects longer autocomplete lists, so the limit applies after searching the full catalog.
const MAX_AUTOCOMPLETE_CHOICES = 25;
const AUTOCOMPLETE_TIMEOUT_MS = 2_000;

export function addGenerationModelOption(
  subcommand: SlashCommandSubcommandBuilder,
  descriptionKey: string,
): SlashCommandSubcommandBuilder {
  return subcommand.addStringOption((option) =>
    option.setName("model").setDescription(localizer("en-US", descriptionKey)).setRequired(false).setAutocomplete(true),
  );
}

const MISSING_SPEECH_MODE_COPY: Record<VoiceSourceMode, Pick<StandardEmbedOptions, "titleKey" | "descriptionKey">> = {
  clone: {
    titleKey: "commands.generate.voice-message.incompatible_upload_title",
    descriptionKey: "commands.generate.voice-message.incompatible_upload_description",
  },
  design: {
    titleKey: "commands.generate.voice-message.incompatible_design_title",
    descriptionKey: "commands.generate.voice-message.incompatible_design_description",
  },
};

function missingSpeechMode(
  choice: GenerationModelChoice,
  interaction: AutocompleteInteraction | ChatInputCommandInteraction,
): VoiceSourceMode | null {
  if (interaction.options.getSubcommand() !== "voice-message") return null;
  const clone = interaction.isAutocomplete()
    ? Boolean(interaction.options.get("voice_sample"))
    : Boolean(interaction.options.getAttachment("voice_sample"));
  if (clone && !choice.speechModes?.includes("clone")) return "clone";
  const design = Boolean(interaction.options.getString("voice_design")?.trim());
  if (design && !choice.speechModes?.includes("design")) return "design";
  return null;
}

function compatibleChoices(
  choices: GenerationModelChoice[],
  interaction: AutocompleteInteraction | ChatInputCommandInteraction,
): GenerationModelChoice[] {
  if (
    interaction.commandName !== "novelai" &&
    interaction.options.getSubcommand() === "image" &&
    interaction.options.getString("mode") !== "auto"
  ) {
    return choices.filter((choice) => choice.kind !== "image-nai");
  }
  return choices.filter((choice) => missingSpeechMode(choice, interaction) === null);
}

export function createGenerationModelAutocomplete(capability: GenerationModelCapability) {
  return async (_client: Client, interaction: AutocompleteInteraction): Promise<void> => {
    let responded = false;
    try {
      const buildChoices = async () => {
        const [state, user] = await Promise.all([
          getCachedTomoriState(interaction.guildId ?? interaction.user.id),
          userRepository.loadByDiscordId(interaction.user.id),
        ]);
        const choices = state
          ? compatibleChoices(
              await loadGenerationModelChoices(state.server_id, user?.user_id ?? null, capability),
              interaction,
            )
          : [];
        const focused = interaction.options.getFocused().toLowerCase().trim();
        const results = choices
          .map((choice) => {
            const provider = getProviderDisplayName(choice.provider, interaction.locale);
            const suffixKey =
              choice.source === "personal"
                ? "commands.generate.model_personal_suffix"
                : "commands.generate.model_server_suffix";
            const emptySuffix = localizer(interaction.locale, suffixKey, { provider: "" });
            const providerLabel = safeSelectOptionText(
              provider,
              GENERATION_MODEL_CHOICE_MAX_LENGTH - emptySuffix.length - 1,
            );
            const suffix = localizer(interaction.locale, suffixKey, { provider: providerLabel });
            const name = `${safeSelectOptionText(choice.name, GENERATION_MODEL_CHOICE_MAX_LENGTH - suffix.length)}${suffix}`;
            const model = choice.name.toLowerCase();
            const rank = model === focused ? 0 : model.startsWith(focused) ? 1 : 2;
            return {
              name,
              value: generationModelValue(choice),
              rank,
              search: `${choice.name} ${provider} ${suffix}`.toLowerCase(),
            };
          })
          .filter((choice) => choice.search.includes(focused))
          .sort((left, right) => left.rank - right.rank || left.name.localeCompare(right.name))
          .slice(0, MAX_AUTOCOMPLETE_CHOICES)
          .map(({ name, value }) => ({ name, value }));
        return results;
      };
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const results = await Promise.race([
          buildChoices(),
          new Promise<Awaited<ReturnType<typeof buildChoices>>>((resolve) => {
            timeout = setTimeout(() => resolve([]), AUTOCOMPLETE_TIMEOUT_MS);
          }),
        ]);
        responded = true;
        await interaction.respond(results);
      } finally {
        clearTimeout(timeout);
      }
    } catch (error) {
      if (!responded) {
        await interaction.respond([]).catch(() => undefined);
        throw error;
      }
    }
  };
}

export async function replyGenerationModelUnavailable(
  interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
  locale: string,
  recovery: Pick<StandardEmbedOptions, "footerKey" | "files"> = {},
): Promise<void> {
  await replyInfoEmbed(interaction, locale, {
    titleKey: "commands.generate.model_unavailable_title",
    descriptionKey: "commands.generate.model_unavailable_description",
    color: ColorCode.WARN,
    flags: MessageFlags.Ephemeral,
    ...recovery,
  });
}

export async function resolveDefaultImageModel(
  state: TomoriState,
  userId: number | null,
  kind: "image" | "image-nai",
  personalProvider?: string,
): Promise<GenerationModelChoice | null> {
  const choices = (await loadUsableImageModels(state.server_id, userId)).filter((choice) => choice.kind === kind);
  const preferred = kind === "image" ? state.config.diffusion_model_id : state.config.nai_diffusion_model_id;
  const matches = choices.filter((choice) => choice.modelId === preferred);
  if (matches.length < 2) return matches[0] ?? choices[0] ?? null;
  const catalog = findProviderOption(matches[0].provider)?.catalogProvider ?? matches[0].provider;
  const owner =
    matches[0].source === "personal"
      ? personalProvider
      : findProviderOptionByActiveProvider(catalog, { kind: "server", ownerId: state.server_id, state }, "image")
          ?.value;
  return matches.find((choice) => choice.provider === (owner ?? catalog)) ?? matches[0];
}

export async function resolveGenerationModelOption(
  interaction: ChatInputCommandInteraction,
  serverId: number,
  userId: number | null,
  locale: string,
  capability: GenerationModelCapability,
): Promise<GenerationModelChoice | null | false> {
  const value = interaction.options.getString("model");
  if (value === null) return null;
  const choice = (await loadGenerationModelChoices(serverId, userId, capability)).find(
    (entry) => generationModelValue(entry) === value,
  );
  const missingMode = choice ? missingSpeechMode(choice, interaction) : null;
  if (missingMode) {
    await replyInfoEmbed(interaction, locale, {
      ...MISSING_SPEECH_MODE_COPY[missingMode],
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return false;
  }
  if (!choice || compatibleChoices([choice], interaction).length === 0) {
    await replyGenerationModelUnavailable(interaction, locale);
    return false;
  }
  return choice;
}
