import { afterEach, describe, expect, mock, test } from "bun:test";
import * as realRemoteFetch from "@/utils/security/userRemoteFetch";
import { createScopedModuleMocker } from "../../helpers/mockSurface";

const requests: RequestInit[] = [];
const remoteFetch = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
  requests.push(init ?? {});
  return Response.json({ choices: [{ message: { content: "caption" } }] });
});
const scopedMock = createScopedModuleMocker(mock, { "@/utils/security/userRemoteFetch": realRemoteFetch });
scopedMock.module("@/utils/security/userRemoteFetch", () => ({ ...realRemoteFetch, fetchUserRemoteUrl: remoteFetch }));

const { callOpenAiCompatibleVision, resolveChatCompletionsUrl, resolveVisionApiModelName } = await import(
  "@/utils/provider/visionCaption"
);
const originalAttributionSetting = process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED;

afterEach(() => {
  requests.length = 0;
  remoteFetch.mockClear();
  if (originalAttributionSetting === undefined) delete process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED;
  else process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED = originalAttributionSetting;
});

describe("vision api model name resolution", () => {
  test("translates zai codenames to the backend model string", () => {
    expect(resolveVisionApiModelName("zai", "zai/glm-4.6v", "ignored-by-zai")).toBe("glm-4.6v");
    expect(resolveVisionApiModelName("zaicoding", "glm-4.6v", "ignored-by-zai")).toBe("glm-4.6v");
  });

  test("sends deprecated DeepSeek Flash codenames as deepseek-flash", () => {
    expect(resolveVisionApiModelName("deepseek", "deepseek-v4-flash-vision")).toBe("deepseek-flash");
    expect(resolveVisionApiModelName("deepseek", "deepseek-v4-flash-vision-exp")).toBe("deepseek-flash");
    expect(resolveVisionApiModelName("deepseek", "deepseek-v4-flash")).toBe("deepseek-flash");
    expect(resolveVisionApiModelName("deepseek", "deepseek-v4-pro")).toBe("deepseek-v4-pro");
  });

  test("prefers the endpoint's own model name for a custom provider", () => {
    expect(resolveVisionApiModelName("custom:s17:koboldcpp", "local-codename", "upstream-model")).toBe(
      "upstream-model",
    );
  });

  test("falls back to the codename when the endpoint names no model", () => {
    // Backends such as KoboldCpp ignore the field entirely and answer for whatever is loaded.
    expect(resolveVisionApiModelName("custom:s17:koboldcpp", "local-codename", null)).toBe("local-codename");
    expect(resolveVisionApiModelName("custom:s17:koboldcpp", "local-codename", "   ")).toBe("local-codename");
  });

  test("passes a normal provider's codename through untouched", () => {
    expect(resolveVisionApiModelName("google", "gemini-3.5-flash-lite")).toBe("gemini-3.5-flash-lite");
    expect(resolveVisionApiModelName("openrouter", "google/gemma-4-31b-it")).toBe("google/gemma-4-31b-it");
    expect(resolveVisionApiModelName("anthropic", "claude-vision-test")).toBe("claude-vision-test");
  });
});

describe("vision chat-completions transport coverage", () => {
  test("adds attribution only to OpenRouter requests and honors the opt-out setting", async () => {
    const image = { data: "aW1hZ2U=", mimeType: "image/png" };

    const caption = (provider: string) =>
      callOpenAiCompatibleVision({
        creds: { provider, apiKey: "synthetic-key" },
        model: "vision-model",
        images: [image],
        prompt: "Describe this image",
        signal: AbortSignal.timeout(5_000),
        maxTokens: 2048,
      });
    delete process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED;
    await caption("openrouter");
    await caption("deepseek");
    process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED = "false";
    await caption("openrouter");

    const headers = requests.map((call) => new Headers(call.headers));
    expect(headers[0].get("HTTP-Referer")).toBe("https://tomoribot.app");
    expect(headers[0].get("X-OpenRouter-Title")).toBe("TomoriBot");
    expect(headers[1].has("HTTP-Referer")).toBe(false);
    expect(headers[1].has("X-OpenRouter-Title")).toBe(false);
    expect(headers[2].has("HTTP-Referer")).toBe(false);
    expect(headers[2].has("X-OpenRouter-Title")).toBe(false);
  });

  test("sends a motion sequence as one ordered multimodal request", async () => {
    const images = ["AQ==", "Ag=="].map((data) => ({ data, mimeType: "image/jpeg" }));
    await callOpenAiCompatibleVision({
      creds: { provider: "openrouter", apiKey: "synthetic-key" },
      model: "vision-model",
      images,
      prompt: "Describe the sequence",
      signal: AbortSignal.timeout(5_000),
      maxTokens: 2048,
    });
    expect(requests).toHaveLength(1);
    const messages = JSON.parse(String(requests[0].body)).messages;
    expect(messages[0].content.slice(1)).toEqual(
      images.map(({ data }) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${data}` } })),
    );
  });

  test("resolves a dedicated endpoint for every OpenAI-compatible provider", () => {
    for (const provider of ["openrouter", "zai", "zaicoding", "deepseek", "nvidia"]) {
      const url = resolveChatCompletionsUrl(provider);
      expect(url).toStartWith("https://");
      expect(url).toEndWith("/chat/completions");
    }
  });

  test("never falls back to an OpenAI URL for a foreign provider", () => {
    // Unknown providers must never fall back to an OpenAI URL because that would send a foreign bearer key to the
    // wrong host.
    expect(resolveChatCompletionsUrl("nvidia")).toBe("https://integrate.api.nvidia.com/v1/chat/completions");
    expect(resolveChatCompletionsUrl("nonexistent-provider")).toBeNull();
  });

  test("builds a custom endpoint URL without doubling the path", () => {
    // The stored name keeps its connection id: canonicalizing to `custom` first would lose the
    // connection the endpoint URL is looked up from, and no transport would be found at all.
    expect(resolveChatCompletionsUrl("custom:17", "http://127.0.0.1:5001/v1")).toBe(
      "http://127.0.0.1:5001/v1/chat/completions",
    );
    expect(resolveChatCompletionsUrl("custom:17", "http://127.0.0.1:5001/v1/chat/completions")).toBe(
      "http://127.0.0.1:5001/v1/chat/completions",
    );
    expect(resolveChatCompletionsUrl("custom:17", "http://127.0.0.1:5001/v1/")).toBe(
      "http://127.0.0.1:5001/v1/chat/completions",
    );
    expect(resolveChatCompletionsUrl("custom:17", "   ")).toBeNull();
    expect(resolveChatCompletionsUrl("custom", "http://127.0.0.1:5001/v1")).toBeNull();
  });
});
