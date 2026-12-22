import { REST } from "discord.js";
import { beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import type { Client, ModalBuilder, TextChannel } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import type { ProviderError, StreamContext, StreamProvider } from "@/types/stream/interfaces";
import * as userCache from "@/utils/cache/userCache";
import { StreamErrorUi } from "@/utils/discord/stream/errorUi";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";
import { log } from "@/utils/misc/logger";
import { reportStreamProviderFailure } from "@/utils/provider/providerErrorMetrics";

type SendMock = ReturnType<typeof mock>;

it("keeps request diagnostics on both error and retained warning records", async () => {
  await initializeLocalizer();
  const errors = spyOn(log, "error").mockImplementation(async () => {});
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  try {
    for (const retryable of [false, true]) {
      errors.mockClear();
      warnings.mockClear();
      const context = makeContext(
        mock(async () => ({})),
        "server",
      );
      context.requestDiagnostics = {
        model: "gemini-3.5-flash-lite",
        contextItemCount: 2,
        contentsCount: 2,
        tailRoles: ["user", "model"],
        lastTurn: {
          textParts: 1,
          inlineDataParts: 0,
          fileDataParts: 0,
          functionCallParts: 0,
          functionResponseParts: 0,
        },
        functionHistoryCount: 0,
        currentTurnModelPartCount: 0,
        prefillPresent: false,
        manuallyTriggered: false,
        toolCount: 0,
        chunksReceived: 0,
        elapsedMs: 10,
      };
      await reportStreamProviderFailure({
        providerError: { type: "api_error", message: "Rejected", code: retryable ? "503" : "400", retryable },
        providerName: "google",
        context,
        requestApiKey: "PRIVATE_KEY",
        denied: false,
        surfaced: true,
      });
      const call = (retryable ? warnings.mock.calls : errors.mock.calls).find(
        (entry) => entry[2]?.errorType === "ProviderStreamError",
      );
      expect(call?.[2]?.metadata).toMatchObject({
        model: "gemini-3.5-flash-lite",
        requestDiagnostics: context.requestDiagnostics,
      });
      if (retryable)
        expect(warnings.mock.calls.find((entry) => entry[2]?.errorType === "ProviderStreamError")?.[3]?.retain).toBe(
          true,
        );
    }
  } finally {
    errors.mockRestore();
    warnings.mockRestore();
  }
});

function makeContext(
  send: SendMock,
  textCredentialSource: StreamContext["textCredentialSource"],
  fallbackChain: unknown[] = [],
  inGuild = true,
): StreamContext {
  return {
    channel: {
      id: "channel_1",
      client: { rest: new REST() },
      send,
      ...(inGuild ? { guild: { id: "guild_1" } } : {}),
    } as unknown as TextChannel,
    client: {} as Client,
    tomoriState: {
      server_id: 1,
      llm: { llm_provider: "openrouter" },
      persona_nickname: "Tomori",
      trigger_words: [],
      config: {},
      fallback_chain: fallbackChain,
      fallback_llms: [],
    } as unknown as TomoriState,
    contextItems: [],
    currentTurnModelParts: [],
    provider: "openrouter",
    locale: "en-US",
    textCredentialSource,
  };
}

function makeProvider(name = "openrouter"): StreamProvider {
  return {
    async *startStream() {},
    processChunk() {
      return { type: "text", content: "" };
    },
    handleProviderError(error: unknown) {
      return {
        type: "api_error",
        message: error instanceof Error ? error.message : String(error),
        retryable: false,
      };
    },
    createErrorDescription() {
      return "The provider rejected this request.";
    },
    getProviderInfo() {
      return { name, version: "test", supportsStreaming: true, supportsFunctionCalling: true };
    },
  } as unknown as StreamProvider;
}

async function renderTips(
  error: ProviderError,
  textCredentialSource: StreamContext["textCredentialSource"],
  options: { providerName?: string; fallbackChain?: unknown[] } = {},
): Promise<string> {
  let modal: ReturnType<ModalBuilder["toJSON"]> | undefined;
  const pendingClicks: Promise<void>[] = [];
  const tipClick = {
    customId: "error_tip_details",
    locale: "en-US",
    user: { id: "viewer-1", bot: false },
    showModal: async (builtModal: ModalBuilder) => {
      modal = builtModal.toJSON();
    },
  };
  const makeCollector = (filter: (interaction: typeof tipClick) => boolean) => {
    const collector = {
      on(event: string, listener: (interaction: unknown) => Promise<void>) {
        if (event === "collect" && filter(tipClick)) pendingClicks.push(listener(tipClick));
        return collector;
      },
    };
    return collector;
  };
  const send = mock(async (_payload: unknown) => ({
    id: "sent",
    channelId: "channel_1",
    webhookId: null,
    author: { username: "Bot" },
    createMessageComponentCollector: (options: { filter: (interaction: typeof tipClick) => boolean }) =>
      makeCollector(options.filter),
  }));
  const userRow = spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
  try {
    await new StreamErrorUi().handleProviderError(
      error,
      makeProvider(options.providerName),
      makeContext(send, textCredentialSource, options.fallbackChain ?? []),
      "fixture-key",
    );
    await Promise.all(pendingClicks);
  } finally {
    userRow.mockRestore();
  }
  const payload = send.mock.calls[0]?.[0] as {
    embeds?: unknown[];
    components?: Array<{ toJSON(): { components: Array<{ label?: string }> } }>;
  };
  expect(payload.embeds).toHaveLength(1);
  expect(payload.components?.[0]?.toJSON().components[0]?.label).toBe(localizedCopy("en-US", "genai.tips.button"));
  return (
    modal?.components
      ?.map((component) => ("content" in component ? component.content : ""))
      .filter(Boolean)
      .join("") ?? ""
  );
}

const MODEL_ERROR: ProviderError = {
  type: "model_error",
  message: "HTTP 400: Unsupported model `nope`.",
  code: "400_model",
  retryable: false,
};

const RATE_LIMIT_ERROR: ProviderError = {
  type: "rate_limit",
  message: "HTTP 429: rate limit exceeded",
  code: "429",
  retryable: true,
};

const API_ERROR: ProviderError = {
  type: "api_error",
  message: "HTTP 401: invalid credentials",
  code: "401",
  retryable: false,
};

describe("provider error tips resolve against the credential source", () => {
  beforeAll(async () => {
    await initializeLocalizer();
  });

  it.each(["server", "personal"] as const)("orders filter recovery actions for %s credentials", async (scope) => {
    const tips = await renderTips(
      { type: "content_blocked", code: "content_filter", message: "Blocked", retryable: false },
      scope,
    );
    const actions = [
      "genai.tips.revise_filtered_message",
      "genai.tips.review_messages",
      "genai.tips.review_memories",
      "genai.tips.nsfw_jailbreaks",
      scope === "personal" ? "genai.tips.switch_model_provider_personal" : "genai.tips.switch_filtered_model",
      "genai.tips.support_server",
    ];
    expect(tips).toBe(actions.map((key) => `- ${localizedCopy("en-US", key)}`).join("\n"));
  });

  it("keeps recommending server commands when the server's credentials failed", async () => {
    const tips = await renderTips(MODEL_ERROR, "server");

    expect(tips).toContain("/config");
    expect(tips).not.toContain("/personal");
  });

  it("recommends personal commands when the user's own credentials failed", async () => {
    const tips = await renderTips(MODEL_ERROR, "personal");

    expect(tips).toContain("/personal config");
    // "/personal config" does not contain "/config", so this still discriminates the two scopes.
    expect(tips).not.toContain("/config");
  });

  it("offers the personal provider panel recovery path on personal failures", async () => {
    const tips = await renderTips(API_ERROR, "personal");

    expect(tips).toContain("/personal providers");
  });

  it("never shows personal recovery guidance for a server-scoped failure", async () => {
    const tips = await renderTips(API_ERROR, "server");

    expect(tips).not.toContain("toggle-models");
    expect(tips).toContain(localizedCopy("en-US", "genai.tips.verify_api_key"));
  });

  it("suppresses the manager-only key-rotation tip on personal failures", async () => {
    const serverTips = await renderTips(RATE_LIMIT_ERROR, "server");
    const personalTips = await renderTips(RATE_LIMIT_ERROR, "personal");

    expect(serverTips).toContain("/providers");
    expect(personalTips).not.toContain("api-key rotation");
  });

  it("still offers a personal fallback chain when only the server has one configured", async () => {
    // A personal text override reads the user's own chain, so a configured server chain must not
    // suppress the nudge for a personal failure.
    const serverTips = await renderTips(RATE_LIMIT_ERROR, "server", { fallbackChain: [{ type: "llm", id: 1 }] });
    const personalTips = await renderTips(RATE_LIMIT_ERROR, "personal", { fallbackChain: [{ type: "llm", id: 1 }] });

    expect(serverTips).not.toContain("fallback");
    expect(personalTips).toContain("/personal config");
  });

  it("falls back to server-scoped tips when no credential source was recorded", async () => {
    const tips = await renderTips(MODEL_ERROR, undefined);

    expect(tips).toContain("/config");
    expect(tips).not.toContain("/personal");
  });

  it("recommends switching model or provider on rate limits in the matching scope", async () => {
    const serverTips = await renderTips(RATE_LIMIT_ERROR, "server");
    const personalTips = await renderTips(RATE_LIMIT_ERROR, "personal");

    expect(serverTips).toContain(localizedCopy("en-US", "genai.tips.switch_model_provider"));
    expect(personalTips).toContain(localizedCopy("en-US", "genai.tips.switch_model_provider_personal"));
  });
});

describe("error embeds name where the failure came from", () => {
  beforeAll(async () => {
    await initializeLocalizer();
  });

  async function renderFooter(
    send: (ui: StreamErrorUi, context: StreamContext) => Promise<void>,
    textCredentialSource: StreamContext["textCredentialSource"],
    inGuild: boolean,
  ): Promise<string | undefined> {
    const channelSend = mock(async (_payload: unknown) => ({
      id: "sent",
      channelId: "channel_1",
      webhookId: null,
      author: { username: "Bot" },
      createMessageComponentCollector: () => ({ on() {} }),
    }));
    await send(new StreamErrorUi(), makeContext(channelSend, textCredentialSource, [], inGuild));
    const payload = channelSend.mock.calls[0]?.[0] as { embeds: Array<{ toJSON(): { footer?: { text: string } } }> };
    return payload.embeds[0]?.toJSON().footer?.text;
  }

  const providerFailure = (ui: StreamErrorUi, context: StreamContext) =>
    ui.handleProviderError(API_ERROR, makeProvider(), context, "fixture-key");

  it("mirrors a delivered channel error without copying the provider body or reporting another incident", async () => {
    const warnings = spyOn(log, "warn").mockImplementation(() => {});
    const errors = spyOn(log, "error").mockResolvedValue(undefined);
    try {
      await renderFooter(providerFailure, "server", true);
      const notices = warnings.mock.calls.filter((call) => call[2]?.errorType === "DiscordErrorNotice");
      expect(notices).toHaveLength(1);
      expect(notices[0]?.[2]?.metadata?.channelDiscId).toBe("channel_1");
      expect(JSON.stringify(notices)).not.toContain(API_ERROR.message);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      warnings.mockRestore();
      errors.mockRestore();
    }
  });

  it("attributes provider failures to the provider and the credential that failed", async () => {
    const vars = { provider: "OpenRouter" };
    const cases = [
      { source: "server", inGuild: true, key: "genai.stream.error_footer_server_provider" },
      { source: undefined, inGuild: false, key: "genai.stream.error_footer_dm_provider" },
      { source: "personal", inGuild: true, key: "genai.stream.error_footer_personal_provider" },
      { source: "personal", inGuild: false, key: "genai.stream.error_footer_personal_provider" },
    ] as const;

    for (const { source, inGuild, key } of cases) {
      expect(await renderFooter(providerFailure, source, inGuild)).toBe(localizedCopy("en-US", key, vars));
    }
  });

  it.each([
    "server",
    "personal",
  ] as const)("omits the provider footer for a host refusal on a %s route", async (source) => {
    const error: ProviderError = {
      type: "api_error",
      code: "PRIVATE_NETWORK_BLOCKED",
      message: "Blocked by the host",
      retryable: false,
    };
    expect(
      await renderFooter(
        (ui, context) => ui.handleProviderError(error, makeProvider("custom"), context, "fixture-key"),
        source,
        true,
      ),
    ).toBeUndefined();
  });

  it("attributes unhandled stream failures to TomoriBot", async () => {
    const footer = await renderFooter(
      (ui, context) => ui.handleStreamError(new Error("boom"), context),
      "server",
      true,
    );

    expect(footer).toBe(localizedCopy("en-US", "genai.stream.error_footer_tomoribot"));
  });
});
