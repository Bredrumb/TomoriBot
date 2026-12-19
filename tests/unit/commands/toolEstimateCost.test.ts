import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { type ChatInputCommandInteraction, type Client, resolveColor } from "discord.js";
import { execute as estimateCost, measureOpenRouterInputTokens } from "@/commands/tool/estimate/cost";
import { OpenrouterProvider, type OpenrouterProviderConfig } from "@/providers/openrouter/openrouterProvider";
import { OpenrouterStreamAdapter } from "@/providers/openrouter/openrouterStreamAdapter";
import { DeepseekProvider } from "@/providers/deepseek/deepseekProvider";
import { useEnvSandbox } from "../../helpers/env";
import { createLlmRow, createPersona, createUserRow } from "../../helpers/fixtures";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { stubGlobalFetch } from "../../helpers/fetchStub";
import { localizedCopy } from "../../helpers/localeCases";
import { savedProviderConfigSchema, type TomoriState, userSavedProviderConfigSchema } from "@/types/db/schema";
import * as credentials from "@/utils/provider/credentialResolver";
import * as providerErrors from "@/utils/provider/providerErrorMetrics";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as channelLlm from "@/utils/cache/channelLlmCache";
import * as openrouterCache from "@/utils/cache/openrouterCapabilityCache";
import * as assembly from "@/utils/text/promptInspection/assemble";
import { ColorCode } from "@/utils/misc/logger";
import { estimateContextItemsTokens } from "@/utils/text/tokenEstimate";
import { measureToolSchemaTokens } from "@/utils/text/promptInspection/contextUsage";
import { initializeLocalizer } from "@/utils/text/localizer";

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
let configSpy: ReturnType<typeof spyOn<OpenrouterProvider, "createConfig">> | undefined;
let messagesSpy: ReturnType<typeof spyOn<OpenrouterStreamAdapter, "buildProbeMessages">> | undefined;

useEnvSandbox(["OPENROUTER_APP_ATTRIBUTION_ENABLED"]);
beforeAll(initializeLocalizer);

function inspection(answeringState: TomoriState): assembly.PromptInspection {
  return {
    answeringState,
    selectedPersona: answeringState,
    providerName: answeringState.llm.llm_provider,
    modelName: answeringState.llm.llm_codename,
    channelId: "fixture-channel",
    channelName: "Fixture",
    isRpChannel: false,
    presetName: null,
    capturedAt: new Date().toISOString(),
    contextItems: [
      { role: "user", parts: [{ type: "text", text: "Roll a die." }] },
      { role: "model", parts: [{ type: "text", text: "The result is 3." }] },
      { role: "user", parts: [{ type: "text", text: "Try again." }] },
    ],
    toolsData: [{ type: "function", function: { name: "roll_dice" } }],
    deliberateToolModeActive: false,
    mcpToolSchemaFraction: 0,
    budget: null,
    truncation: null,
  };
}

afterEach(() => {
  fetchSpy?.mockRestore();
  configSpy?.mockRestore();
  messagesSpy?.mockRestore();
});

describe("Inspected cost estimates", () => {
  it.each(["nvidia", "novelai"] as const)("uses the selected %s route without a live probe", async (provider) => {
    const isDm = provider === "nvidia";
    const model = createLlmRow({
      llm_id: 23,
      llm_provider: provider,
      llm_codename: isDm ? "moonshotai/kimi-k2-thinking" : "kayra-v1",
      input_price_per_million: 1,
      output_price_per_million: 2,
    });
    const base = isDm ? createPersona({ llm: model }) : createPersona();
    const prompt = inspection({ ...base, llm: model });
    const fake = makeFakeInteraction({
      guild: isDm ? null : { id: "fixture-guild" },
      channel: { id: "fixture-channel", isTextBased: () => true, isThread: () => false, messages: {} },
    });
    const probe = stubGlobalFetch(() => {
      throw new Error("Unexpected live probe");
    });
    const resolve = spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
      provider,
      source: "server",
      modelId: model.llm_id,
      apiKey: "fixture-key",
      keyVersion: 1,
      savedConfig: savedProviderConfigSchema.parse({
        server_id: base.server_id,
        provider,
        llm_id: model.llm_id,
        api_key: Buffer.from("fixture"),
        diffusion_model_id: null,
        embedding_model_id: null,
        nai_diffusion_model_id: null,
        nai_preset_name: null,
      }),
    });
    const inspect = spyOn(assembly, "assemblePromptInspection").mockResolvedValue(prompt);
    const spies = [
      probe,
      resolve,
      inspect,
      spyOn(channelLlm, "getCachedChannelLlm").mockResolvedValue(isDm ? null : model),
      spyOn(stateCache, "getCachedTomoriState").mockResolvedValue(base),
      spyOn(stateCache, "getCachedAllPersonas").mockResolvedValue([base]),
    ];
    try {
      await estimateCost(
        {} as Client,
        fake.interaction as unknown as ChatInputCommandInteraction,
        createUserRow(),
        "en-US",
      );
      expect(resolve.mock.calls[0]?.[2]?.textModel).toEqual(model);
      expect(inspect.mock.calls[0]?.[0]).toMatchObject({
        guild: fake.interaction.guild,
        includeTools: true,
        costCredentialSource: "server",
      });
      expect(probe).not.toHaveBeenCalled();
      if (isDm) {
        const tokens = estimateContextItemsTokens(prompt.contextItems) + measureToolSchemaTokens(prompt.toolsData);
        expect(JSON.stringify(fake.calls)).toContain(
          JSON.stringify(
            localizedCopy("en-US", "commands.tool.estimate.cost.current_input_value", {
              inputTokens: tokens.toLocaleString(),
              inputCost: `$${(tokens / 1_000_000).toFixed(5)}`,
            }),
          ),
        );
      } else {
        expect(JSON.stringify(fake.calls)).toContain(
          localizedCopy("en-US", "commands.tool.estimate.cost.no_cost_provider_description"),
        );
      }
    } finally {
      for (const spy of spies.reverse()) spy.mockRestore();
    }
  });
});

describe("DeepSeek live token estimate", () => {
  it.each([200, 401])("counts visible history and tools with thinking disabled and handles HTTP %i", async (status) => {
    const model = createLlmRow({
      llm_id: 19,
      llm_provider: "deepseek",
      llm_codename: "deepseek-flash",
      input_price_per_million: 1,
      output_price_per_million: 2,
    });
    const state = createPersona({ llm: model, config: { thinking_level: "high" } });
    const fake = makeFakeInteraction({
      guild: { id: "fixture-guild", name: "Fixture guild" },
      guildId: "fixture-guild",
      channel: {
        id: "fixture-channel",
        isTextBased: () => true,
        isThread: () => false,
        messages: { fetch: async () => new Map() },
      },
    });
    const prompt = inspection(state);
    const report = spyOn(providerErrors, "reportProviderFailure").mockResolvedValue(undefined);
    const probe = stubGlobalFetch((_input, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body.tools).toEqual(prompt.toolsData);
      expect(body.messages).toContainEqual(expect.objectContaining({ role: "assistant" }));
      if (body.thinking?.type !== "disabled") return new Response(null, { status: 400 });
      if (status === 401) return new Response("private-provider-detail fixture-key", { status });
      return Response.json({ usage: { prompt_tokens: 731 } });
    });
    const spies = [
      report,
      spyOn(DeepseekProvider.prototype, "createConfig").mockResolvedValue({
        apiKey: "fixture-key",
        model: model.llm_codename,
        endpointUrl: "https://api.deepseek.com/chat/completions",
        temperature: 0.7,
        tools: [],
      }),
      spyOn(stateCache, "getCachedTomoriState").mockResolvedValue(state),
      spyOn(stateCache, "getCachedAllPersonas").mockResolvedValue([state]),
      spyOn(channelLlm, "getCachedChannelLlm").mockResolvedValue(null),
      spyOn(assembly, "assemblePromptInspection").mockResolvedValue(prompt),
      spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
        provider: "deepseek",
        source: "server",
        modelId: 19,
        apiKey: "fixture-key",
        keyVersion: 1,
        savedConfig: savedProviderConfigSchema.parse({
          server_id: state.server_id,
          provider: "deepseek",
          llm_id: 19,
          thinking_level: "high",
          api_key: null,
          diffusion_model_id: null,
          embedding_model_id: null,
          nai_diffusion_model_id: null,
          nai_preset_name: null,
        }),
      }),
    ];
    try {
      await estimateCost(
        { user: { id: "fixture-bot" }, guilds: { cache: new Map() } } as unknown as Client,
        fake.interaction as unknown as ChatInputCommandInteraction,
        createUserRow(),
        "en-US",
      );
      expect(probe).toHaveBeenCalledTimes(1);
      if (status === 401) {
        const failure = report.mock.calls[0]?.[0];
        expect(failure).toMatchObject({ expected: true, dimensions: { code: "401", provider: "deepseek" } });
        expect(String(failure?.error)).toContain("private-provider-detail");
        expect(String(failure?.error)).not.toContain("fixture-key");
        expect(JSON.stringify(fake.calls)).not.toContain("private-provider-detail");
        return;
      }
      expect(JSON.stringify(fake.calls)).toContain(
        JSON.stringify(
          localizedCopy("en-US", "commands.tool.estimate.cost.current_input_value", {
            inputTokens: "731",
            inputCost: "$0.00073",
          }),
        ),
      );
    } finally {
      probe.mockRestore();
      for (const spy of spies.reverse()) spy.mockRestore();
    }
  });
});

describe("OpenRouter live token estimate attribution", () => {
  it.each([200, 404])("probes the resolved personal model and handles generation lookup HTTP %i", async (status) => {
    const state = createPersona({ config: { api_key: null, custom_endpoint_url: "https://stale.invalid" } });
    const selected = createLlmRow({
      llm_id: 19,
      llm_provider: "openrouter",
      llm_codename: "fixture/selected-estimate",
      input_price_per_million: 1,
      output_price_per_million: 2,
    });
    const row = userSavedProviderConfigSchema.parse({
      user_id: 1,
      provider: "test-option",
      api_key: null,
      llm_id: 19,
      llm_temperature: 0.42,
      llm_max_output_tokens: 123,
      diffusion_model_id: null,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
    });
    const fake = makeFakeInteraction({
      guild: { id: "fixture-guild", name: "Fixture guild" },
      guildId: "fixture-guild",
      channelId: "fixture-channel",
      channel: {
        id: "fixture-channel",
        name: "Fixture",
        topic: null,
        isTextBased: () => true,
        isThread: () => false,
        client: { user: { id: "fixture-bot" } },
        messages: { fetch: async () => new Map() },
      },
    });
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const config = spyOn(OpenrouterProvider.prototype, "createConfig").mockImplementation(
      async (resolved, apiKey) =>
        ({
          apiKey,
          model: resolved.llm.llm_codename,
          temperature: resolved.config.llm_temperature,
          tools: [],
          seesImages: false,
          seesVideos: false,
        }) as OpenrouterProviderConfig,
    );
    const spies = [
      config,
      spyOn(stateCache, "getCachedTomoriState").mockResolvedValue(state),
      spyOn(stateCache, "getCachedAllPersonas").mockResolvedValue([state]),
      spyOn(channelLlm, "getCachedChannelLlm").mockResolvedValue(null),
      spyOn(assembly, "assemblePromptInspection").mockImplementation(async (request) => {
        const personal = createPersona({
          llm: selected,
          config: { llm_temperature: 0.42, llm_max_output_tokens: 123, custom_endpoint_url: null },
        });
        return inspection(request.costCredentialSource === "personal" ? personal : state);
      }),
      spyOn(openrouterCache, "getOpenRouterPricing").mockReturnValue({
        promptPricePerMillion: 1,
        completionPricePerMillion: 2,
      }),
      spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
        provider: "openrouter",
        source: "personal",
        modelId: 19,
        apiKey: "fixture-selected-key",
        keyVersion: 1,
        savedConfig: row,
      }),
      spyOn(OpenrouterStreamAdapter.prototype, "buildProbeMessages").mockResolvedValue([]),
      spyOn(providerErrors, "reportProviderFailure").mockResolvedValue(undefined),
      stubGlobalFetch((input, init) => {
        const url = String(input);
        calls.push({ url, init: init ?? {} });
        if (url.includes("/generation")) {
          if (status === 404) return new Response(null, { status });
          return Response.json({ data: { native_prompt_tokens: 90 } });
        }
        return Response.json({
          id: "fixture-generation",
          usage: status === 200 ? { prompt_tokens: 100, cost: 0.001 } : undefined,
        });
      }),
    ];
    try {
      await estimateCost(
        { user: { id: "fixture-bot" }, guilds: { cache: new Map() } } as unknown as Client,
        fake.interaction as unknown as ChatInputCommandInteraction,
        createUserRow(),
        "en-US",
      );
      expect(config.mock.calls[0]?.[0]).toMatchObject({
        llm: selected,
        config: { llm_temperature: 0.42, llm_max_output_tokens: 123, custom_endpoint_url: null },
      });
      const probe = calls.find((call) => call.url.includes("/chat/completions"));
      expect(JSON.parse(String(probe?.init.body))).toMatchObject({ model: selected.llm_codename });
      expect(new Headers(probe?.init.headers).get("Authorization")).toBe("Bearer fixture-selected-key");
      expect(state.config.custom_endpoint_url).toBe("https://stale.invalid");
      if (status === 404) {
        const reply = fake.calls.find(({ method }) => method === "editReply");
        expect(reply?.args[0]).toHaveProperty(
          "embeds.0.data",
          expect.objectContaining({
            color: resolveColor(ColorCode.ERROR),
            description: localizedCopy("en-US", "commands.tool.estimate.cost.live_estimate_failed_description", {
              model: selected.llm_codename,
            }),
          }),
        );
      }
    } finally {
      for (const spy of spies.reverse()) spy.mockRestore();
    }
  });
  it("attributes both probe requests and honors the attribution opt-out", async () => {
    configSpy = spyOn(OpenrouterProvider.prototype, "createConfig").mockResolvedValue({
      apiKey: "synthetic-key",
      model: "synthetic/model",
      temperature: 0.7,
      tools: [],
      seesImages: true,
      seesVideos: false,
    } as OpenrouterProviderConfig);
    messagesSpy = spyOn(OpenrouterStreamAdapter.prototype, "buildProbeMessages").mockResolvedValue([]);
    const calls: Array<{ url: string; init: RequestInit }> = [];
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          const url = String(input);
          calls.push({ url, init: init ?? {} });
          return url.includes("/generation/")
            ? Response.json({ data: { native_prompt_tokens: 9 } })
            : Response.json({ id: "gen_synthetic", usage: { prompt_tokens: 10 } });
        },
        { preconnect: () => undefined },
      ),
    );
    const tomoriState = createPersona({
      llm: createLlmRow({ llm_provider: "openrouter", input_price_per_million: 1, output_price_per_million: 2 }),
    });

    delete process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED;
    const measured = await measureOpenRouterInputTokens(tomoriState, "synthetic-key", [], []);
    expect(measured.inputTokens).toBe(9);
    expect(calls).toHaveLength(2);
    for (const { init } of calls) {
      const headers = new Headers(init.headers);
      expect(headers.get("HTTP-Referer")).toBe("https://tomoribot.app");
      expect(headers.get("X-OpenRouter-Title")).toBe("TomoriBot");
    }

    calls.length = 0;
    process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED = "false";
    await measureOpenRouterInputTokens(tomoriState, "synthetic-key", [], []);
    expect(calls).toHaveLength(2);
    for (const { init } of calls) {
      const headers = new Headers(init.headers);
      expect(headers.has("HTTP-Referer")).toBe(false);
      expect(headers.has("X-OpenRouter-Title")).toBe(false);
    }
  });
});
