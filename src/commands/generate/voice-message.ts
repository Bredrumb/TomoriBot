import { elevenLabsVoiceErrorKey, isElevenLabsVoiceFailure } from "@/utils/audio/elevenLabsVoiceClone";
import {
  addGenerationModelOption,
  createGenerationModelAutocomplete,
  resolveGenerationModelOption,
  replyGenerationModelUnavailable,
} from "@/utils/discord/autocomplete/generationModelAutocomplete";
import { GenerationModelUnavailableError } from "@/utils/provider/generationModels";
import { MAX_VOICE_DESIGN_PROMPT_LENGTH } from "@/constants/speech";
import {
  EmbedBuilder,
  MessageFlags,
  type Attachment,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import { parseBuffer } from "music-metadata";
import { personaRepository, statRepository } from "@/utils/db/repositories";
import { loadVoiceSamples } from "@/utils/db/repositories/SpeechRepository";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { sendCooldownDM } from "@/utils/discord/cooldownDM";
import {
  isGuildMessageCommandChannel,
  resolveGuildWebhookTargetChannel,
  resolveGuildWebhookThreadId,
} from "@/utils/discord/guildMessageChannel";
import { handlePersonaAutocomplete } from "@/utils/discord/autocomplete/personaAutocomplete";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { safeSelectOptionText } from "@/utils/discord/ui/interactionCore";
import { promptWithRawModal } from "@/utils/discord/ui/modals";
import type { ModalComponent } from "@/types/discord/modal";
import { getOrCreateWebhook } from "@/utils/discord/webhook/lifecycle";
import { DiscordDeliveryError } from "@/utils/discord/webhook/deliveryOutcome";
import { resolvePersonaWebhookIdentity } from "@/utils/discord/webhook/identity";
import {
  deliverVoiceMessage,
  postVoiceTranscriptCaption,
  type VoiceDeliveryTarget,
} from "@/utils/discord/webhook/voiceMessageDelivery";
import { setCachedVoiceTranscript } from "@/utils/audio/voiceTranscriptCache";
import { generateVoiceMessageMetadata } from "@/utils/audio/voiceMessageMetadata";
import { isChatterboxEndpoint } from "@/providers/custom/styles/ttsCloningAdapter";
import { readSpeechEndpointSettings } from "@/utils/provider/customSpeechEndpointSettings";
import {
  hostedSpeechScriptMarkup,
  isElevenLabsTarget,
  resolveSpeechTargets,
  speechTargetSource,
  speechTargetForSource,
  speechTargetFingerprint,
  speechTargetLabel,
  type SpeechTargetResult,
} from "@/utils/provider/speechEndpointResolver";
import { safeDownload } from "@/utils/security/safeDownload";
import {
  normalizeVoiceSampleToWav,
  SPEECH_SAMPLE_MAX_DURATION_SECS,
  SPEECH_SAMPLE_MAX_MB,
  validateVoiceSampleUpload,
} from "@/utils/speech/voiceSampleAddOperation";
import {
  requiresVoiceCloneTranscript,
  resolveVoiceCandidateSource,
  resolveVoiceSourceCapabilities,
  resolveVoiceSourceCandidates,
  selectDefaultVoiceSource,
  type VoiceSourceCandidate,
} from "@/utils/speech/voiceSourceResolution";
import { supportsZonosMoodSteering } from "@/utils/speech/voiceSourceCapabilities";
import {
  buildVoiceMessageModalComponents,
  getExpressivenessPresets,
  VOICE_MESSAGE_DIRECTION_INPUT_ID,
  VOICE_MESSAGE_EXPRESSIVENESS_INPUT_ID,
  VOICE_MESSAGE_MODAL_COMPONENT_LIMIT,
  VOICE_MESSAGE_MODAL_CUSTOM_ID,
  VOICE_MESSAGE_SCRIPT_INPUT_ID,
  VOICE_MESSAGE_SOURCE_INPUT_ID,
  VOICE_MESSAGE_TRANSCRIPT_INPUT_ID,
  type ExpressivenessBackend,
} from "@/utils/speech/voiceMessageModal";
import {
  synthesizeVoiceMessage,
  type ResolvedVoiceSource,
  type VoiceBackendKey,
} from "@/utils/speech/voiceMessageSynthesis";
import { recordMinimalNoticeRef } from "@/utils/discord/minimalNoticeBodies";
import { filterPersonasForTrigger, isPersonaAllowedForTrigger } from "@/utils/persona/personaAccess";
import { localizer } from "@/utils/text/localizer";
import { ColorCode, log } from "@/utils/misc/logger";
import { CooldownType, type TomoriState, type UserRow } from "@/types/db/schema";
import type { WhitelistCheckResult } from "@/types/misc/channelWhitelist";
import type { PersonalSpotlightStatus } from "@/utils/db/repositories/UserRepository";
import { localizedStatusTitle } from "@/utils/discord/ui/statusTitle";
import { getProviderRequestFailureCopy } from "@/utils/provider/providerUsage";
import { buildRestrictedErrorDetail } from "@/utils/discord/stream/errorUi";
import { withProviderOptionCopy } from "@/utils/provider/providerOptionRegistry";

const BACKEND_LABEL_KEYS: Record<VoiceBackendKey, string> = {
  elevenlabs: "commands.generate.voice-message.backend_elevenlabs",
  "tts-clone": "commands.generate.voice-message.backend_tts_clone",
  "tts-voice-design": "commands.generate.voice-message.backend_tts_voice_design",
  "openrouter-speech": "commands.generate.voice-message.backend_openrouter_speech",
  "google-speech": "commands.generate.voice-message.backend_google_speech",
  "vertex-speech": "commands.generate.voice-message.backend_vertex_speech",
  "openai-compatible-tts": "commands.generate.voice-message.backend_openai_compatible_tts",
};

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  addGenerationModelOption(
    subcommand
      .setName("voice-message")
      .setDescription(localizer("en-US", "commands.generate.voice-message.description"))
      .addStringOption((option) =>
        option
          .setName("persona")
          .setDescription(localizer("en-US", "commands.generate.voice-message.persona_description"))
          .setRequired(false)
          .setAutocomplete(true),
      )
      .addAttachmentOption((option) =>
        option
          .setName("voice_sample")
          .setDescription(localizer("en-US", "commands.generate.voice-message.voice_sample_description"))
          .setRequired(false),
      )
      .addStringOption((option) =>
        option
          .setName("voice_design")
          .setDescription(localizer("en-US", "commands.generate.voice-message.voice_design_description"))
          .setRequired(false)
          .setMaxLength(MAX_VOICE_DESIGN_PROMPT_LENGTH),
      ),
    "commands.generate.voice-message.model_description",
  );

// Persona suggestions reuse handlePersonaAutocomplete because it filters via filterPersonasForTrigger, preventing
// leaks of personas the actor cannot use.
const modelAutocomplete = createGenerationModelAutocomplete("speech");
export const autocomplete: typeof handlePersonaAutocomplete = (client, interaction) =>
  interaction.options.getFocused(true).name === "model"
    ? modelAutocomplete(client, interaction)
    : handlePersonaAutocomplete(client, interaction);

type PreModalFailure = {
  titleKey: string;
  descriptionKey: string;
  descriptionVars?: Record<string, string>;
};

type PersonaResolution = { ok: true; persona: TomoriState } | { ok: false; failure: PreModalFailure };

function resolvePersonaForInvocation(input: {
  allPersonas: readonly TomoriState[];
  availablePersonas: readonly TomoriState[];
  whitelistStatus: WhitelistCheckResult | null;
  personalSpotlightStatus: PersonalSpotlightStatus | null;
  requestedPersonaId: string | null;
}): PersonaResolution {
  const unavailable: PreModalFailure = {
    titleKey: "general.message_cooldown_title",
    descriptionKey: "commands.generate.voice-message.persona_access_blocked",
  };

  if (input.requestedPersonaId) {
    const parsedId = Number.parseInt(input.requestedPersonaId, 10);
    const selected = Number.isInteger(parsedId)
      ? input.availablePersonas.find((persona) => persona.persona_id === parsedId)
      : undefined;

    // Re-checking access after autocomplete is not redundant: autocomplete output is a
    // client-side suggestion and a user can submit any string.
    if (
      !selected?.persona_id ||
      !isPersonaAllowedForTrigger(input.whitelistStatus, input.personalSpotlightStatus, selected.persona_id)
    ) {
      return { ok: false, failure: unavailable };
    }

    return { ok: true, persona: selected };
  }

  const mainPersona = input.allPersonas.find((persona) => !persona.is_alter);
  if (!mainPersona?.persona_id) {
    return {
      ok: false,
      failure: {
        titleKey: "general.errors.tomori_not_setup_title",
        descriptionKey: "general.errors.tomori_not_setup_description",
      },
    };
  }

  if (!isPersonaAllowedForTrigger(input.whitelistStatus, input.personalSpotlightStatus, mainPersona.persona_id)) {
    return { ok: false, failure: unavailable };
  }

  return { ok: true, persona: mainPersona };
}

function describeBackend(locale: string, backendKey: VoiceBackendKey): string {
  return localizer(locale, BACKEND_LABEL_KEYS[backendKey]);
}

// Chatterbox delivery control is gated on the endpoint label sniff rather than shown everywhere because rendering a
// no-op control looks broken.
function resolveExpressivenessBackend(input: {
  target: SpeechTargetResult | null;
  usesElevenLabs: boolean;
  cloneShapeSelected: boolean;
}): ExpressivenessBackend | null {
  if (input.usesElevenLabs || isElevenLabsTarget(input.target)) return "elevenlabs";
  if (input.cloneShapeSelected && isChatterboxEndpoint(input.target?.endpoint ?? null)) return "chatterbox";
  return null;
}

async function resolvePersonaSample(persona: TomoriState) {
  const sampleId = persona.speech_voice_sample_id ?? null;
  if (!sampleId) return null;

  const samples = await loadVoiceSamples(persona.server_id);
  return samples.find((sample) => sample.sample_id === sampleId) ?? null;
}

function resolveSourceDisplayText(input: {
  locale: string;
  candidate: VoiceSourceCandidate;
  personaSampleName: string | null;
  uploadFilename: string | null;
}): string {
  const { locale, candidate } = input;

  if (candidate.id === "upload") {
    return input.uploadFilename ?? localizer(locale, "commands.generate.voice-message.source_upload_fallback");
  }
  if (candidate.id === "persona-sample") {
    return input.personaSampleName ?? localizer(locale, "commands.generate.voice-message.source_sample_fallback");
  }
  if (candidate.presetReference) {
    return localizer(locale, "commands.config.panel.voice_page_preset_reference", {
      name: candidate.presetReference.name,
    });
  }
  if (candidate.shape === "design") {
    // Bare, without the radio's `Design | ` prefix: this field is titled "Voice Used", so the mode
    // prefix would be noise rather than the request-shape signal it carries in the modal.
    return candidate.designPrompt ?? "";
  }
  if (candidate.id === "server-voice") {
    return localizer(locale, "commands.generate.voice-message.source_server_voice");
  }
  return localizer(locale, "commands.generate.voice-message.source_elevenlabs");
}

async function loadUploadedReferenceAudio(
  attachment: Attachment,
): Promise<{ ok: true; refAudio: Buffer } | { ok: false; failure: PreModalFailure }> {
  const downloadResult = await safeDownload(attachment.url, {
    maxSizeMB: SPEECH_SAMPLE_MAX_MB,
    timeoutMs: 30_000,
    knownSize: attachment.size,
  });
  if (!downloadResult.success || !downloadResult.buffer) {
    return {
      ok: false,
      failure: {
        titleKey: "commands.generate.voice-message.upload_failed_title",
        descriptionKey: "commands.generate.voice-message.upload_failed_description",
        descriptionVars: { error: downloadResult.details ?? downloadResult.error ?? "unknown error" },
      },
    };
  }

  const rawBuffer = downloadResult.buffer;
  try {
    const metadata = await parseBuffer(rawBuffer, { mimeType: attachment.contentType ?? undefined });
    const durationSecs = metadata.format.duration ?? 0;
    if (durationSecs > SPEECH_SAMPLE_MAX_DURATION_SECS) {
      return {
        ok: false,
        failure: {
          titleKey: "commands.generate.voice-message.upload_too_long_title",
          descriptionKey: "commands.generate.voice-message.upload_too_long_description",
          descriptionVars: { max: String(SPEECH_SAMPLE_MAX_DURATION_SECS) },
        },
      };
    }
  } catch {
    // music-metadata cannot read every container; an unreadable duration is not a reason to refuse
    // a clip the endpoint may still handle.
    log.warn("[VoiceMessage] Could not parse uploaded sample duration; accepting without validation");
  }

  try {
    const refAudio = await normalizeVoiceSampleToWav(rawBuffer);
    return { ok: true, refAudio };
  } catch (error) {
    log.warn("[VoiceMessage] Uploaded sample normalization failed", error);
    return {
      ok: false,
      failure: {
        titleKey: "commands.generate.voice-message.upload_normalize_failed_title",
        descriptionKey: "commands.generate.voice-message.upload_normalize_failed_description",
      },
    };
  }
}

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  if (!interaction.guildId || !interaction.channel || !isGuildMessageCommandChannel(interaction.channel)) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.voice-message.channel_only_title",
      descriptionKey: "commands.generate.voice-message.channel_only_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channel = interaction.channel;
  const serverDiscId = interaction.guildId;
  const invokingMember = interaction.member as GuildMember | null;

  const allPersonas = await personaRepository.loadAllForServer(serverDiscId);
  if (allPersonas.length === 0) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.tomori_not_setup_title",
      descriptionKey: "general.errors.tomori_not_setup_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const mainPersona = allPersonas.find((persona) => !persona.is_alter) ?? allPersonas[0];
  const recoveryTips = async (
    credentialSource: SpeechTargetResult["owner"]["kind"],
    managedProvider: string | null = null,
  ) => {
    return withProviderOptionCopy([], {
      surface: "recovery",
      managedProvider,
      userDiscId: interaction.user.id,
      serverId: mainPersona.server_id,
      credentialScope: credentialSource,
    });
  };
  if (!mainPersona.config.voice_message_enabled) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.voice-message.disabled_title",
      descriptionKey: "commands.generate.voice-message.disabled_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const cooldownResult = await cooldownRepository.checkMessageTriggerCooldownWithWhitelist(
    serverDiscId,
    interaction.user.id,
    channel.id,
    mainPersona.config.cooldown_type ?? CooldownType.OFF,
    invokingMember,
  );

  if (cooldownResult.isOnCooldown) {
    if (cooldownResult.blockedByWhitelist) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.message_cooldown_title",
        descriptionKey: "commands.generate.voice-message.channel_not_whitelisted",
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await sendCooldownDM(
      interaction.user,
      locale,
      "general.message_cooldown_title",
      "commands.generate.voice-message.cooldown_active",
      {
        seconds: cooldownResult.remainingSeconds.toString(),
        botName: mainPersona.persona_nickname,
      },
      cooldownRepository.getCooldownTypeFooterKey(cooldownResult.cooldownType),
      interaction,
      MessageFlags.Ephemeral,
    );
    return;
  }

  const isThread = channel.isThread();
  const parentChannelId = isThread ? channel.parent?.id : undefined;
  const whitelistStatus = await getCachedWhitelistStatus(
    serverDiscId,
    channel.id,
    invokingMember?.roles.cache.map((role) => role.id),
    parentChannelId,
  );
  const personalSpotlightStatus = userData.user_id
    ? await getCachedPersonalSpotlightStatus(mainPersona.server_id, userData.user_id, parentChannelId ?? channel.id)
    : null;
  const availablePersonas = filterPersonasForTrigger(allPersonas, whitelistStatus, personalSpotlightStatus).filter(
    (persona) => typeof persona.persona_id === "number",
  );

  const personaResolution = resolvePersonaForInvocation({
    allPersonas,
    availablePersonas,
    whitelistStatus,
    personalSpotlightStatus,
    requestedPersonaId: interaction.options.getString("persona"),
  });
  if (!personaResolution.ok) {
    await replyInfoEmbed(interaction, locale, {
      ...personaResolution.failure,
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const persona = personaResolution.persona;

  const modelSelection = await resolveGenerationModelOption(
    interaction,
    mainPersona.server_id,
    userData.user_id ?? null,
    locale,
    "speech",
  );
  if (modelSelection === false) return;
  const targets = await resolveSpeechTargets(
    mainPersona.server_id,
    userData.user_id ?? null,
    modelSelection,
    Boolean(persona.speech_voice_id),
  );
  // Ad-hoc sample and design overrides stay ephemeral and never write to persona_voice_configs or voice_samples, so
  // test runs do not alter saved voices.
  const uploadAttachment = interaction.options.getAttachment("voice_sample");
  if (uploadAttachment) {
    // Metadata-only validation: MIME and byte size, no network, so the 3-second pre-modal
    // window is never at risk from a large attachment.
    const validation = validateVoiceSampleUpload({
      url: uploadAttachment.url,
      filename: uploadAttachment.name,
      contentType: uploadAttachment.contentType,
      size: uploadAttachment.size,
    });
    if (validation !== "ok") {
      await replyInfoEmbed(interaction, locale, {
        titleKey:
          validation === "too-large"
            ? "commands.generate.voice-message.upload_too_large_title"
            : "commands.generate.voice-message.upload_invalid_format_title",
        descriptionKey:
          validation === "too-large"
            ? "commands.generate.voice-message.upload_too_large_description"
            : "commands.generate.voice-message.upload_invalid_format_description",
        descriptionVars: { max: String(SPEECH_SAMPLE_MAX_MB) },
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  }

  const typedDesignPrompt = interaction.options.getString("voice_design");
  const personalEndpoint = modelSelection?.kind === "speech-endpoint" && modelSelection.source === "personal";
  const personaSample = personalEndpoint ? null : await resolvePersonaSample(persona);
  const personaSampleName = personaSample?.name ?? null;
  const referenceTranscriptRequired = requiresVoiceCloneTranscript(speechTargetSource(targets.clone));
  const candidateInput = {
    targets: { design: speechTargetSource(targets.design), clone: speechTargetSource(targets.clone) },
    elevenLabsAvailable: Boolean(targets.elevenLabs),
    persona: personalEndpoint ? {} : persona,
    personaSampleName,
    personaSampleRefText: personaSample?.ref_text,
    uploadFilename: uploadAttachment?.name ?? null,
    typedDesignPrompt,
  };
  const candidates = resolveVoiceSourceCandidates(candidateInput);
  const targetDenial = uploadAttachment
    ? targets.denials?.clone
    : typedDesignPrompt?.trim()
      ? targets.denials?.design
      : candidates.length === 0
        ? (targets.denials?.clone ?? targets.denials?.design)
        : undefined;
  if (targetDenial) {
    await replyInfoEmbed(interaction, locale, {
      ...getProviderRequestFailureCopy(targetDenial, locale),
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (
    uploadAttachment &&
    (isElevenLabsTarget(targets.clone) ||
      !resolveVoiceSourceCapabilities(speechTargetSource(targets.clone)).acceptsCloneShape)
  ) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.voice-message.incompatible_upload_title",
      descriptionKey: isElevenLabsTarget(targets.clone)
        ? "commands.generate.voice-message.elevenlabs_sample_upload_description"
        : "commands.generate.voice-message.incompatible_upload_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (
    typedDesignPrompt?.trim() &&
    !resolveVoiceSourceCapabilities(speechTargetSource(targets.design)).acceptsDesignShape
  ) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.voice-message.incompatible_design_title",
      descriptionKey: "commands.generate.voice-message.incompatible_design_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (candidates.length === 0) {
    log.warn(
      `[/generate voice-message] No voice source candidates available for persona ${persona.persona_id}`,
      undefined,
      {
        userId: userData.user_id,
        serverId: mainPersona.server_id,
        personaId: persona.persona_id,
        metadata: {
          command: "generate voice-message",
          personaId: persona.persona_id,
          designEndpoint: targets.design?.endpoint?.connection_id ?? null,
          cloneEndpoint: targets.clone?.endpoint?.connection_id ?? null,
        },
      },
    );
    if (!interaction.replied && !interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.voice-message.no_voice_source_title",
      descriptionKey: personalEndpoint
        ? "commands.generate.voice-message.personal_endpoint_source_description"
        : referenceTranscriptRequired && personaSample && !personaSample.ref_text?.trim()
          ? "commands.generate.voice-message.breeze_transcript_required_description"
          : "commands.generate.voice-message.no_voice_source_description",
      tipKeys: personalEndpoint ? undefined : await recoveryTips("server"),
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const defaultSource = selectDefaultVoiceSource(candidates);
  let speechEndpoint = speechTargetForSource(targets, defaultSource?.shape);
  let effectiveEndpoint = speechEndpoint?.endpoint ?? null;

  const anyDesignShape = candidates.some((candidate) => candidate.shape === "design");
  const cloneInstructionsAvailable = resolveVoiceSourceCapabilities(
    speechTargetSource(targets.clone),
  ).cloneInstructionsAvailable;
  const expressiveness = resolveExpressivenessBackend({
    target: targets.clone,
    usesElevenLabs: candidates.some((candidate) => candidate.shape === "elevenlabs"),
    cloneShapeSelected: candidates.some((candidate) => candidate.shape === "clone"),
  });

  let modalComponents: ModalComponent[];
  try {
    modalComponents = buildVoiceMessageModalComponents({
      locale,
      candidates,
      scriptMarkup:
        speechEndpoint?.kind === "hosted-model"
          ? hostedSpeechScriptMarkup(speechEndpoint)
          : effectiveEndpoint?.api_style === "breeze-tts-2"
            ? "breeze"
            : effectiveEndpoint
              ? readSpeechEndpointSettings(effectiveEndpoint).scriptMarkup
              : undefined,
      // Requires a design-shaped candidate rather than a design-capable endpoint, because an auto endpoint with only
      // clone candidates would render Delivery Direction only for the dispatcher to drop it.
      designShapeAvailable: anyDesignShape,
      cloneInstructionsAvailable,
      zonosMood: supportsZonosMoodSteering(targets.clone?.endpoint),
      uploadShapeSelected: defaultSource?.id === "upload",
      referenceTranscriptRequired,
      expressiveness,
      chatterboxDefaults: {
        cfgWeight: mainPersona.config.chatterbox_cfg_weight ?? 0.5,
        exaggeration: mainPersona.config.chatterbox_exaggeration ?? 0.5,
      },
    });
  } catch (error) {
    // Caught because the builder runs before interaction acknowledgement, where an uncaught throw triggers Discord's
    // generic timeout instead of an error reply.
    log.error("[/generate voice-message] Failed to build the modal components", error as Error);
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  log.info(
    `[/generate voice-message] Showing modal | server=${serverDiscId} persona=${persona.persona_id} sources=${candidates.map((candidate) => candidate.id).join(",")} components=${modalComponents.length}/${VOICE_MESSAGE_MODAL_COMPONENT_LIMIT}`,
  );

  const modalResult = await promptWithRawModal(
    interaction,
    locale,
    {
      modalCustomId: VOICE_MESSAGE_MODAL_CUSTOM_ID,
      modalTitleKey: "commands.generate.voice-message.modal.title",
      components: modalComponents,
    },
    MessageFlags.Ephemeral,
  );

  if (modalResult.outcome !== "submit" || !modalResult.interaction) return;
  const modalInteraction = modalResult.interaction;

  const script = modalResult.values?.[VOICE_MESSAGE_SCRIPT_INPUT_ID]?.trim() ?? "";
  if (!script) {
    await replyInfoEmbed(modalInteraction, locale, {
      titleKey: "commands.generate.voice-message.empty_script_title",
      descriptionKey: "commands.generate.voice-message.empty_script_description",
      color: ColorCode.WARN,
    });
    return;
  }

  const selectedSourceId = modalResult.values?.[VOICE_MESSAGE_SOURCE_INPUT_ID] ?? defaultSource?.id;
  const freshPersona = (await personaRepository.loadAllForServer(serverDiscId)).find(
    (entry) => entry.persona_id === persona.persona_id,
  );
  let freshTargets: Awaited<ReturnType<typeof resolveSpeechTargets>>;
  try {
    freshTargets = await resolveSpeechTargets(
      mainPersona.server_id,
      userData.user_id ?? null,
      modelSelection,
      Boolean(freshPersona?.speech_voice_id),
    );
  } catch (error) {
    if (!(error instanceof GenerationModelUnavailableError)) throw error;
    await replyGenerationModelUnavailable(modalInteraction, locale);
    return;
  }
  const freshCandidates = freshPersona
    ? resolveVoiceSourceCandidates({
        ...candidateInput,
        targets: { design: speechTargetSource(freshTargets.design), clone: speechTargetSource(freshTargets.clone) },
        elevenLabsAvailable: Boolean(freshTargets.elevenLabs),
        persona: personalEndpoint ? {} : freshPersona,
        personaSampleRefText:
          !personalEndpoint && requiresVoiceCloneTranscript(speechTargetSource(freshTargets.clone))
            ? (await resolvePersonaSample(freshPersona))?.ref_text
            : undefined,
      })
    : [];
  const selectedSource = freshCandidates.find((candidate) => candidate.id === selectedSourceId);
  speechEndpoint = speechTargetForSource(freshTargets, selectedSource?.shape);
  effectiveEndpoint = speechEndpoint?.endpoint ?? null;
  const originalTarget = speechTargetForSource(targets, selectedSource?.shape);
  const originalSource = candidates.find((candidate) => candidate.id === selectedSourceId);
  const freshDenial = freshTargets.denials?.[originalSource?.shape === "design" ? "design" : "clone"];
  if (!selectedSource && freshDenial) {
    await replyInfoEmbed(modalInteraction, locale, {
      ...getProviderRequestFailureCopy(freshDenial, locale),
      color: ColorCode.ERROR,
    });
    return;
  }
  if (
    originalSource?.sampleId !== selectedSource?.sampleId ||
    originalSource?.presetReference?.file !== selectedSource?.presetReference?.file ||
    originalSource?.presetReference?.transcript !== selectedSource?.presetReference?.transcript ||
    originalSource?.designPrompt !== selectedSource?.designPrompt ||
    originalSource?.voiceId !== selectedSource?.voiceId ||
    speechTargetFingerprint(originalTarget) !== speechTargetFingerprint(speechEndpoint) ||
    originalTarget?.endpoint?.api_style !== speechEndpoint?.endpoint?.api_style ||
    originalTarget?.endpoint?.endpoint_url !== speechEndpoint?.endpoint?.endpoint_url ||
    JSON.stringify(originalTarget?.endpoint?.extra_config) !== JSON.stringify(speechEndpoint?.endpoint?.extra_config)
  ) {
    await replyInfoEmbed(modalInteraction, locale, {
      titleKey: "commands.generate.voice-message.stale_title",
      descriptionKey: "commands.generate.voice-message.stale_description",
      color: ColorCode.WARN,
    });
    return;
  }
  if (!selectedSource) {
    await replyInfoEmbed(modalInteraction, locale, {
      titleKey: "commands.generate.voice-message.no_voice_source_title",
      descriptionKey: "commands.generate.voice-message.no_voice_source_description",
      color: ColorCode.ERROR,
    });
    return;
  }

  const voiceInstructions = modalResult.values?.[VOICE_MESSAGE_DIRECTION_INPUT_ID]?.trim() ?? "";
  const referenceTranscript = modalResult.values?.[VOICE_MESSAGE_TRANSCRIPT_INPUT_ID]?.trim() || null;
  const expressivenessValue = modalResult.values?.[VOICE_MESSAGE_EXPRESSIVENESS_INPUT_ID];
  const selectedExpressiveness = resolveExpressivenessBackend({
    target: speechEndpoint,
    usesElevenLabs: selectedSource.shape === "elevenlabs",
    cloneShapeSelected: selectedSource.shape === "clone",
  });
  const preset = selectedExpressiveness
    ? (getExpressivenessPresets(selectedExpressiveness).find((entry) => entry.value === expressivenessValue) ?? null)
    : null;

  const uploadAttachmentFromModal = selectedSource.id === "upload" ? uploadAttachment : null;

  let voiceSource: ResolvedVoiceSource | null;
  if (selectedSource.id === "upload" && uploadAttachmentFromModal) {
    const loaded = await loadUploadedReferenceAudio(uploadAttachmentFromModal);
    if (!loaded.ok) {
      await replyInfoEmbed(modalInteraction, locale, { ...loaded.failure, color: ColorCode.ERROR });
      return;
    }
    voiceSource = { kind: "clone-buffer", refAudio: loaded.refAudio, refText: referenceTranscript };
  } else {
    voiceSource = resolveVoiceCandidateSource(selectedSource, persona.persona_id);
  }
  if (!voiceSource) {
    await replyInfoEmbed(modalInteraction, locale, {
      titleKey: "commands.generate.voice-message.no_voice_source_title",
      descriptionKey: "commands.generate.voice-message.no_voice_source_description",
      color: ColorCode.ERROR,
    });
    return;
  }

  let target: VoiceDeliveryTarget = { ownership: "base", channel, personaId: persona.persona_id };

  if (persona.is_alter) {
    // Persona identity is the point of this command, so a webhook failure is an error rather than
    // a silent fall back to posting as the bot under the wrong name.
    const webhookTargetChannel = resolveGuildWebhookTargetChannel(channel);
    if (!webhookTargetChannel) {
      await replyInfoEmbed(modalInteraction, locale, {
        titleKey: "commands.generate.voice-message.webhook_error_title",
        descriptionKey: "commands.generate.voice-message.webhook_error_description",
        descriptionVars: { error: "channel cannot host a webhook" },
        color: ColorCode.ERROR,
      });
      return;
    }

    const { webhook, errorReason } = await getOrCreateWebhook(webhookTargetChannel);
    if (!webhook) {
      await replyInfoEmbed(modalInteraction, locale, {
        titleKey: "commands.generate.voice-message.webhook_error_title",
        descriptionKey: "commands.generate.voice-message.webhook_error_description",
        descriptionVars: { error: errorReason || "Failed to create webhook" },
        color: ColorCode.ERROR,
      });
      return;
    }

    const identity = await resolvePersonaWebhookIdentity(persona, interaction.guild);
    target = {
      ownership: "base",
      channel,
      webhook,
      threadId: resolveGuildWebhookThreadId(channel),
      personaUsername: identity.username ?? persona.persona_nickname,
      // A locally stored avatar resolves to a data URI with no URL form, so reading `avatarUrl`
      // alone drops it and the webhook silently posts with the bot's default picture.
      personaAvatarUrl: identity.avatarDataUri ?? identity.avatarUrl ?? null,
      personaId: persona.persona_id,
    };
  }

  log.info(
    `[/generate voice-message] Synthesizing | server=${serverDiscId} persona=${persona.persona_id} source=${selectedSource.id} backend=${selectedSource.shape}`,
  );

  const startedAt = performance.now();
  const sourceIsExplicit =
    selectedSource.id === "upload" ||
    selectedSource.id === "typed-design" ||
    (candidates.length > 1 && selectedSource.id !== defaultSource?.id);
  const synthesisResult = await synthesizeVoiceMessage({
    modelIsExplicit: Boolean(modelSelection),
    target: speechEndpoint ?? undefined,
    maxOutputBytes: modalInteraction.attachmentSizeLimit,
    ...(userData.user_id && freshPersona?.persona_id
      ? {
          routing: {
            serverId: mainPersona.server_id,
            userId: userData.user_id,
            persona: { ...freshPersona, persona_id: freshPersona.persona_id },
            sourceIsExplicit,
          },
        }
      : {}),
    endpoint: effectiveEndpoint,
    endpointApiKey: speechEndpoint?.apiKey ?? "",
    source: voiceSource,
    script,
    voiceInstructions,
    chatterbox: {
      turboEnabled: mainPersona.config.chatterbox_turbo_enabled ?? true,
      cfgWeight: preset?.chatterbox?.cfgWeight ?? mainPersona.config.chatterbox_cfg_weight ?? 0.5,
      exaggeration: preset?.chatterbox?.exaggeration ?? mainPersona.config.chatterbox_exaggeration ?? 0.5,
    },
    ...(preset?.stability !== undefined ? { elevenLabsVoiceSettings: { stability: preset.stability } } : {}),
  });

  if ((!synthesisResult.success || !synthesisResult.audioBuffer) && synthesisResult.requestDenied) {
    await replyInfoEmbed(modalInteraction, locale, {
      ...getProviderRequestFailureCopy(synthesisResult.requestDenied, locale),
      color: ColorCode.ERROR,
    });
    return;
  }
  if (!synthesisResult.success || !synthesisResult.audioBuffer) {
    await replyInfoEmbed(
      modalInteraction,
      locale,
      synthesisResult.errorKind === "script_too_long"
        ? {
            titleKey: "commands.generate.voice-message.script_too_long_title",
            descriptionKey: "commands.generate.voice-message.script_too_long_description",
            color: ColorCode.ERROR,
          }
        : {
            titleKey: "commands.generate.voice-message.synthesis_failed_title",
            descriptionKey:
              synthesisResult.errorKind === "output_too_large"
                ? "commands.generate.voice-message.output_too_large_description"
                : synthesisResult.errorKind === "voice_sample_unavailable"
                  ? "genai.tool_failure.voice_sample_unavailable"
                  : synthesisResult.errorKind === "reference_transcript_required"
                    ? "commands.generate.voice-message.breeze_transcript_required_description"
                    : isElevenLabsVoiceFailure(synthesisResult.errorKind)
                      ? elevenLabsVoiceErrorKey(synthesisResult.errorKind)
                      : "commands.generate.voice-message.synthesis_failed_description",
            descriptionVars: { error: synthesisResult.details ?? "unknown error" },
            color: ColorCode.ERROR,
            tipKeys: await recoveryTips(
              synthesisResult.attempts?.at(-1)?.owner.kind ?? "server",
              synthesisResult.attempts?.at(-1)?.managedProvider ?? null,
            ),
            ...(synthesisResult.providerDetail
              ? {
                  restrictedDetail: buildRestrictedErrorDetail(synthesisResult.providerDetail, {
                    textCredentialSource: synthesisResult.attempts?.at(-1)?.owner.kind ?? "server",
                    triggererDiscId: modalInteraction.user.id,
                  }),
                }
              : {}),
          },
    );
    return;
  }

  const audioBuffer = synthesisResult.audioBuffer;
  const isElevenLabs = synthesisResult.backendKey === "elevenlabs";
  const mimeType = (synthesisResult.contentType ?? (isElevenLabs ? "audio/mpeg" : "audio/wav")).split(";")[0].trim();
  const filename = `voice-message.${synthesisResult.extension ?? (isElevenLabs ? "mp3" : "wav")}`;
  const voiceMeta = await generateVoiceMessageMetadata(audioBuffer, mimeType);
  if (!voiceMeta) {
    log.warn("[VoiceMessage] Waveform generation returned null: delivering a plain attachment");
  }

  let sentMessageId: string | undefined;
  try {
    sentMessageId = await deliverVoiceMessage({ target, audioBuffer, mimeType, filename, voiceMeta });
  } catch (error) {
    if (!(error instanceof DiscordDeliveryError)) throw error;
    log.warn("Voice command delivery was not confirmed", { channelId: channel.id, outcome: error.outcome });
  }

  if (!sentMessageId) {
    await replyInfoEmbed(modalInteraction, locale, {
      titleKey: "commands.generate.voice-message.delivery_failed_title",
      descriptionKey: "commands.generate.voice-message.delivery_failed_description",
      color: ColorCode.ERROR,
    });
    return;
  }

  const captionText = synthesisResult.cleanedCaptionText ?? "";
  if (captionText) {
    setCachedVoiceTranscript(sentMessageId, captionText, "tts");
    if (mainPersona.config.voice_transcript_chat_mode) {
      await postVoiceTranscriptCaption(target, captionText);
    } else {
      await recordMinimalNoticeRef(sentMessageId, { kind: "voice", spokenText: captionText });
    }
  }

  // Same three backend keys as the tool: manual invocations are already distinguishable through
  // command_used, and forking the key space would break the cost breakdown in statMetrics.ts.
  if (userData.user_id) {
    statRepository.recordStat({
      serverId: mainPersona.server_id,
      userId: userData.user_id,
      lineageId: persona.persona_lineage_id ?? 0,
      metric: "audio_generated",
      metricKey: synthesisResult.backendKey,
      credentialProvider: synthesisResult.attempts?.at(-1)?.managedProvider ?? undefined,
    });
  }

  const elapsedSeconds = ((performance.now() - startedAt) / 1000).toFixed(1);
  const sourceDisplayText = resolveSourceDisplayText({
    locale,
    candidate:
      (synthesisResult.usedServerFallback || synthesisResult.usedSourceFallback) &&
      !sourceIsExplicit &&
      synthesisResult.effectiveSource
        ? synthesisResult.effectiveSource === "design"
          ? { id: "persona-design", shape: "design", designPrompt: freshPersona?.speech_voice_design_prompt ?? "" }
          : synthesisResult.effectiveSource === "clone"
            ? { id: "persona-sample", shape: "clone" }
            : synthesisResult.effectiveSource === "preset-clone" && freshPersona?.speech_voice_preset_reference
              ? { id: "preset-sample", shape: "clone", presetReference: freshPersona.speech_voice_preset_reference }
              : synthesisResult.effectiveSource === "elevenlabs"
                ? { id: "elevenlabs", shape: "elevenlabs", voiceId: freshPersona?.speech_voice_id ?? "" }
                : selectedSource
        : selectedSource,
    personaSampleName,
    uploadFilename: uploadAttachment?.name ?? null,
  });
  const successEmbed = new EmbedBuilder()
    .setTitle(localizedStatusTitle(locale, "commands.generate.voice-message.success_title", ColorCode.SUCCESS))
    .setDescription(
      localizer(locale, "commands.generate.voice-message.success_description", {
        persona: persona.persona_nickname,
        backend: describeBackend(locale, synthesisResult.backendKey),
        elapsed: elapsedSeconds,
      }),
    )
    .addFields({
      name: localizer(locale, "commands.generate.voice-message.success_source_field"),
      value: safeSelectOptionText(sourceDisplayText, 1024),
    })
    .addFields({
      name: localizer(locale, "commands.generate.voice-message.success_target_field"),
      value: safeSelectOptionText(synthesisResult.targetLabel ?? speechTargetLabel(speechEndpoint), 1024),
    })
    .addFields({
      name: localizer(locale, "commands.generate.voice-message.success_routing_field"),
      value: [
        localizer(
          locale,
          synthesisResult.usedServerFallback
            ? "commands.generate.voice-message.routing_server_fallback"
            : synthesisResult.attempts?.at(-1)?.owner.kind === "personal"
              ? "commands.generate.voice-message.routing_personal"
              : "commands.generate.voice-message.routing_server",
        ),
        ...(synthesisResult.usedSourceFallback
          ? [localizer(locale, "commands.generate.voice-message.routing_source_fallback")]
          : []),
      ].join("\n"),
    })
    .setColor(ColorCode.SUCCESS);

  await modalInteraction.editReply({ embeds: [successEmbed] });

  log.success(
    `[/generate voice-message] Delivered | server=${serverDiscId} persona=${persona.persona_id} backend=${synthesisResult.backendKey} source=${selectedSource.id} elapsed=${elapsedSeconds}s`,
  );
}
