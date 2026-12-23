import {
  addGenerationModelOption,
  createGenerationModelAutocomplete,
  resolveGenerationModelOption,
} from "@/utils/discord/autocomplete/generationModelAutocomplete";
import { handlePersonaAutocomplete } from "@/utils/discord/autocomplete/personaAutocomplete";
import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  TextInputStyle,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type Message,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { personaRepository } from "@/utils/db/repositories";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { sendCooldownDM } from "@/utils/discord/cooldownDM";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { promptWithRawModal } from "@/utils/discord/ui/modals";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { CooldownType, type TomoriState, type UserRow } from "@/types/db/schema";
import { ColorCode, log } from "@/utils/misc/logger";
import { filterPersonasForTrigger } from "@/utils/persona/personaAccess";
import { resolveSelectedPersona } from "@/utils/persona/personaOptionValue";
import { localizer } from "@/utils/text/localizer";
import { buildSceneTextQuotaTriggerKey, buildSceneTurnDirective } from "@/utils/chat/sceneTurn";
import type { SceneTurnMetadata, SceneTurnSpeaker } from "@/utils/chat/types";
import { localizedStatusTitle } from "@/utils/discord/ui/statusTitle";

const MODAL_CUSTOM_ID = "generate_scene_modal";
const CYCLES_INPUT_ID = "generate_scene_cycles";
const INSTRUCTIONS_INPUT_ID = "generate_scene_instructions";
const SPEAKER_OPTIONS = ["persona_1", "persona_2", "persona_3"] as const;

// Kept low at 10 because each cycle runs one LLM turn per selected speaker and posts every turn to the channel.
const GENERATE_SCENE_MAX_CYCLES = 10;

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  addGenerationModelOption(
    subcommand
      .setName("scene")
      .setDescription(localizer("en-US", "commands.generate.scene.description"))
      .addStringOption((option) =>
        option
          .setName("persona_1")
          .setDescription(localizer("en-US", "commands.generate.scene.persona_1_description"))
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((option) =>
        option
          .setName("persona_2")
          .setDescription(localizer("en-US", "commands.generate.scene.persona_2_description"))
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((option) =>
        option
          .setName("persona_3")
          .setDescription(localizer("en-US", "commands.generate.scene.persona_3_description"))
          .setRequired(false)
          .setAutocomplete(true),
      ),
    "commands.generate.scene.model_description",
  );

const modelAutocomplete = createGenerationModelAutocomplete("text");
export const autocomplete: typeof handlePersonaAutocomplete = (client, interaction) =>
  interaction.options.getFocused(true).name === "model"
    ? modelAutocomplete(client, interaction)
    : handlePersonaAutocomplete(client, interaction);

function parseCycleCount(rawValue: string | undefined): number | null {
  if (!rawValue?.trim()) return null;
  const parsed = Number.parseInt(rawValue.trim(), 10);
  return Number.isNaN(parsed) || String(parsed) !== rawValue.trim() ? null : parsed;
}

function buildSceneSequence(speakers: SceneTurnSpeaker[], cycles: number): SceneTurnSpeaker[] {
  const sequence: SceneTurnSpeaker[] = [];
  for (let cycle = 0; cycle < cycles; cycle++) {
    sequence.push(...speakers);
  }
  return sequence;
}

async function loadAvailablePersonas(params: {
  serverDiscId: string;
  serverId: number;
  userId: number | undefined;
  channelId: string;
  parentChannelId: string | undefined;
  member: GuildMember | null;
}): Promise<TomoriState[]> {
  const [personas, whitelistStatus, personalSpotlightStatus] = await Promise.all([
    getCachedAllPersonas(params.serverDiscId),
    getCachedWhitelistStatus(
      params.serverDiscId,
      params.channelId,
      params.member?.roles.cache.map((role) => role.id),
      params.parentChannelId,
    ),
    params.userId
      ? getCachedPersonalSpotlightStatus(params.serverId, params.userId, params.parentChannelId ?? params.channelId)
      : null,
  ]);
  return whitelistStatus.isTriggerAllowed
    ? filterPersonasForTrigger(personas, whitelistStatus, personalSpotlightStatus)
    : [];
}

function resolveSelectedSpeakers(params: {
  selectedIds: number[];
  availablePersonas: TomoriState[];
}): SceneTurnSpeaker[] | null {
  const speakers: SceneTurnSpeaker[] = [];

  for (const selectedId of params.selectedIds) {
    const persona = params.availablePersonas.find((candidate) => candidate.persona_id === selectedId);
    if (!persona?.persona_id) {
      return null;
    }

    speakers.push({
      personaId: persona.persona_id,
      personaName: persona.persona_nickname,
    });
  }

  return speakers;
}

export async function execute(
  client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  if (!interaction.channel || !("messages" in interaction.channel)) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const isDMChannel = !interaction.guildId;
  const serverDiscId = interaction.guildId ?? interaction.user.id;

  if (!isDMChannel) {
    const botMember = interaction.guild?.members.me;
    if (!botMember) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const guildChannel = interaction.guild?.channels.cache.get(interaction.channel.id) ?? interaction.channel;
    if (!("permissionsFor" in guildChannel)) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const permissions = guildChannel.permissionsFor(botMember);
    const isThread =
      "isThread" in guildChannel && typeof guildChannel.isThread === "function" && guildChannel.isThread();
    const canSendMessages = isThread
      ? permissions?.has(PermissionFlagsBits.SendMessagesInThreads)
      : permissions?.has(PermissionFlagsBits.SendMessages);

    if (
      !permissions?.has(PermissionFlagsBits.ViewChannel) ||
      !permissions?.has(PermissionFlagsBits.ReadMessageHistory) ||
      !canSendMessages
    ) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.generate.scene.missing_permissions_title",
        descriptionKey: "commands.generate.scene.missing_permissions_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  }

  const tomoriState = await personaRepository.loadState(serverDiscId);
  if (!tomoriState) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const modelSelection = await resolveGenerationModelOption(
    interaction,
    tomoriState.server_id,
    userData.user_id ?? null,
    locale,
    "text",
  );
  if (modelSelection === false) return;

  const invokingMember = interaction.member as GuildMember | null;
  const cooldownType = tomoriState.config.cooldown_type ?? CooldownType.OFF;
  const cooldownResult = await cooldownRepository.checkMessageTriggerCooldownWithWhitelist(
    serverDiscId,
    interaction.user.id,
    interaction.channel.id,
    cooldownType,
    invokingMember,
  );

  if (cooldownResult.isOnCooldown) {
    if (cooldownResult.blockedByWhitelist) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.message_cooldown_title",
        descriptionKey: "commands.generate.scene.channel_not_whitelisted",
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await sendCooldownDM(
      interaction.user,
      locale,
      "general.message_cooldown_title",
      "commands.generate.scene.cooldown_active",
      {
        seconds: cooldownResult.remainingSeconds.toString(),
        botName: tomoriState.persona_nickname,
      },
      cooldownRepository.getCooldownTypeFooterKey(cooldownResult.cooldownType),
      interaction,
      MessageFlags.Ephemeral,
    );
    return;
  }

  const personaScope = {
    serverDiscId,
    serverId: tomoriState.server_id,
    userId: userData.user_id,
    channelId: interaction.channel.id,
    parentChannelId: interaction.channel.isThread() ? interaction.channel.parent?.id : undefined,
  };
  const availablePersonas = await loadAvailablePersonas({ ...personaScope, member: invokingMember });

  if (availablePersonas.length < 2) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.scene.not_enough_personas_title",
      descriptionKey: "commands.generate.scene.not_enough_personas_description",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const selectedIds: number[] = [];
  for (const option of SPEAKER_OPTIONS) {
    const rawPersona = interaction.options.getString(option);
    if (rawPersona === null) continue;

    const personaId = resolveSelectedPersona(availablePersonas, rawPersona)?.persona_id;
    if (!personaId) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.generate.scene.invalid_personas_title",
        descriptionKey: "commands.generate.scene.persona_unavailable_description",
        descriptionVars: { option },
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    selectedIds.push(personaId);
  }

  if (new Set(selectedIds).size !== selectedIds.length) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.scene.invalid_personas_title",
      descriptionKey: "commands.generate.scene.invalid_personas_description",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const fetchedMessages = await interaction.channel.messages.fetch({
    limit: normalizeMessageFetchLimit(tomoriState.config.message_fetch_limit),
  });
  const latestMessage = fetchedMessages.first();
  if (!latestMessage) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.scene.no_messages_title",
      descriptionKey: "commands.generate.scene.no_messages_description",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const maxCycles = GENERATE_SCENE_MAX_CYCLES;

  const modalResult = await promptWithRawModal(
    interaction,
    locale,
    {
      modalCustomId: MODAL_CUSTOM_ID,
      modalTitleKey: "commands.generate.scene.modal.title",
      components: [
        {
          customId: CYCLES_INPUT_ID,
          labelKey: "commands.generate.scene.modal.cycles_label",
          descriptionKey: "commands.generate.scene.modal.cycles_description",
          placeholder: localizer(locale, "commands.generate.scene.modal.cycles_placeholder", {
            max: String(maxCycles),
          }),
          required: true,
          minLength: 1,
          maxLength: Math.max(1, String(maxCycles).length),
          style: TextInputStyle.Short,
        },
        {
          customId: INSTRUCTIONS_INPUT_ID,
          labelKey: "commands.generate.scene.modal.instructions_label",
          descriptionKey: "commands.generate.scene.modal.instructions_description",
          placeholder: localizer(locale, "commands.generate.scene.modal.instructions_placeholder"),
          required: false,
          maxLength: 1000,
          style: TextInputStyle.Paragraph,
        },
      ],
    },
    // Skips auto-defer so refusals stay private while the public reply enters channel context, which stays safe because
    // only cached reads run before either answer.
  );

  if (modalResult.outcome !== "submit" || !modalResult.interaction) {
    return;
  }

  const modalInteraction = modalResult.interaction;
  const speakers = resolveSelectedSpeakers({
    selectedIds,
    availablePersonas: await loadAvailablePersonas({
      ...personaScope,
      member: modalInteraction.member as GuildMember | null,
    }),
  });

  if (!speakers) {
    await replyInfoEmbed(modalInteraction, locale, {
      titleKey: "commands.generate.scene.invalid_personas_title",
      descriptionKey: "commands.generate.scene.speakers_changed_description",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const cycles = parseCycleCount(modalResult.values?.[CYCLES_INPUT_ID]);
  if (!cycles || cycles < 1 || cycles > maxCycles) {
    await replyInfoEmbed(modalInteraction, locale, {
      titleKey: "commands.generate.scene.invalid_cycles_title",
      descriptionKey: "commands.generate.scene.invalid_cycles_description",
      descriptionVars: { max: String(maxCycles) },
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const sequence = buildSceneSequence(speakers, cycles);
  const additionalInstructions = modalResult.values?.[INSTRUCTIONS_INPUT_ID]?.trim() || undefined;
  const firstSceneTurn: SceneTurnMetadata = {
    commandId: interaction.id,
    sequence,
    turnIndex: 0,
    totalTurns: sequence.length,
    additionalInstructions,
    modelSelection: modelSelection ?? undefined,
  };

  const speakingOrder = speakers.map((speaker) => speaker.personaName).join(" → ");
  const descriptionLines = [
    localizer(locale, "commands.generate.scene.success_order_line", { order: speakingOrder }),
    localizer(locale, "commands.generate.scene.success_rounds_line", {
      rounds: String(cycles),
      turns: String(sequence.length),
    }),
  ];
  if (additionalInstructions) {
    descriptionLines.push(
      localizer(locale, "commands.generate.scene.success_instructions_line", {
        instructions: additionalInstructions,
      }),
    );
  }

  const executorAvatarUrl = invokingMember
    ? invokingMember.displayAvatarURL({ size: 64, extension: "png", forceStatic: true })
    : interaction.user.displayAvatarURL({ size: 64, extension: "png", forceStatic: true });

  await modalInteraction.reply({
    embeds: [
      new EmbedBuilder()
        .setTitle(localizedStatusTitle(locale, "commands.generate.scene.success_title", ColorCode.SUCCESS))
        .setDescription(descriptionLines.join("\n"))
        .setColor(ColorCode.SUCCESS)
        .setFooter({
          text: localizer(locale, "commands.generate.scene.success_footer", {
            user: interaction.user.username,
          }),
          iconURL: executorAvatarUrl,
        }),
    ],
  });

  log.info(
    `[/generate scene] Starting scene in channel ${interaction.channel.id}: ${sequence
      .map((speaker) => speaker.personaName)
      .join(" -> ")}`,
  );

  await tomoriChat({
    client,
    message: latestMessage as Message,
    isFromQueue: false,
    isManuallyTriggered: true,
    restartsPersonaChain: true,
    selectedPersonaId: sequence[0].personaId,
    triggeredPersonaIds: speakers.map((speaker) => speaker.personaId),
    textQuotaSource: "user",
    textQuotaTriggerKey: buildSceneTextQuotaTriggerKey(firstSceneTurn),
    textQuotaUserDiscId: interaction.user.id,
    manualSystemPrompt: buildSceneTurnDirective(firstSceneTurn),
    shouldSurfaceUserErrors: true,
    manualTriggerInvoker: {
      userDiscId: interaction.user.id,
      username: interaction.user.username,
      locale,
      member: invokingMember,
    },
    sceneTurn: firstSceneTurn,
  });
}
