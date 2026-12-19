import { afterEach, describe, expect, it, spyOn } from "bun:test";
import {
  parseOpenRouterSpeechModelList,
  validateOpenRouterSpeechModel,
} from "@/utils/cache/openrouterSpeechModelCache";

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
const originalAttributionSetting = process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED;
afterEach(() => {
  fetchSpy?.mockRestore();
  if (originalAttributionSetting === undefined) delete process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED;
  else process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED = originalAttributionSetting;
});

describe("OpenRouter speech admission", () => {
  it("keeps unregistered models and their pricing in the normalized speech catalogue", () => {
    expect(
      parseOpenRouterSpeechModelList({
        data: [{ id: " Example/Voice ", pricing: { prompt: "0.01" } }, { id: "qwen/qwen-audio-3.1-tts-next" }],
      }),
    ).toEqual([{ id: "example/voice", pricing: { prompt: "0.01" } }, { id: "qwen/qwen-audio-3.1-tts-next" }]);
  });

  it("requires current catalogue membership and a typed endpoint cloning flag", async () => {
    delete process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED;
    let catalogue: unknown = { data: [{ id: "fish-audio/s2.1-pro" }] };
    let endpoints: unknown = { data: { endpoints: [{ supports_voice_cloning: true }] } };
    let requests = 0;
    const calls: Array<{ url: string; init: RequestInit }> = [];
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          requests += 1;
          calls.push({ url: String(input), init: init ?? {} });
          return Response.json(String(input).endsWith("/endpoints") ? endpoints : catalogue);
        },
        { preconnect: () => undefined },
      ),
    );
    expect(await validateOpenRouterSpeechModel("fish-audio/s2-pro", "clone")).toBe(false);
    expect(requests).toBe(1);
    expect(await validateOpenRouterSpeechModel("fish-audio/s2.1-pro", "clone")).toBe(true);
    const endpointCall = calls.find((call) => call.url.endsWith("/endpoints"));
    const endpointHeaders = new Headers(endpointCall?.init.headers);
    expect(endpointHeaders.get("HTTP-Referer")).toBe("https://tomoribot.app");
    expect(endpointHeaders.get("X-OpenRouter-Title")).toBe("TomoriBot");
    for (const flag of [false, "true", undefined]) {
      endpoints = { data: { endpoints: [{ supports_voice_cloning: flag }] } };
      expect(await validateOpenRouterSpeechModel("fish-audio/s2.1-pro", "clone")).toBe(false);
    }
    endpoints = { data: { endpoints: [{ supports_voice_cloning: true }] } };
    catalogue = { data: [{ id: "fish-audio/s2.1-pro-free:free" }] };
    expect(await validateOpenRouterSpeechModel("fish-audio/s2.1-pro", "clone")).toBe(false);
    catalogue = { data: [{ id: "fish-audio/s2.1-pro" }] };
    expect(await validateOpenRouterSpeechModel("fish-audio/s2.1-pro", "clone")).toBe(true);
    catalogue = { invalid: [] };
    expect(await validateOpenRouterSpeechModel("fish-audio/s2.1-pro", "clone")).toBe(false);
    catalogue = { data: [] };
    expect(await validateOpenRouterSpeechModel("fish-audio/s2.1-pro", "clone")).toBe(false);
  });

  it("checks each slot against the model's shape and validates Seed design by catalogue presence", async () => {
    const calls: string[] = [];
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: Parameters<typeof fetch>[0]) => {
          calls.push(String(input));
          return Response.json(
            String(input).endsWith("/endpoints")
              ? { data: { endpoints: [{ supports_voice_cloning: true }] } }
              : { data: [{ id: "fish-audio/s2.1-pro" }, { id: "bytedance-seed/seed-audio-1-0" }] },
          );
        },
        { preconnect: () => undefined },
      ),
    );
    expect(await validateOpenRouterSpeechModel("bytedance-seed/seed-audio-1-0", "clone")).toBe(false);
    expect(await validateOpenRouterSpeechModel("fish-audio/s2.1-pro", "design")).toBe(false);
    expect(calls).toEqual([]);
    expect(await validateOpenRouterSpeechModel("bytedance-seed/seed-audio-1-0", "design")).toBe(true);
    expect(calls.some((url) => url.endsWith("/endpoints"))).toBe(false);
    expect(await validateOpenRouterSpeechModel("fish-audio/s2.1-pro", "clone")).toBe(true);
    expect(calls.some((url) => url.endsWith("/endpoints"))).toBe(true);
  });
});
