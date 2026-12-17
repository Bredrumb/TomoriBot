import {
  isElevenLabsTarget,
  speechTargetFingerprint,
  type SpeechTargetResult,
} from "@/utils/provider/speechEndpointResolver";
import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import { findLivePreset, hasLiveCredential, resolveLiveCredential } from "@/providers/google/geminiLive";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { isZonosDefaultSpeaker, isZonosEndpoint } from "@/utils/speech/voiceSourceCapabilities";
import { createHash } from "node:crypto";
import { MAX_VOICE_DESIGN_PROMPT_LENGTH } from "@/constants/speech";
import { TextInputStyle, type ModalSubmitInteraction } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import type { ElevenLabsVoiceCatalogEntry } from "@/utils/audio/elevenLabsVoiceCatalog";
import { buildConfigModalFieldId, type RawModalPayload } from "@/utils/discord/ui/configModals";
import { isConfigRouteAuthorized, type ConfigActor } from "@/utils/discord/interactions/configPermissionPolicy";
import {
  deniedReceipt,
  repaint,
  staleReceipt,
  missingScopeReceipt,
  type ConfigRouteDependencies,
  type ConfigScope,
} from "@/utils/discord/interactions/configRouteContext";
import {
  CONFIG_PRESET_VOICE_REFERENCE_VALUE,
  personaVoicePageSize,
  type ConfigPersonaVoiceRemoteView,
  type PersonaVoiceList,
} from "@/utils/discord/ui/configVoicePanel";
import { CONFIG_VOICE_SAMPLE_ADD_VALUE } from "@/utils/discord/ui/configVoicesPanel";
import { buildConfigVoiceSampleAddModal } from "@/utils/discord/ui/configModals";
import { voiceSampleReceipt, type ConfigVoicesSubmitPreflight } from "@/utils/discord/interactions/configVoicesRoutes";
import { log } from "@/utils/misc/logger";
import { buildConfigRouteId, type ConfigPanelRoute } from "@/utils/discord/configPanelCatalog";
import type { GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { buildTextPreview } from "@/utils/text/textPreview";
import { localizer } from "@/utils/text/localizer";
import { safeSelectOptionText } from "@/utils/discord/ui/modals";
import { replyPanelReceipt } from "@/utils/discord/ui/panel";

const VOICE_NAME_FIELD = "voice_name";
const VOICE_NAME_MAX_LENGTH = 100;
const VOICE_DESIGN_PROMPT_FIELD = "voice_design_prompt";

const CONFIG_PERSONA_VOICE_ACTIONS = new Set<ConfigPanelRoute["action"]>([
  "voice-priority-design",
  "voice-priority-clone",
  "voice-select",
  "voice-page",
  "voice-provider-open",
  "voice-provider-page",
  "voice-chooser-cancel",
  "voice-provider-clear",
  "voice-name-submit",
  "voice-live-submit",
  "voice-design-open",
  "voice-design-submit",
  "voice-design-remove",
  "voice-sample-assign-submit",
]);

export interface ConfigPersonaVoiceRouteContext {
  interaction: GlobalRoutableInteraction;
  route: ConfigPanelRoute;
  scope: ConfigScope;
  dependencies: ConfigRouteDependencies;
  preflight?: ConfigVoicesSubmitPreflight;
}

function receipt(
  locale: string,
  tone: "success" | "warning" | "error" | "info",
  headingKey: string,
  detailKey: string,
  vars: Record<string, string | number> = {},
) {
  return {
    tone,
    heading: localizer(locale, headingKey),
    detail: localizer(locale, detailKey, vars),
  } as const;
}

function exactPersona(scope: ConfigScope, personaId: number): TomoriState | null {
  return scope.personas.find((persona) => persona.persona_id === personaId) ?? null;
}

async function freshPersona(
  context: ConfigPersonaVoiceRouteContext,
): Promise<{ scope: ConfigScope; persona: TomoriState } | null> {
  const scope = (await context.dependencies.resolveScope(context.interaction, true)) ?? null;
  if (!scope) return null;
  const personaId = "personaId" in context.route ? context.route.personaId : null;
  const persona = typeof personaId !== "number" ? null : exactPersona(scope, personaId);
  return persona ? { scope, persona } : null;
}

async function resolveVoiceCatalogTarget(
  persona: TomoriState,
  dependencies: ConfigRouteDependencies,
): Promise<SpeechTargetResult | null> {
  const active = await dependencies.resolveActiveSpeechEndpoint(persona.server_id, "clone");
  if (isElevenLabsTarget(active) && active.apiKey) return active;
  return dependencies.resolveRegisteredElevenLabsTarget(persona.server_id);
}

function buildVoiceDesignModal(
  locale: string,
  personaId: number,
  nonce: string,
  existingPrompt: string | null | undefined,
): RawModalPayload {
  return {
    custom_id: buildConfigRouteId({ action: "voice-design-submit", locale, personaId, nonce }),
    title: safeSelectOptionText(localizer(locale, "commands.config.panel.voice_design.modal_title"), 45),
    components: [
      {
        type: 18,
        label: safeSelectOptionText(localizer(locale, "commands.config.panel.voice_design.prompt_label"), 45),
        description: safeSelectOptionText(localizer(locale, "commands.config.panel.voice_design.prompt_help"), 100),
        component: {
          type: 4,
          custom_id: buildConfigModalFieldId(VOICE_DESIGN_PROMPT_FIELD, nonce),
          style: TextInputStyle.Paragraph,
          placeholder: safeSelectOptionText(
            localizer(locale, "commands.config.panel.voice_design.prompt_placeholder"),
            100,
          ),
          max_length: MAX_VOICE_DESIGN_PROMPT_LENGTH,
          required: true,
          value: existingPrompt?.trim().slice(0, MAX_VOICE_DESIGN_PROMPT_LENGTH) || undefined,
        },
      },
    ],
  };
}

function buildNamedVoiceModal(
  locale: string,
  personaId: number,
  nonce: string,
  voiceName?: string | null,
): RawModalPayload {
  return {
    custom_id: buildConfigRouteId({ action: "voice-name-submit", locale, personaId, nonce }),
    title: safeSelectOptionText(localizer(locale, "commands.config.panel.voice_name_title"), 45),
    components: [
      {
        type: 18,
        label: safeSelectOptionText(localizer(locale, "commands.config.panel.voice_name_label"), 45),
        description: safeSelectOptionText(localizer(locale, "commands.config.panel.voice_name_help"), 100),
        component: {
          type: 4,
          custom_id: buildConfigModalFieldId(VOICE_NAME_FIELD, nonce),
          style: TextInputStyle.Short,
          max_length: VOICE_NAME_MAX_LENGTH,
          required: true,
          value: voiceName?.trim().slice(0, VOICE_NAME_MAX_LENGTH) || undefined,
        },
      },
    ],
  };
}

function catalogEntryFingerprint(entry: ElevenLabsVoiceCatalogEntry): string {
  const labels = Object.fromEntries(Object.entries(entry.labels).sort(([left], [right]) => left.localeCompare(right)));
  return createHash("sha256")
    .update(
      JSON.stringify({
        voiceId: entry.voiceId,
        name: entry.name,
        category: entry.category,
        description: entry.description,
        previewUrl: entry.previewUrl,
        labels,
      }),
    )
    .digest("base64url")
    .slice(0, 16);
}

function safeRemoteVoiceLabel(voice: ElevenLabsVoiceCatalogEntry): string {
  const name = voice.name.trim();
  const voiceId = voice.voiceId.trim();
  return name && (!voiceId || !name.includes(voiceId)) ? name : "";
}

function localizedRemoteVoiceLabel(locale: string, voice: ElevenLabsVoiceCatalogEntry): string {
  return (
    safeRemoteVoiceLabel(voice) || localizer(locale, "commands.config.voice.elevenlabs.voice_available_description")
  );
}

function catalogFingerprint(voices: readonly ElevenLabsVoiceCatalogEntry[]): string {
  return createHash("sha256")
    .update(voices.map((voice) => catalogEntryFingerprint(voice)).join("\n"))
    .digest("base64url")
    .slice(0, 16);
}

export function buildConfigPersonaVoiceRemoteView(
  locale: string,
  voices: readonly ElevenLabsVoiceCatalogEntry[],
  pageStart = 0,
  selectedVoiceId?: string | null,
): ConfigPersonaVoiceRemoteView {
  const selectedVoice = voices.find((voice) => voice.voiceId === selectedVoiceId);
  return {
    voices: voices.map((voice) => ({
      label: localizedRemoteVoiceLabel(locale, voice),
      description: voice.isLibraryVoice
        ? localizer(locale, "commands.config.panel.voice_page_paid_voice_description")
        : undefined,
      fingerprint: catalogEntryFingerprint(voice),
      selected: voice.voiceId === selectedVoiceId,
    })),
    catalogFingerprint: catalogFingerprint(voices),
    selectedVoiceLabel: selectedVoice ? localizedRemoteVoiceLabel(locale, selectedVoice) : undefined,
    pageStart,
  };
}

function parseVoiceSelection(
  value: string | null,
): { kind: "sample"; index: number } | { kind: "remote"; index: number; fingerprint: string } | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) {
    const index = Number(value);
    return Number.isSafeInteger(index) ? { kind: "sample", index } : null;
  }

  const remote = /^voice:(\d+):([A-Za-z0-9_-]{1,16})$/.exec(value);
  if (remote) {
    const index = Number(remote[1]);
    return Number.isSafeInteger(index) ? { kind: "remote", index, fingerprint: remote[2] } : null;
  }

  return null;
}

function isValidVoicePageStart(
  start: number,
  catalogLength: number,
  list: PersonaVoiceList,
  hasSelection: boolean,
): boolean {
  if (!Number.isSafeInteger(start) || start < 0) return false;
  const pageSize = personaVoicePageSize(list, hasSelection);
  const pageCount = Math.max(1, Math.ceil(catalogLength / pageSize));
  const lastPageStart = (pageCount - 1) * pageSize;
  return start <= lastPageStart && start % pageSize === 0;
}

async function loadRemoteCatalog(
  persona: TomoriState,
  dependencies: ConfigRouteDependencies,
  locale: string,
): Promise<{ voices: ElevenLabsVoiceCatalogEntry[]; view: ConfigPersonaVoiceRemoteView; fingerprint: string } | null> {
  const credential = await resolveVoiceCatalogTarget(persona, dependencies);
  if (!credential?.apiKey) return null;
  const result = await withProviderUsageContext(credential.usageContext, () =>
    dependencies.fetchElevenLabsVoiceCatalog(credential.apiKey),
  );
  if (!result.success || !result.voices?.length) return null;
  const voices = [...result.voices].sort((left, right) => left.name.localeCompare(right.name, "en"));
  return {
    voices,
    view: buildConfigPersonaVoiceRemoteView(locale, voices, 0, persona.speech_voice_id),
    fingerprint: speechTargetFingerprint(credential),
  };
}

async function repaintVoice(
  context: ConfigPersonaVoiceRouteContext,
  scope: ConfigScope,
  personaId: number | null,
  options: {
    receipt?: ReturnType<typeof receipt>;
    remoteView?: ConfigPersonaVoiceRemoteView;
    personaVoicePageStart?: number;
  } = {},
): Promise<void> {
  await repaint(context.interaction, {
    locale: context.route.locale,
    scope,
    category: "persona",
    page: "voice",
    selectedPersonaId: personaId,
    personaVoiceRemoteView: options.remoteView,
    personaVoicePageStart: options.personaVoicePageStart,
    receipt: options.receipt,
    dependencies: context.dependencies,
  });
}

export async function handleConfigPersonaVoiceModalOpen(
  interaction: GlobalRoutableInteraction,
  route: ConfigPanelRoute,
  dependencies: ConfigRouteDependencies,
  actor: ConfigActor,
  submittedValue: string | null,
): Promise<boolean> {
  const opensSampleUpload = route.action === "voice-select" && submittedValue === CONFIG_VOICE_SAMPLE_ADD_VALUE;
  if (
    route.action !== "voice-design-open" &&
    route.action !== "voice-live-open" &&
    route.action !== "voice-name-open" &&
    !opensSampleUpload
  )
    return false;
  if (!isConfigRouteAuthorized(route, actor)) {
    await replyPanelReceipt(interaction, deniedReceipt(route.locale));
    return true;
  }

  const scope = await dependencies.resolveScope(interaction, false);
  if (!scope) {
    await replyPanelReceipt(interaction, missingScopeReceipt(route.locale, interaction, dependencies));
    return true;
  }
  const personaId = "personaId" in route ? route.personaId : null;
  const persona = typeof personaId === "number" ? exactPersona(scope, personaId) : null;
  if (!persona) {
    await replyPanelReceipt(interaction, staleReceipt(route.locale));
    return true;
  }
  if (!isConfigRouteAuthorized(route, scope.actor)) {
    await replyPanelReceipt(interaction, deniedReceipt(route.locale));
    return true;
  }

  if (route.action === "voice-live-open") {
    if (!(await hasLiveCredential(persona.server_id, scope.userId))) {
      await replyPanelReceipt(
        interaction,
        receipt(
          route.locale,
          "warning",
          "commands.config.panel.live_voice_title",
          "commands.config.panel.live_voice_provider_required",
        ),
      );
      return true;
    }
    const nonce = dependencies.createNonce();
    await dependencies.showModal(interaction, {
      custom_id: buildConfigRouteId({
        action: "voice-live-submit",
        locale: route.locale,
        personaId: route.personaId,
        nonce,
      }),
      title: localizer(route.locale, "commands.config.panel.live_voice_title"),
      components: [
        { type: 10, content: localizer(route.locale, "commands.config.panel.live_voice_browser") },
        {
          type: 18,
          label: localizer(route.locale, "commands.config.panel.live_voice_label"),
          description: localizer(route.locale, "commands.config.panel.live_voice_help"),
          component: {
            type: 4,
            style: TextInputStyle.Short,
            custom_id: buildConfigModalFieldId(VOICE_NAME_FIELD, nonce),
            max_length: VOICE_NAME_MAX_LENGTH,
            required: false,
            value: persona.gemini_live_voice_name ?? undefined,
          },
        },
      ],
    });
    return true;
  }
  if (route.action === "voice-name-open") {
    await dependencies.showModal(
      interaction,
      buildNamedVoiceModal(route.locale, route.personaId, dependencies.createNonce(), persona.speech_voice_id),
    );
    return true;
  }
  await dependencies.showModal(
    interaction,
    opensSampleUpload
      ? buildConfigVoiceSampleAddModal(route.locale, dependencies.createNonce(), persona.persona_id as number)
      : buildVoiceDesignModal(
          route.locale,
          persona.persona_id as number,
          dependencies.createNonce(),
          persona.speech_voice_design_prompt,
        ),
  );
  return true;
}

async function providerVoiceAfterSampleChange(
  persona: TomoriState,
  dependencies: ConfigRouteDependencies,
): Promise<string | null> {
  if (isZonosDefaultSpeaker(persona.speech_voice_id)) {
    const target = await dependencies.resolveActiveSpeechEndpoint(persona.server_id, "clone");
    if (isZonosEndpoint(target?.endpoint)) return null;
  }
  return persona.speech_voice_id ?? null;
}

function savedVoiceDesignPrompt(persona: TomoriState): string | null {
  return persona.speech_voice_design_is_inherited ? null : (persona.speech_voice_design_prompt ?? null);
}

async function handleVoiceSelection(
  context: ConfigPersonaVoiceRouteContext,
  initialScope: ConfigScope,
  submittedValue: string | null,
): Promise<void> {
  const current = await freshPersona(context);
  if (!current) {
    await repaintVoice(context, initialScope, null, { receipt: staleReceipt(context.route.locale) });
    return;
  }
  if (!isConfigRouteAuthorized(context.route, current.scope.actor)) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: {
        tone: "error",
        heading: localizer(context.route.locale, "commands.config.panel.denied_heading"),
        detail: localizer(context.route.locale, "commands.config.panel.denied_detail"),
      },
    });
    return;
  }
  const scope = current.scope;
  const persona = current.persona;
  const parsed = parseVoiceSelection(submittedValue);
  if (parsed?.kind === "sample") {
    const samples = await context.dependencies.loadVoiceSamples(persona.server_id);
    const sample = samples[parsed.index];
    if (!sample || sample.sample_id === undefined) {
      await repaintVoice(context, scope, persona.persona_id ?? null, { receipt: staleReceipt(context.route.locale) });
      return;
    }
    const updated = await context.dependencies.setPersonaVoiceConfig(persona.persona_id as number, {
      speech_voice_sample_id: sample.sample_id,
      speech_voice_id: await providerVoiceAfterSampleChange(persona, context.dependencies),
      speech_voice_name: sample.name,
      speech_voice_design_prompt: savedVoiceDesignPrompt(persona),
      voice_source_priority: persona.voice_source_priority,
    });
    if (!updated) {
      await repaintVoice(context, scope, persona.persona_id ?? null, {
        receipt: receipt(
          context.route.locale,
          "error",
          "commands.config.panel.write_failed_heading",
          "commands.config.panel.write_failed_detail",
        ),
      });
      return;
    }
    context.dependencies.invalidatePersonaVoiceCache(scope.serverDiscId);
    const refreshedScope = (await context.dependencies.resolveScope(context.interaction, true)) ?? scope;
    await repaintVoice(context, refreshedScope, persona.persona_id ?? null, {
      receipt: receipt(
        context.route.locale,
        "success",
        "commands.config.panel.voice_assign.success_title",
        "commands.config.panel.voice_assign.success_description",
        { persona: persona.persona_nickname, voice: sample.name },
      ),
    });
    return;
  }

  if (!parsed) {
    await repaintVoice(context, scope, persona.persona_id ?? null, { receipt: staleReceipt(context.route.locale) });
    return;
  }
  const remote = await loadRemoteCatalog(persona, context.dependencies, context.route.locale);
  if (!remote) {
    await repaintVoice(context, scope, persona.persona_id ?? null, {
      receipt: receipt(
        context.route.locale,
        "error",
        "commands.config.panel.voice_assign.elevenlabs_voice_fetch_failed_title",
        "commands.config.panel.voice_assign.elevenlabs_voice_fetch_failed_description",
      ),
    });
    return;
  }

  const chosenVoice = remote.voices[parsed.index];
  if (!chosenVoice || catalogEntryFingerprint(chosenVoice) !== parsed.fingerprint) {
    await repaintVoice(context, scope, persona.persona_id ?? null, {
      remoteView: remote.view,
      receipt: staleReceipt(context.route.locale),
    });
    return;
  }

  const target = await resolveVoiceCatalogTarget(persona, context.dependencies);
  if (speechTargetFingerprint(target) !== remote.fingerprint) {
    await repaintVoice(context, scope, persona.persona_id ?? null, {
      remoteView: remote.view,
      receipt: staleReceipt(context.route.locale),
    });
    return;
  }

  const updated = await context.dependencies.setPersonaVoiceConfig(persona.persona_id as number, {
    speech_voice_id: chosenVoice.voiceId,
    speech_voice_name: chosenVoice.name ?? (persona.speech_voice_design_prompt?.trim() ? "VoiceDesign" : null),
    speech_voice_sample_id: persona.speech_voice_sample_id ?? null,
    speech_voice_design_prompt: savedVoiceDesignPrompt(persona),
    voice_source_priority: persona.voice_source_priority,
  });
  if (!updated) {
    await repaintVoice(context, scope, persona.persona_id ?? null, {
      remoteView: remote.view,
      receipt: receipt(
        context.route.locale,
        "error",
        "commands.config.panel.write_failed_heading",
        "commands.config.panel.write_failed_detail",
      ),
    });
    return;
  }
  context.dependencies.invalidatePersonaVoiceCache(scope.serverDiscId);
  const refreshedScope = (await context.dependencies.resolveScope(context.interaction, true)) ?? scope;
  await repaintVoice(context, refreshedScope, persona.persona_id ?? null, {
    receipt: receipt(
      context.route.locale,
      "success",
      "commands.config.panel.voice_assign.success_title",
      "commands.config.panel.voice_assign.success_description",
      { persona: persona.persona_nickname, voice: localizedRemoteVoiceLabel(context.route.locale, chosenVoice) },
    ),
  });
}

async function handleVoiceClear(
  context: ConfigPersonaVoiceRouteContext,
  selection: "provider" | "reference" | "preset",
): Promise<void> {
  const current = await freshPersona(context);
  if (!current) {
    await repaintVoice(context, context.scope, null, { receipt: staleReceipt(context.route.locale) });
    return;
  }
  if (!isConfigRouteAuthorized(context.route, current.scope.actor)) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: {
        tone: "error",
        heading: localizer(context.route.locale, "commands.config.panel.denied_heading"),
        detail: localizer(context.route.locale, "commands.config.panel.denied_detail"),
      },
    });
    return;
  }
  const presetReference = current.persona.speech_voice_preset_reference;
  if (selection === "preset" && !presetReference) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: staleReceipt(context.route.locale),
    });
    return;
  }
  if (selection === "preset" && !current.persona.speech_voice_sample_id && !current.persona.speech_voice_id) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null);
    return;
  }
  const updated = await context.dependencies.setPersonaVoiceConfig(current.persona.persona_id as number, {
    speech_voice_sample_id: selection === "provider" ? (current.persona.speech_voice_sample_id ?? null) : null,
    speech_voice_id:
      selection === "reference" ? await providerVoiceAfterSampleChange(current.persona, context.dependencies) : null,
    speech_voice_name: null,
    speech_voice_design_prompt: savedVoiceDesignPrompt(current.persona),
    voice_source_priority: current.persona.voice_source_priority,
  });
  if (!updated) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: receipt(
        context.route.locale,
        "error",
        "commands.config.panel.write_failed_heading",
        "commands.config.panel.write_failed_detail",
      ),
    });
    return;
  }
  context.dependencies.invalidatePersonaVoiceCache(current.scope.serverDiscId);
  const refreshedScope = (await context.dependencies.resolveScope(context.interaction, true)) ?? current.scope;
  await repaintVoice(context, refreshedScope, current.persona.persona_id ?? null, {
    receipt:
      selection === "preset" && presetReference
        ? receipt(
            context.route.locale,
            "success",
            "commands.config.panel.voice_assign.success_title",
            "commands.config.panel.voice_assign.success_description",
            {
              persona: current.persona.persona_nickname,
              voice: localizer(context.route.locale, "commands.config.panel.voice_page_preset_reference", {
                name: presetReference.name,
              }),
            },
          )
        : receipt(
            context.route.locale,
            "success",
            "commands.config.panel.voice_assign.cleared_title",
            "commands.config.panel.voice_assign.cleared_description",
            { persona: current.persona.persona_nickname },
          ),
  });
}

async function handleVoiceDesignSubmit(context: ConfigPersonaVoiceRouteContext): Promise<void> {
  const current = await freshPersona(context);
  if (!current) {
    await repaintVoice(context, context.scope, null, { receipt: staleReceipt(context.route.locale) });
    return;
  }
  if (!isConfigRouteAuthorized(context.route, current.scope.actor)) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: {
        tone: "error",
        heading: localizer(context.route.locale, "commands.config.panel.denied_heading"),
        detail: localizer(context.route.locale, "commands.config.panel.denied_detail"),
      },
    });
    return;
  }
  const modal = context.interaction as ModalSubmitInteraction;
  const nonce = "nonce" in context.route ? context.route.nonce : "";
  const prompt = modal.fields.getTextInputValue(buildConfigModalFieldId(VOICE_DESIGN_PROMPT_FIELD, nonce)).trim();
  if (!prompt || prompt.length > MAX_VOICE_DESIGN_PROMPT_LENGTH) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: receipt(
        context.route.locale,
        "warning",
        "commands.config.panel.voice_design.prompt_required_title",
        "commands.config.panel.voice_design.prompt_required_description",
      ),
    });
    return;
  }

  const updated = await context.dependencies.setPersonaVoiceConfig(current.persona.persona_id as number, {
    speech_voice_sample_id: current.persona.speech_voice_sample_id ?? null,
    speech_voice_id: current.persona.speech_voice_id ?? null,
    speech_voice_design_prompt: prompt,
    voice_source_priority: current.persona.voice_source_priority,
    speech_voice_name: current.persona.speech_voice_name ?? null,
  });
  if (!updated) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: receipt(
        context.route.locale,
        "error",
        "commands.config.panel.write_failed_heading",
        "commands.config.panel.write_failed_detail",
      ),
    });
    return;
  }
  context.dependencies.invalidatePersonaVoiceCache(current.scope.serverDiscId);
  const refreshedScope = (await context.dependencies.resolveScope(context.interaction, true)) ?? current.scope;
  const preview = buildTextPreview(prompt);
  await repaintVoice(context, refreshedScope, current.persona.persona_id ?? null, {
    receipt: receipt(
      context.route.locale,
      "success",
      "commands.config.panel.voice_design.success_title",
      "commands.config.panel.voice_design.success_description",
      { persona: current.persona.persona_nickname, preview: preview.text },
    ),
  });
}

async function handleVoiceDesignRemove(context: ConfigPersonaVoiceRouteContext): Promise<void> {
  const current = await freshPersona(context);
  if (!current) {
    await repaintVoice(context, context.scope, null, { receipt: staleReceipt(context.route.locale) });
    return;
  }
  if (!isConfigRouteAuthorized(context.route, current.scope.actor)) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: {
        tone: "error",
        heading: localizer(context.route.locale, "commands.config.panel.denied_heading"),
        detail: localizer(context.route.locale, "commands.config.panel.denied_detail"),
      },
    });
    return;
  }
  if (!current.persona.speech_voice_design_prompt?.trim() || current.persona.speech_voice_design_is_inherited) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: receipt(
        context.route.locale,
        "info",
        "commands.config.panel.voice_design.no_prompt_title",
        "commands.config.panel.voice_design.no_prompt_description",
      ),
    });
    return;
  }

  const updated = await context.dependencies.setPersonaVoiceConfig(current.persona.persona_id as number, {
    speech_voice_sample_id: current.persona.speech_voice_sample_id ?? null,
    speech_voice_id: current.persona.speech_voice_id ?? null,
    speech_voice_design_prompt: null,
    voice_source_priority: current.persona.voice_source_priority,
    speech_voice_name: current.persona.speech_voice_name ?? null,
  });
  if (!updated) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: receipt(
        context.route.locale,
        "error",
        "commands.config.panel.write_failed_heading",
        "commands.config.panel.write_failed_detail",
      ),
    });
    return;
  }
  context.dependencies.invalidatePersonaVoiceCache(current.scope.serverDiscId);
  const refreshedScope = (await context.dependencies.resolveScope(context.interaction, true)) ?? current.scope;
  const preview = buildTextPreview(current.persona.speech_voice_design_prompt);
  await repaintVoice(context, refreshedScope, current.persona.persona_id ?? null, {
    receipt: receipt(
      context.route.locale,
      "success",
      "commands.config.panel.voice_design.cleared_title",
      "commands.config.panel.voice_design.cleared_description_with_prompt",
      { persona: current.persona.persona_nickname, removed_prompt: preview.text },
    ),
  });
}

async function handleVoiceSampleAssignSubmit(context: ConfigPersonaVoiceRouteContext): Promise<void> {
  const locale = context.route.locale;
  const before = await freshPersona(context);
  if (!before) {
    await repaintVoice(context, context.scope, null, { receipt: staleReceipt(locale) });
    return;
  }
  if (!isConfigRouteAuthorized(context.route, before.scope.actor)) {
    await repaintVoice(context, before.scope, before.persona.persona_id ?? null, { receipt: deniedReceipt(locale) });
    return;
  }
  const writeFailed = receipt(
    locale,
    "error",
    "commands.config.panel.write_failed_heading",
    "commands.config.panel.write_failed_detail",
  );
  if (context.preflight?.status !== "valid") {
    await repaintVoice(context, before.scope, before.persona.persona_id ?? null, { receipt: writeFailed });
    return;
  }

  const { upload, sampleName, refText } = context.preflight;
  let result: Awaited<ReturnType<ConfigRouteDependencies["addVoiceSample"]>>;
  try {
    result = await context.dependencies.addVoiceSample(
      { serverId: before.persona.server_id, upload, sampleName, refText },
      context.dependencies.voiceSampleAddDependencies,
    );
  } catch (error) {
    await log.error("Config persona voice sample add failed", error, {
      errorType: "InteractionRouteError",
      metadata: { serverId: before.persona.server_id, personaId: before.persona.persona_id },
    });
    await repaintVoice(context, before.scope, before.persona.persona_id ?? null, { receipt: writeFailed });
    return;
  }
  if (result.status !== "success") {
    await repaintVoice(context, before.scope, before.persona.persona_id ?? null, {
      receipt: voiceSampleReceipt(locale, result, sampleName),
    });
    return;
  }

  const unassigned = receipt(
    locale,
    "warning",
    "commands.config.panel.voices.add.success_title",
    "commands.config.panel.voice_assign.sample_added_unassigned_description",
    { name: sampleName },
  );
  // Uploads can take many seconds, so the write rereads the row to keep voice edits made meanwhile.
  const current = await freshPersona(context);
  if (!current) {
    const latestScope = (await context.dependencies.resolveScope(context.interaction, true)) ?? before.scope;
    await repaintVoice(context, latestScope, null, { receipt: unassigned });
    return;
  }
  const updated = await context.dependencies.setPersonaVoiceConfig(current.persona.persona_id as number, {
    speech_voice_sample_id: result.sampleId,
    speech_voice_name: sampleName,
    speech_voice_id: await providerVoiceAfterSampleChange(current.persona, context.dependencies),
    speech_voice_design_prompt: savedVoiceDesignPrompt(current.persona),
    voice_source_priority: current.persona.voice_source_priority,
  });
  if (!updated) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, { receipt: unassigned });
    return;
  }

  context.dependencies.invalidatePersonaVoiceCache(current.scope.serverDiscId);
  const refreshedScope = (await context.dependencies.resolveScope(context.interaction, true)) ?? current.scope;
  await repaintVoice(context, refreshedScope, current.persona.persona_id ?? null, {
    receipt: receipt(
      locale,
      "success",
      "commands.config.panel.voice_assign.success_title",
      "commands.config.panel.voice_assign.sample_added_description",
      {
        persona: current.persona.persona_nickname,
        name: sampleName,
        ref_text_hint: localizer(
          locale,
          result.refText
            ? "commands.config.panel.voices.add.ref_text_provided"
            : "commands.config.panel.voices.add.ref_text_missing",
        ),
      },
    ),
  });
}

export async function handleConfigPersonaVoiceRoutes(context: ConfigPersonaVoiceRouteContext): Promise<boolean> {
  if (!CONFIG_PERSONA_VOICE_ACTIONS.has(context.route.action)) return false;

  if (context.route.action === "voice-sample-assign-submit") {
    await handleVoiceSampleAssignSubmit(context);
    return true;
  }

  if (context.route.action === "voice-design-submit") {
    await handleVoiceDesignSubmit(context);
    return true;
  }
  if (context.route.action === "voice-design-remove") {
    await handleVoiceDesignRemove(context);
    return true;
  }
  if (context.route.action === "voice-provider-clear") {
    await handleVoiceClear(context, "provider");
    return true;
  }

  const current = await freshPersona(context);
  if (!current) {
    await repaintVoice(context, context.scope, null, { receipt: staleReceipt(context.route.locale) });
    return true;
  }
  if (!isConfigRouteAuthorized(context.route, current.scope.actor)) {
    await repaintVoice(context, current.scope, current.persona.persona_id ?? null, {
      receipt: {
        tone: "error",
        heading: localizer(context.route.locale, "commands.config.panel.denied_heading"),
        detail: localizer(context.route.locale, "commands.config.panel.denied_detail"),
      },
    });
    return true;
  }
  const scope = current.scope;
  const persona = current.persona;

  if (context.route.action === "voice-live-submit") {
    const { locale, nonce, personaId } = context.route;
    const name = (context.interaction as ModalSubmitInteraction).fields
      .getTextInputValue(buildConfigModalFieldId(VOICE_NAME_FIELD, nonce))
      .trim();
    const credential =
      name && name.length <= VOICE_NAME_MAX_LENGTH
        ? await resolveLiveCredential(persona.server_id, scope.userId)
        : null;
    const preset = name && credential ? await findLivePreset(credential, name) : null;
    if (name && !preset) {
      await repaintVoice(context, scope, personaId, {
        receipt: receipt(
          locale,
          "warning",
          "commands.config.panel.live_voice_title",
          "commands.config.panel.live_voice_invalid",
        ),
      });
      return true;
    }
    const latest = await freshPersona(context);
    const changed = (latest?.persona.gemini_live_voice_name ?? null) !== preset;
    if (
      !latest ||
      !isConfigRouteAuthorized(context.route, latest.scope.actor) ||
      (changed && !(await personaRepository.setLiveVoiceName(personaId, preset)))
    ) {
      await repaintVoice(context, scope, personaId, { receipt: staleReceipt(locale) });
      return true;
    }
    let updatedScope = latest.scope;
    if (changed) {
      context.dependencies.invalidatePersonaVoiceCache(latest.scope.serverDiscId);
      updatedScope = (await context.dependencies.resolveScope(context.interaction, true)) ?? latest.scope;
    }
    await repaintVoice(context, updatedScope, personaId, {
      receipt: receipt(
        locale,
        "success",
        "commands.config.panel.live_voice_title",
        preset ? "commands.config.panel.live_voice_saved" : "commands.config.panel.live_voice_default",
        { name: preset ?? "" },
      ),
    });
    return true;
  }
  if (context.route.action === "voice-name-submit") {
    const modal = context.interaction as ModalSubmitInteraction;
    const voiceName = modal.fields
      .getTextInputValue(buildConfigModalFieldId(VOICE_NAME_FIELD, context.route.nonce))
      .trim();
    const active = await context.dependencies.resolveActiveSpeechEndpoint(persona.server_id, "clone");
    if (
      !voiceName ||
      voiceName.length > VOICE_NAME_MAX_LENGTH ||
      active?.endpoint?.api_style !== "openai-compatible-tts" ||
      isZonosEndpoint(active.endpoint)
    ) {
      await repaintVoice(context, scope, persona.persona_id ?? null, { receipt: staleReceipt(context.route.locale) });
      return true;
    }
    const updated = await context.dependencies.setPersonaVoiceConfig(context.route.personaId, {
      speech_voice_id: voiceName,
      speech_voice_name: voiceName,
      speech_voice_sample_id: persona.speech_voice_sample_id ?? null,
      speech_voice_design_prompt: savedVoiceDesignPrompt(persona),
      voice_source_priority: persona.voice_source_priority,
    });
    if (updated) context.dependencies.invalidatePersonaVoiceCache(scope.serverDiscId);
    await repaintVoice(
      context,
      (await context.dependencies.resolveScope(context.interaction, true)) ?? scope,
      context.route.personaId,
      {
        receipt: updated
          ? receipt(
              context.route.locale,
              "success",
              "commands.config.panel.voice_assign.success_title",
              "commands.config.panel.voice_assign.success_description",
              { persona: persona.persona_nickname, voice: voiceName },
            )
          : receipt(
              context.route.locale,
              "error",
              "commands.config.panel.write_failed_heading",
              "commands.config.panel.write_failed_detail",
            ),
      },
    );
    return true;
  }

  if (context.route.action === "voice-priority-design" || context.route.action === "voice-priority-clone") {
    const updated = await context.dependencies.setPersonaVoiceConfig(persona.persona_id as number, {
      speech_voice_sample_id: persona.speech_voice_sample_id ?? null,
      speech_voice_id: persona.speech_voice_id ?? null,
      speech_voice_name: persona.speech_voice_name ?? null,
      speech_voice_design_prompt: savedVoiceDesignPrompt(persona),
      voice_source_priority: context.route.action === "voice-priority-design" ? "design" : "clone",
    });
    if (updated) context.dependencies.invalidatePersonaVoiceCache(scope.serverDiscId);
    await repaintVoice(
      context,
      (await context.dependencies.resolveScope(context.interaction, true)) ?? scope,
      persona.persona_id ?? null,
      {
        receipt: updated
          ? undefined
          : receipt(
              context.route.locale,
              "error",
              "commands.config.panel.write_failed_heading",
              "commands.config.panel.write_failed_detail",
            ),
      },
    );
    return true;
  }

  if (context.route.action === "voice-chooser-cancel") {
    await repaintVoice(context, scope, persona.persona_id ?? null);
    return true;
  }

  if (context.route.action === "voice-provider-page") {
    const remote = await loadRemoteCatalog(persona, context.dependencies, context.route.locale);
    if (!remote) {
      await repaintVoice(context, scope, persona.persona_id ?? null, {
        receipt: receipt(
          context.route.locale,
          "error",
          "commands.config.panel.voice_assign.elevenlabs_voice_fetch_failed_title",
          "commands.config.panel.voice_assign.elevenlabs_voice_fetch_failed_description",
        ),
      });
      return true;
    }
    if (
      !isValidVoicePageStart(
        context.route.start,
        remote.voices.length,
        "remote",
        Boolean(persona.speech_voice_id?.trim()),
      )
    ) {
      await repaintVoice(context, scope, persona.persona_id ?? null, {
        remoteView: remote.view,
        receipt: staleReceipt(context.route.locale),
      });
      return true;
    }
    await repaintVoice(context, scope, persona.persona_id ?? null, {
      remoteView: { ...remote.view, pageStart: context.route.start },
    });
    return true;
  }
  if (context.route.action === "voice-page") {
    const samples = await context.dependencies.loadVoiceSamples(persona.server_id);
    if (
      !isValidVoicePageStart(
        context.route.start,
        samples.length,
        "samples",
        Boolean(persona.speech_voice_sample_id || persona.speech_voice_preset_reference),
      )
    ) {
      await repaintVoice(context, scope, persona.persona_id ?? null, {
        personaVoicePageStart: 0,
        receipt: staleReceipt(context.route.locale),
      });
      return true;
    }
    await repaintVoice(context, scope, persona.persona_id ?? null, {
      personaVoicePageStart: context.route.start,
    });
    return true;
  }

  const submittedValue = context.interaction.isStringSelectMenu() ? (context.interaction.values[0] ?? null) : null;
  if (
    context.route.action === "voice-select" &&
    (submittedValue === "none:reference" ||
      submittedValue === "none:provider" ||
      submittedValue === CONFIG_PRESET_VOICE_REFERENCE_VALUE)
  ) {
    await handleVoiceClear(
      context,
      submittedValue === "none:provider" ? "provider" : submittedValue === "none:reference" ? "reference" : "preset",
    );
    return true;
  }
  if (context.route.action === "voice-provider-open" || (context.route.action === "voice-select" && !submittedValue)) {
    const remote = await loadRemoteCatalog(persona, context.dependencies, context.route.locale);
    await repaintVoice(
      context,
      scope,
      persona.persona_id ?? null,
      remote
        ? { remoteView: remote.view }
        : {
            receipt: receipt(
              context.route.locale,
              "error",
              "commands.config.panel.voice_assign.elevenlabs_voice_fetch_failed_title",
              "commands.config.panel.voice_assign.elevenlabs_voice_fetch_failed_description",
            ),
          },
    );
    return true;
  }

  await handleVoiceSelection(context, scope, submittedValue);
  return true;
}
