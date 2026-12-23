import type { StandardEmbedOptions } from "@/types/discord/embed";
import { elevenLabsVoiceErrorKey, isElevenLabsVoiceFailure } from "@/utils/audio/elevenLabsVoiceClone";
import { buildRestrictedErrorDetail, resolveProviderErrorFooter } from "@/utils/discord/stream/errorUi";
import { withProviderOptionCopy } from "@/utils/provider/providerOptionRegistry";
import type { VoiceMessageSynthesisResult } from "@/utils/speech/voiceMessageSynthesis";

export function voiceContentRejection(result: VoiceMessageSynthesisResult, typedDesign = false) {
  const attempt = result.attempts?.at(-1);
  const switchProviderTip =
    attempt?.owner.kind === "personal"
      ? "genai.tips.switch_model_provider_personal"
      : "genai.tips.switch_model_provider";
  if (attempt?.source === "design" && attempt.operations.some((op) => op.operation === "create" && !op.success)) {
    return {
      titleKey: "commands.generate.voice-message.design_blocked_title",
      descriptionKey: "commands.generate.voice-message.design_blocked_description",
      tipKeys: [
        typedDesign ? "genai.tips.test_voice_description" : "genai.tips.edit_voice_description",
        switchProviderTip,
      ],
    };
  }
  return {
    titleKey: "genai.stream.content_blocked_title",
    descriptionKey: "commands.generate.voice-message.speech_blocked_description",
    tipKeys: ["genai.tips.revise_speech", switchProviderTip],
  };
}

function voiceFailureCopy(result: VoiceMessageSynthesisResult, typedDesign: boolean) {
  const { errorKind, providerStatus } = result;
  if (errorKind === "content_blocked") return voiceContentRejection(result, typedDesign);
  if (isElevenLabsVoiceFailure(errorKind)) return { descriptionKey: elevenLabsVoiceErrorKey(errorKind), tipKeys: [] };
  if (errorKind === "script_too_long")
    return {
      titleKey: "commands.generate.voice-message.script_too_long_title",
      descriptionKey: "commands.generate.voice-message.script_too_long_description",
      tipKeys: [],
    };
  if (errorKind === "output_too_large")
    return { descriptionKey: "commands.generate.voice-message.output_too_large_description", tipKeys: [] };
  if (errorKind === "voice_sample_unavailable")
    return { descriptionKey: "genai.tool_failure.voice_sample_unavailable", tipKeys: [] };
  if (errorKind === "reference_transcript_required")
    return { descriptionKey: "commands.generate.voice-message.breeze_transcript_required_description", tipKeys: [] };
  if (errorKind === "authentication" || providerStatus === 401 || providerStatus === 403) {
    const personal = result.attempts?.at(-1)?.owner.kind === "personal";
    return {
      descriptionKey: "commands.generate.voice-message.authentication_failed",
      tipKeys: [personal ? "genai.tips.verify_api_key_personal" : "genai.tips.verify_api_key"],
    };
  }
  if (errorKind === "quota" || providerStatus === 402 || providerStatus === 429)
    return {
      descriptionKey: "commands.generate.voice-message.speech_limit",
      tipKeys: ["genai.tips.check_provider_quota", ...(providerStatus === 429 ? ["genai.tips.wait_and_retry"] : [])],
    };
  if (errorKind === "timeout")
    return { descriptionKey: "commands.voice.join.speech_timeout", tipKeys: ["genai.tips.wait_and_retry"] };
  if (providerStatus !== undefined && providerStatus >= 500)
    return { descriptionKey: "genai.stream.provider_overloaded_description", tipKeys: ["genai.tips.wait_and_retry"] };
  if (errorKind === "malformed_response" || errorKind === "invalid_response")
    return {
      descriptionKey: "commands.generate.voice-message.unusable_audio",
      tipKeys: ["genai.tips.test_speech_model"],
    };
  if (providerStatus !== undefined && providerStatus >= 400)
    return {
      descriptionKey: "commands.generate.voice-message.synthesis_failed_description",
      descriptionVars: { error: `HTTP ${providerStatus}` },
      tipKeys: ["genai.tips.test_speech_model"],
    };
  return { descriptionKey: "commands.voice.join.speech_warm_failed", tipKeys: ["genai.tips.test_speech_model"] };
}

export function voiceFailureFooter(result: VoiceMessageSynthesisResult) {
  const attempt = result.attempts?.at(-1);
  if (!attempt || (result.errorKind !== "content_blocked" && (result.providerStatus ?? 0) < 400)) return;
  const custom =
    result.backendKey === "tts-clone" ||
    result.backendKey === "tts-voice-design" ||
    result.backendKey === "openai-compatible-tts";
  return resolveProviderErrorFooter({
    providerName: custom && result.targetLabel ? { label: result.targetLabel } : attempt.provider,
    textCredentialSource: attempt.owner.kind,
  });
}

export async function voiceFailureEmbed(
  result: VoiceMessageSynthesisResult,
  userDiscId: string,
  serverId: number,
  typedDesign = false,
): Promise<StandardEmbedOptions> {
  const attempt = result.attempts?.at(-1);
  const copy = voiceFailureCopy(result, typedDesign);
  const textCredentialSource = attempt?.owner.kind;
  return {
    titleKey: "commands.generate.voice-message.synthesis_failed_title",
    ...copy,
    tipKeys: await withProviderOptionCopy(copy.tipKeys, {
      surface: "recovery",
      managedProvider: attempt?.managedProvider ?? null,
      userDiscId,
      serverId,
      credentialScope: textCredentialSource,
    }),
    ...voiceFailureFooter(result),
    ...(result.providerDetail &&
      attempt && {
        restrictedDetail: buildRestrictedErrorDetail(result.providerDetail, {
          textCredentialSource,
          triggererDiscId: userDiscId,
        }),
      }),
  };
}
