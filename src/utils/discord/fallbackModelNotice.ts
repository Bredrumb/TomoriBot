import type { ButtonInteraction } from "discord.js";
import type { RestrictedDetailModal, TextDisplayModalAccess } from "@/types/discord/embed";
import type { LlmRow } from "@/types/db/schema";
import type { ToolContext } from "@/types/tool/interfaces";
import { truncateForEmbedDescription } from "@/utils/discord/embedHelper";
import { formatProviderErrorDetail } from "@/utils/discord/stream/errorUi";
import { TEXT_DISPLAY_LIMIT } from "@/utils/discord/textDisplayModal";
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
const BLOCK_SEPARATOR = "\n\n";
// A provider error cut below this many characters is too short to diagnose, so its room goes to the others instead.
const MIN_FULL_ERROR_CHARS = 200;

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

export function describeSilentFailure(locale: string, failures: FallbackNoticeAttempt[]): string {
  return localizer(locale, "genai.silent_failure_description", {
    failure_list: buildFailureList(locale, failures),
  });
}

export function renderFallbackDetails(
  locale: string,
  notice: FallbackNotice,
  viewer: ButtonInteraction,
): { title: string; content: string } {
  const summary = describeFallbackDetails(locale, notice);
  const footer = [
    localizer(locale, NOTICE_CONFIG_HINT_KEY),
    ...(notice.offerPersonalFallbackOptOut ? [localizer(locale, "genai.fallback_used_personal_opt_out_footer")] : []),
  ]
    .map((line) => `-# ${line}`)
    .join("\n");
  const budget = TEXT_DISPLAY_LIMIT - summary.length - footer.length - BLOCK_SEPARATOR.length;
  return {
    title: localizer(locale, "genai.fallback_used_title"),
    content: [summary, ...renderVisibleFullErrors(locale, notice.failures, viewer, budget), footer].join(
      BLOCK_SEPARATOR,
    ),
  };
}

export function buildFailureDetailModal(failures: FallbackNoticeAttempt[]): RestrictedDetailModal | undefined {
  const accesses = failures.flatMap((failure) => (failure.fullError ? [failure.fullError.access] : []));
  const lastAccess = accesses.at(-1);
  if (!lastAccess) return undefined;
  return {
    content: (locale, viewer) =>
      renderVisibleFullErrors(locale, failures, viewer, TEXT_DISPLAY_LIMIT).join(BLOCK_SEPARATOR),
    access: {
      canOpen: (viewer) => accesses.some((access) => access.canOpen(viewer)),
      // A server route runs after any personal route, so the last failure's denial names the wider audience.
      deniedKey: lastAccess.deniedKey,
    },
  };
}

function renderVisibleFullErrors(
  locale: string,
  failures: FallbackNoticeAttempt[],
  viewer: ButtonInteraction,
  budget: number,
): string[] {
  const visible = failures.flatMap((failure, index) =>
    failure.fullError?.access.canOpen(viewer)
      ? [
          {
            heading: localizer(locale, "genai.fallback_used_full_error_heading", {
              index: index + 1,
              model: `\`${failure.modelCodename}\``,
            }),
            detail: failure.fullError.detail,
          },
        ]
      : [],
  );
  return buildFullErrorBlocks(visible, budget);
}

function buildFullErrorBlocks(errors: Array<{ heading: string; detail: string }>, budget: number): string[] {
  const sized = errors.map(({ heading, detail }) => {
    const full = formatProviderErrorDetail(detail);
    const overhead = BLOCK_SEPARATOR.length + heading.length + 1;
    const need = overhead + full.length;
    return {
      heading,
      detail,
      full,
      overhead,
      need,
      floor: Math.min(need, overhead + MIN_FULL_ERROR_CHARS),
      allocation: 0,
    };
  });
  for (let shown = sized.length; shown > 0; shown--) {
    const candidates = sized.slice(0, shown);
    let remaining = budget;
    for (const [position, error] of candidates.toSorted((a, b) => a.need - b.need).entries()) {
      error.allocation = Math.min(error.need, Math.floor(remaining / (shown - position)));
      remaining -= error.allocation;
    }
    if (candidates.every((error) => error.allocation >= error.floor)) {
      return candidates.map(
        ({ heading, detail, full, overhead, need, allocation }) =>
          `${heading}\n${allocation >= need ? full : formatProviderErrorDetail(detail, allocation - overhead)}`,
      );
    }
  }
  return [];
}
