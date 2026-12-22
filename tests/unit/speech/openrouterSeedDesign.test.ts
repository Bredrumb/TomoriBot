import { describe, expect, it } from "bun:test";
import { buildSeedDesignPrompt } from "@/providers/openrouter/openrouterSpeech";
import { findOpenRouterSpeechModel, resolveOpenRouterSpeechSpec } from "@/providers/openrouter/openrouterSpeechModels";
import { speechModelSchema } from "@/types/db/schema";
import { speechModelScriptMarkup } from "@/utils/provider/speechEndpointResolver";

describe("Seed design prompt", () => {
  it("composes the description, optional direction, and quoted script", () => {
    expect(buildSeedDesignPrompt("A warm, low voice", "Welcome back.")).toBe(
      'Speaker (A warm, low voice) says: "Welcome back."',
    );
    expect(buildSeedDesignPrompt("A warm, low voice", "Welcome back.", "sleepy and quiet")).toBe(
      'Speaker (A warm, low voice) says, sleepy and quiet: "Welcome back."',
    );
    expect(buildSeedDesignPrompt("A warm, low voice", "Welcome back.", "  ")).toBe(
      'Speaker (A warm, low voice) says: "Welcome back."',
    );
  });

  it("trims inputs and keeps the outer quotes unambiguous", () => {
    expect(buildSeedDesignPrompt("  A bright voice (a little nervous) ", '  She said "stay".  ', " softly ")).toBe(
      "Speaker (A bright voice (a little nervous)) says, softly: \"She said 'stay'.\"",
    );
  });
});

describe("OpenRouter speech model table", () => {
  it("uses built-in specs ahead of scoped choices and only accepts unknown models with a registration", () => {
    const clone = speechModelSchema.parse({
      speech_model_id: 1,
      provider: "openrouter",
      voice_mode: "clone",
      codename: "example/clone",
      is_scoped_registration: true,
      script_markup: "plain",
    });
    expect(resolveOpenRouterSpeechSpec({ ...clone, is_scoped_registration: false })).toBeNull();
    expect(resolveOpenRouterSpeechSpec({ ...clone, script_markup: null })).toEqual({
      shape: "clone",
      scriptMarkup: "plain",
    });
    for (const script_markup of ["bracket-tags", "paired-tags", "emoji"] as const) {
      expect(speechModelScriptMarkup(speechModelSchema.parse({ ...clone, script_markup }))).toBe(script_markup);
    }
    expect(speechModelScriptMarkup({ ...clone, codename: "fish-audio/s2.1-pro" })).toBe("bracket-tags");
    for (const codename of ["fish-audio/s3-pro", "fish-audio/s3-pro:free"]) {
      expect(speechModelScriptMarkup({ ...clone, codename })).toBe("paired-tags");
    }
    const design = { ...clone, voice_mode: "design" as const, script_markup: null };
    expect(resolveOpenRouterSpeechSpec(design)).toMatchObject({
      shape: "design",
      promptCharacters: 1_100,
      scriptCharacters: 1_100,
    });
    expect(resolveOpenRouterSpeechSpec({ ...design, codename: "bytedance-seed/seed-audio-1-0" })).toMatchObject({
      shape: "design",
      promptCharacters: 2_048,
    });
    expect(findOpenRouterSpeechModel("qwen/qwen-audio-3.1-tts-next")).toMatchObject({
      shape: "design",
      maxOutput: { unit: "token", amount: 52_000 },
      promptCharacters: 1_100,
      scriptCharacters: 1_100,
    });
  });

  it("normalizes lookups and returns null for unadmitted models", () => {
    expect(findOpenRouterSpeechModel("  ByteDance-Seed/Seed-Audio-1-0 ")).toEqual({
      shape: "design",
      promptCharacters: 2_048,
      scriptCharacters: 1_100,
      maxOutput: { unit: "second", amount: 120 },
    });
    expect(findOpenRouterSpeechModel("FISH-AUDIO/S2.1-PRO")).toEqual({ shape: "clone", scriptMarkup: "bracket-tags" });
    expect(findOpenRouterSpeechModel("fish-audio/s2-pro")).toBeNull();
  });
});
