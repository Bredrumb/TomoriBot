import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { OpenRouterEngine } from "@/tools/webSearch/openrouterEngine";
import type { ToolContext } from "@/types/tool/interfaces";
import * as retention from "@/utils/db/repositories/ApiKeyRetentionRepository";
import * as embedHelper from "@/utils/discord/embedHelper";
import * as toolProgressNotice from "@/utils/discord/toolProgressNotice";
import { buildOpenRouterAttributionHeaders } from "@/utils/provider/openrouterAttribution";
import { registerProviderOption, type ProviderOptionDefinition } from "@/utils/provider/providerOptionRegistry";
import {
  currentProviderUsageContext,
  registerProviderUsageReporter,
  type ProviderUsageContext,
} from "@/utils/provider/providerUsage";
import * as crypto from "@/utils/security/crypto";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createLlmRow, createPersona } from "../../helpers/fixtures";
import { stubLogMembers } from "../../helpers/mockSurface";

stubLogMembers({ warn: () => {}, info: () => {}, success: () => {} });

const urlsFound = (result: { data?: unknown }) => (result.data as { urlsFound?: number } | undefined)?.urlsFound;

function openRouterContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    channel: { id: "fixture-channel" } as ToolContext["channel"],
    client: {} as ToolContext["client"],
    tomoriState: createPersona({
      llm: createLlmRow({ llm_provider: "openrouter", llm_codename: "openai/gpt-4.1-nano" }),
      config: { api_key: Buffer.from("encrypted-fixture"), key_version: 2 },
    }),
    locale: "en-US",
    provider: "openrouter",
    suppressProgressNotices: true,
    ...overrides,
  };
}

const citation = (url: string, title = "Fixture title", content = "Fixture excerpt") => ({
  type: "url_citation",
  url_citation: { url, title, content },
});
const searchResponse = (annotations: unknown[]) =>
  Response.json({ choices: [{ message: { content: "", annotations }, finish_reason: "length" }] });

let references: ReturnType<typeof spyOn<typeof retention, "loadCredentialActivityReferences">>;

beforeAll(async () => {
  await initializeLocalizer();
  references = spyOn(retention, "loadCredentialActivityReferences").mockResolvedValue([]);
});

afterAll(() => references.mockRestore());

describe("OpenRouter engine requests", () => {
  const engine = new OpenRouterEngine();
  let restore: Array<{ mockRestore(): void }> = [];

  afterEach(() => {
    for (const spy of restore) spy.mockRestore();
    restore = [];
  });

  function stubOpenRouter(respond: (init?: RequestInit) => Response | Promise<Response>) {
    const decrypt = spyOn(crypto, "decryptApiKey").mockResolvedValue("fixture-api-key");
    const request = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => await respond(init), {
        preconnect: () => undefined,
      }),
    );
    restore.push(decrypt, request);
    return { decrypt, request };
  }

  it("keeps concurrent fallback and pinned searches on their initiating option context and refuses another credential", async () => {
    const contexts: ProviderUsageContext[] = [
      { credentialProvider: "test-option" },
      { credentialProvider: "test-option" },
    ];
    const reports: ProviderUsageContext[] = [];
    const option: ProviderOptionDefinition = {
      value: "test-option",
      catalogProvider: "openrouter",
      capabilities: ["text"],
      copy: {
        labelKey: "commands.providers.entry_kind_provider",
        entryDescriptionKeys: {
          server: "commands.providers.entry_kind_provider",
          personal: "commands.providers.entry_kind_provider",
        },
        addActionLabelKey: "commands.providers.select_add_provider",
        addActionDescriptionKeys: {
          server: "commands.providers.select_add_provider_description",
          personal: "commands.providers.select_add_provider_description",
        },
        removeImpactKey: "commands.providers.remove_impact_provider",
      },
      availability: () => ({ eligible: true }),
      selection: {
        load: async () => null,
        ensure: async () => true,
        claim: async () => true,
        remove: async () => "removed",
        resolveCredentials: async (input) =>
          "usageContext" in input
            ? {
                apiKey: `key-${contexts.indexOf(input.usageContext)}`,
                usageContext: input.usageContext,
                savedProvider: "test-option",
              }
            : null,
      },
    };
    const dispose = registerProviderOption(option);
    const report = registerProviderUsageReporter((context) => {
      reports.push(context);
    });
    const { decrypt, request } = stubOpenRouter((init) => {
      const context = currentProviderUsageContext();
      const index = context ? contexts.indexOf(context) : -1;
      expect(index).toBeGreaterThanOrEqual(0);
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer key-${index}`);
      expect(JSON.parse(String(init?.body)).model).toBe(index === 0 ? "fixture/fallback" : "fixture/pinned");
      return Response.json({
        usage: { cost: 0.01, prompt_tokens: 10, completion_tokens: 1 },
        choices: [{ message: { annotations: [citation("https://example.com/result", "Fixture", "Excerpt")] } }],
      });
    });
    const toolContexts = contexts.map((usageContext, index) =>
      openRouterContext({
        usageContext,
        tomoriState: createPersona({
          llm: createLlmRow({
            llm_provider: "openrouter",
            llm_codename: index === 0 ? "fixture/fallback" : "fixture/pinned",
          }),
          config: { api_key: Buffer.from("unrelated-saved-key") },
        }),
      }),
    );
    try {
      expect(
        (await Promise.all(toolContexts.map((context) => engine.search("fixture", "text", context)))).every(
          (result) => result.success,
        ),
      ).toBe(true);
      expect(new Set(reports)).toEqual(new Set(contexts));
      expect(decrypt).not.toHaveBeenCalled();
      const sent = request.mock.calls.length;
      option.selection.resolveCredentials = async () => null;
      expect((await engine.search("fixture", "text", toolContexts[0])).success).toBe(false);
      option.selection.resolveCredentials = async () => ({ apiKey: "wrong-context-key", usageContext: contexts[1] });
      expect((await engine.search("fixture", "text", toolContexts[0])).success).toBe(false);
      dispose();
      expect(await engine.available(toolContexts[0])).toBe(false);
      expect((await engine.search("fixture", "text", toolContexts[0])).success).toBe(false);
      expect(request.mock.calls.length).toBe(sent);
      expect(decrypt).not.toHaveBeenCalled();
    } finally {
      dispose();
      report();
    }
  });

  it("is available only on OpenRouter turns with a saved credential and supports text-like categories", async () => {
    expect(await engine.available(openRouterContext())).toBe(true);
    expect(await engine.available(openRouterContext({ provider: "google" }))).toBe(false);
    expect(await engine.available(openRouterContext({ tomoriState: createPersona() }))).toBe(false);
    for (const category of ["text", "news", "papers", "code"] as const) {
      expect(engine.supportsCategory(category)).toBe(true);
    }
    for (const category of ["image", "video", "files", "music"] as const) {
      expect(engine.supportsCategory(category)).toBe(false);
    }
  });

  it("extracts bounded, unique citations into the summary even when the completion has no text", async () => {
    const { decrypt, request } = stubOpenRouter(() =>
      searchResponse([
        citation("https://example.com/guide", "Guide", "Search excerpt"),
        citation("https://example.com/guide", "Duplicate"),
        citation("javascript:alert(1)", "Script"),
        citation("https://user:secret@example.com/", "Credentials"),
        citation("http://[", "Malformed"),
        { type: "url_citation", url_citation: { url: "https://bad.example/", content: 7 } },
        { type: "other" },
        { type: "url_citation", url_citation: { url: "https://docs.example.org/" } },
        citation("https://extra.example/", "Extra"),
      ]),
    );
    const notice = spyOn(toolProgressNotice, "sendToolNotice").mockResolvedValue();
    restore.push(notice);
    const context = openRouterContext();

    const result = await engine.search("q".repeat(600), "text", context, 2);

    expect(result.success).toBe(true);
    expect(decrypt).toHaveBeenCalledWith(context.tomoriState.config.api_key, 2);
    expect(notice.mock.calls[0][2].titleKey).toBe("tools.search.category_search_title");
    expect(request.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
    const init = request.mock.calls[0][1];
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer fixture-api-key",
      ...buildOpenRouterAttributionHeaders(),
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe(context.tomoriState.llm.llm_codename);
    expect(body.stream).toBe(false);
    expect(body.plugins).toEqual([{ id: "web", engine: "exa", max_results: 2 }]);
    expect(body.max_tokens).toBe(16);
    expect(body.messages[0].content).toContain("q".repeat(500));
    expect(body.messages[0].content).not.toContain("q".repeat(501));
    expect(urlsFound(result)).toBe(2);
    const summary = (result.data as { summary: string }).summary;
    for (const expected of [
      "https://example.com/guide",
      "Guide",
      "Search excerpt",
      "https://docs.example.org/",
      "fetch_url",
    ]) {
      expect(summary).toContain(expected);
    }
    for (const rejected of ["Duplicate", "javascript:", "secret", "https://bad.example/", "https://extra.example/"]) {
      expect(summary).not.toContain(rejected);
    }
    expect(result.message).toBe(summary);
  });

  it("caps result counts and excerpt lengths", async () => {
    const { request } = stubOpenRouter(() =>
      searchResponse(
        Array.from({ length: 25 }, (_, index) =>
          citation(`https://site${index}.example/`, "t".repeat(500), "c".repeat(6000)),
        ),
      ),
    );
    const result = await engine.search("fixture", "text", openRouterContext(), 50);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body)).plugins[0].max_results).toBe(20);
    expect(urlsFound(result)).toBe(20);
    expect(result.message).not.toContain("t".repeat(301));
    expect(result.message).not.toContain("c".repeat(4001));
  });

  it("fails safely on HTTP errors, missing citations, malformed JSON, and transport errors", async () => {
    const { request } = stubOpenRouter(() => searchResponse([]));
    const embed = spyOn(embedHelper, "sendStandardEmbed").mockResolvedValue();
    restore.push(embed);
    const responders = [
      ...[402, 429, 503].map((status) => () => new Response("fixture-secret-upstream-body", { status })),
      () => searchResponse([]),
      () => Response.json({ choices: [{ message: { content: "Uncited synthesis" } }] }),
      () => searchResponse([citation("ftp://example.com/file")]),
      () => Response.json({ choices: [] }),
      () => new Response("{bad json"),
      () => {
        throw new Error("fixture-secret-upstream-body");
      },
    ];
    for (const respond of responders) {
      request.mockImplementationOnce(Object.assign(async () => respond(), { preconnect: () => undefined }));
      const result = await engine.search("fixture", "text", openRouterContext());
      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
      expect(JSON.stringify(result)).not.toContain("fixture-secret-upstream-body");
    }
    expect(embed).not.toHaveBeenCalled();
  });

  it("cancels an oversized response instead of reading it indefinitely", async () => {
    let cancelled = false;
    stubOpenRouter(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.enqueue(new Uint8Array(64 * 1024));
            },
            cancel() {
              cancelled = true;
            },
          }),
        ),
    );
    expect((await engine.search("fixture", "text", openRouterContext())).success).toBe(false);
    expect(cancelled).toBe(true);
  });

  it("stops on turn cancellation and on its request deadline", async () => {
    const controller = new AbortController();
    let requestSignal: AbortSignal | null | undefined;
    const { request } = stubOpenRouter(
      (init) =>
        new Promise<Response>((_, reject) => {
          requestSignal = init?.signal;
          requestSignal?.addEventListener("abort", () => reject(requestSignal?.reason), { once: true });
          controller.abort();
        }),
    );
    expect(
      (await engine.search("fixture", "text", openRouterContext({ abortSignal: controller.signal }))).success,
    ).toBe(false);
    expect(requestSignal?.aborted).toBe(true);

    const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(
      AbortSignal.abort(new DOMException("", "TimeoutError")),
    );
    restore.push(timeout);
    request.mockClear();
    expect((await engine.search("fixture", "text", openRouterContext())).success).toBe(false);
    expect(timeout.mock.calls[0][0]).toBeGreaterThanOrEqual(1000);
    expect(request).not.toHaveBeenCalled();
  });

  it("emits no progress notice for cancelled turns or failed credential decryption", async () => {
    const { decrypt, request } = stubOpenRouter(() => searchResponse([citation("https://example.com/")]));
    const notice = spyOn(toolProgressNotice, "sendToolNotice").mockResolvedValue();
    restore.push(notice);
    const context = openRouterContext({ suppressProgressNotices: false, abortSignal: AbortSignal.abort() });

    expect((await engine.search("fixture", "text", context)).success).toBe(false);
    expect(decrypt).not.toHaveBeenCalled();
    decrypt.mockRejectedValueOnce(new Error("fixture-decryption-failure"));
    expect(
      (await engine.search("fixture", "text", openRouterContext({ suppressProgressNotices: false }))).success,
    ).toBe(false);
    const controller = new AbortController();
    decrypt.mockImplementationOnce(async () => {
      controller.abort();
      return "fixture-api-key";
    });
    expect(
      (
        await engine.search(
          "fixture",
          "text",
          openRouterContext({ suppressProgressNotices: false, abortSignal: controller.signal }),
        )
      ).success,
    ).toBe(false);
    expect(notice).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
});
