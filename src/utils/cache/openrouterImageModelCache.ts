// OpenRouter exposes a separate, larger image generation catalog beyond `/api/v1/models` chat models, so registration
// validates against this endpoint.

import {
  createOpenRouterCatalog,
  type OpenRouterCatalogModelEntry,
  parseOpenRouterCatalogModelList,
  type OpenRouterCatalog,
  normalizeOpenRouterCodename,
  openRouterPriceSchema,
} from "@/utils/cache/openrouterCatalog";
import { z } from "zod";

const OPENROUTER_IMAGE_MODELS_URL = "https://openrouter.ai/api/v1/images/models";

function parseOpenRouterImageModelList(payload: unknown): OpenRouterCatalogModelEntry[] {
  return parseOpenRouterCatalogModelList("image", payload);
}

const imageCatalog = createOpenRouterCatalog<OpenRouterCatalogModelEntry>({
  label: "image",
  url: OPENROUTER_IMAGE_MODELS_URL,
  parse: parseOpenRouterImageModelList,
  keyOf: (entry) => entry.id,
});

const imageChoices = z.object({ type: z.literal("enum"), values: z.array(z.string()) });
const imageSizing = z.object({
  resolution: imageChoices,
  aspect_ratio: imageChoices,
  input_references: z.object({ type: z.literal("range"), max: z.number().int().nonnegative() }).optional(),
});

export function getCachedOpenRouterImageResolutions(
  modelCodename: string,
  aspectRatio: string,
  referenceCount: number,
): readonly string[] {
  const { data } = imageSizing.safeParse(imageCatalog.get(modelCodename)?.supportedParameters);
  if (!data?.aspect_ratio.values.includes(aspectRatio) || referenceCount > (data.input_references?.max ?? 0)) return [];
  return data.resolution.values;
}

const imageEndpointSchema = z.object({
  id: z.string().min(1),
  endpoints: z
    .array(
      z.object({
        pricing: z.array(z.object({ billable: z.string(), unit: z.string(), cost_usd: openRouterPriceSchema })).min(1),
      }),
    )
    .min(1),
});
const endpointCatalogs = new Map<string, OpenRouterCatalog<z.infer<typeof imageEndpointSchema>>>();

export async function getOrFetchOpenRouterImageEndpoints(modelCodename: string, options?: { fresh?: boolean }) {
  const codename = normalizeOpenRouterCodename(modelCodename);
  let catalog = endpointCatalogs.get(codename);
  if (!catalog) {
    catalog = createOpenRouterCatalog({
      label: "image pricing",
      url: `${OPENROUTER_IMAGE_MODELS_URL}/${encodeURI(codename)}/endpoints`,
      parse: (payload) => [imageEndpointSchema.extend({ id: z.literal(codename) }).parse(payload)],
      keyOf: (entry) => entry.id,
    });
    endpointCatalogs.set(codename, catalog);
  }
  if (!options?.fresh) await catalog.refreshIfStale();
  return (await catalog.getOrFetch(codename, options))?.endpoints;
}

export async function initializeOpenRouterImageModelCache(): Promise<void> {
  await imageCatalog.initialize();
}

export function getOrFetchOpenRouterImageModel(
  modelCodename: string,
  options?: { fresh?: boolean },
): Promise<OpenRouterCatalogModelEntry | undefined> {
  return imageCatalog.getOrFetch(modelCodename, options);
}

export function refreshOpenRouterImageModelCacheIfStale(): Promise<boolean> {
  return imageCatalog.refreshIfStale();
}

export function getOpenRouterImageModelCacheSize(): number {
  return imageCatalog.size();
}

export function getCachedOpenRouterImageEndpoints(modelCodename: string) {
  const codename = normalizeOpenRouterCodename(modelCodename);
  return endpointCatalogs.get(codename)?.get(codename)?.endpoints;
}
