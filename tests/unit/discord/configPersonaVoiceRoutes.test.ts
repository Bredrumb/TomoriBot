import * as geminiLive from "@/providers/google/geminiLive";
import { resolvePresetTtsVoice } from "@/db/seed/catalog/personas";
import * as activity from "@/utils/db/repositories/ApiKeyRetentionRepository";
import { currentProviderUsageContext } from "@/utils/provider/providerUsage";
import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import type { APIAttachment, Client } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { fetchElevenLabsVoiceCatalog, type ElevenLabsVoiceCatalogEntry } from "@/utils/audio/elevenLabsVoiceCatalog";
import { personaRepository } from "@/utils/db/repositories";
import { buildConfigPersonaVoiceRemoteView } from "@/utils/discord/interactions/configPersonaVoiceRoutes";
import { createConfigInteractionRoute } from "@/utils/discord/interactions/configRoutes";
import type { ConfigRouteDependencies, ConfigScope } from "@/utils/discord/interactions/configRouteContext";
import { InteractionRouteRegistry } from "@/utils/discord/interactions/routeRegistry";
import { buildConfigRouteId } from "@/utils/discord/configPanelCatalog";
import { CONFIG_VOICE_SAMPLE_ADD_VALUE } from "@/utils/discord/ui/configVoicesPanel";
import { CONFIG_PRESET_VOICE_REFERENCE_VALUE } from "@/utils/discord/ui/configVoicePanel";
import { initializeLocalizer } from "@/utils/text/localizer";
import { stubGlobalFetch } from "../../helpers/fetchStub";
import { createPersona, type PersonaFixtureOverrides } from "../../helpers/fixtures";
import { localizedCopy, localizedProse } from "../../helpers/localeCases";
import { createRouteInteraction, type RouteInteraction } from "../../helpers/routeInteraction";

beforeAll(async () => initializeLocalizer());

const CLIENT = {} as Client;

type ConfigInteraction = Parameters<ReturnType<typeof createConfigInteractionRoute>["execute"]>[1];

function makePersona(overrides: PersonaFixtureOverrides = {}): TomoriState {
  return createPersona({ persona_id: 55, server_id: 9, voice_source_priority: "design", ...overrides });
}

type CloneTarget = "custom" | "elevenlabs" | "openai-compatible-tts" | "zonos3";

function makeEndpoint(cloneTarget: CloneTarget, supportsInstruct = false) {
  if (cloneTarget === "elevenlabs") {
    return {
      kind: "hosted-model",
      endpoint: null,
      model: { speech_model_id: 9, provider: "elevenlabs", codename: "eleven_v4", voice_mode: "clone" },
      apiKey: "test-key",
      usageContext: { credentialProvider: "voice-catalog-credential" },
    } as never;
  }
  return {
    kind: "custom-endpoint",
    endpoint: {
      api_style: cloneTarget === "custom" ? "tts-clone" : "openai-compatible-tts",
      model_name: cloneTarget === "zonos3" ? cloneTarget : null,
      extra_config: { supports_instruct: supportsInstruct },
    },
    apiKey: "test-key",
  } as never;
}

interface HarnessOptions {
  persona?: TomoriState;
  cloneTarget?: CloneTarget;
  supportsInstruct?: boolean;
  isManager?: boolean;
  writeResult?: boolean;
  noEndpoint?: boolean;
  useRepositoryVoiceWriter?: boolean;
  endpointResponses?: Array<{ cloneTarget: CloneTarget; supportsInstruct?: boolean }>;
  voices?: ElevenLabsVoiceCatalogEntry[];
}

function makeHarness(options: HarnessOptions = {}) {
  const persona = options.persona ?? makePersona();
  const events: string[] = [];
  const modals: unknown[] = [];
  const writes: Array<{ personaId: number; voice: Parameters<ConfigRouteDependencies["setPersonaVoiceConfig"]>[1] }> =
    [];
  const invalidations: string[] = [];
  const renderedPersonaIds: Array<number | null> = [];
  const acknowledgedAtFetch: boolean[] = [];
  const acknowledgedAtWrite: boolean[] = [];
  let activeInteraction: RouteInteraction | null = null;
  let endpointCall = 0;
  let refreshedPersonas: TomoriState[] = [persona];
  const voices = options.voices ?? [
    {
      voiceId: "provider-secret-id",
      name: "Harbor",
      category: "premade",
      description: null,
      previewUrl: null,
      labels: {},
      isLibraryVoice: false,
    },
  ];

  const scope = (forceRefresh: boolean): ConfigScope => ({
    serverDiscId: "guild-1",
    guildId: "guild-1",
    internalServerId: 9,
    userId: 1,
    actor: { workspaceKind: "guild", isManager: options.isManager ?? true },
    personas: forceRefresh ? refreshedPersonas : [persona],
    readStatus: "fresh",
  });

  const dependencies: Partial<ConfigRouteDependencies> = {
    resolveScope: async (_interaction, forceRefresh = false) => {
      events.push(forceRefresh ? "resolve:fresh" : "resolve");
      return scope(forceRefresh);
    },
    getPersonaAvatarData: async (_interaction, renderedPersona) => {
      renderedPersonaIds.push(renderedPersona.persona_id ?? null);
      return { url: null, files: [] };
    },
    loadPersonaVoiceView: async (_state) => ({
      liveVoiceAvailable: false,
      capability: {
        apiStyle: "tts-clone",
        assignable: true,
        supportsVoiceDesign: options.supportsInstruct === true,
      },
      samples:
        options.cloneTarget === "elevenlabs"
          ? []
          : [{ sample_id: 101, name: "Harbor sample", ref_text: null, duration_ms: 3000 }],
    }),
    resolveActiveSpeechEndpoint: async () => {
      events.push("endpoint");
      if (options.noEndpoint) return null;
      const response = options.endpointResponses?.[endpointCall++];
      return makeEndpoint(
        response?.cloneTarget ?? options.cloneTarget ?? "custom",
        response?.supportsInstruct ?? options.supportsInstruct,
      );
    },
    resolveRegisteredElevenLabsTarget: async () => null,
    fetchElevenLabsVoiceCatalog: async (apiKey) => {
      events.push(`fetch:${apiKey}`);
      acknowledgedAtFetch.push(Boolean(activeInteraction?.deferred || activeInteraction?.replied));
      expect(apiKey).toBe("test-key");
      expect(currentProviderUsageContext()?.credentialProvider).toBe("voice-catalog-credential");
      return { success: true, voices };
    },
    loadVoiceSamples: async () => [
      {
        sample_id: 101,
        server_id: 9,
        name: "Harbor sample",
        file_path: "secret/path",
        ref_text: null,
        duration_ms: 3000,
      },
    ],
    setPersonaVoiceConfig: async (personaId, voice) => {
      events.push("write");
      acknowledgedAtWrite.push(Boolean(activeInteraction?.deferred || activeInteraction?.replied));
      writes.push({ personaId, voice });
      if (options.useRepositoryVoiceWriter) {
        return personaRepository.setVoiceConfig(personaId, voice);
      }
      return options.writeResult ?? true;
    },
    invalidatePersonaVoiceCache: (serverDiscId) => {
      events.push("invalidate");
      invalidations.push(serverDiscId);
    },
    createNonce: () => "nonce1234567",
    showModal: async (_interaction, payload) => {
      events.push("modal");
      modals.push(payload);
    },
  };

  function makeInteraction(
    customId: string,
    kind: "button" | "select" | "modal",
    values: string[] = [],
    fields = {},
  ): RouteInteraction {
    const interaction = createRouteInteraction({
      customId,
      kind: kind === "select" ? "string-select" : kind,
      isManager: options.isManager ?? true,
      values,
      fields,
    });
    activeInteraction = interaction;
    return interaction;
  }

  async function dispatch(customId: string, kind: "button" | "select" | "modal", values: string[] = [], fields = {}) {
    const interaction = makeInteraction(customId, kind, values, fields);
    await new InteractionRouteRegistry([createConfigInteractionRoute(dependencies)]).dispatch(
      CLIENT,
      interaction as unknown as ConfigInteraction,
    );
    return interaction;
  }

  return {
    dependencies,
    dispatch,
    events,
    invalidations,
    acknowledgedAtFetch,
    acknowledgedAtWrite,
    modals,
    refreshedPersona: (next: TomoriState | null) => {
      refreshedPersonas = next ? [next] : [];
    },
    renderedPersonaIds,
    writes,
  };
}

describe("Persona > Voice routes", () => {
  it("preserves the inherited Live voice on unchanged or invalid submissions and saves voice changes", async () => {
    const inheritedVoice = "ja-jp-commercial-3";
    const harness = makeHarness({
      persona: makePersona({
        is_pointer: true,
        preset_lineage_id: 3585,
        preset_language: "en-US",
        gemini_live_voice_name: inheritedVoice,
      }),
    });
    const refs = spyOn(activity, "loadCredentialActivityReferences").mockResolvedValue([]);
    const lookup = stubGlobalFetch((input, init) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("type")).toBe("prebuilt");
      expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("fixture");
      if (url.searchParams.get("language_code") === "ja-jp") {
        return Response.json({ voices: [{ type: "prebuilt", id: inheritedVoice }] });
      }
      return Response.json({
        voices: url.searchParams.get("search") === "kore" ? [{ type: "prebuilt", id: "Kore" }] : [],
      });
    });
    const credential = spyOn(geminiLive, "resolveLiveCredential").mockResolvedValue({
      serverId: 9,
      userId: 1,
      source: "personal",
      apiKey: "fixture",
      ciphertext: Buffer.from("fixture"),
    });
    const available = spyOn(geminiLive, "hasLiveCredential").mockResolvedValueOnce(false).mockResolvedValue(true);
    const write = spyOn(personaRepository, "setLiveVoiceName").mockResolvedValue(true);
    try {
      const open = () =>
        harness.dispatch(buildConfigRouteId({ action: "voice-live-open", locale: "en-US", personaId: 55 }), "button");
      const refused = await open();
      expect(harness.modals).toHaveLength(0);
      expect(JSON.stringify(refused.replies)).toMatch(
        localizedProse("en-US", "commands.config.panel.live_voice_provider_required"),
      );
      await open();
      const modal = harness.modals[0] as { custom_id: string; components: unknown[] };
      expect(modal.components).toMatchObject([{ type: 10 }, { component: { value: inheritedVoice, required: false } }]);
      const submit = (name: string) =>
        harness.dispatch(modal.custom_id, "modal", [], { voice_name_nonce1234567: name });
      await submit("unknown");
      expect(write).not.toHaveBeenCalled();
      expect(harness.invalidations).toHaveLength(0);
      const unchanged = await submit(inheritedVoice);
      expect(write).not.toHaveBeenCalled();
      expect(harness.invalidations).toHaveLength(0);
      expect(JSON.stringify(unchanged.edits)).toMatch(
        localizedProse("en-US", "commands.config.panel.live_voice_saved", { name: inheritedVoice }),
      );
      await submit("kore");
      harness.refreshedPersona(makePersona({ gemini_live_voice_name: "Kore" }));
      await submit("");
      expect(write.mock.calls).toEqual([
        [55, "Kore"],
        [55, null],
      ]);
      expect(lookup).toHaveBeenCalledTimes(3);
      expect(harness.invalidations).toHaveLength(2);
    } finally {
      lookup.mockRestore();
      refs.mockRestore();
      credential.mockRestore();
      available.mockRestore();
      write.mockRestore();
    }
  });

  it("resolves locale-prefixed voice IDs and unique display names while rejecting ambiguous display names", async () => {
    const refs = spyOn(activity, "loadCredentialActivityReferences").mockResolvedValue([]);
    const requests: URL[] = [];
    const lookup = stubGlobalFetch((input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.searchParams.get("language_code")?.toLowerCase() === "ja-jp") {
        return Response.json({
          voices: [{ type: "prebuilt", id: "ja-jp-commercial-3", display_name: "Commercial Voiceover 3" }],
        });
      }
      if (url.searchParams.get("search") === "fola") {
        return Response.json({
          voices: [{ type: "prebuilt", id: "en-us-fola", display_name: "Fola" }],
        });
      }
      if (url.searchParams.get("search") === "Commercial Voiceover 3") {
        return Response.json({
          voices: [
            { type: "prebuilt", id: "en-gb-commercial-3", display_name: "Commercial Voiceover 3" },
            { type: "prebuilt", id: "ja-jp-commercial-3", display_name: "Commercial Voiceover 3" },
          ],
        });
      }
      return Response.json({ voices: [] });
    });
    const credential = {
      serverId: 9,
      userId: 1,
      source: "personal" as const,
      apiKey: "fixture",
      ciphertext: Buffer.from("fixture"),
    };
    try {
      expect(await geminiLive.findLivePreset(credential, "JA-JP-COMMERCIAL-3")).toBe("ja-jp-commercial-3");
      expect(await geminiLive.findLivePreset(credential, "fola")).toBe("en-us-fola");
      expect(await geminiLive.findLivePreset(credential, "Commercial Voiceover 3")).toBeNull();
      expect(requests[0]?.searchParams.get("language_code")).toBe("JA-JP");
      expect(requests[0]?.searchParams.has("search")).toBe(false);
    } finally {
      lookup.mockRestore();
      refs.mockRestore();
    }
  });

  it("opens and saves a named speech voice while the compatible target is selected", async () => {
    const harness = makeHarness({
      cloneTarget: "openai-compatible-tts",
      persona: makePersona({ speech_voice_sample_id: 101, speech_voice_design_prompt: "Warm narrator" }),
    });
    await harness.dispatch(buildConfigRouteId({ action: "voice-name-open", locale: "en-US", personaId: 55 }), "button");
    const modal = harness.modals[0] as { custom_id: string };
    await harness.dispatch(modal.custom_id, "modal", [], { voice_name_nonce1234567: "  alloy  " });
    expect(harness.acknowledgedAtWrite).toEqual([true]);
    expect(harness.writes[0]?.voice).toMatchObject({
      speech_voice_id: "alloy",
      speech_voice_sample_id: 101,
      speech_voice_design_prompt: "Warm narrator",
    });
    expect(harness.events.indexOf("write")).toBeLessThan(harness.events.indexOf("invalidate"));

    const stale = makeHarness({ cloneTarget: "elevenlabs" });
    await stale.dispatch(modal.custom_id, "modal", [], { voice_name_nonce1234567: "alloy" });
    expect(stale.writes).toHaveLength(0);
  });
  it("saves a description without a target and preserves the independent Clone sources and priority", async () => {
    const harness = makeHarness({
      noEndpoint: true,
      persona: makePersona({
        speech_voice_sample_id: 101,
        speech_voice_id: "provider-id",
        speech_voice_name: "Harbor",
        voice_source_priority: "clone",
      }),
    });
    await harness.dispatch(
      buildConfigRouteId({
        action: "voice-design-submit",
        locale: "en-US",
        personaId: 55,
        nonce: "nonce1234567",
      }),
      "modal",
      [],
      { voice_design_prompt_nonce1234567: "Warm narrator" },
    );
    expect(harness.writes[0]?.voice).toEqual({
      speech_voice_sample_id: 101,
      speech_voice_id: "provider-id",
      speech_voice_name: "Harbor",
      speech_voice_design_prompt: "Warm narrator",
      voice_source_priority: "clone",
    });
    expect(harness.events).not.toContain("endpoint");
    expect(harness.invalidations).toEqual(["guild-1"]);
  });

  it("changes priority without changing saved sources and rejects non-managers", async () => {
    for (const action of ["voice-priority-design", "voice-priority-clone"] as const) {
      const harness = makeHarness({
        persona: makePersona({
          speech_voice_sample_id: 101,
          speech_voice_id: "provider-id",
          speech_voice_design_prompt: "Warm voice",
        }),
      });
      await harness.dispatch(buildConfigRouteId({ action, locale: "en-US", personaId: 55 }), "button");
      expect(harness.writes[0]?.voice).toEqual(
        expect.objectContaining({
          speech_voice_sample_id: 101,
          speech_voice_id: "provider-id",
          speech_voice_design_prompt: "Warm voice",
          voice_source_priority: action === "voice-priority-design" ? "design" : "clone",
        }),
      );
      const denied = makeHarness({ isManager: false });
      await denied.dispatch(buildConfigRouteId({ action, locale: "en-US", personaId: 55 }), "button");
      expect(denied.writes).toHaveLength(0);
    }
  });

  it("acknowledges before loading a clone sample and writes all four voice columns", async () => {
    const harness = makeHarness({
      cloneTarget: "custom",
      persona: makePersona({
        speech_voice_id: "provider-id",
        speech_voice_design_prompt: "Existing prompt",
        speech_voice_name: "Old",
      }),
    });
    await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
      "0",
    ]);

    // Read as the write runs, so this is the defer-before-write proof rather than a restatement of it.
    expect(harness.acknowledgedAtWrite).toEqual([true]);
    expect(harness.writes).toEqual([
      {
        personaId: 55,
        voice: {
          voice_source_priority: "design",
          speech_voice_sample_id: 101,
          speech_voice_id: "provider-id",
          speech_voice_name: "Harbor sample",
          speech_voice_design_prompt: "Existing prompt",
        },
      },
    ]);
    expect(harness.events.indexOf("write")).toBeLessThan(harness.events.indexOf("invalidate"));
    expect(harness.invalidations).toEqual(["guild-1"]);
  });

  it("replaces a previously selected Zonos speaker when assigning a reference clip", async () => {
    const harness = makeHarness({
      cloneTarget: "zonos3",
      persona: makePersona({ speech_voice_id: "default_0123456789abcdef", speech_voice_sample_id: 101 }),
    });
    await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
      "0",
    ]);
    expect(harness.writes[0]?.voice).toMatchObject({ speech_voice_sample_id: 101, speech_voice_id: null });
  });

  it("acknowledges before fetching and writing a remote voice, then rechecks the endpoint", async () => {
    const voice = {
      voiceId: "provider-secret-id",
      name: "Harbor",
      category: "premade",
      description: null,
      previewUrl: null,
      labels: {},
      isLibraryVoice: false,
    };
    const fingerprint = buildConfigPersonaVoiceRemoteView("en-US", [voice]).voices?.[0]?.fingerprint;
    const harness = makeHarness({ cloneTarget: "elevenlabs", voices: [voice] });
    await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
      `voice:0:${fingerprint}`,
    ]);

    expect(harness.acknowledgedAtFetch).toEqual([true]);
    expect(harness.acknowledgedAtWrite).toEqual([true]);
    expect(harness.events.filter((event) => event === "endpoint")).toHaveLength(2);
    expect(harness.writes[0]).toEqual({
      personaId: 55,
      voice: {
        voice_source_priority: "design",
        speech_voice_id: "provider-secret-id",
        speech_voice_name: "Harbor",
        speech_voice_sample_id: null,
        speech_voice_design_prompt: null,
      },
    });
  });

  it("preserves the clone clear ladder and all four columns", async () => {
    const harness = makeHarness({
      cloneTarget: "custom",
      persona: makePersona({
        speech_voice_sample_id: 101,
        speech_voice_id: "stranded-provider-id",
        speech_voice_name: "VoiceDesign",
        speech_voice_design_prompt: "Existing prompt",
      }),
    });
    await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
      "none:reference",
    ]);

    expect(harness.writes[0]).toEqual({
      personaId: 55,
      voice: {
        voice_source_priority: "design",
        speech_voice_sample_id: null,
        speech_voice_id: "stranded-provider-id",
        speech_voice_name: null,
        speech_voice_design_prompt: "Existing prompt",
      },
    });
  });

  it("preserves the ElevenLabs clear ladder and all four columns", async () => {
    const harness = makeHarness({
      cloneTarget: "elevenlabs",
      persona: makePersona({
        speech_voice_sample_id: 101,
        speech_voice_id: "provider-id",
        speech_voice_name: "Harbor",
        speech_voice_design_prompt: "Existing prompt",
      }),
    });
    await harness.dispatch(
      buildConfigRouteId({ action: "voice-provider-clear", locale: "en-US", personaId: 55 }),
      "button",
    );

    expect(harness.writes[0]).toEqual({
      personaId: 55,
      voice: {
        voice_source_priority: "design",
        speech_voice_sample_id: 101,
        speech_voice_id: null,
        speech_voice_name: null,
        speech_voice_design_prompt: "Existing prompt",
      },
    });
  });

  it("keeps the saved reference sample when an ElevenLabs voice is chosen", async () => {
    const voice = {
      voiceId: "provider-secret-id",
      name: "Harbor",
      category: "premade",
      description: null,
      previewUrl: null,
      labels: {},
      isLibraryVoice: false,
    };
    const fingerprint = buildConfigPersonaVoiceRemoteView("en-US", [voice]).voices?.[0]?.fingerprint;
    const harness = makeHarness({
      cloneTarget: "elevenlabs",
      voices: [voice],
      persona: makePersona({ speech_voice_sample_id: 101, speech_voice_name: "Harbor sample" }),
    });
    await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
      `voice:0:${fingerprint}`,
    ]);

    expect(harness.writes[0]?.voice).toEqual(
      expect.objectContaining({ speech_voice_id: "provider-secret-id", speech_voice_sample_id: 101 }),
    );
  });

  it("clears only the matching source when None is chosen from a voice dropdown", async () => {
    for (const [value, expected] of [
      ["none:reference", { speech_voice_sample_id: null, speech_voice_id: "provider-id" }],
      ["none:provider", { speech_voice_sample_id: 101, speech_voice_id: null }],
    ] as const) {
      const harness = makeHarness({
        cloneTarget: value === "none:provider" ? "elevenlabs" : "custom",
        persona: makePersona({
          speech_voice_sample_id: 101,
          speech_voice_id: "provider-id",
          speech_voice_design_prompt: "Existing prompt",
        }),
      });
      await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
        value,
      ]);

      expect(harness.writes).toHaveLength(1);
      expect(harness.writes[0]?.voice).toEqual(
        expect.objectContaining({ ...expected, speech_voice_design_prompt: "Existing prompt" }),
      );
      expect(harness.events.indexOf("write")).toBeLessThan(harness.events.indexOf("invalidate"));
    }
  });

  it("switches to the named preset reference without writing its design as a custom description", async () => {
    const preset = resolvePresetTtsVoice(50, "en-US");
    if (!preset) throw new Error("Missing preset voice");
    const harness = makeHarness({
      persona: makePersona({
        speech_voice_sample_id: 101,
        speech_voice_design_prompt: preset.designPrompt,
        speech_voice_design_is_inherited: true,
        speech_voice_preset_reference: preset.reference,
      }),
    });
    const interaction = await harness.dispatch(
      buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }),
      "select",
      [CONFIG_PRESET_VOICE_REFERENCE_VALUE],
    );
    expect(harness.writes[0]?.voice).toMatchObject({
      speech_voice_sample_id: null,
      speech_voice_id: null,
      speech_voice_design_prompt: null,
    });
    expect(harness.events.indexOf("write")).toBeLessThan(harness.events.indexOf("invalidate"));
    expect(JSON.stringify(interaction.edits)).toContain(
      localizedCopy("en-US", "commands.config.panel.voice_page_preset_reference", { name: preset.reference.name }),
    );
  });

  it("clears stored voice state without an endpoint and invalidates after success", async () => {
    const harness = makeHarness({
      noEndpoint: true,
      persona: makePersona({
        speech_voice_sample_id: 101,
        speech_voice_id: "stranded-provider-id",
        speech_voice_name: "VoiceDesign",
        speech_voice_design_prompt: "Existing prompt",
      }),
    });
    await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
      "none:reference",
    ]);

    expect(harness.writes).toEqual([
      {
        personaId: 55,
        voice: {
          voice_source_priority: "design",
          speech_voice_sample_id: null,
          speech_voice_id: "stranded-provider-id",
          speech_voice_name: null,
          speech_voice_design_prompt: "Existing prompt",
        },
      },
    ]);
    expect(harness.invalidations).toEqual(["guild-1"]);
    expect(harness.events).not.toContain("endpoint");
  });

  it("clears a legacy provider ID without a Clone target while preserving the sample and description", async () => {
    const harness = makeHarness({
      noEndpoint: true,
      persona: makePersona({
        speech_voice_sample_id: 101,
        speech_voice_id: "legacy-provider-id",
        speech_voice_design_prompt: "Warm narration",
        voice_source_priority: "clone",
      }),
    });
    await harness.dispatch(
      buildConfigRouteId({ action: "voice-provider-clear", locale: "en-US", personaId: 55 }),
      "button",
    );
    expect(harness.writes).toEqual([
      {
        personaId: 55,
        voice: {
          speech_voice_sample_id: 101,
          speech_voice_id: null,
          speech_voice_name: null,
          speech_voice_design_prompt: "Warm narration",
          voice_source_priority: "clone",
        },
      },
    ]);
    expect(harness.invalidations).toEqual(["guild-1"]);
    expect(harness.events.indexOf("write")).toBeLessThan(harness.events.indexOf("invalidate"));
    expect(harness.events).not.toContain("endpoint");
  });

  it("preserves the design-removal ladder and all four columns", async () => {
    const harness = makeHarness({
      cloneTarget: "custom",
      supportsInstruct: true,
      persona: makePersona({
        speech_voice_sample_id: 101,
        speech_voice_id: "provider-id",
        speech_voice_name: "VoiceDesign",
        speech_voice_design_prompt: "Existing prompt",
      }),
    });
    await harness.dispatch(
      buildConfigRouteId({ action: "voice-design-remove", locale: "en-US", personaId: 55 }),
      "button",
    );

    expect(harness.writes[0]).toEqual({
      personaId: 55,
      voice: {
        voice_source_priority: "design",
        speech_voice_sample_id: 101,
        speech_voice_id: "provider-id",
        speech_voice_design_prompt: null,
        speech_voice_name: "VoiceDesign",
      },
    });
  });

  it("does not invalidate the voice cache after a failed write", async () => {
    const harness = makeHarness({ cloneTarget: "custom", writeResult: false });
    await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
      "0",
    ]);

    expect(harness.writes).toHaveLength(1);
    expect(harness.invalidations).toEqual([]);
  });

  it("refuses a remote selection when the endpoint changes before the write", async () => {
    const voice = {
      voiceId: "provider-secret-id",
      name: "Harbor",
      category: "premade",
      description: null,
      previewUrl: null,
      labels: {},
      isLibraryVoice: false,
    };
    const fingerprint = buildConfigPersonaVoiceRemoteView("en-US", [voice]).voices?.[0]?.fingerprint;
    const harness = makeHarness({
      cloneTarget: "elevenlabs",
      voices: [voice],
      endpointResponses: [{ cloneTarget: "elevenlabs" }, { cloneTarget: "custom" }],
    });
    await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
      `voice:0:${fingerprint}`,
    ]);

    expect(harness.writes).toEqual([]);
    expect(harness.invalidations).toEqual([]);
  });

  it("refuses a stale remote fingerprint without exposing the provider ID", async () => {
    const harness = makeHarness({ cloneTarget: "elevenlabs" });
    const interaction = await harness.dispatch(
      buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }),
      "select",
      ["voice:0:stale"],
    );

    expect(harness.writes).toEqual([]);
    expect(JSON.stringify(interaction.edits)).not.toContain("provider-secret-id");
    expect(harness.events).toContain("fetch:test-key");
  });

  it("opens VoiceDesign as the acknowledgement with a text input component", async () => {
    const harness = makeHarness({ cloneTarget: "custom", supportsInstruct: true });
    const interaction = await harness.dispatch(
      buildConfigRouteId({ action: "voice-design-open", locale: "en-US", personaId: 55 }),
      "button",
    );

    // A modal is the acknowledgement here, so the route must not have deferred or replied first.
    expect(interaction.deferred).toBe(false);
    expect(interaction.replied).toBe(false);
    expect(harness.events).toContain("modal");
    const modal = harness.modals[0] as {
      components: Array<{ type?: number; component?: { type?: number } }>;
    };
    expect(modal.components[0]?.type).toBe(18);
    expect(modal.components[0]?.component?.type).toBe(4);
  });

  it("does not write for a guild member through the registered route seam", async () => {
    const harness = makeHarness({ cloneTarget: "custom", isManager: false, useRepositoryVoiceWriter: true });
    const repositoryWrite = spyOn(personaRepository, "setVoiceConfig").mockResolvedValue(true);
    try {
      await harness.dispatch(buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }), "select", [
        "none:reference",
      ]);
      expect(repositoryWrite).not.toHaveBeenCalled();
      expect(harness.writes).toEqual([]);
    } finally {
      repositoryWrite.mockRestore();
    }
  });

  it("uses the current persona row for a VoiceDesign write", async () => {
    const current = makePersona({
      persona_id: 55,
      speech_voice_sample_id: 11,
      speech_voice_id: "old-provider",
      speech_voice_name: "Old",
      speech_voice_design_prompt: "Old prompt",
    });
    const harness = makeHarness({ cloneTarget: "custom", supportsInstruct: true, persona: current });
    const refreshed = makePersona({
      persona_id: 55,
      speech_voice_sample_id: 22,
      speech_voice_id: "new-provider",
      speech_voice_name: "New",
      speech_voice_design_prompt: "New prompt",
    });
    harness.refreshedPersona(refreshed);
    await harness.dispatch(
      buildConfigRouteId({ action: "voice-design-submit", locale: "en-US", personaId: 55, nonce: "nonce1234567" }),
      "modal",
      [],
      { voice_design_prompt_nonce1234567: "Bright, patient narrator" },
    );

    expect(harness.writes[0]).toEqual({
      personaId: 55,
      voice: {
        voice_source_priority: "design",
        speech_voice_sample_id: 22,
        speech_voice_id: "new-provider",
        speech_voice_design_prompt: "Bright, patient narrator",
        speech_voice_name: "New",
      },
    });
  });

  it("does not retarget a removed persona on chooser cancel or page", async () => {
    const cancelHarness = makeHarness({ cloneTarget: "custom" });
    cancelHarness.refreshedPersona(null);
    await cancelHarness.dispatch(
      buildConfigRouteId({ action: "voice-chooser-cancel", locale: "en-US", personaId: 55 }),
      "button",
    );
    expect(cancelHarness.renderedPersonaIds).toEqual([]);

    const pageHarness = makeHarness({ cloneTarget: "elevenlabs" });
    pageHarness.refreshedPersona(null);
    await pageHarness.dispatch(
      buildConfigRouteId({ action: "voice-page", locale: "en-US", personaId: 55, start: 0 }),
      "button",
    );
    expect(pageHarness.renderedPersonaIds).toEqual([]);
    expect(pageHarness.events).not.toContain("endpoint");
  });

  const assignSubmitId = buildConfigRouteId({
    action: "voice-sample-assign-submit",
    locale: "en-US",
    personaId: 55,
    nonce: "nonce1234567",
  });
  const uploadFields = {
    voice_sample_name_nonce1234567: "Fresh take",
    voice_sample_ref_text_nonce1234567: "Hello there",
  };

  function withUpload(
    harness: ReturnType<typeof makeHarness>,
    addResult: Awaited<ReturnType<ConfigRouteDependencies["addVoiceSample"]>>,
    duringUpload: () => void = () => undefined,
  ): void {
    harness.dependencies.takeFileUpload = () =>
      ({
        id: "attachment-1",
        filename: "reference.wav",
        content_type: "audio/wav",
        size: 128,
        url: "https://cdn.example/reference.wav",
        proxy_url: "https://cdn.example/reference.wav",
      }) as APIAttachment;
    harness.dependencies.addVoiceSample = async (input) => {
      harness.events.push(`add:${input.serverId}:${input.sampleName}`);
      duringUpload();
      return addResult;
    };
  }

  it("opens the persona-bound upload modal as the acknowledgement from the reference dropdown", async () => {
    const harness = makeHarness({ cloneTarget: "custom" });
    const interaction = await harness.dispatch(
      buildConfigRouteId({ action: "voice-select", locale: "en-US", personaId: 55 }),
      "select",
      [CONFIG_VOICE_SAMPLE_ADD_VALUE],
    );

    expect(interaction.deferred).toBe(false);
    expect(interaction.replied).toBe(false);
    expect((harness.modals[0] as { custom_id: string }).custom_id).toBe(assignSubmitId);
    expect(harness.writes).toEqual([]);
  });

  it("assigns an uploaded sample from the row read after the upload", async () => {
    const harness = makeHarness({
      cloneTarget: "custom",
      persona: makePersona({ speech_voice_design_prompt: "Old prompt", voice_source_priority: "design" }),
    });
    withUpload(
      harness,
      { status: "success", sampleId: 202, durationSecs: 4, durationMs: 4000, refText: "Hello there" },
      () =>
        harness.refreshedPersona(
          makePersona({
            speech_voice_id: "provider-id",
            speech_voice_design_prompt: "Edited during upload",
            voice_source_priority: "clone",
          }),
        ),
    );
    await harness.dispatch(assignSubmitId, "modal", [], uploadFields);

    expect(harness.acknowledgedAtWrite).toEqual([true]);
    expect(harness.writes).toEqual([
      {
        personaId: 55,
        voice: {
          speech_voice_sample_id: 202,
          speech_voice_name: "Fresh take",
          speech_voice_id: "provider-id",
          speech_voice_design_prompt: "Edited during upload",
          voice_source_priority: "clone",
        },
      },
    ]);
    expect(harness.events.indexOf("add:9:Fresh take")).toBeLessThan(harness.events.indexOf("write"));
    expect(harness.events.indexOf("write")).toBeLessThan(harness.events.indexOf("invalidate"));
  });

  it("keeps an uploaded sample unassigned when the persona disappears during upload", async () => {
    const harness = makeHarness({ cloneTarget: "custom" });
    withUpload(harness, { status: "success", sampleId: 202, durationSecs: 4, durationMs: 4000, refText: null }, () =>
      harness.refreshedPersona(null),
    );
    const interaction = await harness.dispatch(assignSubmitId, "modal", [], uploadFields);
    expect(harness.events).toContain("add:9:Fresh take");
    expect(harness.writes).toEqual([]);
    expect(harness.invalidations).toEqual([]);
    expect(JSON.stringify(interaction.edits)).toContain(
      localizedCopy("en-US", "commands.config.panel.voices.add.success_title"),
    );
  });

  it("leaves the persona unchanged when the upload is rejected", async () => {
    const harness = makeHarness({ cloneTarget: "custom" });
    withUpload(harness, { status: "too-long", limitSecs: 130 });
    const interaction = await harness.dispatch(assignSubmitId, "modal", [], uploadFields);

    expect(harness.events).toContain("add:9:Fresh take");
    expect(harness.writes).toEqual([]);
    expect(harness.invalidations).toEqual([]);
    expect(JSON.stringify(interaction.edits)).toContain(
      localizedCopy("en-US", "commands.config.panel.voices.add.duration_error_title"),
    );
  });

  it("keeps remote option values bounded to fingerprints", () => {
    const view = buildConfigPersonaVoiceRemoteView("en-US", [
      {
        voiceId: "provider-secret-id",
        name: "Harbor",
        category: null,
        description: null,
        previewUrl: null,
        labels: {},
        isLibraryVoice: false,
      },
    ]);
    expect(view.voices?.[0]).toMatchObject({ label: "Harbor", fingerprint: expect.any(String) });
    expect(JSON.stringify(view)).not.toContain("provider-secret-id");

    const unnamed = buildConfigPersonaVoiceRemoteView("en-US", [
      {
        voiceId: "provider-secret-id",
        name: "provider-secret-id",
        category: null,
        description: null,
        previewUrl: null,
        labels: {},
        isLibraryVoice: false,
      },
    ]);
    expect(unnamed.voices?.[0]?.label).toBeTruthy();
    expect(JSON.stringify(unnamed)).not.toContain("provider-secret-id");
  });

  it("marks Voice Library voices the account does not own as needing a paid plan", async () => {
    const fetchSpy = stubGlobalFetch(() =>
      Response.json({
        voices: [
          { voice_id: "library", name: "Library", category: "professional", is_owner: false },
          { voice_id: "default", name: "Default", category: "premade", is_owner: false },
          { voice_id: "designed", name: "Designed", category: "generated", is_owner: true },
        ],
      }),
    );
    try {
      const catalog = await fetchElevenLabsVoiceCatalog("synthetic-elevenlabs-key");
      const view = buildConfigPersonaVoiceRemoteView("en-US", catalog.voices ?? []);
      expect(view.voices?.map((voice) => [voice.label, voice.description])).toEqual([
        ["Default", undefined],
        ["Designed", undefined],
        ["Library", localizedCopy("en-US", "commands.config.panel.voice_page_paid_voice_description")],
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
