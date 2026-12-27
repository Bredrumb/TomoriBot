import * as retention from "@/utils/db/repositories/ApiKeyRetentionRepository";
import { createLlmRow, createPersona } from "../../helpers/fixtures";
import * as dbClient from "@/utils/db/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";
import type {
  LlmRow,
  SavedProviderConfigUpsert,
  TomoriState,
  UserSavedProviderConfigRow,
  UserSavedProviderConfigUpsert,
} from "@/types/db/schema";
import * as savedProviderConfig from "@/utils/provider/savedProviderConfig";
import {
  addCustomEndpointConnection,
  addServerProvider,
  providerPanelOperations,
  saveProviderModel,
  type AddCustomEndpointConnectionDependencies,
  type AddServerProviderDependencies,
} from "@/utils/provider/providerPanelOperations";
import { registerCustomEndpoint } from "@/utils/provider/customEndpointService";
import { llmProviderRepo } from "@/utils/db/repositories/LlmProviderRepository";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";
import { readCachedLlm, replaceCachedLlms } from "@/utils/cache/llmCacheStore";
import * as crypto from "@/utils/security/crypto";
import * as openrouterModelRegistry from "@/utils/provider/openrouterModelRegistry";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import { normalizeOpenAICompatibleProviderError } from "@/providers/openaiCompatible/openaiCompatibleErrorFormatter";
import { ProviderFactory } from "@/utils/provider/providerFactory";

function state(): TomoriState {
  return createPersona({ server_id: 7, llm: createLlmRow({ llm_provider: "google" }) });
}

function dependencies(calls: string[]): AddServerProviderDependencies {
  return {
    validateElevenLabs: async () => ({ success: true }),
    validateBrave: async () => true,
    storeOptionalKey: async () => {
      calls.push("store-optional");
      return true;
    },
    getProvider: async () =>
      ({
        validateApiKey: async () => {
          calls.push("validate-curated");
          return { valid: true };
        },
      }) as never,
    encrypt: async () => {
      calls.push("encrypt");
      return { encrypted: Buffer.from("encrypted"), version: 2 };
    },
    buildSavedConfig: async (input) => {
      calls.push("build-config");
      return {
        server_id: input.serverId,
        provider: input.provider,
        api_key: input.apiKey,
        key_version: input.keyVersion,
        llm_id: 91,
      } as SavedProviderConfigUpsert;
    },
    loadSavedConfig: async () => null,
    upsertSavedConfig: async () => {
      calls.push("upsert");
      return true;
    },
    activateSpeechDefaults: async () => true,
    activateTranscriptionDefault: async () => true,
    activateText: async () => {
      calls.push("activate-text");
      return { status: "activated", modelName: "model-one" };
    },
    refresh: () => {
      calls.push("refresh");
    },
  };
}

beforeAll(initializeLocalizer);

describe("provider panel mutations", () => {
  it("requires a fresh token before changing the URL of an authenticated server connection", async () => {
    const read = spyOn(llmProviderRepo, "loadCustomEndpointConnectionsForServerResult").mockResolvedValue({
      status: "fresh",
      endpoints: [],
      connections: [
        {
          connection_id: 73,
          label: "willow",
          capability: "text",
          api_style: "openai-compatible",
          endpoint_url: "https://models.example.com/v1",
          requires_auth: true,
          server_id: 7,
          user_id: null,
        },
      ],
    });
    const write = spyOn(llmProviderRepo, "updateServerCustomEndpointConnectionGroup");
    try {
      expect(
        await providerPanelOperations.editServerEndpoint({
          state: state(),
          serverDiscId: "guild",
          entryId: "endpoint:73",
          label: "willow",
          endpointUrl: "https://new.example.com/v1",
          authToken: "",
        }),
      ).toEqual({ status: "token-required" });
      expect(write).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });
  it("validates, saves, and auto-activates a curated provider", async () => {
    const calls: string[] = [];
    const result = await addServerProvider(
      { serverDiscId: "guild", actorDiscId: "actor", state: state(), provider: "google", apiKey: "valid-api-key" },
      dependencies(calls),
    );

    expect(result).toEqual({
      status: "success",
      entryId: "provider:google",
      displayName: "Google Gemini",
      modelName: "model-one",
      updated: false,
    });
    expect(calls).toEqual(["validate-curated", "encrypt", "build-config", "upsert", "activate-text"]);
  });

  it("saves ElevenLabs as a speech-only provider and keeps the Clone choice only when replacing a live key", async () => {
    const speechOnly = (calls: string[], existing: SavedProviderConfigUpsert | null) => ({
      ...dependencies(calls),
      loadSavedConfig: async () => existing as never,
      activateSpeechDefaults: async (_scope: unknown, provider: string) => {
        calls.push(`speech-defaults:${provider}`);
        return true;
      },
      activateTranscriptionDefault: async (_scope: unknown, provider: string) => {
        calls.push(`transcription-default:${provider}`);
        return true;
      },
    });
    const input = {
      serverDiscId: "guild",
      actorDiscId: "actor",
      state: state(),
      provider: "elevenlabs",
      apiKey: "valid-api-key",
    };

    const added: string[] = [];
    expect(await addServerProvider(input, speechOnly(added, null))).toEqual({
      status: "success",
      entryId: "provider:elevenlabs",
      displayName: localizedCopy("en-US", "commands.providers.provider_elevenlabs"),
      updated: false,
    });
    expect(added).toEqual([
      "encrypt",
      "build-config",
      "upsert",
      "speech-defaults:elevenlabs",
      "transcription-default:elevenlabs",
      "refresh",
    ]);

    const rekeyed: string[] = [];
    const live = { server_id: 7, provider: "elevenlabs", api_key: Buffer.from("live") } as SavedProviderConfigUpsert;
    expect(await addServerProvider(input, speechOnly(rekeyed, live))).toMatchObject({
      status: "success",
      updated: true,
    });
    expect(rekeyed).toEqual(["encrypt", "build-config", "upsert", "transcription-default:elevenlabs", "refresh"]);

    const readded: string[] = [];
    const expired = { server_id: 7, provider: "elevenlabs", api_key: null } as SavedProviderConfigUpsert;
    expect(await addServerProvider(input, speechOnly(readded, expired))).toMatchObject({ status: "success" });
    expect(readded).toContain("speech-defaults:elevenlabs");
  });

  it("validates and stores Brave without creating a model", async () => {
    const calls: string[] = [];
    const result = await addServerProvider(
      { serverDiscId: "guild", actorDiscId: "actor", state: state(), provider: "brave", apiKey: "valid-api-key" },
      dependencies(calls),
    );

    expect(result).toEqual({
      status: "success",
      entryId: "brave",
      displayName: "Brave Search",
      updated: false,
    });
    expect(calls).toEqual(["store-optional", "refresh"]);
  });

  it("separates an unfunded account from a rejected key without saving either", async () => {
    const cases = [
      { response: "HTTP 402: Insufficient Balance", status: "no-balance" },
      { response: "HTTP 401: Authentication Fails, Your api key: ****AbCd is invalid", status: "validation-failed" },
    ] as const;

    for (const { response, status } of cases) {
      const calls: string[] = [];
      const result = await addServerProvider(
        {
          serverDiscId: "guild",
          actorDiscId: "actor",
          state: state(),
          provider: "deepseek",
          apiKey: "sk-candidate-key",
        },
        {
          ...dependencies(calls),
          getProvider: async () =>
            ({
              validateApiKey: async () => ({
                valid: false,
                error: normalizeOpenAICompatibleProviderError(new Error(response), {
                  errorMessagePrefix: "DeepSeek API error",
                }),
              }),
            }) as never,
        },
      );

      expect(result).toEqual({ status });
      expect(calls).toEqual([]);
    }
  });

  it("rejects short keys before any validation or write", async () => {
    const calls: string[] = [];
    const result = await addServerProvider(
      { serverDiscId: "guild", actorDiscId: "actor", state: state(), provider: "google", apiKey: "short" },
      dependencies(calls),
    );

    expect(result).toEqual({ status: "invalid-key" });
    expect(calls).toEqual([]);
  });

  it("creates compatible capability connections with zero model registrations", async () => {
    const calls: string[] = [];
    const connectionIds = new Map([
      ["text", 73],
      ["embedding", 74],
      ["image", 75],
    ]);
    const endpointDependencies: AddCustomEndpointConnectionDependencies = {
      validateReachability: async () => {
        calls.push("validate");
        return { ok: true };
      },
      loadConnections: async () => [],
      upsertConnection: async (input) => {
        calls.push(`connection:${input.capability}`);
        return connectionIds.get(input.capability) ?? null;
      },
      deleteConnections: async () => true,
      encrypt: async () => {
        calls.push("encrypt");
        return { encrypted: Buffer.from("encrypted"), version: 2 };
      },
      buildSavedConfig: async (input) => {
        calls.push(`config:${input.provider}`);
        return {
          server_id: input.serverId,
          provider: input.provider,
          api_key: input.apiKey,
          key_version: input.keyVersion,
          llm_id: null,
        } as SavedProviderConfigUpsert;
      },
      upsertSavedConfig: async () => {
        calls.push("upsert-config");
        return true;
      },
      refresh: () => {
        calls.push("refresh");
      },
    };
    const result = await addCustomEndpointConnection(
      {
        serverDiscId: "guild",
        state: state(),
        label: " Juno ",
        endpointUrl: "https://models.example.com/",
        apiStyle: "openai-compatible",
        authToken: "valid-api-key",
      },
      endpointDependencies,
    );

    expect(result).toEqual({ status: "success", entryId: "endpoint:73", label: "juno" });
    expect(calls).toEqual([
      "validate",
      "encrypt",
      "connection:text",
      "config:custom:73",
      "upsert-config",
      "connection:embedding",
      "config:custom:74",
      "upsert-config",
      "connection:image",
      "config:custom:75",
      "upsert-config",
      "refresh",
    ]);
  });

  it("rejects a label already grouped under another URL before probing", async () => {
    const calls: string[] = [];
    const result = await addCustomEndpointConnection(
      {
        serverDiscId: "guild",
        state: state(),
        label: "juno",
        endpointUrl: "https://images.example.com",
        apiStyle: "comfyui",
        authToken: "",
      },
      {
        loadConnections: async () => [
          {
            connection_id: 72,
            server_id: 1,
            user_id: null,
            label: "juno",
            capability: "text",
            api_style: "openai-compatible",
            endpoint_url: "https://models.example.com",
            requires_auth: false,
          },
        ],
        validateReachability: async () => {
          calls.push("validate");
          return { ok: true };
        },
        upsertConnection: async () => null,
        deleteConnections: async () => true,
        encrypt: async () => ({ encrypted: Buffer.from(""), version: 1 }),
        buildSavedConfig: async () =>
          ({
            server_id: 1,
            provider: "unused",
            api_key: null,
            key_version: 1,
            llm_id: null,
          }) as SavedProviderConfigUpsert,
        upsertSavedConfig: async () => true,
        refresh: () => undefined,
      },
    );

    expect(result).toEqual({ status: "label-url-conflict" });
    expect(calls).toEqual([]);
  });

  it("preserves the reachability failure reason for the panel receipt", async () => {
    const result = await addCustomEndpointConnection(
      {
        serverDiscId: "guild",
        state: state(),
        label: "juno",
        endpointUrl: "http://localhost:11434",
        apiStyle: "ollama-native",
        authToken: "",
      },
      {
        loadConnections: async () => [],
        validateReachability: async () => ({ ok: false, reason: "HTTP 404 Not Found" }),
        upsertConnection: async () => null,
        deleteConnections: async () => true,
        encrypt: async () => ({ encrypted: Buffer.from(""), version: 1 }),
        buildSavedConfig: async () =>
          ({
            server_id: 1,
            provider: "unused",
            api_key: null,
            key_version: 1,
            llm_id: null,
          }) as SavedProviderConfigUpsert,
        upsertSavedConfig: async () => true,
        refresh: () => undefined,
      },
    );

    expect(result).toEqual({ status: "unreachable", reason: "HTTP 404 Not Found", credentialsWithheld: false });
  });

  it("rejects an unsupported API format before probing", async () => {
    const calls: string[] = [];
    const result = await addCustomEndpointConnection(
      {
        serverDiscId: "guild",
        state: state(),
        label: "juno",
        endpointUrl: "https://models.example.com",
        apiStyle: "elevenlabs" as never,
        authToken: "",
      },
      {
        validateReachability: async () => {
          calls.push("validate");
          return { ok: true };
        },
        upsertConnection: async () => null,
        deleteConnections: async () => true,
        loadConnections: async () => [],
        encrypt: async () => ({ encrypted: Buffer.from(""), version: 1 }),
        buildSavedConfig: async () =>
          ({
            server_id: 1,
            provider: "unused",
            api_key: null,
            key_version: 1,
            llm_id: null,
          }) as SavedProviderConfigUpsert,
        upsertSavedConfig: async () => true,
        refresh: () => undefined,
      },
    );

    expect(result).toEqual({ status: "invalid-style" });
    expect(calls).toEqual([]);
  });

  it("rejects invalid model fields before any provider lookup", async () => {
    expect(
      await saveProviderModel({
        serverDiscId: "guild",
        state: state(),
        entryId: "provider:google",
        capability: "text",
        codeName: " ",
      }),
    ).toEqual({ status: "invalid-model" });
    expect(
      await saveProviderModel({
        serverDiscId: "guild",
        state: state(),
        entryId: "provider:google",
        capability: "text",
        codeName: "google/model",
        numCtx: 128,
      }),
    ).toEqual({ status: "invalid-model" });
  });

  // Regression: API keys pasted into the model field were stored in plain text as model codenames.
  it("rejects a credential-shaped model name before writing any row", async () => {
    const upsert = spyOn(llmModelRepo, "upsertScopedLlm").mockResolvedValue(900 as never);
    try {
      for (const [entryId, codeName] of [
        ["provider:google", "AQ.SyntheticTestKey0123456789abcdefghijklmnop_-"],
        ["provider:google", "AIzaSyA1234567890123456789012345678901"],
        ["endpoint:5", "sk-proj-1234567890abcdef1234567890"],
      ]) {
        expect(
          await saveProviderModel({ serverDiscId: "guild", state: state(), entryId, capability: "text", codeName }),
        ).toEqual({ status: "credential-in-model" });
      }
      expect(upsert).not.toHaveBeenCalled();
    } finally {
      upsert.mockRestore();
    }
  });

  // Regression: an OpenRouter codename saved under NovelAI wrote a model row, then every later
  // selection of it threw on the missing NovelAI profile.
  it("rejects a NovelAI text model with no NovelAI profile before writing any row", async () => {
    const upsert = spyOn(llmModelRepo, "upsertScopedLlm").mockResolvedValue(900 as never);
    try {
      for (const codeName of ["deepseek/deepseek-v3.2", "constructor"]) {
        expect(
          await saveProviderModel({
            serverDiscId: "guild",
            state: state(),
            entryId: "provider:novelai",
            capability: "text",
            codeName,
          }),
        ).toEqual({ status: "invalid-model" });
      }
      expect(upsert).not.toHaveBeenCalled();
    } finally {
      upsert.mockRestore();
    }
  });

  it("refuses a text model only when the provider's catalog confirms it is absent", async () => {
    for (const { verdict, expected } of [
      { verdict: false, expected: "invalid-model" },
      { verdict: null, expected: "write-failed" },
    ] as const) {
      const checkTextModel = async (apiKey: string, codename: string) => {
        expect({ apiKey, codename }).toEqual({ apiKey: "decrypted-key", codename: "deepseek-typo" });
        return verdict;
      };
      const spies = [
        spyOn(ProviderFactory, "getProviderByName").mockResolvedValue({ checkTextModel } as never),
        spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({
          api_key: Buffer.from("encrypted"),
          key_version: 1,
        } as never),
        spyOn(crypto, "decryptApiKey").mockResolvedValue("decrypted-key"),
        spyOn(llmModelRepo, "loadByProviderAndCodename").mockResolvedValue(null as never),
      ];
      const upsert = spyOn(llmModelRepo, "upsertScopedLlm").mockResolvedValue(null as never);
      try {
        const result = await saveProviderModel({
          serverDiscId: "guild",
          state: state(),
          entryId: "provider:deepseek",
          capability: "text",
          codeName: "deepseek-typo",
        });
        expect({ verdict, status: result.status, upserts: upsert.mock.calls.length }).toEqual({
          verdict,
          status: expected,
          upserts: verdict === false ? 0 : 1,
        });
      } finally {
        for (const spy of [...spies, upsert]) spy.mockRestore();
      }
    }
  });

  it("rejects missing, oversized, and credential-shaped image purposes before registration", async () => {
    for (const imagePurpose of [undefined, "  ", "a".repeat(161), `sk-${"a".repeat(48)}`]) {
      const result = await saveProviderModel({
        serverDiscId: "guild",
        state: state(),
        entryId: "provider:google",
        capability: "image",
        imagePurpose,
        codeName: "gemini-example-image",
      });
      expect(result.status).toBe(imagePurpose?.startsWith("sk-") ? "credential-in-model" : "invalid-model");
    }
  });

  // Regression: image registration skipped the catalog, so a Google image model named "NovelAI" was
  // saved and failed every generation with a 400.
  it("refuses an image model the provider's catalog confirms is absent", async () => {
    const checkImageModel = mock(async () => false);
    const checkTextModel = mock(async () => true);
    const spies = [
      spyOn(ProviderFactory, "getProviderByName").mockResolvedValue({ checkImageModel, checkTextModel } as never),
      spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({
        api_key: Buffer.from("encrypted"),
        key_version: 1,
      } as never),
      spyOn(crypto, "decryptApiKey").mockResolvedValue("decrypted-key"),
      spyOn(llmModelRepo, "loadDiffusionModelByProviderAndCodename").mockResolvedValue(null as never),
    ];
    const upsert = spyOn(llmModelRepo, "upsertScopedDiffusionModel").mockResolvedValue(null as never);
    try {
      const result = await saveProviderModel({
        serverDiscId: "guild",
        state: state(),
        entryId: "provider:google",
        capability: "image",
        imagePurpose: "Portraits",
        codeName: "NovelAI",
      });
      expect(result.status).toBe("invalid-model");
      expect(checkImageModel).toHaveBeenCalledWith("decrypted-key", "NovelAI");
      expect(checkTextModel).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
    } finally {
      for (const spy of [...spies, upsert]) spy.mockRestore();
    }
  });

  // Regression: decryption is a database query, and its failure turned a model save into a command error.
  it("saves a text model unchecked when the catalog lookup cannot be prepared", async () => {
    const checkTextModel = mock(async () => false);
    const spies = [
      spyOn(ProviderFactory, "getProviderByName").mockResolvedValue({ checkTextModel } as never),
      spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({
        api_key: Buffer.from("encrypted"),
        key_version: 1,
      } as never),
      spyOn(crypto, "decryptApiKey").mockRejectedValue(new Error("API key decryption failed")),
      spyOn(llmModelRepo, "loadByProviderAndCodename").mockResolvedValue(null as never),
    ];
    const upsert = spyOn(llmModelRepo, "upsertScopedLlm").mockResolvedValue(null as never);
    try {
      const result = await saveProviderModel({
        serverDiscId: "guild",
        state: state(),
        entryId: "provider:deepseek",
        capability: "text",
        codeName: "deepseek-flash",
      });
      expect(result.status).toBe("write-failed");
      expect(upsert).toHaveBeenCalledTimes(1);
      expect(checkTextModel).not.toHaveBeenCalled();
    } finally {
      for (const spy of [...spies, upsert]) spy.mockRestore();
    }
  });

  it("persists declared image capabilities on the endpoint row", async () => {
    const connection = {
      connection_id: 73,
      label: "juno",
      capability: "image" as const,
      api_style: "comfyui" as const,
      endpoint_url: "https://comfy.example.com",
      requires_auth: false,
      server_id: 7,
      user_id: null,
    };
    const spies = [
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionById").mockResolvedValue(connection as never),
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionsForServerResult").mockResolvedValue({
        connections: [connection],
        endpoints: [],
      } as never),
      spyOn(llmProviderRepo, "upsertCustomEndpointConnection").mockResolvedValue(73 as never),
      spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null as never),
      spyOn(llmProviderRepo, "loadCustomEndpointsByConnectionId").mockResolvedValue([] as never),
      spyOn(llmModelRepo, "upsertSyntheticCustomDiffusionModel").mockResolvedValue(900 as never),
    ];
    const upsert = spyOn(llmProviderRepo, "upsertCustomEndpoint").mockResolvedValue(null as never);

    await saveProviderModel({
      serverDiscId: "guild",
      state: state(),
      entryId: "endpoint:73",
      capability: "image",
      imagePurpose: "Portraits",
      codeName: "flux",
      imageSupportValues: ["txt2img", "inpaint"],
      workflow: { nodes: {} },
    });

    expect(upsert).toHaveBeenCalled();
    expect(upsert.mock.calls[0]?.[0].extraConfig).toEqual({
      workflow: { nodes: {} },
      workflow_supports: { txt2img: true, img2img: false, inpaint: true, negative_prompt: false },
    });

    upsert.mockRestore();
    for (const spy of spies) spy.mockRestore();
  });

  it("saves the image request format per model and preserves it when an older modal omits the field", async () => {
    const connection = {
      connection_id: 73,
      label: "juno",
      capability: "image" as const,
      api_style: "openai-compatible" as const,
      endpoint_url: "https://engine.example.com/v1",
      requires_auth: false,
      server_id: 7,
      user_id: null,
    };
    const storedEndpoint = {
      ...connection,
      custom_endpoint_id: 42,
      model_ref_id: 900,
      extra_config: { image_request_format: "chat-completions" },
    };
    const spies = [
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionById").mockResolvedValue(connection as never),
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionsForServerResult").mockResolvedValue({
        connections: [connection],
        endpoints: [storedEndpoint],
      } as never),
      spyOn(llmProviderRepo, "upsertCustomEndpointConnection").mockResolvedValue(73 as never),
      spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null as never),
      spyOn(llmProviderRepo, "loadCustomEndpointsByConnectionId").mockResolvedValue([storedEndpoint] as never),
      spyOn(llmProviderRepo, "loadCustomEndpointsByIds").mockResolvedValue([storedEndpoint] as never),
      spyOn(llmModelRepo, "updateSyntheticCustomCapabilityModelById").mockResolvedValue(undefined),
      spyOn(llmModelRepo, "upsertSyntheticCustomDiffusionModel").mockResolvedValue(901 as never),
    ];
    const upsert = spyOn(llmProviderRepo, "upsertCustomEndpoint").mockResolvedValue(null as never);
    try {
      for (const [editingModelId, imageRequestFormat, expected] of [
        [undefined, undefined, "images"],
        [undefined, "chat-completions", "chat-completions"],
        [900, undefined, "chat-completions"],
        [900, "images", "images"],
      ] as const) {
        upsert.mockClear();
        await saveProviderModel({
          serverDiscId: "guild",
          state: state(),
          entryId: "endpoint:73",
          capability: "image",
          imagePurpose: "Portraits",
          codeName: "arbitrary-image-model",
          editingModelId,
          imageRequestFormat,
        });
        expect(upsert.mock.calls[0]?.[0].extraConfig).toMatchObject({ image_request_format: expected });
      }
      upsert.mockClear();
      const result = await saveProviderModel({
        serverDiscId: "guild",
        state: state(),
        entryId: "endpoint:73",
        capability: "image",
        imagePurpose: "Portraits",
        codeName: "arbitrary-image-model",
        imageRequestFormat: "invalid",
      });
      expect(result.status).toBe("invalid-model");
      expect(upsert).not.toHaveBeenCalled();
    } finally {
      for (const spy of [...spies, upsert]) spy.mockRestore();
    }
  });

  it("normalizes, clears, and rejects transcription language hints before saving", async () => {
    const connection = {
      connection_id: 73,
      label: "whisperx",
      capability: "transcription" as const,
      api_style: "openai-compatible-transcription" as const,
      endpoint_url: "http://127.0.0.1:8021",
      requires_auth: false,
      server_id: 7,
      user_id: null,
    };
    const storedEndpoint = { ...connection, custom_endpoint_id: 42, extra_config: { language: "en" } };
    const input = {
      serverDiscId: "guild",
      state: state(),
      entryId: "endpoint:73",
      capability: "transcription" as const,
      codeName: "large-v3",
      editingModelId: 42,
    };
    const spies = [
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionById").mockResolvedValue(connection as never),
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionsForServerResult").mockResolvedValue({
        connections: [connection],
        endpoints: [storedEndpoint],
      } as never),
      spyOn(llmProviderRepo, "loadCustomEndpointsByIds").mockResolvedValue([storedEndpoint] as never),
      spyOn(llmProviderRepo, "loadCustomEndpointsByConnectionId").mockResolvedValue([storedEndpoint] as never),
      spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null),
    ];
    const upsert = spyOn(llmProviderRepo, "upsertCustomEndpoint").mockResolvedValue(null);
    try {
      for (const [transcriptionLanguage, expected] of [
        [" JA ", { language: "ja" }],
        ["", {}],
        [undefined, { language: "en" }],
      ] as const) {
        await saveProviderModel({ ...input, transcriptionLanguage });
        expect(upsert.mock.lastCall?.[0].extraConfig).toEqual(expected);
      }
      upsert.mockClear();
      expect((await saveProviderModel({ ...input, transcriptionLanguage: "jp" })).status).toBe(
        "invalid-transcription-language",
      );
      expect(upsert).not.toHaveBeenCalled();
    } finally {
      for (const spy of [...spies, upsert]) spy.mockRestore();
    }
  });

  it("retains chat compatibility on the registration but disables it for Responses runtime models", async () => {
    const connection = {
      connection_id: 73,
      label: "juno",
      capability: "text" as const,
      api_style: "openai-compatible" as const,
      endpoint_url: "https://engine.example.com/v1",
      requires_auth: false,
      server_id: 7,
      user_id: null,
    };
    const storedEndpoint = {
      ...connection,
      custom_endpoint_id: 42,
      model_ref_id: 900,
      extra_config: { text_request_format: "chat-completions", extra: true },
    };
    const spies = [
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionById").mockResolvedValue(connection as never),
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionsForServerResult").mockResolvedValue({
        connections: [connection],
        endpoints: [storedEndpoint],
      } as never),
      spyOn(llmProviderRepo, "upsertCustomEndpointConnection").mockResolvedValue(73 as never),
      spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null as never),
      spyOn(llmProviderRepo, "loadCustomEndpointsByConnectionId").mockResolvedValue([storedEndpoint] as never),
      spyOn(llmProviderRepo, "loadCustomEndpointsByIds").mockResolvedValue([storedEndpoint] as never),
    ];
    const upsert = spyOn(llmProviderRepo, "upsertCustomEndpoint").mockResolvedValue(null as never);
    const update = spyOn(llmModelRepo, "updateSyntheticCustomCapabilityModelById").mockResolvedValue(undefined);
    try {
      const save = (textRequestFormat?: string) =>
        saveProviderModel({
          serverDiscId: "guild",
          state: state(),
          entryId: "endpoint:73",
          capability: "text",
          codeName: "mirri",
          editingModelId: 900,
          textRequestFormat,
          verbatimToolCalling: true,
          supportsAssistantPrefill: true,
          hasTools: true,
        });
      for (const invalid of [undefined, "", "images"]) expect((await save(invalid)).status).toBe("invalid-text-format");
      expect(update).not.toHaveBeenCalled();
      await save("responses");
      expect(upsert.mock.calls[0]?.[0]).toMatchObject({
        extraConfig: { text_request_format: "responses", extra: true },
        verbatimToolCalling: true,
        supportsAssistantPrefill: true,
      });
      expect(update.mock.calls[0]?.[0]).toMatchObject({
        hasTools: true,
        verbatimToolCalling: false,
        supportsAssistantPrefill: false,
      });
    } finally {
      for (const spy of [...spies, update, upsert]) spy.mockRestore();
    }
  });

  it("persists the verbatim tool-calling opt-in on both the endpoint and its synthetic model", async () => {
    const connection = {
      connection_id: 73,
      label: "juno",
      capability: "text" as const,
      api_style: "openai-compatible" as const,
      endpoint_url: "https://models.example.com/v1",
      requires_auth: false,
      server_id: 7,
      user_id: null,
    };
    const spies = [
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionById").mockResolvedValue(connection as never),
      spyOn(llmProviderRepo, "loadCustomEndpointConnectionsForServerResult").mockResolvedValue({
        connections: [connection],
        endpoints: [],
      } as never),
      spyOn(llmProviderRepo, "upsertCustomEndpointConnection").mockResolvedValue(73 as never),
      spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null as never),
      spyOn(llmProviderRepo, "loadCustomEndpointsByConnectionId").mockResolvedValue([] as never),
    ];
    const synthetic = spyOn(llmModelRepo, "upsertSyntheticCustomLlm").mockResolvedValue(900 as never);
    const upsert = spyOn(llmProviderRepo, "upsertCustomEndpoint").mockResolvedValue(null as never);

    await saveProviderModel({
      serverDiscId: "guild",
      state: state(),
      entryId: "endpoint:73",
      capability: "text",
      textRequestFormat: "chat-completions",
      codeName: "mirri-local",
      hasTools: true,
      verbatimToolCalling: true,
    });

    // The runtime reads the synthetic llms row while the panel reads the endpoint row, so both must
    // carry the same value or an edit would show one state and generate with another.
    expect(synthetic).toHaveBeenCalled();
    expect(synthetic.mock.calls[0]?.[0].verbatimToolCalling).toBe(true);
    expect(upsert).toHaveBeenCalled();
    expect(upsert.mock.calls[0]?.[0].verbatimToolCalling).toBe(true);

    upsert.mockRestore();
    synthetic.mockRestore();
    for (const spy of spies) spy.mockRestore();
  });

  it("declares a curated image model's capabilities without the ComfyUI inpaint gate", async () => {
    const load = spyOn(llmModelRepo, "loadDiffusionModelByProviderAndCodename").mockResolvedValue(null as never);
    const upsert = spyOn(llmModelRepo, "upsertScopedDiffusionModel").mockResolvedValue(null as never);

    await saveProviderModel({
      serverDiscId: "guild",
      state: state(),
      entryId: "provider:google",
      capability: "image",
      imagePurpose: "Portraits",
      codeName: "gemini-example-image",
      imageSupportValues: ["txt2img", "img2img", "inpaint"],
    });

    expect(upsert).toHaveBeenCalled();
    expect(upsert.mock.calls[0]?.slice(0, 3)).toEqual([
      "gemini-example-image",
      "google",
      { txt2img: true, img2img: true, inpaint: true, negative_prompt: false },
    ]);

    upsert.mockRestore();
    load.mockRestore();
  });

  it("leaves a curated image model undeclared when the modal submitted nothing", async () => {
    const load = spyOn(llmModelRepo, "loadDiffusionModelByProviderAndCodename").mockResolvedValue(null as never);
    const upsert = spyOn(llmModelRepo, "upsertScopedDiffusionModel").mockResolvedValue(null as never);

    await saveProviderModel({
      serverDiscId: "guild",
      state: state(),
      entryId: "provider:google",
      capability: "image",
      imagePurpose: "Portraits",
      codeName: "gemini-example-image",
    });

    // Undeclared must stay NULL so the model keeps following its provider's defaults.
    expect(upsert.mock.calls[0]?.[2]).toBeUndefined();

    upsert.mockRestore();
    load.mockRestore();
  });

  it("moves the server's Decision slot to an edited registration's replacement before removing the old one", async () => {
    const calls: string[] = [];
    const spies = [
      spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({ provider: "openrouter" } as never),
      spyOn(llmModelRepo, "loadAvailableDecisionModels").mockResolvedValue([
        { decision_model_id: 91, is_scoped_registration: true },
      ] as never),
      spyOn(openrouterModelRegistry, "registerOpenRouterModelForScope").mockResolvedValue({
        status: "registered",
        model: { modelId: 92, codename: "fixture/decider-v2", description: null },
      } as never),
      spyOn(configRepository, "updateModelConfig").mockImplementation(async (_serverId, patch) => {
        calls.push(`select:${patch.decision_model_id}`);
        return true;
      }),
      spyOn(llmProviderRepo, "deleteDecisionModelRegistration").mockImplementation(async ({ decisionModelId }) => {
        calls.push(`remove:${decisionModelId}`);
        return true;
      }),
      spyOn(llmModelRepo, "deleteOrphanedDecisionModel").mockResolvedValue(undefined),
    ];
    try {
      const selected = { ...state(), config: { decision_model_id: 91 } } as TomoriState;
      const result = await saveProviderModel({
        serverDiscId: "guild",
        state: selected,
        entryId: "provider:openrouter",
        capability: "decision",
        codeName: "fixture/decider-v2",
        editingModelId: 91,
      });
      expect(result.status).toBe("success");
      expect(calls).toEqual(["select:92", "remove:91"]);
      expect(
        await saveProviderModel({
          serverDiscId: "guild",
          scopeKind: "personal",
          ownerId: 77,
          state: selected,
          entryId: "provider:openrouter",
          capability: "decision",
          codeName: "fixture/decider-v2",
        }),
      ).toEqual({ status: "unsupported-capability" });
      expect(
        await addCustomEndpointConnection({
          serverDiscId: "guild",
          scopeKind: "personal",
          ownerId: 77,
          state: selected,
          label: "personal-decisions",
          endpointUrl: "https://example.invalid/v1",
          apiStyle: "system-one",
          authToken: "",
        }),
      ).toEqual({ status: "invalid-style" });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("refuses to remove the entry supplying the active text model", async () => {
    const result = await providerPanelOperations.removeServerProviderEntry({
      serverDiscId: "guild",
      state: state(),
      entry: {
        id: "provider:google",
        kind: "provider",
        provider: "google",
        displayName: "Google Gemini",
        savedAt: null,
        rotationKeyCount: 0,
        capabilities: [],
      },
    });

    expect(result).toEqual({ status: "active" });
  });

  it("removes a personal provider only from user-owned storage", async () => {
    const load = spyOn(llmProviderRepo, "loadUserSavedProviderConfigs").mockResolvedValue([]);
    const removeUser = spyOn(llmProviderRepo, "deleteUserProviderRegistration").mockResolvedValue(true);
    const removeServer = spyOn(llmProviderRepo, "deleteServerProviderRegistration").mockResolvedValue(true);
    try {
      const result = await providerPanelOperations.removeServerProviderEntry({
        serverDiscId: "guild",
        scopeKind: "personal",
        ownerId: 77,
        state: state(),
        entry: {
          id: "provider:google",
          kind: "provider",
          provider: "google",
          displayName: "Google Gemini",
          savedAt: null,
          rotationKeyCount: 0,
          capabilities: [],
        },
      });

      expect(result).toEqual({
        status: "success",
        entryId: "provider:google",
        displayName: "Google Gemini",
      });
      expect(removeUser).toHaveBeenCalledWith(77, "google");
      expect(removeServer).not.toHaveBeenCalled();
    } finally {
      load.mockRestore();
      removeUser.mockRestore();
      removeServer.mockRestore();
    }
  });

  describe("synthetic text model cache refresh", () => {
    function editingEndpointRow(capability: "text" | "image" = "text") {
      return {
        connection_id: 73,
        custom_endpoint_id: 501,
        model_ref_id: 900,
        capability,
        label: "juno",
        api_style: "openai-compatible" as const,
        endpoint_url: "https://models.example.com/v1",
        requires_auth: false,
        server_id: 7,
        user_id: null,
        model_name: "mirri-local",
      };
    }

    function makeLlmRow(verbatimToolCalling: boolean): LlmRow {
      return {
        llm_id: 900,
        llm_provider: "custom:73",
        llm_codename: "mirri-local",
        verbatim_tool_calling: verbatimToolCalling,
      } as LlmRow;
    }

    it("refuses foreign-owner and wrong-capability endpoint edits before any writes", async () => {
      const original = editingEndpointRow();
      const lookup = spyOn(llmProviderRepo, "loadCustomEndpointsByIds");
      const write = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
      const encrypted = spyOn(crypto, "encryptApiKey");
      try {
        for (const [kind, ownerId, row] of [
          ["server", 8, original],
          ["server", 7, { ...original, user_id: 9 }],
          ["personal", 8, { ...original, server_id: null, user_id: 9 }],
          ["personal", 9, original],
          ["server", 7, { ...original, capability: "image" }],
        ] as const) {
          lookup.mockResolvedValue([row] as never);
          const result = await registerCustomEndpoint({
            scope: { kind, ownerId, baseConfig: { fallback_model_refs: [] } as never },
            label: "juno",
            capability: "text",
            apiStyle: "openai-compatible",
            endpointUrl: "https://models.example.com/v1",
            modelName: "mirri-local",
            editingEndpointId: 501,
          });
          expect(result).toBeNull();
        }
        expect(write).not.toHaveBeenCalled();
        expect(encrypted).not.toHaveBeenCalled();
      } finally {
        lookup.mockRestore();
        write.mockRestore();
        encrypted.mockRestore();
      }
    });

    it("drops the edited model from the LLM cache so the next read is not the stale row", async () => {
      replaceCachedLlms([makeLlmRow(false)]);
      expect(readCachedLlm(900)?.verbatim_tool_calling).toBe(false);

      const row = editingEndpointRow();
      const spyList = [
        spyOn(llmProviderRepo, "loadCustomEndpointsByIds").mockResolvedValue([row] as never),
        spyOn(llmProviderRepo, "loadCustomEndpointsByConnectionId").mockResolvedValue([row] as never),
        spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null as never),
        spyOn(llmProviderRepo, "upsertCustomEndpoint").mockResolvedValue(row as never),
        spyOn(llmProviderRepo, "upsertSavedProviderConfig").mockResolvedValue(true as never),
        spyOn(llmModelRepo, "updateSyntheticCustomCapabilityModelById").mockResolvedValue(undefined as never),
        // The stored credential is encrypted through pgcrypto, which needs a live connection.
        spyOn(crypto, "encryptApiKey").mockResolvedValue({ encrypted: Buffer.from(""), version: 1 } as never),
      ];
      try {
        const result = await registerCustomEndpoint({
          scope: { kind: "server", ownerId: 7, baseConfig: { fallback_model_refs: [] } as never },
          label: "juno",
          capability: "text",
          apiStyle: "openai-compatible",
          endpointUrl: "https://models.example.com/v1",
          modelName: "mirri-local",
          hasTools: true,
          verbatimToolCalling: true,
          editingEndpointId: 501,
        });

        expect(result?.modelId).toBe(900);
        expect(readCachedLlm(900)).toBeUndefined();
      } finally {
        for (const spy of spyList) spy.mockRestore();
        replaceCachedLlms([]);
      }
    });

    it("leaves the LLM cache alone when a non-text endpoint's model is edited", async () => {
      replaceCachedLlms([makeLlmRow(false)]);

      const row = editingEndpointRow("image");
      const spyList = [
        spyOn(llmProviderRepo, "loadCustomEndpointsByIds").mockResolvedValue([row] as never),
        spyOn(llmProviderRepo, "loadCustomEndpointsByConnectionId").mockResolvedValue([row] as never),
        spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null as never),
        spyOn(llmProviderRepo, "upsertCustomEndpoint").mockResolvedValue(row as never),
        spyOn(llmProviderRepo, "upsertSavedProviderConfig").mockResolvedValue(true as never),
        spyOn(llmModelRepo, "updateSyntheticCustomCapabilityModelById").mockResolvedValue(undefined as never),
        spyOn(crypto, "encryptApiKey").mockResolvedValue({ encrypted: Buffer.from(""), version: 1 } as never),
      ];
      try {
        const result = await registerCustomEndpoint({
          scope: { kind: "server", ownerId: 7, baseConfig: { fallback_model_refs: [] } as never },
          label: "juno",
          capability: "image",
          apiStyle: "openai-compatible",
          endpointUrl: "https://models.example.com/v1",
          modelName: "mirri-local",
          editingEndpointId: 501,
        });

        expect(result?.modelId).toBe(900);
        expect(readCachedLlm(900)?.llm_codename).toBe("mirri-local");
      } finally {
        for (const spy of spyList) spy.mockRestore();
        replaceCachedLlms([]);
      }
    });

    it.each([
      { owner: "google", ownerLlmId: 300, expectedChain: null },
      { owner: "custom:73", ownerLlmId: 900, expectedChain: [{ type: "llm", id: 300 }] },
    ])("prunes the personal fallback chain on edit only when $owner owns personal Text", async ({
      owner,
      ownerLlmId,
      expectedChain,
    }) => {
      const row = { ...editingEndpointRow(), server_id: null, user_id: 4 };
      const customRow = {
        user_id: 4,
        provider: "custom:73",
        api_key: Buffer.from("stored"),
        key_version: 1,
        llm_id: 900,
        enabled_capabilities: [],
        assigned_capabilities: [],
      } as unknown as UserSavedProviderConfigRow;
      const textOwner = {
        user_id: 4,
        provider: owner,
        llm_id: ownerLlmId,
        enabled_capabilities: ["text"],
        assigned_capabilities: ["text"],
      } as unknown as UserSavedProviderConfigRow;
      const chainWrite = spyOn(llmProviderRepo, "updatePersonalFallbackModelRefs").mockResolvedValue(true);
      const spyList = [
        chainWrite,
        spyOn(llmProviderRepo, "loadCustomEndpointsByIds").mockResolvedValue([row] as never),
        spyOn(llmProviderRepo, "loadCustomEndpointsByConnectionId").mockResolvedValue([row] as never),
        spyOn(llmProviderRepo, "loadUserSavedProviderConfig").mockResolvedValue(customRow),
        spyOn(llmProviderRepo, "upsertCustomEndpoint").mockResolvedValue(row as never),
        spyOn(llmProviderRepo, "upsertUserSavedProviderConfig").mockResolvedValue(true),
        spyOn(llmProviderRepo, "loadUserSavedProviderConfigs").mockResolvedValue(
          owner === "custom:73" ? [{ ...customRow, ...textOwner }] : [customRow, textOwner],
        ),
        spyOn(llmProviderRepo, "loadPersonalFallbackSettings").mockResolvedValue({
          fallback_model_refs: [
            { type: "custom_endpoint", id: 501 },
            { type: "llm", id: 300 },
          ],
          model_randomizer_enabled: false,
        }),
        spyOn(savedProviderConfig, "buildUserSavedProviderConfigFromExistingOrDefaults").mockResolvedValue(
          customRow as UserSavedProviderConfigUpsert,
        ),
        spyOn(llmModelRepo, "updateSyntheticCustomCapabilityModelById").mockResolvedValue(undefined as never),
      ];
      try {
        const result = await registerCustomEndpoint({
          scope: { kind: "personal", ownerId: 4, baseConfig: { fallback_model_refs: [] } as never },
          label: "juno",
          capability: "text",
          apiStyle: "openai-compatible",
          endpointUrl: "https://models.example.com/v1",
          modelName: "mirri-local",
          editingEndpointId: 501,
        });

        expect(result?.modelId).toBe(900);
        if (expectedChain) {
          expect(chainWrite).toHaveBeenCalledWith(4, expectedChain);
        } else {
          expect(chainWrite).not.toHaveBeenCalled();
        }
      } finally {
        for (const spy of spyList) spy.mockRestore();
      }
    });
  });
});

let activityLookup: { mockRestore(): void };
beforeEach(() => {
  activityLookup = spyOn(retention, "loadCredentialActivityReferences").mockResolvedValue([]);
});
afterEach(() => activityLookup.mockRestore());
