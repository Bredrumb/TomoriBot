import { beforeAll, afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import {
  ChannelType,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Message,
} from "discord.js";
import { execute } from "@/commands/generate/voice-message";
import { speechModelSchema, type CustomEndpointRow } from "@/types/db/schema";
import type { ModalOptions } from "@/types/discord/modal";
import { personaRepository, statRepository } from "@/utils/db/repositories";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import * as realTargets from "@/utils/provider/speechEndpointResolver";
import { ProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import * as realSynthesis from "@/utils/speech/voiceMessageSynthesis";
import { getSelfReplyChainState, joinSelfReplyChain, startSelfReplyChain } from "@/utils/chat/selfReplyState";
import * as sends from "@/utils/discord/webhook/singleAttemptMessage";
import * as realDelivery from "@/utils/discord/webhook/voiceMessageDelivery";
import * as realMetadata from "@/utils/audio/voiceMessageMetadata";
import * as textDisplayModal from "@/utils/discord/textDisplayModal";
import * as realModals from "@/utils/discord/ui/modals";
import * as realWhitelist from "@/utils/cache/channelWhitelistCache";
import * as realSpotlight from "@/utils/cache/personalSpotlightCache";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createScopedModuleMocker } from "../../helpers/mockSurface";
import { hasLocaleKey, initializeLocalizer } from "@/utils/text/localizer";
import { collectCaseFailures, localizedCopy, RUNTIME_LOCALES } from "../../helpers/localeCases";
import * as realSamples from "@/utils/db/repositories/SpeechRepository";
import { DiscordDeliveryError } from "@/utils/discord/webhook/deliveryOutcome";

const design: CustomEndpointRow = {
  connection_id: 1,
  custom_endpoint_id: 1,
  server_id: 1,
  user_id: null,
  label: "Design",
  capability: "speech",
  api_style: "tts-clone",
  endpoint_url: "http://127.0.0.1:9001",
  requires_auth: false,
  extra_config: { voice_mode: "voice-design", script_markup: "plain" },
  has_tools: false,
  sees_images: false,
  sees_videos: false,
  supports_structoutput: false,
  strict_role_alternation: false,
  supports_prefix_completion: false,
  supports_assistant_prefill: false,
  verbatim_tool_calling: false,
  is_default: false,
};
const clone: CustomEndpointRow = {
  ...design,
  connection_id: 2,
  custom_endpoint_id: 2,
  label: "Clone",
  endpoint_url: "http://127.0.0.1:9002",
  extra_config: { voice_mode: "clone", script_markup: "plain" },
};
let hostedTargets: Awaited<ReturnType<typeof realTargets.resolveSpeechTargets>> | null = null;
const resolvedUserIds: Array<number | undefined> = [];
function customTarget(endpoint: CustomEndpointRow): realTargets.SpeechTargetResult {
  return {
    kind: "custom-endpoint",
    owner: { kind: "server", ownerId: 1 },
    endpoint,
    apiKey: `${endpoint.label.toLowerCase()}-key`,
  };
}
function hostedTarget(mode: "design" | "clone", personal = false): realTargets.SpeechTargetResult {
  return {
    kind: "hosted-model",
    endpoint: null,
    owner: { kind: personal ? "personal" : "server", ownerId: 1 },
    credentialId: 10,
    credentialRevision: 1,
    credentialProvider: mode === "design" ? "google" : "openrouter",
    apiKey: "synthetic-key",
    model: speechModelSchema.parse({
      speech_model_id: mode === "design" ? 1 : 2,
      provider: mode === "design" ? "google" : "openrouter",
      voice_mode: mode,
      codename: mode === "design" ? "gemini-3.8-flash-tts" : "fish-audio/s3-pro",
    }),
  };
}
function elevenLabsTarget(): realTargets.SpeechTargetResult {
  return {
    kind: "hosted-model",
    endpoint: null,
    owner: { kind: "server", ownerId: 1 },
    credentialId: 11,
    credentialRevision: 1,
    credentialProvider: "elevenlabs",
    apiKey: "synthetic-key",
    model: speechModelSchema.parse({
      speech_model_id: 3,
      provider: "elevenlabs",
      voice_mode: "clone",
      codename: "eleven_v4",
    }),
  };
}
let persona = createPersona({
  speech_voice_sample_id: 12,
  speech_voice_design_prompt: "Warm voice",
  config: { voice_message_enabled: true },
});
let selectedSource: string | null = null;
let changeTarget = false;
let failSynthesis = false;
let failDelivery = false;
let unconfirmedDelivery = false;
let onSubmit: (() => void) | null = null;
let modal: ReturnType<typeof makeFakeInteraction>;
let scriptPlaceholder: string | undefined;
const requests: realSynthesis.VoiceMessageSynthesisRequest[] = [];
let synthesisResultOverride: Partial<realSynthesis.VoiceMessageSynthesisResult> = {};

const scoped = createScopedModuleMocker(mock, {
  "@/utils/db/repositories/SpeechRepository": realSamples,
  "@/utils/provider/speechEndpointResolver": realTargets,
  "@/utils/speech/voiceMessageSynthesis": realSynthesis,
  "@/utils/discord/webhook/voiceMessageDelivery": realDelivery,
  "@/utils/audio/voiceMessageMetadata": realMetadata,
  "@/utils/discord/ui/modals": realModals,
  "@/utils/cache/channelWhitelistCache": realWhitelist,
  "@/utils/cache/personalSpotlightCache": realSpotlight,
});
scoped.module("@/utils/db/repositories/SpeechRepository", () => ({
  ...realSamples,
  loadSpeechRoutingPolicy: async () => ({ serverAllowed: true, fallbackEnabled: true }),
  loadVoiceSamples: async () => [
    {
      sample_id: 12,
      name: "Test sample",
      file_path: "test.wav",
      server_id: 1,
      ref_text: null,
      duration_ms: 1000,
    },
  ],
}));
scoped.module("@/utils/provider/speechEndpointResolver", () => ({
  ...realTargets,
  resolveSpeechTargets: async (_serverId: number, userId?: number) => {
    resolvedUserIds.push(userId);
    return (
      hostedTargets ?? {
        design: customTarget(changeTarget ? { ...design, custom_endpoint_id: 3 } : design),
        clone: customTarget(clone),
      }
    );
  },
}));
scoped.module("@/utils/speech/voiceMessageSynthesis", () => ({
  ...realSynthesis,
  synthesizeVoiceMessage: async (request: realSynthesis.VoiceMessageSynthesisRequest) => {
    requests.push(request);
    const isElevenLabs = request.source.kind === "elevenlabs";
    return {
      success: !failSynthesis,
      backendKey: isElevenLabs ? "elevenlabs" : request.source.kind === "design" ? "tts-voice-design" : "tts-clone",
      audioBuffer: Buffer.from("audio"),
      contentType: isElevenLabs ? "audio/mpeg" : "audio/wav",
      extension: isElevenLabs ? "mp3" : "wav",
      ...synthesisResultOverride,
    };
  },
}));
scoped.module("@/utils/discord/webhook/voiceMessageDelivery", () => ({
  ...realDelivery,
  deliverVoiceMessage: async () => {
    if (unconfirmedDelivery) throw new DiscordDeliveryError("unconfirmed", new Error("Accepted POST response lost"));
    return failDelivery ? null : "message-id";
  },
}));
scoped.module("@/utils/audio/voiceMessageMetadata", () => ({
  ...realMetadata,
  generateVoiceMessageMetadata: async () => null,
}));
scoped.module("@/utils/discord/ui/modals", () => ({
  ...realModals,
  promptWithRawModal: async (_interaction: unknown, _locale: string, options: ModalOptions) => {
    const script = options.components.find((field) => field.customId === "voice_message_script");
    scriptPlaceholder = script && "placeholder" in script ? script.placeholder : undefined;
    onSubmit?.();
    await modal.interaction.deferReply();
    return {
      outcome: "submit",
      interaction: modal.interaction,
      values: {
        voice_message_script: "Hello",
        ...(selectedSource ? { voice_message_source: selectedSource } : {}),
      },
    };
  },
}));
scoped.module("@/utils/cache/channelWhitelistCache", () => ({
  ...realWhitelist,
  getCachedWhitelistStatus: async () => null,
}));
scoped.module("@/utils/cache/personalSpotlightCache", () => ({
  ...realSpotlight,
  getCachedPersonalSpotlightStatus: async () => null,
}));

beforeAll(initializeLocalizer);
afterEach(() => mock.restore());

async function run(
  options: {
    priority?: "design" | "clone";
    source?: string;
    stale?: boolean;
    synthesisFailure?: boolean;
    deliveryFailure?: boolean;
    unconfirmedDelivery?: boolean;
    elevenLabs?: boolean;
    replacementVoiceId?: string;
    targets?: NonNullable<typeof hostedTargets>;
    sourceOnly?: "design" | "clone";
    changeHosted?: () => void;
    synthesisResult?: Partial<realSynthesis.VoiceMessageSynthesisResult>;
    upload?: boolean;
    voiceDesign?: string;
    publicTranscript?: boolean;
    locale?: string;
  } = {},
) {
  requests.length = 0;
  synthesisResultOverride = options.synthesisResult ?? {};
  resolvedUserIds.length = 0;
  hostedTargets =
    options.targets ?? (options.elevenLabs ? { design: customTarget(design), clone: elevenLabsTarget() } : null);
  selectedSource = options.source ?? null;
  changeTarget = false;
  failSynthesis = options.synthesisFailure ?? false;
  failDelivery = options.deliveryFailure ?? false;
  unconfirmedDelivery = options.unconfirmedDelivery ?? false;
  persona = createPersona({
    speech_voice_sample_id: options.elevenLabs || options.sourceOnly === "design" ? null : 12,
    speech_voice_design_prompt: options.elevenLabs || options.sourceOnly === "clone" ? null : "Warm voice",
    speech_voice_id: options.elevenLabs ? "voice-initial" : null,
    ...(options.priority && { voice_source_priority: options.priority }),
    config: { voice_message_enabled: true, voice_transcript_chat_mode: options.publicTranscript ?? false },
  });
  modal = makeFakeInteraction();
  scriptPlaceholder = undefined;
  onSubmit = () => {
    options.changeHosted?.();
    if (options.stale) changeTarget = true;
    if (options.replacementVoiceId) persona = { ...persona, speech_voice_id: options.replacementVoiceId };
  };
  spyOn(statRepository, "recordStat").mockImplementation(() => undefined);
  spyOn(personaRepository, "loadAllForServer").mockImplementation(async () => [persona]);
  spyOn(cooldownRepository, "checkMessageTriggerCooldownWithWhitelist").mockResolvedValue({
    isOnCooldown: false,
    remainingSeconds: 0,
    cooldownType: 0,
  });
  const command = makeFakeInteraction({
    guildId: "guild-1",
    channel: {
      id: "channel-1",
      type: ChannelType.GuildText,
      isThread: () => false,
      client: { user: { username: "Mirri" } },
    },
  });
  Object.assign(command.interaction.options, {
    getAttachment: () =>
      options.upload
        ? {
            name: "reference.wav",
            url: "https://cdn.discordapp.com/attachments/reference.wav",
            contentType: "audio/wav",
            size: 1000,
          }
        : null,
    getString: (name: string) => (name === "voice_design" ? (options.voiceDesign ?? null) : null),
  });
  await execute(
    {} as Client,
    command.interaction as unknown as ChatInputCommandInteraction,
    createUserRow(),
    options.locale ?? "en-US",
  );
  return [...command.calls, ...modal.calls];
}

describe("Voice message command routing", () => {
  it("attributes the public caption to the command invoker without taking over another conversation", async () => {
    const running = startSelfReplyChain("channel-1", "fixture-starter");
    const captions: Message[] = [];
    spyOn(sends, "sendChannelMessageOnce").mockImplementation(async (channel, payload) => {
      const caption = { id: "fixture-caption", channel, channelId: channel.id, content: payload.content } as Message;
      captions.push(caption);
      return caption;
    });
    await run({ publicTranscript: true, synthesisResult: { cleanedCaptionText: "Hi Juno" } });
    expect(captions).toHaveLength(1);
    const [caption] = captions;
    expect((await joinSelfReplyChain(caption))?.originUserDiscId).toBe(modal.interaction.user.id);
    expect(getSelfReplyChainState(caption.channelId)).toBe(running);
  });

  it("renders the requested mode's denial before compatibility and missing-source errors", async () => {
    const denied = new ProviderRequestDeniedError(undefined, (locale) => ({
      titleKey: "general.errors.personal_provider_credentials_error_title",
      description: localizedCopy(locale, "general.errors.personal_provider_credentials_error_description"),
    }));
    for (const input of ["no-source", "upload", "design"] as const) {
      const mode = input === "design" ? "design" : "clone";
      const calls = await run({
        upload: input === "upload",
        voiceDesign: input === "design" ? "Warm voice" : undefined,
        targets: { design: null, clone: null, denials: { [mode]: denied } },
      });
      expect(requests).toHaveLength(0);
      expect(modal.calls).toHaveLength(0);
      expect(JSON.stringify(calls)).toContain(
        localizedCopy("en-US", "general.errors.personal_provider_credentials_error_description"),
      );
      expect(calls.some((call) => call.method === "reply")).toBe(true);
    }
  });

  it("keeps a usable mode available when the other mode is denied", async () => {
    const denied = new ProviderRequestDeniedError(undefined, (locale) => ({
      titleKey: "general.errors.personal_provider_credentials_error_title",
      description: localizedCopy(locale, "general.errors.personal_provider_credentials_error_description"),
    }));
    for (const mode of ["design", "clone"] as const) {
      const target = hostedTarget(mode);
      const calls = await run({
        targets: {
          design: mode === "design" ? target : null,
          clone: mode === "clone" ? target : null,
          denials: { [mode === "design" ? "clone" : "design"]: denied },
        },
        sourceOnly: mode,
      });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.target).toBe(target);
      expect(JSON.stringify(calls)).not.toContain(
        localizedCopy("en-US", "general.errors.personal_provider_credentials_error_description"),
      );
    }
  });

  it("renders the selected mode's current denial after modal revocation without switching modes", async () => {
    const denied = new ProviderRequestDeniedError(undefined, (locale) => ({
      titleKey: "general.errors.personal_provider_credentials_error_title",
      description: localizedCopy(locale, "general.errors.personal_provider_credentials_error_description"),
    }));
    for (const mode of ["design", "clone"] as const) {
      const targets = { design: hostedTarget("design"), clone: hostedTarget("clone") };
      const calls = await run({
        targets,
        priority: mode,
        changeHosted: () => {
          hostedTargets = { ...targets, [mode]: null, denials: { [mode]: denied } };
        },
      });
      expect(requests).toHaveLength(0);
      expect(modal.calls[0]?.method).toBe("deferReply");
      expect(calls.some((call) => call.method === "editReply")).toBe(true);
      expect(JSON.stringify(calls)).toContain(
        localizedCopy("en-US", "general.errors.personal_provider_credentials_error_description"),
      );
    }
  });

  it("explains which explicit voice input needs a compatible model before opening the modal in every locale", async () => {
    const failures = collectCaseFailures();
    for (const locale of RUNTIME_LOCALES) {
      for (const input of ["upload", "design"] as const) {
        const calls = await run({
          locale,
          upload: input === "upload",
          voiceDesign: input === "design" ? "Warm voice" : undefined,
          targets: {
            design: input === "upload" ? hostedTarget("design") : null,
            clone: input === "design" ? hostedTarget("clone") : null,
          },
        });
        failures.check(`${locale}: ${input}`, () => {
          expect(requests).toHaveLength(0);
          expect(modal.calls).toHaveLength(0);
          expect(calls.some((call) => call.method === "reply")).toBe(true);
          const payload = JSON.stringify(calls);
          for (const part of ["title", "description"]) {
            const key = `commands.generate.voice-message.incompatible_${input}_${part}`;
            expect(payload).toContain(localizedCopy(hasLocaleKey(locale, key) ? locale : "en-US", key));
          }
        });
      }
    }
    failures.expectNoFailures();
  });

  it("uses a typed voice description with a hosted Design model", async () => {
    await run({
      voiceDesign: "Quiet voice",
      targets: { design: hostedTarget("design"), clone: null },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.source).toEqual({ kind: "design", designPrompt: "Quiet voice" });
  });

  it("shows the effective description and explains when a reference failed", async () => {
    const calls = await run({
      priority: "clone",
      synthesisResult: { backendKey: "tts-voice-design", usedSourceFallback: true, effectiveSource: "design" },
    });
    expect(requests[0]?.source.kind).toBe("clone");
    const receipt = JSON.stringify(calls.findLast((call) => call.method === "editReply"));
    expect(receipt).toContain(localizedCopy("en-US", "commands.generate.voice-message.routing_source_fallback"));
    expect(receipt).toContain(persona.speech_voice_design_prompt ?? "missing description");
    const failure = await run({
      sourceOnly: "clone",
      synthesisFailure: true,
      synthesisResult: { errorKind: "voice_sample_unavailable" },
    });
    expect(JSON.stringify(failure)).toContain(localizedCopy("en-US", "genai.tool_failure.voice_sample_unavailable"));
  });

  it("renders the final target label after server fallback even when its model name is empty", async () => {
    const targetLabel = "Server fallback speech";
    const calls = await run({
      targets: { design: hostedTarget("design", true), clone: null },
      sourceOnly: "design",
      synthesisResult: {
        targetLabel,
        usedServerFallback: true,
        attempts: [
          {
            provider: "tts-clone",
            managedProvider: null,
            model: "",
            owner: { kind: "server", ownerId: 1 },
            source: "design",
            synthesisSuccess: true,
            operations: [],
          },
        ],
      },
    });
    const receipt = calls.findLast((call) => call.method === "editReply")?.args[0] as {
      embeds: Array<{ toJSON(): { fields?: Array<{ name: string; value: string }> } }>;
    };
    const fields = receipt.embeds[0]?.toJSON().fields;
    expect(
      fields?.find(
        (field) => field.name === localizedCopy("en-US", "commands.generate.voice-message.success_target_field"),
      )?.value,
    ).toBe(targetLabel);
    expect(fields?.every((field) => field.value.trim().length > 0)).toBe(true);
  });

  it("shows the paired tag example for Fish and the Japanese example for Irodori v5", async () => {
    await run({ targets: { clone: hostedTarget("clone"), design: null }, sourceOnly: "clone" });
    expect(scriptPlaceholder).toBe(
      localizedCopy("en-US", "commands.generate.voice-message.modal.script_placeholder_paired_tags"),
    );

    const irodori = customTarget({
      ...clone,
      extra_config: { voice_mode: "clone", script_markup: "paired-tags", irodori_v5: true },
    });
    await run({ targets: { clone: irodori, design: null }, sourceOnly: "clone" });
    expect(scriptPlaceholder).toBe(
      localizedCopy("en-US", "commands.generate.voice-message.modal.script_placeholder_irodori_v5"),
    );
  });

  it("passes independently owned hosted targets and saved source identity through opening and submission", async () => {
    for (const mode of ["design", "clone"] as const) {
      for (const personal of [false, true]) {
        const targets = { design: hostedTarget("design", personal), clone: hostedTarget("clone", !personal) };
        await run({ targets, sourceOnly: mode });
        expect(requests).toHaveLength(1);
        expect(requests[0]?.target).toEqual(targets[mode]);
        expect(requests[0]?.routing?.userId).toBe(1);
        expect(requests[0]?.routing?.sourceIsExplicit).toBe(false);
        expect(requests[0]?.source.kind).toBe(mode);
        if (mode === "design") expect(requests[0]?.source).toHaveProperty("personaId", persona.persona_id);
        expect(resolvedUserIds).toEqual([1, 1]);
      }
    }
  });
  it("rejects model, credential, owner, and target-kind changes even when numeric IDs collide", async () => {
    const initial = hostedTarget("design");
    if (initial.kind !== "hosted-model") throw new Error("Missing hosted fixture");
    const replacements: realTargets.SpeechTargetResult[] = [
      { ...initial, model: { ...initial.model, codename: "gemini-3.8-flash-lite-tts", speech_model_id: 3 } },
      { ...initial, credentialRevision: 2 },
      { ...initial, apiKey: "synthetic-rotated-provider-key" },
      { ...initial, owner: { kind: "personal", ownerId: 1 } },
      customTarget(design),
    ];
    for (const replacement of replacements) {
      const calls = await run({
        targets: { design: initial, clone: null },
        sourceOnly: "design",
        changeHosted: () => {
          hostedTargets = { design: replacement, clone: null };
        },
      });
      expect(requests).toHaveLength(0);
      expect(JSON.stringify(calls)).toContain(
        localizedCopy("en-US", "commands.generate.voice-message.stale_description"),
      );
    }
    await run({
      targets: { design: customTarget(design), clone: null },
      sourceOnly: "design",
      changeHosted: () => {
        hostedTargets = { design: initial, clone: null };
      },
    });
    expect(requests).toHaveLength(0);
  });
  it("synthesizes once through each matching target when personas prioritize different sources", async () => {
    for (const priority of ["design", "clone"] as const) {
      await run({ priority });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.source.kind).toBe(priority);
      expect(requests[0]?.endpoint?.custom_endpoint_id).toBe(priority === "design" ? 1 : 2);
      expect(requests[0]?.endpointApiKey).toBe(priority === "design" ? "design-key" : "clone-key");
    }
  });
  it("honors an invocation source without changing persona priority", async () => {
    await run({ source: "persona-sample", priority: "design" });
    expect(requests[0]?.endpoint?.custom_endpoint_id).toBe(2);
    expect(persona.voice_source_priority).toBe("design");
  });
  it("rejects a target changed while the modal was open", async () => {
    const calls = await run({ stale: true, priority: "design" });
    expect(requests).toHaveLength(0);
    expect(JSON.stringify(calls)).toContain(
      localizedCopy("en-US", "commands.generate.voice-message.stale_description"),
    );
  });
  it("rejects an ElevenLabs voice changed while the modal was open", async () => {
    const calls = await run({ elevenLabs: true, replacementVoiceId: "voice-replacement" });
    expect(requests).toHaveLength(0);
    expect(JSON.stringify(calls)).toContain(
      localizedCopy("en-US", "commands.generate.voice-message.stale_description"),
    );
  });
  it("uses the unchanged ElevenLabs voice selected when the modal opened", async () => {
    await run({ elevenLabs: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.source).toEqual({ kind: "elevenlabs", voiceId: "voice-initial" });
  });
  it.each(["typed-design", "persona-design"])("shows private recovery steps for a blocked %s voice", async (source) => {
    const collector = spyOn(textDisplayModal, "attachTextDisplayModalCollector").mockImplementation(() => {});
    const providerDetail = "HTTP 400: synthetic provider rejection";
    const calls = await run({
      synthesisFailure: true,
      source,
      voiceDesign: source === "typed-design" ? "Warm narration" : undefined,
      targets: { design: hostedTarget("design", true), clone: null },
      sourceOnly: "design",
      synthesisResult: {
        backendKey: "google-speech",
        errorKind: "content_blocked",
        providerCode: "SAFETY",
        providerStatus: 400,
        providerDetail,
        attempts: [
          {
            provider: "google",
            managedProvider: null,
            model: "gemini-3.8-flash-tts",
            source: "design",
            owner: { kind: "personal", ownerId: 1 },
            synthesisSuccess: false,
            errorKind: "content_blocked",
            operations: [{ operation: "create", success: false, status: 400 }],
          },
        ],
      },
    });
    const failure = calls.find((call) => call.method === "editReply");
    const payload = JSON.stringify(failure?.args[0]);
    expect(payload).toContain("error_full_detail");
    expect(payload).toContain("error_tip_details");
    expect(payload).toContain(localizedCopy("en-US", "commands.generate.voice-message.design_blocked_description"));
    expect(payload).toContain(
      localizedCopy("en-US", "genai.stream.error_footer_personal_provider", { provider: "Google Gemini" }),
    );
    expect(payload).not.toContain(providerDetail);
    const tips = collector.mock.calls.find(([options]) => options.customId === "error_tip_details")?.[0];
    const tipText = tips?.render("en-US", modal.interaction as unknown as ButtonInteraction).content;
    expect(tipText?.includes(localizedCopy("en-US", "genai.tips.test_voice_description"))).toBe(
      source === "typed-design",
    );
    expect(tipText?.includes(localizedCopy("en-US", "genai.tips.edit_voice_description"))).toBe(
      source === "persona-design",
    );
    expect(tipText).toContain(localizedCopy("en-US", "genai.tips.switch_model_provider_personal"));
  });

  it("does not retry synthesis through the other slot after synthesis or delivery failure", async () => {
    for (const options of [{ synthesisFailure: true }, { deliveryFailure: true }]) {
      await run(options);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.endpoint?.custom_endpoint_id).toBe(2);
    }
  });

  it("reports unconfirmed voice delivery without a success receipt or another synthesis", async () => {
    const calls = await run({ unconfirmedDelivery: true });
    expect(requests).toHaveLength(1);
    expect(statRepository.recordStat).not.toHaveBeenCalled();
    const copy = JSON.stringify(calls);
    expect(copy).toContain(localizedCopy("en-US", "commands.generate.voice-message.delivery_failed_description"));
    expect(copy).not.toContain(localizedCopy("en-US", "commands.generate.voice-message.success_title"));
  });
});
