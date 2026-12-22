import { IRODORI_TAG_GUIDANCE, PAIRED_TAG_GUIDANCE } from "@/utils/speech/pairedTagMarkup";
import { voiceContentRejection } from "@/utils/speech/voiceMessageFailure";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { buildToolPersonaPostContext } from "@/utils/discord/webhook/toolPersonaDelivery";
import { localizer } from "@/utils/text/localizer";
import { HOSTED_SPEECH_LIMITS } from "@/utils/speech/hostedSpeech";
import { personaRepository } from "@/utils/db/repositories";
import { DiscordDeliveryError } from "@/utils/discord/webhook/deliveryOutcome";
import { mediaDeliveryFailure } from "@/utils/discord/webhook/toolMediaDelivery";
import {
  BaseTool,
  type Tool,
  type ToolAssemblyContext,
  type ToolContext,
  type ToolParameterSchema,
  type ToolResult,
} from "@/types/tool/interfaces";
import { createToolVariant } from "@/tools/assembly";
import { resolveToolSpriteSelection } from "@/tools/spriteSelection";
import { setCachedVoiceTranscript } from "@/utils/audio/voiceTranscriptCache";
import { generateVoiceMessageMetadata } from "@/utils/audio/voiceMessageMetadata";
import {
  deliverVoiceMessage,
  postVoiceTranscriptCaption,
  type VoiceDeliveryTarget,
} from "@/utils/discord/webhook/voiceMessageDelivery";
import {
  resolveSpeechTargets,
  speechScriptVariant,
  speechTargetSource,
  speechTargetForSource,
  type SpeechTargets,
  speechTargetFingerprint,
  speechTargetLabel,
  type SpeechTargetResult,
} from "@/utils/provider/speechEndpointResolver";
import {
  resolveAutomaticVoiceSource,
  resolveVoiceCandidateSource,
  type VoiceSourceCandidate,
} from "@/utils/speech/voiceSourceResolution";
import {
  resolveVoiceSourceCapabilities,
  supportsZonosMoodSteering,
  ZONOS_MOODS,
} from "@/utils/speech/voiceSourceCapabilities";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import { recordMinimalNoticeRef } from "@/utils/discord/minimalNoticeBodies";
import { statRepository } from "@/utils/db/repositories";
import { log } from "@/utils/misc/logger";
import { notifyProviderToolFailure } from "@/utils/provider/providerUsage";

// One per reply because text quota counts replies while each synthesis is billed on its own.
const MAX_VOICE_MESSAGES_PER_TURN = 1;

export const VOICE_TOOL_VARIANTS = {
  irodori: {
    toolDescription: "Send a voice message as yourself. Adds a transcript if enabled.",
    scriptDescription: `Exact words to speak. ${IRODORI_TAG_GUIDANCE}`,
  },
  "paired-tags": {
    toolDescription:
      "Send a voice message as yourself. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription: `Exact words to speak. ${PAIRED_TAG_GUIDANCE}`,
  },
  "bracket-tags": {
    toolDescription:
      "Send a voice message as yourself. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription: "Exact words to speak. Use inline expression tags such as [happy] or [whispers].",
  },
  breeze: {
    toolDescription:
      "Send a voice message as yourself. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription:
      "Exact words to speak in English or Mandarin. Use [laugh], [sigh], [cough], or [clears throat] for sounds. Use voice_instructions for delivery like whispering.",
  },
  plain: {
    toolDescription:
      "Send a voice message as yourself. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription: "Plain text only. Write the exact words to speak.",
  },
  emoji: {
    toolDescription:
      "Send a voice message as yourself. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription: "Exact words to speak, with inline emoji for emotion. Leave out bracketed tags.",
  },
  "voice-design": {
    toolDescription:
      "Send a voice message with your voice design prompt. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription:
      "Plain text only. Write the exact words to speak and put delivery direction in voice_instructions when available.",
    voiceInstructionsDescription:
      "Optional one-off delivery direction (e.g. 'whispery and tired'). The directions are unspoken.",
  },
} as const satisfies Record<
  string,
  { toolDescription: string; scriptDescription: string; voiceInstructionsDescription?: string }
>;

export type VoiceScriptMarkup = keyof typeof VOICE_TOOL_VARIANTS;

// Display labels stay out because tool assembly never sees the persona's stored voice name.
function voiceSelectionSnapshot(target: SpeechTargetResult | null, candidate: VoiceSourceCandidate): string {
  return JSON.stringify([
    speechTargetFingerprint(target),
    candidate.id,
    candidate.shape,
    candidate.sampleId,
    candidate.presetReference,
    candidate.designPrompt,
    candidate.voiceId,
  ]);
}

export function buildVoiceMessageToolVariant(
  tool: Tool,
  scriptMarkup: VoiceScriptMarkup,
  options: { voiceInstructionsAvailable?: boolean; zonosMood?: boolean } = {},
): Tool {
  const variant = VOICE_TOOL_VARIANTS[scriptMarkup] ?? VOICE_TOOL_VARIANTS["bracket-tags"];
  const voiceInstructionsAvailable = options.voiceInstructionsAvailable ?? scriptMarkup === "voice-design";
  const parameters: ToolParameterSchema = {
    ...tool.parameters,
    properties: {
      ...tool.parameters.properties,
      script: {
        ...tool.parameters.properties.script,
        description: variant.scriptDescription,
      },
      ...(voiceInstructionsAvailable
        ? {
            voice_instructions: {
              type: "string" as const,
              ...(options.zonosMood
                ? { description: "Optional mood for this message. Omit for ordinary delivery.", enum: ZONOS_MOODS }
                : { description: VOICE_TOOL_VARIANTS["voice-design"].voiceInstructionsDescription }),
            },
          }
        : {}),
    },
  };

  return createToolVariant(tool, {
    description: variant.toolDescription,
    parameters,
  });
}

export class GenerateVoiceMessageTool extends BaseTool {
  name = "generate_voice_message";
  description = VOICE_TOOL_VARIANTS["bracket-tags"].toolDescription;
  category = "discord" as const;
  supportsSpriteSelection = true;

  parameters: ToolParameterSchema = {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: "Short lowercase audio filename with no spaces.",
      },
      script: {
        type: "string",
        description: VOICE_TOOL_VARIANTS["bracket-tags"].scriptDescription,
      },
    },
    required: ["title", "script"],
  };

  async assembleForContext(context: ToolAssemblyContext): Promise<Tool | null> {
    const serverId = Number.parseInt(context.state.server_id, 10);
    const targets: SpeechTargets = Number.isInteger(serverId)
      ? await resolveSpeechTargets(
          serverId,
          context.state.speechToolState?.userId ?? null,
          null,
          Boolean(context.state.activePersonaVoiceId),
        )
      : { design: null, clone: null };
    const candidate = await resolveAutomaticVoiceSource({
      targets: { design: speechTargetSource(targets.design), clone: speechTargetSource(targets.clone) },
      elevenLabsAvailable: Boolean(targets.elevenLabs),
      persona: {
        speech_voice_sample_id: context.state.activePersonaVoiceSampleId,
        speech_voice_preset_reference: context.state.activePersonaPresetVoiceReference,
        speech_voice_id: context.state.activePersonaVoiceId,
        speech_voice_design_prompt: context.state.activePersonaVoiceDesignPrompt,
        voice_source_priority: context.state.activePersonaVoiceSourcePriority,
      },
    });
    if (!candidate) return null;
    const activeSpeechEndpoint = speechTargetForSource(targets, candidate.shape);
    const scriptVariant = activeSpeechEndpoint ? speechScriptVariant(activeSpeechEndpoint) : "plain";
    const voiceDesign = candidate.shape === "design";
    const cloneInstructionsAvailable = resolveVoiceSourceCapabilities(
      speechTargetSource(activeSpeechEndpoint),
    ).cloneInstructionsAvailable;
    const variant =
      voiceDesign && (scriptVariant === "plain" || scriptVariant === "bracket-tags" || scriptVariant === "emoji")
        ? "voice-design"
        : scriptVariant;

    if (context.state.speechToolState) {
      context.state.speechToolState.selection = voiceSelectionSnapshot(activeSpeechEndpoint, candidate);
    }
    const zonosMood = supportsZonosMoodSteering(activeSpeechEndpoint?.endpoint);
    return buildVoiceMessageToolVariant(this, zonosMood ? "plain" : variant, {
      voiceInstructionsAvailable: voiceDesign || cloneInstructionsAvailable,
      zonosMood,
    });
  }

  private buildAttachmentName(title: string, extension: string): string {
    const baseName = title
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40);

    const safeBaseName = baseName.length > 0 ? baseName : "voice";
    return `${safeBaseName}.${extension}`;
  }

  async execute(args: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const validation = this.validateParameters(args);
    if (!validation.isValid) {
      return {
        success: false,
        error: `Invalid parameters: ${validation.errors?.join(", ") || validation.missingParams?.join(", ") || "unknown validation error"}`,
      };
    }

    const title = typeof args.title === "string" ? args.title.trim() : "voice";
    const script = typeof args.script === "string" ? args.script.trim() : "";
    const voiceInstructions = typeof args.voice_instructions === "string" ? args.voice_instructions.trim() : "";
    if (!script) {
      return {
        success: false,
        error: "The voice script was empty.",
      };
    }

    const userId = context.internalUserId ?? null;
    const spriteSelection = await resolveToolSpriteSelection(args, context, context.tomoriState.persona_id);
    if (!spriteSelection.success) return spriteSelection;
    const scopeId = context.guildId ?? ("recipientId" in context.channel ? context.channel.recipientId : undefined);
    const persona = scopeId
      ? (await personaRepository.loadAllForServer(scopeId)).find(
          (entry) => entry.persona_id === context.tomoriState.persona_id,
        )
      : context.tomoriState;
    if (!persona)
      return { success: false, error: localizer(context.locale, "tools.generate_voice_message.persona_missing") };
    const targets = await resolveSpeechTargets(
      context.tomoriState.server_id,
      userId,
      null,
      Boolean(persona.speech_voice_id),
    );
    const candidate = await resolveAutomaticVoiceSource({
      targets: { design: speechTargetSource(targets.design), clone: speechTargetSource(targets.clone) },
      elevenLabsAvailable: Boolean(targets.elevenLabs),
      persona,
    });
    if (!candidate) {
      return { success: false, error: "No configured persona voice matches the server's speech selections." };
    }
    const speechEndpoint = speechTargetForSource(targets, candidate.shape);
    const snapshot = context.streamContext?.speechToolState?.selection;
    if (snapshot && snapshot !== voiceSelectionSnapshot(speechEndpoint, candidate)) {
      return {
        success: false,
        error: localizer(context.locale, "tools.generate_voice_message.stale"),
      };
    }
    const activeEndpoint = speechEndpoint?.endpoint ?? null;
    const source = resolveVoiceCandidateSource(candidate, persona.persona_id);
    if (!source) {
      return { success: false, error: localizer(context.locale, "tools.generate_voice_message.stale") };
    }
    const endpointApiKey = speechEndpoint?.apiKey ?? "";
    if ((context.streamContext?.voiceMessagesSynthesized ?? 0) >= MAX_VOICE_MESSAGES_PER_TURN) {
      return { success: false, error: localizer(context.locale, "tools.generate_voice_message.turn_limit") };
    }

    const synthesisResult = await synthesizeVoiceMessage({
      target: speechEndpoint ?? undefined,
      maxOutputBytes: HOSTED_SPEECH_LIMITS.outputBytes,
      ...(persona.persona_id
        ? {
            routing: {
              serverId: context.tomoriState.server_id,
              userId,
              persona: { ...persona, persona_id: persona.persona_id },
              sourceIsExplicit: false,
            },
          }
        : {}),
      statsUserId: context.internalUserId ?? context.streamContext?.triggererUserId,
      endpoint: activeEndpoint,
      endpointApiKey,
      source,
      script,
      voiceInstructions,
      chatterbox: {
        turboEnabled: context.tomoriState.config.chatterbox_turbo_enabled ?? true,
        cfgWeight: context.tomoriState.config.chatterbox_cfg_weight ?? 0.5,
        exaggeration: context.tomoriState.config.chatterbox_exaggeration ?? 0.5,
      },
      ...(context.abortSignal ? { abortSignal: context.abortSignal } : {}),
    });
    if (synthesisResult.success && synthesisResult.audioBuffer && context.streamContext) {
      context.streamContext.voiceMessagesSynthesized = (context.streamContext.voiceMessagesSynthesized ?? 0) + 1;
    }

    // /kill stops awaiting this tool but cannot stop it, so synthesis that finished before the abort
    // landed still reaches here; delivering now would post a voice message the user killed.
    if (context.abortSignal?.aborted) {
      return { success: false, error: "Voice message generation was cancelled." };
    }

    if (!synthesisResult.success || !synthesisResult.audioBuffer) {
      if (synthesisResult.requestDenied) return notifyProviderToolFailure(context, synthesisResult.requestDenied);
      const attempt = synthesisResult.attempts?.at(-1);
      const toolResult = createProviderToolFailure(
        { message: synthesisResult.details },
        {
          locale: context.locale,
          provider: attempt?.provider ?? synthesisResult.backendKey,
          credentialScope: attempt?.owner.kind ?? speechEndpoint?.owner.kind,
          kind: synthesisResult.errorKind,
          code: synthesisResult.providerCode ?? synthesisResult.providerStatus?.toString(),
        },
      );
      if (synthesisResult.errorKind === "content_blocked" && toolResult.failure) {
        const copy = voiceContentRejection(synthesisResult);
        toolResult.error = localizer(context.locale, copy.descriptionKey);
        toolResult.failure.reason = toolResult.error;
        toolResult.failure.suggestedActions = copy.tipKeys.map((key) => localizer(context.locale, key));
      }
      return {
        ...toolResult,
        data: { attempts: synthesisResult.attempts, cleanupPending: synthesisResult.cleanupPending },
      };
    }

    const isElevenLabs = synthesisResult.backendKey === "elevenlabs";
    const attachmentName = this.buildAttachmentName(title, synthesisResult.extension ?? (isElevenLabs ? "mp3" : "wav"));
    const captionText = synthesisResult.cleanedCaptionText ?? "";
    // Strip MIME parameters because Discord rejects waveform/duration_secs for non-bare types.
    const mimeType = (synthesisResult.contentType ?? (isElevenLabs ? "audio/mpeg" : "audio/wav")).split(";")[0].trim();
    const voiceMeta = await generateVoiceMessageMetadata(synthesisResult.audioBuffer, mimeType);

    if (context.abortSignal?.aborted || context.isExecutionCancelled?.()) {
      return { success: false, error: "Voice message generation was cancelled." };
    }
    if (!voiceMeta) {
      log.warn("[VoiceWaveform] Waveform generation returned null — falling back to plain attachment");
    }

    const target: VoiceDeliveryTarget = {
      ownership: "persona",
      channel: context.channel as VoiceDeliveryTarget["channel"],
      personaPost: {
        ...buildToolPersonaPostContext(context, context.tomoriState),
        appearance: spriteSelection.appearance,
      },
    };

    let sentMessageId: string | undefined;
    try {
      sentMessageId = await deliverVoiceMessage({
        target,
        audioBuffer: synthesisResult.audioBuffer,
        mimeType,
        filename: attachmentName,
        voiceMeta,
      });
    } catch (error) {
      if (error instanceof DiscordDeliveryError) return mediaDeliveryFailure(context, error.outcome);
      throw error;
    }

    if (!sentMessageId) {
      return {
        success: false,
        error: "Voice message delivery failed.",
        responseDelivered: false,
        data: { attempts: synthesisResult.attempts, cleanupPending: synthesisResult.cleanupPending },
      };
    }

    if (sentMessageId && captionText) {
      setCachedVoiceTranscript(sentMessageId, captionText, "tts");
      log.info(
        `[VoiceCache] SET tts (${synthesisResult.backendKey}) | msg=${sentMessageId} | chars=${captionText.length}`,
      );
      if (context.tomoriState.config.voice_transcript_chat_mode) {
        await postVoiceTranscriptCaption(target, captionText);
      } else {
        await recordMinimalNoticeRef(sentMessageId, { kind: "voice", spokenText: captionText });
      }
    }

    // Keyed by TTS backend for engine breakdowns (total sums across keys) because tool_used lacks that dimension.
    if (context.internalUserId) {
      statRepository.recordStat({
        serverId: context.tomoriState.server_id,
        userId: context.internalUserId,
        lineageId: context.tomoriState.persona_lineage_id ?? 0,
        metric: "audio_generated",
        metricKey: synthesisResult.backendKey,
        credentialProvider: synthesisResult.attempts?.at(-1)?.managedProvider ?? undefined,
      });
    }

    return {
      success: true,
      message: synthesisResult.usedSourceFallback
        ? localizer(context.locale, "commands.generate.voice-message.routing_source_fallback")
        : "Voice message generated and sent to Discord.",
      data: {
        source: synthesisResult.effectiveSource ?? source.kind,
        mode: (synthesisResult.effectiveSource ?? source.kind) === "design" ? "design" : "clone",
        target: synthesisResult.targetLabel ?? speechTargetLabel(speechEndpoint),
        usedServerFallback: synthesisResult.usedServerFallback ?? false,
        usedSourceFallback: synthesisResult.usedSourceFallback ?? false,
        attempts: synthesisResult.attempts,
        cleanupPending: synthesisResult.cleanupPending,
      },
      responseDelivered: true,
      endTurn: true,
    };
  }
}
