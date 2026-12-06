import type { ButtonInteraction } from "discord.js";
import type { TextDisplayModalAccess } from "@/types/discord/embed";
import type { LlmRow } from "@/types/db/schema";
import type { ToolContext } from "@/types/tool/interfaces";
import { truncateForEmbedDescription } from "@/utils/discord/embedHelper";
import { formatProviderErrorDetail } from "@/utils/discord/stream/errorUi";
import { MODAL_COMPONENT_LIMIT, TEXT_DISPLAY_LIMIT } from "@/utils/discord/textDisplayModal";
import { NOTICE_CONFIG_HINT_KEY } from "@/constants/toolNotices";
import { localizer } from "@/utils/text/localizer";

export interface FallbackNoticeAttempt {
  modelCodename: string;
  errorDetail: string;
  fullError?: { detail: string; access: TextDisplayModalAccess };
}

export interface FallbackNotice {
  slot: number;
  successModelCodename: string;
  failures: FallbackNoticeAttempt[];
  offerPersonalFallbackOptOut: boolean;
}

// Characters reserved for the description text wrapping the failure list (slot/model prefix line),
// so the joined list plus that prefix stays within Discord's embed description limit.
const FAILURE_LIST_DESCRIPTION_RESERVE = 256;
const FULL_ERROR_SEPARATOR = "\n\n";

function buildFailureList(locale: string, failures: FallbackNoticeAttempt[]): string {
  const failureList = failures
    .map((failure, index) =>
      localizer(locale, "genai.fallback_used_failure_line", {
        index: index + 1,
        model: `\`${failure.modelCodename}\``,
        error_detail: failure.errorDetail,
      }),
    )
    .join("\n");

  // Cap the combined list to Discord's embed description limit; verbose provider messages across
  // several fallback failures can otherwise overflow the embed.
  return truncateForEmbedDescription(failureList, FAILURE_LIST_DESCRIPTION_RESERVE);
}

// Route lead models missing from the fallback list report the route's first slot because borrowing the failure count
// would name a slot absent from config.
export function resolveFallbackSlot(context: Pick<ToolContext, "tomoriState">, successModel: LlmRow): number {
  const configuredChainIndex = context.tomoriState.fallback_chain?.findIndex((entry) =>
    entry.kind === "llm"
      ? entry.model.llm_id === successModel.llm_id
      : entry.endpoint.model_ref_id === successModel.llm_id,
  );
  if (configuredChainIndex !== undefined && configuredChainIndex >= 0) {
    return configuredChainIndex + 1;
  }

  const configuredFallbackIndex =
    context.tomoriState.fallback_llms?.findIndex((llm) => llm.llm_id === successModel.llm_id) ?? -1;

  if (configuredFallbackIndex >= 0) {
    return configuredFallbackIndex + 1;
  }

  return 1;
}

export function describeFallbackDetails(locale: string, notice: FallbackNotice): string {
  return localizer(locale, "genai.fallback_used_details_description", {
    slot: notice.slot,
    success_model: notice.successModelCodename,
    failure_list: buildFailureList(locale, notice.failures),
  });
}

export function renderFallbackDetails(
  locale: string,
  notice: FallbackNotice,
  viewer: ButtonInteraction,
): { title: string; content: string[] } {
  const title = localizer(locale, "genai.fallback_used_title");
  const summary = describeFallbackDetails(locale, notice);
  const footer = [
    localizer(locale, NOTICE_CONFIG_HINT_KEY),
    ...(notice.offerPersonalFallbackOptOut ? [localizer(locale, "genai.fallback_used_personal_opt_out_footer")] : []),
  ]
    .map((line) => `-# ${line}`)
    .join("\n");
  const fullErrorBlocks = buildFullErrorBlocks(locale, notice, viewer, summary, footer);
  if (fullErrorBlocks.length === 0) return { title, content: [`${summary}\n\n${footer}`] };
  return { title, content: [summary, ...fullErrorBlocks, footer] };
}

// Each full error stays inside one text display so its code fence never splits, and the displays left after the
// summary and footer are shared evenly when more errors are visible than displays remain.
function buildFullErrorBlocks(
  locale: string,
  notice: FallbackNotice,
  viewer: ButtonInteraction,
  summary: string,
  footer: string,
): string[] {
  const visible = notice.failures.flatMap((failure, index) =>
    failure.fullError?.access.canOpen(viewer)
      ? [{ index: index + 1, model: failure.modelCodename, detail: failure.fullError.detail }]
      : [],
  );
  if (visible.length === 0) return [];

  const displaysUsed = Math.ceil(summary.length / TEXT_DISPLAY_LIMIT) + Math.ceil(footer.length / TEXT_DISPLAY_LIMIT);
  const errorsPerDisplay = Math.ceil(visible.length / (MODAL_COMPONENT_LIMIT - displaysUsed));
  const charsPerError = Math.floor(
    (TEXT_DISPLAY_LIMIT - (errorsPerDisplay - 1) * FULL_ERROR_SEPARATOR.length) / errorsPerDisplay,
  );
  const errors = visible.map(({ index, model, detail }) => {
    const heading = localizer(locale, "genai.fallback_used_full_error_heading", { index, model: `\`${model}\`` });
    return `${heading}\n${formatProviderErrorDetail(detail, charsPerError - heading.length - 1)}`;
  });

  const blocks: string[] = [];
  for (let start = 0; start < errors.length; start += errorsPerDisplay) {
    blocks.push(errors.slice(start, start + errorsPerDisplay).join(FULL_ERROR_SEPARATOR));
  }
  return blocks;
}
