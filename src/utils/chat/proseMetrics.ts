import { checkProse, recentPersonaReplies, RULESET_VERSION, type ProseHits } from "@/utils/chat/proseRules";
import type { RuleCheckOutcome } from "@/utils/chat/responseRuleCheck";
import type { DraftReviewResult, TurnUsageEntry } from "@/utils/chat/responseReview";
import type { ChatTurnContext, GenerationTurnResult } from "@/utils/chat/types";
import type { ResponseRuleCheckerRef } from "@/types/db/schema";
import { metricSampleRepository } from "@/utils/db/repositories/MetricSampleRepository";
import { containsCredential } from "@/utils/misc/logger";
import { normalizeProviderName } from "@/utils/provider/providerInfoRegistry";
import { SCENE_METADATA_SEPARATOR } from "@/utils/chat/sceneTurn";
import { resolveSupportedLocale } from "@/utils/text/localizer";

export interface DraftMeasurement {
  revision: boolean;
  checker: ResponseRuleCheckerRef["scope"] | "built_in";
  status: RuleCheckOutcome["status"];
  hits?: ProseHits;
  omitted: boolean;
  verdict: DraftReviewResult["status"] | "cancelled";
  categories?: Extract<DraftReviewResult, { status: "revise" }>["findings"][number]["category"][];
}

const groups = new Map<string, { model: string; locale: string; length: string; counts: Record<string, number> }>();
const words = new Intl.Segmenter(undefined, { granularity: "word" });

function replyLength(text: string) {
  let count = 0;
  for (const segment of words.segment(text)) {
    if (segment.isWordLike && ++count > 50) return "over_50";
  }
  return count < 10 ? "under_10" : "10_to_50";
}

function counters(model: string, locale: string, length: string) {
  const key = JSON.stringify([model, locale, length]);
  let group = groups.get(key);
  if (!group) {
    group = { model, locale, length, counts: {} };
    groups.set(key, group);
  }
  const { counts } = group;
  return (name: string, amount = 1) => {
    counts[name] = (counts[name] ?? 0) + amount;
  };
}

export function measureProse(context: ChatTurnContext, result: GenerationTurnResult) {
  const { llm, config } = context.tomoriState;
  const author = result.answeringAttempt?.modelCodename ?? llm.llm_codename;
  const model =
    normalizeProviderName(result.answeringAttempt?.providerName ?? llm.llm_provider) === "custom" ||
    !/^[a-zA-Z0-9~./:_-]{1,128}$/.test(author) ||
    /\d{17,}/.test(author) ||
    containsCredential(author)
      ? "other"
      : author;
  const locale = resolveSupportedLocale(context.locale);
  const review = context.responseReview;
  let deliveredLength: string | undefined;
  for (const reply of result.personaResponses) {
    const text = reply.text.split(SCENE_METADATA_SEPARATOR, 1)[0]?.trim();
    if (!text) continue;
    const prior =
      !context.isUserImpersonation && (review?.reviewItems ?? config.response_review_items).includes("history")
        ? (review?.rules.priorReplies ?? recentPersonaReplies(context.contextItems, reply.personaId))
        : [];
    deliveredLength = replyLength(text);
    const count = counters(model, locale, deliveredLength);
    count("delivered");
    for (const rule of Object.keys(checkProse(text, prior))) count(`delivered_${rule}`);
  }
  if (!review) return;
  const length = review.revisionDraft ? replyLength(review.revisionDraft) : (deliveredLength ?? "under_10");
  const count = counters(model, locale, length);
  count("drafting_turns");
  if (review.revisions) count("rewrites", review.revisions);
  const original = review.draftMeasurements.find((entry) => !entry.revision);
  for (const entry of review.draftMeasurements) {
    const stage = entry.revision ? "revision" : "draft";
    count(`${stage}_${entry.verdict}`);
    count(`${stage}_${entry.checker}_${entry.status}`);
    if (entry.omitted) count(`${stage}_evidence_omitted`);
    for (const category of entry.categories ?? []) count(`${stage}_finding_${category}`);
    for (const rule of Object.keys(entry.hits ?? {})) {
      count(`${stage}_${rule}`);
      if (entry.verdict === "revise") count(`${stage}_${rule}_revise`);
      if (entry.revision && original?.hits && rule in original.hits) count(`persisted_${rule}`);
    }
  }
  const record = (entry: TurnUsageEntry) => {
    const add = counters(model, locale, length);
    add(`${entry.kind}_input_tokens`, entry.usage.inputTokens);
    add(`${entry.kind}_output_tokens`, entry.usage.outputTokens);
  };
  for (const entry of review.usage) record(entry);
  const previous = review.usageRecorder;
  review.usageRecorder = (entry) => {
    previous?.(entry);
    record(entry);
  };
}

export async function flushProseMetrics(): Promise<void> {
  if (!groups.size) return;
  const samples = Array.from(groups.values(), ({ model, locale, length, counts }) => ({
    model,
    locale,
    length,
    ...counts,
  }));
  groups.clear();
  await metricSampleRepository.recordSample("response_prose", { ruleset_version: RULESET_VERSION, groups: samples });
}
