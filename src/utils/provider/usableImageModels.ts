import type { GenerationModelSelection } from "@/types/provider/generationModels";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import {
  generationModelValue,
  loadScopedGenerationChoices,
  type GenerationModelChoice,
} from "@/utils/provider/generationModels";
import { getProviderDisplayName } from "@/utils/provider/providerInfoRegistry";

export interface ImageModelOption extends GenerationModelChoice {
  kind: "image" | "image-nai";
  providerLabel: string;
  enabled: boolean;
  purpose: string;
}

export async function loadImageModelOptions(
  scope: OpenRouterModelScope,
  checkedOnly = false,
): Promise<ImageModelOption[]> {
  const preferences = await imageModelRepo.list(scope);
  if (checkedOnly && !preferences.some((row) => row.enabled)) return [];
  const choices = await loadScopedGenerationChoices(scope, "image");
  const byModel = new Map(preferences.map((row) => [`${row.provider}:${row.modelId}`, row]));
  return choices.flatMap((choice): ImageModelOption[] => {
    if (choice.kind !== "image" && choice.kind !== "image-nai") return [];
    const preference = byModel.get(`${choice.provider}:${choice.modelId}`);
    if (checkedOnly && !preference?.enabled) return [];
    return [
      {
        ...choice,
        kind: choice.kind,
        providerLabel: getProviderDisplayName(choice.provider),
        enabled: preference?.enabled ?? false,
        purpose: preference?.purpose ?? choice.description ?? choice.name,
      },
    ];
  });
}

export async function loadUsableImageModels(
  serverId: number,
  userId: number | null,
  pinned?: GenerationModelSelection,
): Promise<ImageModelOption[]> {
  const config = await configRepository.loadModelCapabilityIds(serverId);
  const [server, personal] = await Promise.all([
    config?.user_byok_mode === false && pinned?.source !== "personal"
      ? loadImageModelOptions({ kind: "server", ownerId: serverId }, !pinned)
      : [],
    userId !== null && pinned?.source !== "server"
      ? loadImageModelOptions({ kind: "personal", ownerId: userId }, !pinned)
      : [],
  ]);
  if (pinned)
    return [...server, ...personal].filter((choice) => generationModelValue(choice) === generationModelValue(pinned));

  return [...personal, ...server.filter((model) => !personal.some((override) => override.kind === model.kind))];
}
