import type { SpeechModelRow } from "@/types/db/schema";
import { normalizeOpenRouterCodename } from "@/utils/cache/openrouterCatalog";
import type { SpeechScriptMarkup } from "@/utils/provider/customSpeechEndpointSettings";

// Maintained by hand from each provider's docs because OpenRouter publishes no model metadata field for direction,
// markup, or prompt length.
export type OpenRouterSpeechModelSpec =
  | { shape: "clone"; scriptMarkup: SpeechScriptMarkup }
  | { shape: "design"; promptCharacters: number; scriptCharacters: number };

const OPENROUTER_SPEECH_MODELS: ReadonlyMap<string, OpenRouterSpeechModelSpec> = new Map<
  string,
  OpenRouterSpeechModelSpec
>([
  ["fish-audio/s3-pro", { shape: "clone", scriptMarkup: "paired-tags" }],
  ["fish-audio/s3-pro:free", { shape: "clone", scriptMarkup: "paired-tags" }],
  ["fish-audio/s2.1-pro", { shape: "clone", scriptMarkup: "bracket-tags" }],
  ["fish-audio/s2.1-pro-free:free", { shape: "clone", scriptMarkup: "bracket-tags" }],
  // OpenRouter's guide allows 3,000 input characters, but Seed's own guide caps the prompt at 2,048;
  // a measured 1,000-character script ran 103 seconds against the 120-second cap, so scripts stop at 1,100.
  ["bytedance-seed/seed-audio-1-0", { shape: "design", promptCharacters: 2_048, scriptCharacters: 1_100 }],
  // Qwen read 1,107 characters cleanly but garbled and repeated the script at 1,983 characters.
  ["qwen/qwen-audio-3.1-tts-next", { shape: "design", promptCharacters: 1_100, scriptCharacters: 1_100 }],
]);

export function findOpenRouterSpeechModel(codename: string): OpenRouterSpeechModelSpec | null {
  return OPENROUTER_SPEECH_MODELS.get(normalizeOpenRouterCodename(codename)) ?? null;
}

// Use the largest prompt measured clean across the built-in Design models until a model has its own limit.
const REGISTERED_DESIGN_CHARACTERS = 1_100;

export function resolveOpenRouterSpeechSpec(row: SpeechModelRow): OpenRouterSpeechModelSpec | null {
  if (row.provider !== "openrouter") return null;
  const spec = findOpenRouterSpeechModel(row.codename);
  if (spec || !row.is_scoped_registration) return spec;
  if (row.voice_mode === "clone") return { shape: "clone", scriptMarkup: row.script_markup ?? "plain" };
  if (row.voice_mode !== "design") return null;
  return {
    shape: "design",
    promptCharacters: REGISTERED_DESIGN_CHARACTERS,
    scriptCharacters: REGISTERED_DESIGN_CHARACTERS,
  };
}
