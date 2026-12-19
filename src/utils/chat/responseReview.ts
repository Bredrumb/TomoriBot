import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import {
  findProviderRequestDeniedError,
  reportProviderUsage,
  type ProviderUsageContext,
  getProviderRequestFailureCopy,
} from "@/utils/provider/providerUsage";
import type { ResponseReviewItem } from "@/constants/responseReview";
import { observeStopRequest } from "@/utils/discord/stream/stopRequests";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { ErrorContext } from "@/types/db/schema";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import type { SupportsStructuredOutput } from "@/types/provider/featureInterfaces";
import type { LLMProvider, ProviderConfig } from "@/types/provider/interfaces";
import type { PendingResponseLimit, PendingStreamResponse } from "@/types/stream/pendingResponse";
import type { ChatTurnContext, ToolHistoryEntry } from "@/utils/chat/types";
import { getChannelTurnAbortSignal, runUnderWatchdog, touchChannelLock } from "@/utils/chat/channelQueue";
import { MAX_PENDING_RESPONSE_BYTES, MAX_PENDING_RESPONSE_SEGMENTS } from "@/utils/discord/stream/constants";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import { containsCredential, log, sanitizeCredentialPayload } from "@/utils/misc/logger";
import { resolveCustomTextEndpointTarget } from "@/utils/provider/customEndpointService";
import { resolveChatMaxOutputTokens } from "@/utils/provider/maxOutputTokens";
import { resolveModelLimits } from "@/utils/provider/modelLimits";
import { normalizeProviderName } from "@/utils/provider/providerInfoRegistry";
import {
  formatStructuredRetryNote,
  resolveServerStructuredModel,
  type ResolvedServerStructuredModel,
} from "@/utils/provider/serverStructuredOutput";
import { localizer } from "@/utils/text/localizer";
import { charsToTokensText, type TokenUsage } from "@/utils/text/tokenEstimate";
import { redactToolParametersForStorage } from "@/utils/tools/toolParameterRedaction";
import { checkResponseRules, type RuleCheckState } from "@/utils/chat/responseRuleCheck";
import { recentPersonaReplies } from "@/utils/chat/proseRules";
import type { DraftMeasurement } from "@/utils/chat/proseMetrics";
import { sendStandardEmbed } from "@/utils/discord/embedHelper";
import { ColorCode } from "@/utils/misc/logger";
import { reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { isOperatorActionableProviderError } from "@/utils/provider/providerErrorClassification";

export const MAX_RESPONSE_REVISIONS = 1;
// Every revision is reviewed again, after the original candidate's review.
const MAX_RESPONSE_REVIEWS = MAX_RESPONSE_REVISIONS + 1;
export const MAX_TOOL_REVIEWS = 8;
export const MAX_TOOL_CORRECTIONS = 2;
const REVIEW_TIMEOUT_MS = 120000;
// Role and message framing the provider adds around the system and user prompts.
const PROMPT_FRAMING_TOKENS = 1024;
const RUBRIC_VERSION = "roleplay-response-v1";

const REPLY_FINDING_CATEGORIES = [
  "character",
  "voice",
  "initiative",
  "chemistry",
  "repetition",
  "continuity",
  "prose",
] as const;

function reviewResultSchema<const Categories extends readonly [string, ...string[]]>(categories: Categories) {
  const finding = z
    .object({
      category: z.enum(categories),
      problem: z.string().trim().min(1).max(300),
      direction: z.string().trim().min(1).max(300),
    })
    .strict();
  return z.discriminatedUnion("status", [
    z.object({ status: z.literal("pass") }).strict(),
    z.object({ status: z.literal("revise"), findings: z.array(finding).min(1).max(4) }).strict(),
    z.object({ status: z.literal("unavailable") }).strict(),
  ]);
}
export const draftReviewResultSchema = reviewResultSchema([...REPLY_FINDING_CATEGORIES, "tool_use"]);
// Even an unused `tool_use` enum value invites the reviewer to critique tool choice.
const replyOnlyReviewResultSchema = reviewResultSchema(REPLY_FINDING_CATEGORIES);
export type DraftReviewResult = z.infer<typeof draftReviewResultSchema>;

// Stray provider keys like findings are stripped on pass or unavailable so they do not void the review, while revise
// stays unedited.
function acceptReviewResult<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const status = (value as { status?: unknown }).status;
    return status === "pass" || status === "unavailable" ? { status } : value;
  }, schema);
}

export interface TurnUsageEntry {
  kind: "author" | "reviewer";
  model: string;
  source: "measured" | "estimated";
  usage: TokenUsage;
  credentialProvider?: string;
}

export interface ResponseReviewState {
  reviewerId: number | null;
  prompt: string;
  customPrompt: boolean;
  reviewItems: ResponseReviewItem[];
  rules: RuleCheckState;
  draftMeasurements: DraftMeasurement[];
  responseReviews: number;
  revisions: number;
  toolReviews: number;
  toolCorrections: number;
  toolRejections: Map<string, Extract<DraftReviewResult, { status: "revise" }>>;
  rejectedChains: Map<string, { correctionOpen: boolean; verdict: Extract<DraftReviewResult, { status: "revise" }> }>;
  unavailable: boolean;
  feedback?: Extract<DraftReviewResult, { status: "revise" }>;
  revisionDraft?: string;
  functionHistory: ToolHistoryEntry[];
  pending: PendingStreamResponse[];
  usage: TurnUsageEntry[];
  usageRecorder?: (entry: TurnUsageEntry) => void;
  verdict?: { identity: string; result: DraftReviewResult };
}

export function remainingPendingResponseLimit(state: ResponseReviewState): PendingResponseLimit {
  let bytes = 0;
  let segments = 0;
  for (const part of state.pending) {
    bytes += part.retainedBytes;
    segments += part.segments;
  }
  return {
    maxBytes: Math.max(0, MAX_PENDING_RESPONSE_BYTES - bytes),
    maxSegments: Math.max(0, MAX_PENDING_RESPONSE_SEGMENTS - segments),
  };
}

// Auxiliary usage is also sent to usageRecorder because late review calls can arrive after post-turn effects drain
// state.usage.
export function recordResponseReviewUsage(state: ResponseReviewState, entry: TurnUsageEntry): void {
  state.usage.push(entry);
  state.usageRecorder?.(entry);
}

export function createResponseReviewState(context: ChatTurnContext): ResponseReviewState | undefined {
  if (
    !context.currentPersona.config.response_drafting_enabled ||
    context.streamingContext.suppressTextOutput ||
    context.isUserImpersonation
  )
    return undefined;
  return {
    reviewerId: context.currentPersona.config.response_reviewer_llm_id,
    customPrompt: context.currentPersona.config.response_reviewer_prompt !== null,
    reviewItems: [...context.currentPersona.config.response_review_items],
    rules: { calls: 0 },
    draftMeasurements: [],
    prompt:
      context.currentPersona.config.response_reviewer_prompt ??
      localizer(context.locale, "commands.config.drafting.default_prompt"),
    responseReviews: 0,
    revisions: 0,
    toolReviews: 0,
    toolCorrections: 0,
    toolRejections: new Map(),
    rejectedChains: new Map(),
    unavailable: false,
    functionHistory: [],
    pending: [],
    usage: [],
  };
}

const OMITTED_TAGS = new Set([
  ContextItemTag.KNOWLEDGE_SERVER_EMOJIS,
  ContextItemTag.KNOWLEDGE_SERVER_STICKERS,
  ContextItemTag.KNOWLEDGE_PERSONA_SPRITES,
  ContextItemTag.KNOWLEDGE_VERBATIM_TOOL_DEFINITIONS,
  ContextItemTag.SYSTEM_FUNCTION_GUIDE,
]);

const PERSONA_TAGS = new Set([
  ContextItemTag.SYSTEM_PERSONALITY,
  ContextItemTag.SYSTEM_PERSONA_PROMPT,
  ContextItemTag.SYSTEM_INSTRUCTION_BLOCK,
  ContextItemTag.SPOKEN_REPLY_INSTRUCTION,
  ContextItemTag.SYSTEM_HUMANIZER_RULES,
  ContextItemTag.SYSTEM_CHANNEL_PROMPT,
]);

function reviewItemGroup(item: StructuredContextItem): ResponseReviewItem {
  if (item.metadataTag && PERSONA_TAGS.has(item.metadataTag)) return "persona";
  if (item.metadataTag === ContextItemTag.DIALOGUE_SAMPLE) return "examples";
  if (item.metadataTag === ContextItemTag.DIALOGUE_HISTORY) return "history";
  return "context";
}

// Media becomes text placeholders even for vision reviewers because fetching media and spending image tokens on up to
// ten reviews per turn is too costly.
const MEDIA_PLACEHOLDERS = {
  image: "[Image attached here. It is not shown to the reviewer.]",
  video: "[Video attached here. It is not shown to the reviewer.]",
} as const;

function projectItem(item: StructuredContextItem) {
  return {
    tag: item.metadataTag ?? "admitted_context",
    role: item.role,
    sender: item.sender,
    messageId: item.messageId,
    participants: item.participantReviewEvidence,
    text: item.participantReviewEvidence
      ? undefined
      : item.parts.map((part) => (part.type === "text" ? part.text : MEDIA_PLACEHOLDERS[part.type])).join("\n"),
  };
}
type ProjectedItem = ReturnType<typeof projectItem>;

export interface ProposedToolRequest {
  name: string;
  args: Record<string, unknown>;
}

interface ReviewerToolEntry {
  name: string;
  description?: string;
  parameters: string[];
}

// Tools are compacted to names, purposes, and parameter names because full schemas exceed the sanitizer depth cap and
// emit [TRUNCATED, voiding every packet.
function compactToolCatalog(tools: ProviderConfig["tools"] = []): ReviewerToolEntry[] {
  const describe = (definition: Record<string, unknown>): ReviewerToolEntry[] => {
    if (typeof definition.name !== "string") return [];
    const schema = (definition.parameters ?? definition.input_schema ?? definition.parametersJsonSchema) as
      | { properties?: Record<string, unknown> }
      | undefined;
    return [
      {
        name: definition.name,
        description: typeof definition.description === "string" ? definition.description : undefined,
        parameters: Object.keys(schema?.properties ?? {}),
      },
    ];
  };
  return tools.flatMap((tool) => {
    if (Array.isArray(tool.functionDeclarations))
      return (tool.functionDeclarations as Array<Record<string, unknown>>).flatMap(describe);
    if (tool.function && typeof tool.function === "object") return describe(tool.function as Record<string, unknown>);
    return describe(tool);
  });
}

type ReviewerPacketGap =
  | "review_inactive"
  | "candidate_credential"
  | "tool_arguments_redacted"
  | "unknown_tool"
  | "trigger_missing"
  | "persona_missing"
  | "reply_target_missing"
  | "evidence_over_budget"
  | "evidence_truncated";

export function buildReviewerPacket(
  context: ChatTurnContext,
  candidate: string,
  inputTokens: number,
  tools: ProviderConfig["tools"] = [],
  proposedCall?: ProposedToolRequest,
) {
  const state = context.responseReview;
  if (!state || (proposedCall && !state.reviewItems.includes("tools")))
    return "review_inactive" satisfies ReviewerPacketGap;
  if (containsCredential(candidate)) return "candidate_credential" satisfies ReviewerPacketGap;
  // Proposed speech stays in transient reviewer evidence because storage redaction would hide the prose being judged.
  if (
    proposedCall &&
    JSON.stringify(
      sanitizeCredentialPayload(
        proposedCall.name === "generate_voice_message"
          ? proposedCall.args
          : redactToolParametersForStorage(proposedCall.name, proposedCall.args),
        true,
      ),
    ) !== JSON.stringify(proposedCall.args)
  )
    return "tool_arguments_redacted" satisfies ReviewerPacketGap;
  const catalog = state.reviewItems.includes("tools") ? compactToolCatalog(tools) : [];
  if (proposedCall && !catalog.some((tool) => tool.name === proposedCall.name))
    return "unknown_tool" satisfies ReviewerPacketGap;
  const items = context.contextItems.filter((item) => !item.metadataTag || !OMITTED_TAGS.has(item.metadataTag));
  // A persona's own message pushes its leading `[System: ...]` blocks as a separate item before its
  // prose under the same ID, so the last match is the prose the reviewer needs.
  const findMessage = (id: string) =>
    items.findLast((item) => item.messageId === id || item.combinedMessageIds?.includes(id));
  const trigger = findMessage(context.message.id);
  const replyId = context.message.reference?.messageId;
  const replyTarget = replyId ? findMessage(replyId) : undefined;
  const persona = items.filter(
    (item) =>
      item.metadataTag === ContextItemTag.SYSTEM_PERSONALITY ||
      item.metadataTag === ContextItemTag.SYSTEM_PERSONA_PROMPT ||
      item.metadataTag === ContextItemTag.SYSTEM_INSTRUCTION_BLOCK ||
      item.metadataTag === ContextItemTag.SPOKEN_REPLY_INSTRUCTION,
  );
  if (!trigger) return "trigger_missing" satisfies ReviewerPacketGap;
  if (state.reviewItems.includes("persona") && !persona.length) return "persona_missing" satisfies ReviewerPacketGap;
  if (replyId && !replyTarget) return "reply_target_missing" satisfies ReviewerPacketGap;
  const selectedItems = items.filter((item) => state.reviewItems.includes(reviewItemGroup(item)));
  const functionHistory = state.reviewItems.includes("tools") ? state.functionHistory : [];
  const history = selectedItems.filter(
    (item) => item.metadataTag === ContextItemTag.DIALOGUE_HISTORY && item !== trigger && item !== replyTarget,
  );
  const admittedHistory = new Set(history.slice(-2));
  const samples = selectedItems.filter((item) => item.metadataTag === ContextItemTag.DIALOGUE_SAMPLE);
  const required = selectedItems.filter(
    (item) =>
      item !== trigger &&
      item !== replyTarget &&
      item.metadataTag !== ContextItemTag.DIALOGUE_HISTORY &&
      item.metadataTag !== ContextItemTag.DIALOGUE_SAMPLE,
  );
  const packet = {
    kind: proposedCall ? ("tool_call" as const) : ("response_text" as const),
    proposedCall: proposedCall
      ? { status: "not_executed", name: proposedCall.name, arguments: proposedCall.args }
      : undefined,
    personaName: context.currentPersona.persona_nickname,
    candidate: {
      status: state.pending.some((part) => part.truncation) ? "pending_cut_at_length_limit" : "pending",
      text: candidate,
    },
    trigger: sanitizeCredentialPayload(projectItem(trigger)) as ProjectedItem,
    replyTarget: replyTarget ? (sanitizeCredentialPayload(projectItem(replyTarget)) as ProjectedItem) : null,
    requirementsAndEvidence: required.map((item) => sanitizeCredentialPayload(projectItem(item)) as ProjectedItem),
    historicalDialogue: Array.from(
      admittedHistory,
      (item) => sanitizeCredentialPayload(projectItem(item)) as ProjectedItem,
    ),
    representativeDialogues: [] as ReturnType<typeof projectItem>[],
    availableTools: sanitizeCredentialPayload(catalog) as ReviewerToolEntry[],
    tools: functionHistory.map((entry) => ({
      name: entry.functionCall.name,
      arguments: sanitizeCredentialPayload(
        redactToolParametersForStorage(entry.functionCall.name, entry.functionCall.args ?? {}),
        true,
      ),
      outcome: sanitizeCredentialPayload(entry.functionResponse, true),
      status: "actual_outcome",
      imageOmitted: entry.imageMetadata ? true : undefined,
    })),
    revision: {
      count: state.revisions,
      toolCorrections: state.reviewItems.includes("tools") ? state.toolCorrections : undefined,
      findings: state.feedback?.findings ?? [],
    },
    coverage: {
      reviewItems: state.reviewItems,
      historyIncluded: admittedHistory.size,
      historyTotal: items.filter(
        (item) => item.metadataTag === ContextItemTag.DIALOGUE_HISTORY && item !== trigger && item !== replyTarget,
      ).length,
      samplesIncluded: 0,
      // Samples are user/model pairs and are admitted whole, so coverage counts pairs.
      samplesTotal: Math.ceil(items.filter((item) => item.metadataTag === ContextItemTag.DIALOGUE_SAMPLE).length / 2),
      media:
        [trigger, ...(replyTarget ? [replyTarget] : []), ...selectedItems].some((item) =>
          item.parts.some((part) => part.type !== "text"),
        ) || functionHistory.some((entry) => entry.imageMetadata)
          ? "placeholders"
          : "text_only",
      toolArguments: "redacted",
      omittedCatalogs: true,
    },
  };
  const fits = () => charsToTokensText(renderReviewerPrompt(packet).length) <= inputTokens;
  if (!fits()) return "evidence_over_budget" satisfies ReviewerPacketGap;
  if (JSON.stringify(packet).includes("[TRUNCATED")) return "evidence_truncated" satisfies ReviewerPacketGap;
  // Keep recent dialogue and complete user/model sample pairs; an oversized optional item is omitted.
  for (let index = 0; index < samples.length; index += 2) {
    const pair = samples
      .slice(index, index + 2)
      .map((item) => sanitizeCredentialPayload(projectItem(item)) as ReturnType<typeof projectItem>);
    packet.representativeDialogues.push(...pair);
    packet.coverage.samplesIncluded++;
    if (!fits()) {
      packet.representativeDialogues.splice(-pair.length);
      packet.coverage.samplesIncluded--;
    }
  }
  for (const item of history.slice(-24, -2).reverse()) {
    packet.historicalDialogue.unshift(sanitizeCredentialPayload(projectItem(item)) as ReturnType<typeof projectItem>);
    packet.coverage.historyIncluded++;
    if (!fits()) {
      packet.historicalDialogue.shift();
      packet.coverage.historyIncluded--;
    } else admittedHistory.add(item);
  }
  if (!proposedCall && !state.rules.priorReplies) {
    const dialogue = selectedItems.filter((item) => item === replyTarget || admittedHistory.has(item));
    state.rules.priorReplies = sanitizeCredentialPayload(
      recentPersonaReplies(dialogue, context.currentPersona.persona_id),
    ) as string[];
  }
  return packet;
}

export type ReviewerPacket = Exclude<ReturnType<typeof buildReviewerPacket>, ReviewerPacketGap>;

const section = (name: string, body: string, attributes = "") => `<${name}${attributes}>\n${body}\n</${name}>`;

function renderEvidenceItem(item: ProjectedItem): string {
  if (!item.participants) return item.text ?? "";
  const { channel, currentTime, timezone, participants } = item.participants;
  return [
    `Channel: ${channel}. Current time: ${currentTime} (${timezone}).`,
    ...participants.map((participant) => [`${participant.name}:`, ...participant.fields].join("\n")),
  ].join("\n");
}

// Fixed turn evidence precedes <coverage> and revision fields so subsequent reviews of the same turn reuse the
// provider's prompt-prefix cache.
export function renderReviewerPrompt(packet: ReviewerPacket, ruleEvidence?: unknown): string {
  const items = (list: ProjectedItem[]) => list.map(renderEvidenceItem).join("\n\n");
  const tools = packet.availableTools;
  const { coverage, revision } = packet;
  const findings = revision.findings.map(
    (finding) => `- [${finding.category}] ${finding.problem} Direction: ${finding.direction}`,
  );
  return [
    `Persona under review: ${packet.personaName}`,
    packet.requirementsAndEvidence.length
      ? section("persona_and_requirements", items(packet.requirementsAndEvidence))
      : "",
    packet.representativeDialogues.length
      ? section("representative_dialogues", items(packet.representativeDialogues))
      : "",
    packet.historicalDialogue.length ? section("recent_dialogue", items(packet.historicalDialogue)) : "",
    packet.replyTarget ? section("reply_target", renderEvidenceItem(packet.replyTarget)) : "",
    section("trigger", renderEvidenceItem(packet.trigger)),
    tools.length ? section("available_tools", JSON.stringify(tools)) : "",
    section(
      "coverage",
      `Selected review items: ${coverage.reviewItems.join(", ") || "draft only"}. Intentionally disabled context is not a defect. Recent dialogue: ${coverage.historyIncluded} of ${coverage.historyTotal} messages. Representative dialogues: ${coverage.samplesIncluded} of ${coverage.samplesTotal} pairs. Media: ${coverage.media}. Tool arguments: ${coverage.toolArguments}. Emoji, sticker and sprite catalogs omitted.`,
    ),
    packet.tools.length
      ? section(
          "earlier_tool_calls",
          packet.tools
            .map(
              (tool) =>
                `${tool.name} ${JSON.stringify(tool.arguments)}\nOutcome: ${JSON.stringify(tool.outcome)}${tool.imageOmitted ? `\n${MEDIA_PLACEHOLDERS.image}` : ""}`,
            )
            .join("\n\n"),
        )
      : "",
    section(
      "revision_state",
      findings.length ? findings.join("\n") : "No earlier findings.",
      ` revisions="${revision.count}"${revision.toolCorrections === undefined ? "" : ` tool_corrections="${revision.toolCorrections}"`}`,
    ),
    ruleEvidence === undefined
      ? ""
      : section(
          "prose_linter_report",
          typeof ruleEvidence === "string" ? ruleEvidence : JSON.stringify(ruleEvidence),
          ` advisory="true"`,
        ),
    packet.proposedCall
      ? section(
          "proposed_tool_call",
          `${packet.proposedCall.name} ${JSON.stringify(packet.proposedCall.arguments)}`,
          ` status="${packet.proposedCall.status}"`,
        )
      : "",
    packet.kind === "response_text"
      ? section("pending_candidate", packet.candidate.text, ` status="${packet.candidate.status}"`)
      : packet.candidate.text
        ? section("pending_narration", packet.candidate.text, ` status="${packet.candidate.status}"`)
        : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

async function resolveReviewer(
  context: ChatTurnContext,
  author: LLMProvider,
  config: ProviderConfig,
  failureContext: ErrorContext,
  onUnavailable: NonNullable<Parameters<typeof resolveServerStructuredModel>[4]>,
): Promise<ResolvedServerStructuredModel | { errorLogged: true } | null> {
  const review = context.responseReview;
  if (!review) return null;
  if (review.reviewerId === null) {
    if (
      !context.tomoriState.llm.supports_structoutput ||
      typeof (author as Partial<SupportsStructuredOutput>).callStructuredJSON !== "function"
    ) {
      onUnavailable({
        category: !context.tomoriState.llm.supports_structoutput ? "unsupported_model" : "unsupported_provider",
        modelId: context.tomoriState.llm.llm_id,
        model: context.tomoriState.llm.llm_codename,
        provider: context.tomoriState.llm.llm_provider,
      });
      return null;
    }
    return {
      capability: author as LLMProvider & SupportsStructuredOutput,
      state: context.tomoriState,
      apiKey: config.apiKey,
      usageContext: context.usageContext,
    };
  }
  return resolveServerStructuredModel(
    context.currentPersona,
    review.reviewerId,
    failureContext,
    "reviewer",
    onUnavailable,
  );
}

export function responseReviewCancelled(context: ChatTurnContext): boolean {
  return Boolean(
    getChannelTurnAbortSignal(context.channel.id)?.aborted || StreamOrchestrator.hasStopRequest(context.channel.id),
  );
}

async function reviewCandidate(
  context: ChatTurnContext,
  author: LLMProvider,
  config: ProviderConfig,
  proposedCall?: ProposedToolRequest,
): Promise<DraftReviewResult | { status: "cancelled" }> {
  const state = context.responseReview;
  if (!state) return { status: "unavailable" };
  if (responseReviewCancelled(context)) return { status: "cancelled" };
  const kind = proposedCall ? "tool_call" : "response_text";
  const started = Date.now();
  const correlation = randomUUID();
  let resolutionCategory = "registration_or_capability";
  let modelId: number | undefined;
  let model: string | undefined;
  let provider: string | undefined;
  let thinkingLevel: string | undefined;
  const trace = (outcome: string, extra: Record<string, unknown> = {}) =>
    log.info(
      `Response review ${JSON.stringify({
        correlation,
        candidateKind: kind,
        enabled: true,
        authorModel: context.tomoriState.llm.llm_codename,
        credentialSource: state.reviewerId === null ? context.textCredentialSource : "server",
        maxReviews: proposedCall ? MAX_TOOL_REVIEWS : MAX_RESPONSE_REVIEWS,
        maxToolCorrections: MAX_TOOL_CORRECTIONS,
        toolReviews: state.toolReviews,
        toolCorrections: state.toolCorrections,
        maxRevisions: MAX_RESPONSE_REVISIONS,
        rubric: RUBRIC_VERSION,
        outcome,
        modelId,
        model,
        provider,
        thinkingLevel,
        reviews: state.responseReviews,
        revisions: state.revisions,
        elapsedMs: Date.now() - started,
        ...extra,
      })}`,
    );
  // Unavailable holds for the rest of the turn; logging each skip keeps a later held reply
  // from looking reviewed when only the first failure was traced.
  if (state.unavailable) {
    trace("unavailable", { category: "earlier_in_turn" });
    return { status: "unavailable" };
  }
  const unavailable = async (
    category: string,
    failureKind?: "operation" | "configuration",
    httpStatus?: number,
  ): Promise<DraftReviewResult> => {
    state.unavailable = true;
    if (failureKind || category === "refusal")
      await reportProviderFailure({
        summary: "Response review unavailable",
        error: new Error("Reviewer operation failed"),
        errorType: "ResponseReviewError",
        expected:
          failureKind !== "operation" ||
          !isOperatorActionableProviderError({
            type: "api_error",
            message: category,
            code: httpStatus?.toString(),
            retryable: category === "timeout" || httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500),
          }),
        serverId: context.tomoriState.server_id,
        userId: context.triggererUserId,
        dimensions: { operation: kind, provider: provider ?? "unknown", category },
        metadata: {
          correlation,
          operation: kind,
          category,
          modelId,
          model,
          provider,
          httpStatus,
          elapsedMs: Date.now() - started,
        },
      });
    trace("unavailable", { category });
    return { status: "unavailable" };
  };
  const interrupted = new AbortController();
  const unobserve = observeStopRequest(context.channel.id, () => interrupted.abort());
  const turnSignal = getChannelTurnAbortSignal(context.channel.id);
  const timeout = AbortSignal.timeout(REVIEW_TIMEOUT_MS);
  const signal = AbortSignal.any([interrupted.signal, timeout, ...(turnSignal ? [turnSignal] : [])]);
  const cancelled = () => interrupted.signal.aborted || responseReviewCancelled(context);
  const wait = async <T>(work: Promise<T>): Promise<T | null> =>
    new Promise((resolve, reject) => {
      const abort = () => {
        signal.removeEventListener("abort", abort);
        resolve(null);
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      work
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", abort))
        .catch(() => undefined);
    });
  let requestScope: [context?: ProviderUsageContext] = [];
  let measurement: DraftMeasurement | undefined;
  try {
    const resolved = await runUnderWatchdog(context.channel.id, () =>
      wait(
        resolveReviewer(
          context,
          author,
          config,
          {
            errorType: "ResponseReviewError",
            metadata: { correlation, operation: kind, category: "credentials", reviewerId: state.reviewerId },
          },
          (failure) => {
            resolutionCategory = failure.category;
            modelId = failure.modelId;
            model = failure.model;
            provider = failure.provider;
          },
        ),
      ),
    );
    if (cancelled()) {
      trace("cancelled");
      return { status: "cancelled" };
    }
    if (timeout.aborted) return unavailable("timeout", "operation");
    if (!resolved) return unavailable(resolutionCategory, "configuration");
    if ("errorLogged" in resolved) return unavailable("credentials");
    requestScope = [resolved.usageContext];
    modelId = resolved.state.llm.llm_id;
    model = resolved.state.llm.llm_codename;
    provider = resolved.state.llm.llm_provider;
    thinkingLevel = resolved.state.config.thinking_level;
    const target = provider.startsWith("custom:")
      ? await runUnderWatchdog(context.channel.id, () => wait(resolveCustomTextEndpointTarget(resolved.state)))
      : null;
    if (cancelled()) {
      trace("cancelled");
      return { status: "cancelled" };
    }
    if (timeout.aborted) return unavailable("timeout", "operation");
    const limits = await runUnderWatchdog(context.channel.id, () => wait(resolveModelLimits(resolved.state)));
    if (cancelled()) {
      trace("cancelled");
      return { status: "cancelled" };
    }
    if (timeout.aborted || !limits) return unavailable("timeout", "operation");
    const window = limits.contextWindow;
    // The chat reply budget, not a verdict-sized one: a reasoning model spends its thinking from the
    // same allowance before it writes the JSON, so a small cap ends in empty content.
    const outputTokens = resolveChatMaxOutputTokens({
      provider: normalizeProviderName(provider),
      configured: resolved.state.config.llm_max_output_tokens,
      modelMaxOutputTokens: limits.maxOutputTokens,
      contextWindow: window,
    });
    const toolTask = proposedCall
      ? "Evaluate this exact normalized tool name, full arguments and target, including user-visible argument prose and pending narration. The author proposes one call at a time and sees each outcome before choosing the next, so a request with several parts arrives as several calls. Judge whether this call is a correct part of the admitted request, not whether it completes the request alone; a part no call has covered yet is not a defect of this call. Compare available definitions/alternatives and earlier tool calls; a review_rejected outcome did not execute. Identify a wrong target, invented argument, redundant completed action, changed retry of a rejected action that ignores its findings, or distracting choice with a concrete correction grounded in the admitted task and persona. A plausible reading of ambiguous user wording, such as a relative date or time, is correct unless admitted evidence contradicts it. Revise rejects execution; never provide replacement arguments for automatic execution."
      : "";
    const cutTask =
      !proposedCall && state.pending.some((part) => part.truncation)
        ? "A pending_cut_at_length_limit candidate stopped at the delivery length limit and will be delivered as cut. Judge the kept text; an abrupt ending alone never requires revision."
        : "";
    // Admins read the panel prompt as the whole instruction, so wrap no hidden protocol and append only situational
    // addenda.
    const systemPrompt = [state.prompt, toolTask, cutTask].filter(Boolean).join("\n\n");
    // An unknown window is trusted the way the author's own request trusts it; the provider rejects
    // an oversized prompt as an ordinary transport failure.
    const inputTokens = window
      ? window - outputTokens - charsToTokensText(systemPrompt.length) - PROMPT_FRAMING_TOKENS
      : Number.POSITIVE_INFINITY;
    const candidate = state.pending.map((part) => part.text).join("\n");
    const tools = proposedCall
      ? await runUnderWatchdog(context.channel.id, () =>
          wait(author.getTools(context.tomoriState, context.streamingContext)),
        )
      : state.reviewItems.includes("tools")
        ? config.tools
        : [];
    if (cancelled()) return { status: "cancelled" };
    if (timeout.aborted) return unavailable("timeout", "operation");
    const packet = buildReviewerPacket(context, candidate, inputTokens, tools ?? [], proposedCall);
    if (typeof packet === "string") return unavailable(packet);
    if (proposedCall && state.toolReviews >= MAX_TOOL_REVIEWS) return unavailable("tool_review_budget");
    if (!proposedCall && state.responseReviews >= MAX_RESPONSE_REVIEWS) {
      trace("exhausted");
      return { status: "pass" };
    }
    const binding = context.currentPersona.config.response_rule_checker_ref;
    const rules = proposedCall
      ? { status: "disabled" as const }
      : await runUnderWatchdog(context.channel.id, () =>
          wait(checkResponseRules(context.currentPersona.server_id, binding, candidate, state.rules, signal)),
        );
    if (cancelled() || rules?.status === "cancelled") return { status: "cancelled" };
    if (timeout.aborted || !rules) return unavailable("timeout", "operation");
    const ruleEvidence = "evidence" in rules ? rules.evidence : undefined;
    let userPrompt = renderReviewerPrompt(
      packet,
      ruleEvidence === undefined ? undefined : sanitizeCredentialPayload(ruleEvidence, true),
    );
    const omitted = rules.status === "report" && charsToTokensText(userPrompt.length) > inputTokens;
    if (omitted && !binding) userPrompt = renderReviewerPrompt(packet);
    const identity = createHash("sha256")
      .update(JSON.stringify([modelId, provider, model, userPrompt, systemPrompt]))
      .digest("hex");
    if (state.verdict?.identity === identity) return state.verdict.result;
    if (!proposedCall)
      measurement = {
        revision: state.revisions > 0,
        checker: binding?.scope ?? "built_in",
        status: rules.status,
        hits: rules.status === "report" ? rules.builtInHits : undefined,
        omitted,
        verdict: "unavailable",
      };
    if (omitted && binding) return unavailable("rule_evidence_budget");
    if (proposedCall) state.toolReviews++;
    else state.responseReviews++;
    trace("start", {
      estimatedInputTokens: charsToTokensText(userPrompt.length),
      outputTokens,
      coverage: packet.coverage,
      ruleStatus: rules.status,
    });
    // Info is hidden at the production default level, the same exposure as the author's request dump.
    log.info(
      `Response review prompt ${correlation}\n${section("system", systemPrompt)}\n${section("user", userPrompt)}`,
    );
    const resultSchema = state.reviewItems.includes("tools") ? draftReviewResultSchema : replyOnlyReviewResultSchema;
    const jsonSchema = z.toJSONSchema(resultSchema, { target: "openapi-3.0" });
    let usage: TokenUsage | undefined;
    const ask = (prompt: string, thinking: string | undefined) =>
      runUnderWatchdog(context.channel.id, () =>
        wait(
          withProviderUsageContext(resolved.usageContext, async () =>
            resolved.capability.callStructuredJSON(
              {
                apiKey: resolved.apiKey,
                model: resolved.state.llm.llm_codename,
                endpointUrl: target?.endpointUrl ?? undefined,
                textRequestFormat: target?.textRequestFormat,
                systemPrompt,
                userPrompt: prompt,
                temperature: resolved.state.config.llm_temperature,
                maxOutputTokens: outputTokens,
                thinkingLevel: thinking,
                schemaName: proposedCall ? "tool_review" : "response_review",
                privateOutput: true,
                correlationId: correlation,
                abortSignal: signal,
                onUsage: (reported) => {
                  usage = reported;
                  recordResponseReviewUsage(state, {
                    kind: "reviewer",
                    model: model ?? "",
                    source: "measured",
                    usage: reported,
                    credentialProvider: resolved.usageContext?.credentialProvider,
                  });
                  reportProviderUsage(resolved.usageContext, {
                    modelCodename: model ?? "",
                    costUsd: reported.costUsd,
                    inputTokens: reported.inputTokens,
                    outputTokens: reported.outputTokens,
                  });
                },
              },
              jsonSchema,
              acceptReviewResult(resultSchema),
            ),
          ),
        ),
      );
    let result = await ask(userPrompt, thinkingLevel);
    touchChannelLock(context.channel.id);
    if (cancelled()) {
      trace("cancelled", { usage });
      return { status: "cancelled" };
    }
    if (!result || timeout.aborted) return unavailable("timeout", "operation");
    // Retry once with reasoning off (reusing this review's count and deadline) because exhausted reasoning causes
    // empty replies.
    if (!result.success && result.failure === "malformed" && result.malformed) {
      trace("format_retry", { reason: result.malformed.reason, usage });
      result = await ask(
        `${userPrompt}

${section("format_retry", formatStructuredRetryNote(result.malformed))}`,
        "none",
      );
      touchChannelLock(context.channel.id);
      if (cancelled()) {
        trace("cancelled", { usage });
        return { status: "cancelled" };
      }
      if (!result || timeout.aborted) return unavailable("timeout", "operation");
    }
    if (!result.success) {
      const denied = findProviderRequestDeniedError(result.cause, resolved.usageContext);
      if (denied) throw denied;
    }
    if (!result.success)
      return unavailable(
        result.failure ?? "transport",
        result.failure !== "refusal" && result.failure !== "cancelled" ? "operation" : undefined,
        result.httpStatus,
      );
    log.info(`Response review reply ${correlation}\n${JSON.stringify(result.data, null, 2)}`);
    const validated = resultSchema.safeParse(result.data);
    if (!validated.success) return unavailable("malformed", "operation");
    state.verdict = { identity, result: validated.data };
    if (measurement) {
      measurement.verdict = validated.data.status;
      if (validated.data.status === "revise")
        measurement.categories = validated.data.findings.map((finding) => finding.category);
    }
    trace(validated.data.status, { usage });
    if (validated.data.status === "unavailable") state.unavailable = true;
    return validated.data;
  } catch (error) {
    if (cancelled()) {
      trace("cancelled");
      return { status: "cancelled" };
    }
    const denied = findProviderRequestDeniedError(error, ...requestScope);
    if (denied) {
      if (context.shouldSurfaceUserErrors && context.channel.isSendable() && !context.channel.partial) {
        await sendStandardEmbed(context.channel, context.locale, {
          ...getProviderRequestFailureCopy(denied, context.locale),
          color: ColorCode.ERROR,
        }).catch((sendError) => log.warn("Failed to send reviewer provider denial notice", sendError));
      }
      return unavailable("provider-denied");
    }
    return unavailable("operation", "operation");
  } finally {
    if (measurement) {
      if (cancelled()) measurement.verdict = "cancelled";
      state.draftMeasurements.push(measurement);
    }
    unobserve();
  }
}

export function reviewResponseCandidate(context: ChatTurnContext, author: LLMProvider, config: ProviderConfig) {
  return reviewCandidate(context, author, config);
}

export function toolRequestIdentity(request: ProposedToolRequest): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, entry]) => [key, canonical(entry)]),
      );
    return value;
  };
  return createHash("sha256")
    .update(JSON.stringify([request.name, canonical(request.args)]))
    .digest("hex");
}

export type ToolReviewOutcome =
  | Exclude<DraftReviewResult, { status: "revise" }>
  | { status: "cancelled" }
  | (Extract<DraftReviewResult, { status: "revise" }> & {
      correctionAllowed: boolean;
      // True only when blocked without review because the author already had no correction left, distinguishing a
      // repeat from a first final rejection.
      futile: boolean;
    });

// Only exact rejected calls stay blocked while a different call to the same tool gets fresh review, because one tool
// often serves multiple parts of a request.
export async function reviewToolCandidate(
  context: ChatTurnContext,
  author: LLMProvider,
  config: ProviderConfig,
  request: ProposedToolRequest,
): Promise<ToolReviewOutcome> {
  const state = context.responseReview;
  if (!state) return { status: "unavailable" };
  if (responseReviewCancelled(context)) return { status: "cancelled" };
  const identity = toolRequestIdentity(request);
  const chain = state.rejectedChains.get(request.name);
  const blocked = (verdict: Extract<DraftReviewResult, { status: "revise" }>): ToolReviewOutcome => {
    const futile = !chain?.correctionOpen;
    // A blocked repeat spends the open correction, so a model that ignores the rejection reaches a futile repeat.
    if (chain?.correctionOpen) {
      chain.correctionOpen = false;
      state.toolCorrections = Math.min(MAX_TOOL_CORRECTIONS, state.toolCorrections + 1);
    }
    state.toolRejections.set(identity, verdict);
    log.info(
      `Tool request blocked ${JSON.stringify({ futile, toolReviews: state.toolReviews, toolCorrections: state.toolCorrections })}`,
    );
    return { ...verdict, correctionAllowed: false, futile };
  };
  const previous = state.toolRejections.get(identity);
  if (previous) return blocked(previous);
  // Unavailable review cannot approve a changed form of a rejected action.
  if (chain && (state.unavailable || state.toolReviews >= MAX_TOOL_REVIEWS)) return blocked(chain.verdict);
  const correcting = chain?.correctionOpen === true && state.toolCorrections < MAX_TOOL_CORRECTIONS;
  if (chain) chain.correctionOpen = false;
  if (correcting) state.toolCorrections++;
  const verdict = await reviewCandidate(context, author, config, request);
  if (verdict.status === "revise") {
    const correctionAllowed =
      !correcting &&
      !state.unavailable &&
      state.toolReviews < MAX_TOOL_REVIEWS &&
      state.toolCorrections < MAX_TOOL_CORRECTIONS;
    state.toolRejections.set(identity, verdict);
    state.rejectedChains.set(request.name, { correctionOpen: correctionAllowed, verdict });
    return { ...verdict, correctionAllowed, futile: false };
  }
  if (chain && verdict.status === "unavailable") {
    state.toolRejections.set(identity, chain.verdict);
    return { ...chain.verdict, correctionAllowed: false, futile: false };
  }
  if (verdict.status === "pass") state.rejectedChains.delete(request.name);
  return verdict;
}

export function responseRevisionInstruction(state: ResponseReviewState): StructuredContextItem | undefined {
  if (!state.feedback || !state.revisionDraft) return undefined;
  return {
    role: "user",
    parts: [
      {
        type: "text",
        text: `[System: Your editor left notes on your draft post. Nothing in it has been sent yet. Rewrite the whole post as this character and apply every note. Keep the character's voice and every completed tool result. Do not repeat actions that already succeeded. Reply with the complete rewritten post only.\nDraft post: ${JSON.stringify(state.revisionDraft)}\nEditor notes: ${JSON.stringify(state.feedback.findings)}]`,
      },
    ],
  };
}
