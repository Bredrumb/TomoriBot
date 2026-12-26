import { afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { AnthropicToolAdapter } from "@/providers/anthropic/anthropicToolAdapter";
import { GoogleToolAdapter } from "@/providers/google/googleToolAdapter";
import { OpenAICompatibleToolAdapter } from "@/providers/openaiCompatible/openaiCompatibleToolAdapter";
import { OpenRouterLimitError } from "@/providers/openrouter/openrouterLimit";
import { OpenrouterToolAdapter } from "@/providers/openrouter/openrouterToolAdapter";
import * as braveService from "@/tools/restAPIs/brave/braveSearchService";
import * as searxngService from "@/tools/restAPIs/searxng/searxngService";
import { BraveEngine } from "@/tools/webSearch/braveEngine";
import { resolveWebSearchToolCapabilities } from "@/tools/webSearch/capabilities";
import { getSearchNoticeKey } from "@/tools/webSearch/categoryMetadata";
import { executeWebSearchWithFallback } from "@/tools/webSearch/dispatcher";
import { OpenRouterEngine } from "@/tools/webSearch/openrouterEngine";
import { SearxngEngine } from "@/tools/webSearch/searxngEngine";
import { SEARCH_CATEGORIES, type SearchCategory, type WebSearchEngineFailure } from "@/tools/webSearch/types";
import { WebSearchTool } from "@/tools/webSearch/webSearchTool";
import type { ToolContext } from "@/types/tool/interfaces";
import * as retention from "@/utils/db/repositories/ApiKeyRetentionRepository";
import * as embedHelper from "@/utils/discord/embedHelper";
import * as toolProgressNotice from "@/utils/discord/toolProgressNotice";
import { log } from "@/utils/misc/logger";
import { ProviderRequestDeniedError, registerProviderRequestDenialTranslator } from "@/utils/provider/providerUsage";
import * as crypto from "@/utils/security/crypto";
import { initializeLocalizer } from "@/utils/text/localizer";
import { useEnvSandbox } from "../../helpers/env";
import { createLlmRow, createPersona } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";
import { stubLogMembers } from "../../helpers/mockSurface";

stubLogMembers({ warn: () => {}, info: () => {}, success: () => {} });
useEnvSandbox(["BRAVE_API_KEY", "SEARXNG_BASE_URL"]);

const NEEDS_SETUP = "general.errors.web_search_needs_setup";
const FAILED = "general.errors.web_search_failed";
const BRAVE_KEY = "general.errors.brave_api.missing_key";

const restore: Array<{ mockRestore(): void }> = [];

beforeAll(async () => {
  await initializeLocalizer();
});

beforeEach(() => {
  delete process.env.BRAVE_API_KEY;
  delete process.env.SEARXNG_BASE_URL;
  restore.push(spyOn(retention, "loadCredentialActivityReferences").mockResolvedValue([]));
});

afterEach(() => {
  for (const spy of restore.splice(0).reverse()) spy.mockRestore();
});

function makeContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    channel: { id: "fixture-channel" } as ToolContext["channel"],
    client: {} as ToolContext["client"],
    tomoriState: createPersona(),
    locale: "en-US",
    provider: "google",
    suppressProgressNotices: true,
    ...overrides,
  };
}

function openRouterContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return makeContext({
    provider: "openrouter",
    tomoriState: createPersona({
      llm: createLlmRow({ llm_provider: "openrouter", llm_codename: "openai/gpt-4.1-nano" }),
      config: { api_key: Buffer.from("encrypted-fixture"), key_version: 2 },
    }),
    ...overrides,
  });
}

const citation = (url: string) => ({
  type: "url_citation",
  url_citation: { url, title: "Fixture title", content: "Fixture excerpt" },
});
const searchResponse = (annotations: unknown[]) =>
  Response.json({ choices: [{ message: { content: "", annotations }, finish_reason: "length" }] });

function stubFetch(respond: (url: URL) => Response | Promise<Response>) {
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async (input: Parameters<typeof fetch>[0]) => await respond(new URL(String(input))), {
      preconnect: () => undefined,
    }),
  );
  restore.push(request, spyOn(crypto, "decryptApiKey").mockResolvedValue("fixture-api-key"));
  return request;
}

function configureBackends(brave: boolean, searxng: boolean) {
  if (searxng) process.env.SEARXNG_BASE_URL = "http://searxng.example:8080/";
  else delete process.env.SEARXNG_BASE_URL;
  restore.push(
    spyOn(crypto, "getOptApiKeyCredentials").mockResolvedValue(
      brave ? { apiKey: "fixture-brave-key", usageContext: {} } : null,
    ),
    spyOn(searxngService, "isSearxngAvailable").mockResolvedValue(searxng),
  );
}

describe("web search dispatch failures", () => {
  let errorSpy: ReturnType<typeof spyOn<typeof log, "error">>;
  let failure: WebSearchEngineFailure;

  beforeEach(() => {
    failure = { failure: "request_failed", status: 503 };
    configureBackends(true, false);
    errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    restore.push(
      errorSpy,
      spyOn(BraveEngine.prototype, "search").mockImplementation(async () => ({
        success: false,
        error: `Brave search failed: ${failure.failure} (HTTP ${failure.status})`,
        data: failure,
      })),
    );
  });

  it("logs an outage when every attempted engine fails", async () => {
    const result = await executeWebSearchWithFallback("harbor tides", "text", makeContext());
    expect(result.success).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [message, , errorContext] = errorSpy.mock.calls[0];
    expect(message).toContain("HTTP 503");
    expect(errorContext?.metadata).toMatchObject({ category: "text", attempted: 1 });
  });

  it("keeps refused credentials, rate limits and empty results out of error logs", async () => {
    for (const refusal of [
      { failure: "missing_key", status: 401 },
      { failure: "request_failed", status: 402 },
      { failure: "request_failed", status: 429 },
      { failure: "empty_results" },
    ]) {
      failure = refusal;
      expect((await executeWebSearchWithFallback("harbor tides", "text", makeContext())).success).toBe(false);
    }
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("keeps a category no available engine serves out of error logs", async () => {
    const result = await executeWebSearchWithFallback("harbor tides", "papers", makeContext());
    expect(result.success).toBe(false);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe("failed search notices", () => {
  it.each(["submitted", "server", "host"] as const)("reports a rejected %s Brave key to its owner", async (owner) => {
    const key = "fixture-brave-key";
    configureBackends(owner === "server", false);
    if (owner === "host") process.env.BRAVE_API_KEY = key;
    stubFetch(() => Response.json({ error: { code: "SUBSCRIPTION_TOKEN_INVALID", detail: key } }, { status: 422 }));
    using errors = spyOn(log, "error").mockResolvedValue(undefined);
    using warnings = spyOn(log, "warn").mockImplementation(() => {});
    using metrics = spyOn(log, "metric").mockImplementation(() => {});
    const result = await braveService.braveWebSearch(
      { q: "test" },
      owner === "submitted" ? { apiKey: key } : { serverId: 1 },
    );
    expect(result).toMatchObject({ success: false, statusCode: 401 });
    if (owner === "host") {
      expect(errors).toHaveBeenCalledTimes(1);
    } else {
      expect(errors).not.toHaveBeenCalled();
      expect(metrics).toHaveBeenCalledWith("provider_failure", expect.objectContaining({ status: 422 }));
    }
    const reports = owner === "host" ? errors.mock.calls : warnings.mock.calls;
    const report = reports.find(([, , context]) => context?.errorType === "BraveSearchRequestFailed")?.[0];
    expect(report).toContain("SUBSCRIPTION_TOKEN_INVALID");
    expect(report).not.toContain(key);
    expect(JSON.stringify(result)).not.toContain(key);
  });

  const wrongBraveKey = () =>
    Response.json(
      { type: "ErrorResponse", error: { status: 422, code: "SUBSCRIPTION_TOKEN_INVALID" } },
      { status: 422 },
    );
  const status = (code: number) => () => new Response("fixture-upstream-body", { status: code });
  const emptyImages = () => Response.json({ type: "images", query: { original: "fixture" }, results: [], extra: {} });

  interface Setup {
    brave?: () => Response;
    searxng?: "down" | (() => Response);
    openrouter?: () => Response;
  }

  async function search(category: SearchCategory, setup: Setup, overrides: Partial<ToolContext> = {}) {
    configureBackends(setup.brave !== undefined, setup.searxng !== undefined);
    if (setup.searxng === "down") spyOn(searxngService, "isSearxngAvailable").mockResolvedValue(false);
    stubFetch((url) => {
      const respond = {
        "api.search.brave.com": setup.brave,
        "searxng.example": setup.searxng === "down" ? undefined : setup.searxng,
        "openrouter.ai": setup.openrouter,
      }[url.hostname];
      if (!respond) throw new Error(`Unexpected request to ${url.hostname}`);
      return respond();
    });
    const outages = spyOn(log, "error").mockResolvedValue(undefined);
    const embed = spyOn(embedHelper, "sendStandardEmbed").mockResolvedValue();
    restore.push(outages, embed, spyOn(toolProgressNotice, "sendToolNotice").mockResolvedValue());

    const context = (setup.openrouter ? openRouterContext : makeContext)({
      suppressProgressNotices: false,
      ...overrides,
    });
    const result = await new WebSearchTool().execute({ query: "fixture", category }, context);
    expect(result.success).toBe(false);
    return {
      message: result.message,
      notices: embed.mock.calls.map((call) => call[2].titleKey),
      outageLogged: outages.mock.calls.some(([, , logged]) => logged?.errorType === "WebSearchFailed"),
    };
  }

  const copy = (key: string) => localizedCopy("en-US", `${key}.description`);
  const unavailable = (category: SearchCategory) =>
    localizedCopy("en-US", "tools.search.category_unavailable_description", {
      category: localizedCopy("en-US", `tools.search.category_labels.${category}`),
    });

  it.each([
    ["nothing is set up", "text", {}, false],
    ["nothing is set up for an image search", "image", {}, false],
    ["OpenRouter has no credits left", "text", { openrouter: status(402) }, false],
    ["OpenRouter refuses the key", "news", { openrouter: status(401) }, false],
  ] as const)("asks for setup once when %s", async (_label, category, setup, outageLogged) => {
    expect(await search(category, setup)).toEqual({
      message: copy(NEEDS_SETUP),
      notices: [`${NEEDS_SETUP}.title`],
      outageLogged,
    });
  });

  it.each([
    "text",
    "image",
    "video",
    "news",
  ] as const)("leaves a rejected Brave key to Brave's own notice on a %s search", async (category) => {
    expect(await search(category, { brave: wrongBraveKey })).toEqual({
      message: copy(NEEDS_SETUP),
      notices: [`${BRAVE_KEY}.title`],
      outageLogged: false,
    });
  });

  it("keeps to Brave's notice when the engines after it fail for another reason", async () => {
    expect(await search("text", { brave: wrongBraveKey, searxng: status(503) })).toMatchObject({
      message: copy(NEEDS_SETUP),
      notices: [`${BRAVE_KEY}.title`],
    });
  });

  it.each([
    false,
    true,
  ])("preserves OpenRouter's denial with notice suppression set to %s", async (suppressFailureNotices) => {
    configureBackends(false, false);
    const usageContext = { credentialScope: "server" } as const;
    const titleKey = "general.errors.api_key_error_title";
    const descriptionKey = "general.errors.api_key_error_description";
    const dispose = registerProviderRequestDenialTranslator((error, context) =>
      error instanceof OpenRouterLimitError && context === usageContext
        ? new ProviderRequestDeniedError(context, (locale) => ({
            titleKey,
            description: localizedCopy(locale, descriptionKey),
          }))
        : null,
    );
    const outages = spyOn(log, "error").mockResolvedValue(undefined);
    const embed = spyOn(embedHelper, "sendStandardEmbed").mockResolvedValue();
    restore.push(
      { mockRestore: dispose },
      outages,
      embed,
      spyOn(toolProgressNotice, "sendToolNotice").mockResolvedValue(),
    );
    stubFetch(() => Response.json({ error: { metadata: { limit_source: "openrouter_key_limit" } } }, { status: 403 }));

    const context = openRouterContext({ suppressProgressNotices: false, suppressFailureNotices, usageContext });
    const result = await new WebSearchTool().execute({ query: "fixture" }, context);
    const description = localizedCopy(context.locale, descriptionKey);

    expect(result).toEqual({
      success: false,
      error: description,
      failure: { code: "provider_request_denied", reason: description, suggestedActions: [] },
    });
    expect(embed.mock.calls.map((call) => call[2].titleKey)).toEqual(suppressFailureNotices ? [] : [titleKey]);
    expect(outages).not.toHaveBeenCalled();
  });

  it.each([
    ["Brave is rate limited", { brave: status(429) }, false],
    ["Brave has an outage", { brave: status(503) }, true],
    ["a request parameter is refused", { brave: status(422) }, true],
    ["SearXNG has an outage", { searxng: status(503) }, true],
    ["SearXNG fails its health check", { searxng: "down" }, false],
    ["only one of two engines refuses its credits", { searxng: "down", openrouter: status(402) }, false],
  ] as const)("reports a failed text search once when %s", async (_label, setup, outageLogged) => {
    expect(await search("text", setup)).toEqual({
      message: copy(FAILED),
      notices: [`${FAILED}.title`],
      outageLogged,
    });
  });

  it("says nothing was found, without a notice or an error log, when an image search comes back empty", async () => {
    const setup = { brave: emptyImages, searxng: () => Response.json({ query: "fixture", results: [] }) };
    const outcome = await search("image", setup);
    expect(outcome).toMatchObject({ notices: [], outageLogged: false });
    expect(outcome.message).toContain("fixture");
    expect([copy(NEEDS_SETUP), copy(FAILED), unavailable("image")]).not.toContain(outcome.message as string);
    expect(log.error).not.toHaveBeenCalled();
  });

  it.each([
    ["image", "an engine has an outage", { brave: status(503) }, true],
    ["image", "SearXNG fails its health check", { searxng: "down" }, false],
    ["image", "the engine that is set up does not cover it", { openrouter: status(503) }, false],
    ["music", "the engine that is set up does not cover it", { brave: status(503) }, false],
  ] as const)("posts nothing for a failed %s search when %s", async (category, _label, setup, outageLogged) => {
    expect(await search(category, setup)).toEqual({ message: unavailable(category), notices: [], outageLogged });
  });

  it("still tells the persona what happened where notices are suppressed", async () => {
    const quiet = { suppressProgressNotices: true };
    expect(await search("text", {}, quiet)).toMatchObject({ message: copy(NEEDS_SETUP), notices: [] });
    expect(await search("text", { brave: wrongBraveKey }, quiet)).toMatchObject({
      message: copy(NEEDS_SETUP),
      notices: [],
    });
    expect(await search("text", { brave: status(503) }, quiet)).toMatchObject({ message: copy(FAILED), notices: [] });
  });
});

describe("web_search engine chain", () => {
  it("stays available with nothing set up and names no engine", async () => {
    configureBackends(false, false);
    const context = makeContext();
    const assembled = await new WebSearchTool().assembleForContext({
      provider: context.provider,
      state: { ...context.tomoriState, server_id: "1", activePersonaHasElevenlabsVoice: false },
    });
    expect(assembled?.parameters.properties.category.enum).toEqual(["text"]);
    expect(assembled?.description).not.toMatch(/using|undefined/);
  });

  it("prefers a configured Brave key, then SearXNG, before OpenRouter", async () => {
    const brave = spyOn(BraveEngine.prototype, "search").mockResolvedValue({ success: true, message: "brave" });
    const searxng = spyOn(SearxngEngine.prototype, "search").mockResolvedValue({ success: true, message: "searxng" });
    const openrouter = spyOn(OpenRouterEngine.prototype, "search").mockResolvedValue({ success: true });
    restore.push(brave, searxng, openrouter);

    configureBackends(true, true);
    expect((await new WebSearchTool().execute({ query: "fixture" }, openRouterContext())).message).toBe("brave");
    configureBackends(false, true);
    expect((await new WebSearchTool().execute({ query: "fixture" }, openRouterContext())).message).toBe("searxng");
    expect(openrouter).not.toHaveBeenCalled();
  });

  it("tries Brave, SearXNG and OpenRouter in order until one succeeds", async () => {
    configureBackends(true, true);
    const attempts: string[] = [];
    const attempt = (name: string, success: boolean) => async () => {
      attempts.push(name);
      return { success, message: name };
    };
    const brave = spyOn(BraveEngine.prototype, "search").mockImplementation(attempt("brave", false));
    const searxng = spyOn(SearxngEngine.prototype, "search").mockImplementation(attempt("searxng", true));
    const openrouter = spyOn(OpenRouterEngine.prototype, "search").mockImplementation(attempt("openrouter", true));
    restore.push(brave, searxng, openrouter);

    expect((await new WebSearchTool().execute({ query: "fixture" }, openRouterContext())).message).toBe("searxng");
    expect(attempts).toEqual(["brave", "searxng"]);
    attempts.length = 0;
    searxng.mockImplementation(attempt("searxng", false));
    expect((await new WebSearchTool().execute({ query: "fixture" }, openRouterContext())).message).toBe("openrouter");
    expect(attempts).toEqual(["brave", "searxng", "openrouter"]);
  });

  it("posts one progress notice and one failure notice while the real engines fail over", async () => {
    configureBackends(true, true);
    const brave = spyOn(braveService, "braveWebSearch").mockResolvedValue({ success: false, error: "fixture" });
    const searxng = spyOn(searxngService, "searxngSearch").mockResolvedValue({ success: false, error: "fixture" });
    const embed = spyOn(embedHelper, "sendStandardEmbed").mockResolvedValue();
    restore.push(brave, searxng, embed, spyOn(log, "error").mockResolvedValue(undefined));
    const request = stubFetch(() => new Response("credits", { status: 402 }));
    const context = openRouterContext({ suppressProgressNotices: false });
    context.tomoriState.config.tool_notice_verbosity = "verbose";

    expect((await new WebSearchTool().execute({ query: "fixture" }, context)).success).toBe(false);
    expect(brave).toHaveBeenCalledTimes(1);
    expect(searxng).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(embed.mock.calls.map((call) => call[2].titleKey)).toEqual([
      "tools.search.category_search_title",
      `${FAILED}.title`,
    ]);
  });

  it.each([
    "entry",
    "availability",
    "request",
  ] as const)("stops fallback without a failure notice when the turn is cancelled during %s", async (phase) => {
    configureBackends(false, true);
    const controller = new AbortController();
    const available = spyOn(SearxngEngine.prototype, "available").mockImplementation(async () => {
      if (phase === "availability") controller.abort();
      return true;
    });
    const request = spyOn(searxngService, "searxngSearch").mockImplementation(async () => {
      controller.abort();
      return { success: false, error: "Request aborted", statusCode: 408 };
    });
    const openrouter = spyOn(OpenRouterEngine.prototype, "search").mockResolvedValue({ success: true });
    const embed = spyOn(embedHelper, "sendStandardEmbed").mockResolvedValue();
    restore.push(available, request, openrouter, embed);
    const context = openRouterContext({ suppressProgressNotices: false, abortSignal: controller.signal });
    context.tomoriState.config.tool_notice_verbosity = "verbose";
    if (phase === "entry") controller.abort();

    expect((await new WebSearchTool().execute({ query: "fixture" }, context)).success).toBe(false);
    expect(openrouter).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(phase === "request" ? 1 : 0);
    expect(embed.mock.calls.map((call) => call[2].titleKey)).toEqual(
      phase === "request" ? ["tools.search.category_search_title"] : [],
    );
    if (phase === "entry") expect(available).not.toHaveBeenCalled();
  });

  it("fulfills advertised text-like categories through OpenRouter after configured engines fail", async () => {
    configureBackends(true, true);
    const attempts: string[] = [];
    const brave = spyOn(BraveEngine.prototype, "search").mockImplementation(async () => {
      attempts.push("brave");
      return { success: false };
    });
    const searxng = spyOn(SearxngEngine.prototype, "search").mockImplementation(async () => {
      attempts.push("searxng");
      return { success: false };
    });
    const request = stubFetch(() => {
      attempts.push("openrouter");
      return searchResponse([citation("https://example.com/fallback")]);
    });
    const notice = spyOn(toolProgressNotice, "sendToolNotice").mockResolvedValue();
    restore.push(brave, searxng, notice);
    const query = "distributed storage";
    const prompts: string[] = [];

    for (const category of ["news", "papers", "code"] as const) {
      attempts.length = 0;
      const capabilities = await resolveWebSearchToolCapabilities(1, "openrouter");
      expect(capabilities.categories).toContain(category);
      const result = await new WebSearchTool().execute({ query, category }, openRouterContext());
      expect(result.success).toBe(true);
      expect(result.message).toContain("https://example.com/fallback");
      expect(attempts).toEqual(category === "news" ? ["brave", "searxng", "openrouter"] : ["searxng", "openrouter"]);
      const call = notice.mock.calls.at(-1);
      expect(call?.[1]).toBe(getSearchNoticeKey(category));
      expect(call?.[2].titleVars).toEqual({
        category: localizedCopy("en-US", `tools.search.category_labels.${category}`),
        query,
      });
      const prompt: string = JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body)).messages[0].content;
      expect(prompt).toContain(query);
      prompts.push(prompt);
    }
    expect(new Set(prompts).size).toBe(prompts.length);
  });

  it("advertises OpenRouter text search while preserving configured backend categories and priority", async () => {
    configureBackends(false, false);
    const context = openRouterContext();
    const assembled = await new WebSearchTool().assembleForContext({
      provider: context.provider,
      state: { ...context.tomoriState, server_id: "1", activePersonaHasElevenlabsVoice: false },
    });
    expect(assembled?.description).toContain("OpenRouter Search");
    expect(assembled?.parameters.properties.category.enum).toEqual(["text"]);
    configureBackends(true, false);
    const brave = await resolveWebSearchToolCapabilities(1, "openrouter");
    expect(brave.engineLabel).toBe("Brave Search");
    expect(brave.categories).toContain("image");
    configureBackends(false, true);
    expect((await resolveWebSearchToolCapabilities(1, "openrouter")).categories).toEqual([...SEARCH_CATEGORIES]);
  });

  it("skips text fallbacks and returns the localized failure when media engines fail", async () => {
    configureBackends(true, true);
    const brave = spyOn(BraveEngine.prototype, "search").mockResolvedValue({ success: false });
    const searxng = spyOn(SearxngEngine.prototype, "search").mockResolvedValue({ success: false });
    const openrouter = spyOn(OpenRouterEngine.prototype, "search").mockResolvedValue({ success: true });
    restore.push(brave, searxng, openrouter, spyOn(log, "error").mockResolvedValue(undefined));

    for (const category of ["image", "video", "files", "music"] as const) {
      const result = await new WebSearchTool().execute({ query: "fixture", category }, openRouterContext());

      expect(result.success).toBe(false);
      const description = localizedCopy("en-US", "tools.search.category_unavailable_description", {
        category: localizedCopy("en-US", `tools.search.category_labels.${category}`),
      });
      expect(result.message).toBe(description);
      expect(new OpenrouterToolAdapter().convertResult(result).content).toContain(description);
    }
    expect(brave).toHaveBeenCalled();
    expect(searxng).toHaveBeenCalled();
    expect(openrouter).not.toHaveBeenCalled();
  });

  it("refuses a direct call when the server has web search turned off", async () => {
    configureBackends(true, false);
    const brave = spyOn(BraveEngine.prototype, "search").mockResolvedValue({ success: true });
    restore.push(brave);
    const context = makeContext({ tomoriState: createPersona({ config: { web_search_enabled: false } }) });

    const result = await new WebSearchTool().execute({ query: "fixture" }, context);

    expect(result.success).toBe(false);
    expect(brave).not.toHaveBeenCalled();
  });

  it("formats up to 20 Brave search results when count is specified and preserves full tool result data across adapters", () => {
    const response = {
      type: "search" as const,
      query: { original: "observatory" },
      web: {
        type: "search" as const,
        results: Array.from({ length: 15 }, (_, index) => ({
          type: "search_result" as const,
          title: `Result ${index + 1}`,
          url: `https://example.invalid/${index + 1}`,
          description: `Snippet ${index + 1}`,
        })),
      },
    };
    const defaultFormatted = braveService.formatBraveSearchResults(response, "web");
    expect(defaultFormatted).toContain("**10. Result 10**");
    expect(defaultFormatted).not.toContain("**11. Result 11**");

    const expandedFormatted = braveService.formatBraveSearchResults(response, "web", 15);
    expect(expandedFormatted).toContain("**15. Result 15**");

    const toolResult = {
      success: true,
      message: "Web search completed successfully",
      data: {
        source: "http",
        functionName: "brave_web_search",
        serverName: "http-brave-search",
        rawResult: { content: expandedFormatted },
        urlsFound: 15,
        agentInstructions: `Follow-up tail instruction after 200 chars: ${"calibrate ".repeat(25)}final-directive`,
      },
    };
    expect(String(new GoogleToolAdapter().convertResult(toolResult).text)).toContain("final-directive");
    expect(new OpenrouterToolAdapter().convertResult(toolResult).content).toContain("final-directive");
    expect(new OpenAICompatibleToolAdapter("custom").convertResult(toolResult).content).toContain("final-directive");
    expect(AnthropicToolAdapter.getInstance().convertResult(toolResult).content).toContain("final-directive");
  });
});
