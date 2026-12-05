import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { buildToolPersonaPostContext } from "@/utils/discord/webhook/toolPersonaDelivery";
import { localizer } from "@/utils/text/localizer";
import { HOSTED_SPEECH_LIMITS } from "@/utils/speech/hostedSpeech";
import { loadSpeechRoutingPolicy } from "@/utils/db/repositories/SpeechRepository";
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
import { ELEVENLABS_SERVICE_NAME } from "@/utils/audio/elevenLabsAccount";
import { setCachedVoiceTranscript } from "@/utils/audio/voiceTranscriptCache";
import { generateVoiceMessageMetadata } from "@/utils/audio/voiceMessageMetadata";
import { getOptApiKey, hasOptApiKey } from "@/utils/security/crypto";
import {
  deliverVoiceMessage,
  postVoiceTranscriptCaption,
  type VoiceDeliveryTarget,
} from "@/utils/discord/webhook/voiceMessageDelivery";
import {
  hostedSpeechScriptMarkup,
  resolveSpeechTargets,
  speechTargetSource,
  speechTargetForSource,
  type SpeechTargets,
  speechTargetFingerprint,
  speechTargetLabel,
  type SpeechTargetResult,
} from "@/utils/provider/speechEndpointResolver";
import { resolveVoiceSourceCandidates, type VoiceSourceCandidate } from "@/utils/speech/voiceSourceResolution";
import { resolveVoiceSourceCapabilities } from "@/utils/speech/voiceSourceCapabilities";
import { synthesizeVoiceMessage, type ResolvedVoiceSource } from "@/utils/speech/voiceMessageSynthesis";
import { recordMinimalNoticeRef } from "@/utils/discord/minimalNoticeBodies";
import { statRepository } from "@/utils/db/repositories";
import { log } from "@/utils/misc/logger";
import { notifyProviderToolFailure } from "@/utils/provider/providerUsage";

// One per reply because text quota counts replies while each synthesis is billed on its own.
const MAX_VOICE_MESSAGES_PER_TURN = 1;

// Keys match the speech endpoint's script_markup setting so the tool registry can proxy variants, defaulting to
// "bracket-tags" for ElevenLabs or unset endpoints.
export const VOICE_TOOL_VARIANTS = {
  "bracket-tags": {
    toolDescription:
      "Send a voice message as the active persona. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription: "Exact words to speak. Use inline expression tags such as [happy] or [whispers].",
  },
  plain: {
    toolDescription:
      "Send a voice message as the active persona. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription: "Plain text only. Write the exact words to speak.",
  },
  emoji: {
    toolDescription:
      "Send a voice message as the active persona. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
    scriptDescription: "Exact words to speak, with inline emoji for emotion. Leave out bracketed tags.",
  },
  "voice-design": {
    toolDescription:
      "Send a voice message with the active persona's voice design prompt. Use when requested, required by the conversation, or helpful to the reply. Adds a transcript if enabled.",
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
    candidate.designPrompt,
    candidate.voiceId,
  ]);
}

export function buildVoiceMessageToolVariant(
  tool: Tool,
  scriptMarkup: VoiceScriptMarkup,
  options: { voiceInstructionsAvailable?: boolean } = {},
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
              description: VOICE_TOOL_VARIANTS["voice-design"].voiceInstructionsDescription,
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
          context.state.speechToolState?.userId,
          null,
          Boolean(context.state.activePersonaVoiceId),
        )
      : { design: null, clone: null };
    const candidate = resolveVoiceSourceCandidates({
      targets: { design: speechTargetSource(targets.design), clone: speechTargetSource(targets.clone) },
      elevenLabsAvailable: Boolean(targets.elevenLabs),
      legacyElevenLabsAvailable:
        !targets.clone &&
        (!context.state.speechToolState?.userId ||
          (await loadSpeechRoutingPolicy(serverId, context.state.speechToolState.userId)).serverAllowed) &&
        (await hasOptApiKey(serverId, ELEVENLABS_SERVICE_NAME)),
      persona: {
        speech_voice_sample_id: context.state.activePersonaVoiceSampleId,
        speech_voice_id: context.state.activePersonaVoiceId,
        speech_voice_design_prompt: context.state.activePersonaVoiceDesignPrompt,
        voice_source_priority: context.state.activePersonaVoiceSourcePriority,
      },
    })[0];
    if (!candidate) return null;
    const activeSpeechEndpoint = speechTargetForSource(targets, candidate.shape);
    const scriptMarkup =
      activeSpeechEndpoint?.kind === "hosted-model"
        ? hostedSpeechScriptMarkup(activeSpeechEndpoint)
        : ((activeSpeechEndpoint?.endpoint?.extra_config.script_markup as string | undefined) ?? "bracket-tags");
    const voiceDesign = candidate.shape === "design";
    const cloneInstructionsAvailable = resolveVoiceSourceCapabilities(
      speechTargetSource(activeSpeechEndpoint),
    ).cloneInstructionsAvailable;
    const variant = voiceDesign
      ? "voice-design"
      : scriptMarkup in VOICE_TOOL_VARIANTS
        ? (scriptMarkup as VoiceScriptMarkup)
        : "bracket-tags";

    if (context.state.speechToolState) {
      context.state.speechToolState.selection = voiceSelectionSnapshot(activeSpeechEndpoint, candidate);
    }
    return buildVoiceMessageToolVariant(this, variant, {
      voiceInstructionsAvailable: voiceDesign || cloneInstructionsAvailable,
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

    const userId = context.internalUserId ?? context.streamContext?.triggererUserId;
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
    const legacyKey =
      !targets.clone &&
      (!userId || (await loadSpeechRoutingPolicy(context.tomoriState.server_id, userId)).serverAllowed)
        ? ((await getOptApiKey(context.tomoriState.server_id, ELEVENLABS_SERVICE_NAME)) ?? "")
        : "";
    const candidate = resolveVoiceSourceCandidates({
      targets: { design: speechTargetSource(targets.design), clone: speechTargetSource(targets.clone) },
      elevenLabsAvailable: Boolean(targets.elevenLabs),
      legacyElevenLabsAvailable: Boolean(legacyKey),
      persona,
    })[0];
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
    const source: ResolvedVoiceSource =
      candidate.shape === "design"
        ? { kind: "design", designPrompt: candidate.designPrompt ?? "", personaId: persona.persona_id }
        : candidate.id === "persona-sample"
          ? { kind: "clone", voiceSampleId: candidate.sampleId ?? 0 }
          : { kind: "elevenlabs", voiceId: candidate.voiceId ?? "" };
    const elevenLabsApiKey = source.kind === "elevenlabs" ? speechEndpoint?.apiKey || legacyKey : "";
    const endpointApiKey = speechEndpoint?.apiKey ?? "";
    if ((context.streamContext?.voiceMessagesSynthesized ?? 0) >= MAX_VOICE_MESSAGES_PER_TURN) {
      return { success: false, error: localizer(context.locale, "tools.generate_voice_message.turn_limit") };
    }

    const synthesisResult = await synthesizeVoiceMessage({
      target: speechEndpoint ?? undefined,
      maxOutputBytes: HOSTED_SPEECH_LIMITS.outputBytes,
      ...(userId && persona.persona_id
        ? {
            routing: {
              serverId: context.tomoriState.server_id,
              userId,
              persona: { ...persona, persona_id: persona.persona_id },
              sourceIsExplicit: false,
            },
          }
        : {}),
      endpoint: activeEndpoint,
      endpointApiKey,
      elevenLabsApiKey,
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
      if (synthesisResult.errorKind === "voice_not_found") {
        return {
          success: false,
          error: localizer(context.locale, "commands.generate.voice-message.elevenlabs_voice_not_found"),
        };
      }
      const attempt = synthesisResult.attempts?.at(-1);
      return {
        ...createProviderToolFailure(
          { message: synthesisResult.details },
          {
            locale: context.locale,
            provider: attempt?.provider ?? synthesisResult.backendKey,
            credentialScope: attempt?.owner.kind ?? speechEndpoint?.owner.kind,
            kind: synthesisResult.errorKind,
            code: synthesisResult.providerCode,
          },
        ),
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
      message: "Voice message generated and sent to Discord.",
      data: {
        source: synthesisResult.effectiveSource ?? source.kind,
        mode: (synthesisResult.effectiveSource ?? source.kind) === "design" ? "design" : "clone",
        target: synthesisResult.targetLabel ?? speechTargetLabel(speechEndpoint),
        usedServerFallback: synthesisResult.usedServerFallback ?? false,
        attempts: synthesisResult.attempts,
        cleanupPending: synthesisResult.cleanupPending,
      },
      responseDelivered: true,
      endTurn: true,
    };
  }
}
