import type { ToolContext, ToolResult } from "@/types/tool/interfaces";
import { isSearxngConfigured } from "@/tools/restAPIs/searxng/searxngService";
import { sendStandardEmbed } from "@/utils/discord/embedHelper";
import { buildToolPersonaPostContext } from "@/utils/discord/webhook/toolPersonaDelivery";
import { ColorCode, log } from "@/utils/misc/logger";
import { reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { localizer } from "@/utils/text/localizer";
import { BraveEngine } from "./braveEngine";
import { SearxngEngine } from "./searxngEngine";
import { OpenRouterEngine } from "@/tools/webSearch/openrouterEngine";
import { getSearchCategoryLabel } from "./categoryMetadata";
import type { SearchCategory, WebSearchEngine, WebSearchEngineFailure, WebSearchEngineName } from "./types";

interface FailedEngine extends Partial<WebSearchEngineFailure> {
  engine: WebSearchEngineName;
  error: string;
}

const NEEDS_SETUP_NOTICE = {
  titleKey: "general.errors.web_search_needs_setup.title",
  descriptionKey: "general.errors.web_search_needs_setup.description",
};
const FAILED_NOTICE = {
  titleKey: "general.errors.web_search_failed.title",
  descriptionKey: "general.errors.web_search_failed.description",
};

// Engines are stateless, so one shared chain instance is safely reused across all tool invocations.
const ENGINE_CHAIN: readonly WebSearchEngine[] = [new BraveEngine(), new SearxngEngine(), new OpenRouterEngine()];

function isCredentialRefusal({ failure, status }: FailedEngine): boolean {
  return failure === "missing_key" || status === 401 || status === 402 || status === 403;
}

// Credential or credit refusals, rate limits and empty results are expected, so they do not trigger outage reporting.
function isExpectedFailure(failed: FailedEngine): boolean {
  return isCredentialRefusal(failed) || failed.status === 429 || failed.failure === "empty_results";
}

async function postNotice(context: ToolContext, notice: typeof NEEDS_SETUP_NOTICE): Promise<string> {
  if (!context.suppressProgressNotices) {
    await sendStandardEmbed(
      context.channel,
      context.locale,
      { ...notice, color: ColorCode.WARN },
      buildToolPersonaPostContext(context, context.tomoriState),
    ).catch((error) => log.warn("Failed to send web search notice (non-fatal)", error as Error));
  }
  return localizer(context.locale, notice.descriptionKey);
}

async function explainFailedSearch(
  query: string,
  category: SearchCategory,
  context: ToolContext,
  failures: readonly FailedEngine[],
  categoryUnsupported: boolean,
): Promise<string> {
  // Brave posts its own notice for a rejected key, so another one here would repeat it.
  if (failures.some(({ engine, failure }) => engine === "brave" && failure === "missing_key")) {
    return localizer(context.locale, NEEDS_SETUP_NOTICE.descriptionKey);
  }
  // SearXNG has no key to refuse, so a configured one that cannot search is an outage, even when a failed health check
  // kept it out of `failures`.
  if (!categoryUnsupported && !isSearxngConfigured() && failures.every(isCredentialRefusal)) {
    return await postNotice(context, NEEDS_SETUP_NOTICE);
  }
  if (failures.length > 0 && failures.every(({ failure }) => failure === "empty_results")) {
    return `No results found for "${query}".`;
  }
  if (category === "text") return await postNotice(context, FAILED_NOTICE);

  return localizer(context.locale, "tools.search.category_unavailable_description", {
    category: getSearchCategoryLabel(context.locale, category),
  });
}

export async function executeWebSearchWithFallback(
  query: string,
  category: SearchCategory,
  context: ToolContext,
  count?: number,
): Promise<ToolResult> {
  let lastError: string | undefined;
  let categoryUnsupported = false;
  const failures: FailedEngine[] = [];
  const searchContext: ToolContext = {
    ...context,
    progressNoticeState: context.progressNoticeState ?? { attempted: false },
  };

  for (const engine of ENGINE_CHAIN) {
    if (context.abortSignal?.aborted) break;
    if (!(await engine.available(context))) continue;
    if (context.abortSignal?.aborted) break;
    if (!engine.supportsCategory(category)) {
      categoryUnsupported = true;
      continue;
    }

    log.info(`web_search dispatch: trying engine "${engine.name}" for category="${category}"`);

    try {
      const result = await engine.search(query, category, searchContext, count);
      if (result.endTurn) return result;
      if (context.abortSignal?.aborted) break;
      if (result.failure?.code === "provider_request_denied") return result;
      if (result.success) {
        log.success(`web_search dispatch: engine "${engine.name}" succeeded`);
        return result;
      }
      lastError = result.error ?? result.message ?? `${engine.name} returned unsuccessful result`;
      log.warn(`web_search dispatch: engine "${engine.name}" failed: ${lastError}`);
      const { failure, status } = (result.data ?? {}) as Partial<WebSearchEngineFailure>;
      failures.push({ engine: engine.name, error: lastError, failure, status });
    } catch (error) {
      lastError = (error as Error).message;
      log.warn(`web_search dispatch: engine "${engine.name}" threw: ${lastError}`);
      failures.push({ engine: engine.name, error: lastError });
    }
  }

  if (context.abortSignal?.aborted) {
    return { success: false, error: "Web search was cancelled." };
  }

  // A category no available engine serves is the expected "unavailable" reply, so only a chain whose
  // every attempted engine failed is reported.
  if (failures.length > 0) {
    await reportProviderFailure({
      summary: "Every web search engine failed",
      errorType: "WebSearchFailed",
      error: undefined,
      expected: failures.every(isExpectedFailure),
      detail: failures.map(({ engine, error }) => `${engine}: ${error}`).join("; "),
      serverId: context.tomoriState.server_id,
      userId: context.internalUserId ?? null,
      dimensions: { operation: "web-search", category, attempted: failures.length },
    });
  }

  return {
    success: false,
    error: lastError ?? `No engine available for category "${category}"`,
    message: await explainFailedSearch(query, category, context, failures, categoryUnsupported),
  };
}
