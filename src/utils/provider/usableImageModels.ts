import type { GenerationModelSelection } from "@/types/provider/generationModels";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import {
  generationModelValue,
  loadScopedGenerationChoices,
  type GenerationModelChoice,
  type LoadedImageCatalog,
} from "@/utils/provider/generationModels";
import { getProviderDisplayName } from "@/utils/provider/providerInfoRegistry";

export interface ImageModelOption extends GenerationModelChoice {
  kind: "image" | "image-nai";
  providerLabel: string;
  enabled: boolean;
  purpose: string;
  isDefault?: boolean;
  isExplicitDefault?: boolean;
}

type ImagePreferences = Awaited<ReturnType<typeof imageModelRepo.list>>;

export function isTextToImageModel(model: ImageModelOption): boolean {
  return model.kind === "image-nai" || model.imageSupports?.txt2img === true;
}

function markDefault(models: ImageModelOption[], preferences: ImagePreferences): void {
  const eligible = new Map(
    models
      .filter((model) => model.enabled && isTextToImageModel(model))
      .map((model) => [`${model.provider}:${model.modelId}`, model]),
  );
  for (const preference of preferences) {
    const model = eligible.get(`${preference.provider}:${preference.modelId}`);
    if (!model) continue;
    model.isDefault = true;
    model.isExplicitDefault = preference.isExplicitDefault;
    return;
  }
}

async function loadOptions(
  scope: OpenRouterModelScope,
  checkedOnly: boolean,
  catalog?: LoadedImageCatalog & { preferences: ImagePreferences },
): Promise<{ models: ImageModelOption[]; preferences: ImagePreferences }> {
  const preferences = catalog?.preferences ?? (await imageModelRepo.list(scope));
  if (checkedOnly && !preferences.some((row) => row.enabled)) return { models: [], preferences };
  const choices = await loadScopedGenerationChoices(scope, "image", catalog);
  const byModel = new Map(preferences.map((row) => [`${row.provider}:${row.modelId}`, row]));
  const models = choices.flatMap((choice): ImageModelOption[] => {
    if (choice.kind !== "image" && choice.kind !== "image-nai") return [];
    const preference = byModel.get(`${choice.provider}:${choice.modelId}`);
    if (checkedOnly && !preference?.enabled) return [];
    return [
      {
        ...choice,
        kind: choice.kind,
        providerLabel: getProviderDisplayName(choice.provider),
        imageSupports: preference?.customSupports ?? choice.imageSupports,
        enabled: preference?.enabled ?? false,
        purpose: preference?.purpose ?? choice.description ?? choice.name,
      },
    ];
  });
  return { models, preferences };
}

export async function loadImageModelOptions(
  scope: OpenRouterModelScope,
  checkedOnly = false,
  catalog?: LoadedImageCatalog & { preferences: ImagePreferences },
): Promise<ImageModelOption[]> {
  const { models, preferences } = await loadOptions(scope, checkedOnly, catalog);
  markDefault(models, preferences);
  return models;
}

export async function loadUsableImageModels(
  serverId: number,
  userId: number | null,
  pinned?: GenerationModelSelection,
): Promise<ImageModelOption[]> {
  const config = await configRepository.loadModelCapabilityIds(serverId);
  const [server, personal] = await Promise.all([
    config?.user_byok_mode === false && pinned?.source !== "personal"
      ? loadOptions({ kind: "server", ownerId: serverId }, !pinned)
      : null,
    userId !== null && pinned?.source !== "server"
      ? loadImageModelOptions({ kind: "personal", ownerId: userId }, !pinned)
      : [],
  ]);
  const remaining = server?.models.filter((model) => !personal.some((override) => override.kind === model.kind)) ?? [];
  if (server) markDefault(remaining, server.preferences);
  const models = [...personal, ...remaining];
  return pinned ? models.filter((choice) => generationModelValue(choice) === generationModelValue(pinned)) : models;
}
