import type { LlmRow } from "../../types/db/schema";
import { log } from "../misc/logger";
import { z } from "zod";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";
import { cachedLlmCount, readCachedLlm, readCachedLlms, replaceCachedLlms } from "@/utils/cache/llmCacheStore";
import { broadcastInvalidation, registerInvalidation } from "@/utils/cache/invalidationBus";
import { clearTomoriStateEntries } from "@/utils/cache/tomoriStateCacheStore";
import { clearChannelLlmCache } from "@/utils/cache/channelLlmCacheStore";

let cacheGeneration = 0;
let cacheWarmupStarted = false;

export async function initializeLLMCache(): Promise<void> {
  cacheWarmupStarted = true;
  try {
    const generation = cacheGeneration;
    log.info("Initializing LLM configuration cache...");

    const llms = await llmModelRepo.loadAvailableLlms(true);
    if (generation !== cacheGeneration) return;

    if (!llms || llms.length === 0) {
      replaceCachedLlms([]);
      log.warn("No LLM configurations found in database");
      return;
    }

    replaceCachedLlms(llms as LlmRow[]);

    const providerCounts = new Map<string, number>();
    for (const llm of llms) {
      const count = providerCounts.get(llm.llm_provider) || 0;
      providerCounts.set(llm.llm_provider, count + 1);
    }

    const providerStats = Array.from(providerCounts.entries())
      .map(([provider, count]) => `${provider}: ${count}`)
      .join(", ");

    log.success(`LLM cache initialized with ${cachedLlmCount()} models (${providerStats})`);
  } catch (error) {
    log.error("Failed to initialize LLM configuration cache:", error as Error);
  }
}

function refreshLlmCatalogCaches(): Promise<void> {
  cacheGeneration++;
  replaceCachedLlms([]);
  clearTomoriStateEntries();
  clearChannelLlmCache();
  return initializeLLMCache();
}

export async function invalidateLlmCatalogCaches(): Promise<void> {
  const refresh = refreshLlmCatalogCaches();
  broadcastInvalidation("llmCatalog", [[]]);
  await refresh;
}

function refreshOnInvalidation(): void {
  void refreshLlmCatalogCaches();
}

function refreshOnResubscribe(): void {
  if (cacheWarmupStarted) refreshOnInvalidation();
}

registerInvalidation("llmCatalog", z.tuple([]), refreshOnInvalidation, refreshOnResubscribe);

export function getCachedLLM(llmId: number): LlmRow | undefined {
  return readCachedLlm(llmId);
}

export function getCachedDefaultLLM(provider: string): LlmRow | undefined {
  const normalizedProvider = provider.toLowerCase();
  return readCachedLlms().find((llm) => llm.llm_provider.toLowerCase() === normalizedProvider && llm.is_default);
}

export function isLLMCacheReady(): boolean {
  return cachedLlmCount() > 0;
}

export function getLLMCacheSize(): number {
  return cachedLlmCount();
}
