import { normalizeOpenRouterCodename } from "@/utils/cache/openrouterCatalog";

// Maintained by hand from each provider's docs because OpenRouter publishes no model metadata field for direction,
// markup, or prompt length.
export type OpenRouterSpeechModelSpec =
  | { shape: "clone"; scriptMarkup: "plain" | "bracket-tags" }
  | { shape: "design"; promptCharacters: number; scriptCharacters: number; maxDurationSeconds: number };

const OPENROUTER_SPEECH_MODELS: ReadonlyMap<string, OpenRouterSpeechModelSpec> = new Map<
  string,
  OpenRouterSpeechModelSpec
>([
  ["fish-audio/s2.1-pro", { shape: "clone", scriptMarkup: "bracket-tags" }],
  ["fish-audio/s2.1-pro-free:free", { shape: "clone", scriptMarkup: "bracket-tags" }],
  // OpenRouter's guide allows 3,000 input characters, but Seed's own guide caps the prompt at 2,048;
  // a measured 1,000-character script ran 103 seconds against the 120-second cap, so scripts stop at 1,100.
  [
    "bytedance-seed/seed-audio-1-0",
    { shape: "design", promptCharacters: 2_048, scriptCharacters: 1_100, maxDurationSeconds: 120 },
  ],
]);

export function findOpenRouterSpeechModel(codename: string): OpenRouterSpeechModelSpec | null {
  return OPENROUTER_SPEECH_MODELS.get(normalizeOpenRouterCodename(codename)) ?? null;
}
