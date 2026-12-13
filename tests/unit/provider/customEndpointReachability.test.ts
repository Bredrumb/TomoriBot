import { describe, expect, it } from "bun:test";
import {
  normalizeCustomEndpointUrlForStorage,
  validateCustomEndpointReachability,
} from "@/utils/provider/customEndpointService";
import { useEnvSandbox } from "../../helpers/env";

const RUN_ENV_NAME = "RUN_ENV";

describe("custom endpoint reachability", () => {
  useEnvSandbox([RUN_ENV_NAME]);

  it("discovers a dedicated Zyphra speech server through its authenticated proxy prefix", async () => {
    process.env[RUN_ENV_NAME] = "development";
    let entries = [{ id: "studio-checkpoint", owned_by: "zyphra" }];
    let upload = true;
    let steering = true;
    let healthOnly = false;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (request.headers.get("authorization") !== "Bearer fixture") return new Response(null, { status: 401 });
        const path = new URL(request.url).pathname;
        if (path === "/speech/v1/models" && !healthOnly) return Response.json({ data: entries });
        if (path === "/speech/v2/capabilities")
          return Response.json({
            speaker_enabled: true,
            speaker_audio_upload: upload,
            speaker_modes: ["embedding", "reference"],
          });
        if (path === "/speech/tomori/zonos/v1" && steering) return Response.json({ protocol: "zonos-reference-v1" });
        if (path === "/speech/v2/controls" && steering)
          return Response.json({
            sets: { mood: { modes: ["embedding", "reference"] } },
            directions: { "mood.valence": {}, "mood.arousal": {} },
          });
        return new Response(null, { status: path === "/speech/health" ? 200 : 404 });
      },
    });
    const probe = (suffix = "/v1") =>
      validateCustomEndpointReachability({
        apiStyle: "openai-compatible-tts",
        endpointUrl: `${server.url.origin}/speech${suffix}`,
        apiKey: "fixture",
      });
    try {
      const generic = {
        ok: true,
        speech: { zonos_model: null, zonos_mood_steering: false, zonos_reference_helper: false },
      } as const;
      expect(await probe()).toEqual({
        ok: true,
        speech: { zonos_model: "studio-checkpoint", zonos_mood_steering: true, zonos_reference_helper: true },
      });
      steering = false;
      expect(await probe()).toEqual({
        ok: true,
        speech: { zonos_model: "studio-checkpoint", zonos_mood_steering: false, zonos_reference_helper: false },
      });
      upload = false;
      expect(await probe()).toEqual(generic);
      steering = true;
      expect(await probe()).toMatchObject({ ok: true, speech: { zonos_reference_helper: true } });
      upload = true;
      entries = [...entries, { id: "second", owned_by: "other" }];
      expect(await probe()).toEqual(generic);
      entries = [{ id: "zonos3", owned_by: "other" }];
      expect(await probe()).toEqual(generic);
      healthOnly = true;
      expect(await probe("")).toEqual(generic);
    } finally {
      server.stop(true);
    }
  });

  it("uses Ollama's native model discovery route", async () => {
    process.env[RUN_ENV_NAME] = "development";
    const requestedPaths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        requestedPaths.push(path);
        return path === "/api/tags" ? Response.json({ models: [] }) : new Response(null, { status: 404 });
      },
    });

    try {
      const result = await validateCustomEndpointReachability({
        apiStyle: "ollama-native",
        endpointUrl: `http://localhost:${server.port}`,
      });

      expect(result).toEqual({ ok: true });
      expect(requestedPaths).toEqual(["/api/tags"]);
    } finally {
      server.stop(true);
    }
  });

  it("reports withheld credentials when a probe redirects to an origin that demands them", async () => {
    process.env[RUN_ENV_NAME] = "development";
    const finalHostAuthorization: Array<string | null> = [];
    const finalHost = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        finalHostAuthorization.push(request.headers.get("authorization"));
        return new Response("unauthorized", { status: 401 });
      },
    });
    const redirectingHost = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(null, { status: 307, headers: { Location: `http://127.0.0.1:${finalHost.port}/v1/models` } }),
    });

    try {
      const result = await validateCustomEndpointReachability({
        apiStyle: "openai-compatible",
        endpointUrl: `http://127.0.0.1:${redirectingHost.port}/v1`,
        apiKey: "synthetic-probe-canary",
      });

      expect(result).toMatchObject({ ok: false, credentialsWithheld: true });
      expect(finalHostAuthorization).toEqual([null]);
    } finally {
      redirectingHost.stop(true);
      finalHost.stop(true);
    }
  });

  it("stores an Ollama root against its OpenAI-compatible API base", () => {
    expect(normalizeCustomEndpointUrlForStorage("ollama-native", "http://localhost:11434/")).toBe(
      "http://localhost:11434/v1",
    );
    expect(normalizeCustomEndpointUrlForStorage("ollama-native", "http://localhost:11434/v1")).toBe(
      "http://localhost:11434/v1",
    );
  });

  it("probes /v1/models first when a transcription URL already ends in /v1", async () => {
    process.env[RUN_ENV_NAME] = "development";
    const requestedPaths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        requestedPaths.push(path);
        return path === "/v1/models" ? Response.json({ data: [] }) : new Response(null, { status: 404 });
      },
    });

    try {
      const result = await validateCustomEndpointReachability({
        apiStyle: "openai-compatible-transcription",
        endpointUrl: `http://localhost:${server.port}/v1`,
      });

      expect(result).toEqual({ ok: true });
      expect(requestedPaths).toEqual(["/v1/models"]);
    } finally {
      server.stop(true);
    }
  });

  it("falls back to /models for a versioned transcription URL without probing /v1/v1/models", async () => {
    process.env[RUN_ENV_NAME] = "development";
    const requestedPaths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        requestedPaths.push(path);
        return path === "/models" ? Response.json({ data: [] }) : new Response(null, { status: 404 });
      },
    });

    try {
      const result = await validateCustomEndpointReachability({
        apiStyle: "openai-compatible-transcription",
        endpointUrl: `http://localhost:${server.port}/v1`,
      });

      expect(result).toEqual({ ok: true });
      expect(requestedPaths).toEqual(["/v1/models", "/models"]);
    } finally {
      server.stop(true);
    }
  });
});
