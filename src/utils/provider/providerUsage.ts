import { AsyncLocalStorage } from "node:async_hooks";
import type { ToolContext, ToolResult } from "@/types/tool/interfaces";
import { ColorCode, log } from "@/utils/misc/logger";
import type { TokenUsage } from "@/utils/text/tokenEstimate";
import type { StoredCredentialActivity } from "@/utils/security/apiKeyRetention";

declare const providerUsageContextBrand: unique symbol;

export interface ProviderUsageContext {
  readonly storedCredentialActivity?: StoredCredentialActivity;
  readonly [providerUsageContextBrand]?: never;
  readonly credentialProvider?: string;
  readonly credentialScope?: "server" | "personal";
}

const requestUsageContext = new AsyncLocalStorage<{
  context?: ProviderUsageContext;
  activity?: StoredCredentialActivity;
}>();

export function withProviderUsageContext<T>(
  context: ProviderUsageContext | undefined,
  execute: () => T,
  activity = context?.storedCredentialActivity,
): T {
  return requestUsageContext.run({ context, activity }, execute);
}

export function currentProviderUsageContext(): ProviderUsageContext | undefined {
  return requestUsageContext.getStore()?.context;
}

export function currentStoredCredentialActivity(): StoredCredentialActivity | undefined {
  return requestUsageContext.getStore()?.activity;
}

export type ProviderUsageSurface = "text" | "voice_call";

export interface ProviderUsageReport {
  surface?: ProviderUsageSurface;
  modelCodename: string;
  costUsd: number | null | undefined;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  // Single-request billing identifier so repeated job polls record usage only once.
  providerRequestId?: string | null;
}

export type ProviderUsageReporter = (
  context: ProviderUsageContext,
  report: ProviderUsageReport,
) => void | Promise<void>;

let usageReporter: ProviderUsageReporter | undefined;

export function registerProviderUsageReporter(reporter: ProviderUsageReporter): () => void {
  const previous = usageReporter;
  usageReporter = reporter;
  return () => {
    if (usageReporter === reporter) usageReporter = previous;
  };
}

export function reportProviderUsage(
  context: ProviderUsageContext | null | undefined,
  report: ProviderUsageReport,
): void {
  if (!context || !usageReporter) return;
  try {
    const pending = usageReporter(context, report);
    if (pending) void pending.catch((error: unknown) => log.warn("Failed to report provider usage", error));
  } catch (error) {
    log.warn("Failed to report provider usage", error);
  }
}

export function createProviderUsageRecorder(
  context: ProviderUsageContext | null | undefined,
  modelCodename: string,
  surface?: ProviderUsageSurface,
): ((usage: TokenUsage) => void) | undefined {
  return context
    ? (usage) => reportProviderUsage(context, { modelCodename, ...usage, costUsd: usage.costUsd, surface })
    : undefined;
}

export interface ProviderRequestFailureCopy {
  titleKey: string;
  description: string;
}

export class ProviderRequestDeniedError extends Error {
  readonly deferNotice: boolean;

  constructor(
    public readonly usageContext: ProviderUsageContext | undefined,
    public readonly render: (locale: string, forFallback: boolean) => ProviderRequestFailureCopy,
    options?: ErrorOptions & { deferNotice?: boolean },
  ) {
    super("Provider request denied", options);
    this.name = "ProviderRequestDeniedError";
    this.deferNotice = options?.deferNotice ?? false;
  }
}

export type ProviderRequestDenialTranslator = (
  error: unknown,
  context: ProviderUsageContext,
) => ProviderRequestDeniedError | null;

let denialTranslator: ProviderRequestDenialTranslator | undefined;

export function registerProviderRequestDenialTranslator(translator: ProviderRequestDenialTranslator): () => void {
  const previous = denialTranslator;
  denialTranslator = translator;
  return () => {
    if (denialTranslator === translator) denialTranslator = previous;
  };
}

export function findProviderRequestDeniedError(
  error: unknown,
  ...scope: [context?: ProviderUsageContext | null]
): ProviderRequestDeniedError | null {
  const [context] = scope;
  const scoped = scope.length > 0;
  const pending = [error];
  const visited = new Set<object>();
  let hasDenial = false;
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || typeof current !== "object" || visited.has(current)) continue;
    visited.add(current);
    if (current instanceof ProviderRequestDeniedError) {
      hasDenial = true;
      if (!scoped || current.usageContext === (context ?? undefined)) return current;
    }
    if ("cause" in current) pending.push(current.cause);
    if ("originalError" in current) pending.push(current.originalError);
  }
  if (hasDenial || !context || !denialTranslator) return null;
  const translated = denialTranslator(error, context);
  return translated?.usageContext === context ? translated : null;
}

export function getProviderRequestFailureCopy(
  error: ProviderRequestDeniedError,
  locale: string,
  forFallback = false,
): ProviderRequestFailureCopy {
  return error.render(locale, forFallback);
}

export async function notifyProviderToolFailure(
  context: ToolContext,
  error: ProviderRequestDeniedError,
): Promise<ToolResult> {
  const copy = getProviderRequestFailureCopy(error, context.locale);
  const notice = { ...copy, color: ColorCode.ERROR };
  if (!context.isUserImpersonation) {
    // Lazy because the embed helper's import graph reaches provider consumers that import this module.
    if (!context.suppressFailureNotices) {
      const { sendStandardEmbed } = await import("@/utils/discord/embedHelper");
      await sendStandardEmbed(context.channel, context.locale, notice).catch((sendError) =>
        log.warn("Failed to send provider request denial notice", sendError),
      );
    } else if (context.mirrorSuppressedNotices) {
      const { routeHiddenToolNotice } = await import("@/utils/discord/toolProgressNotice");
      await routeHiddenToolNotice(context, { ...notice, configHint: false }, "Provider request denial notice");
    }
  }
  return {
    success: false,
    error: copy.description,
    failure: { code: "provider_request_denied", reason: copy.description, suggestedActions: [] },
  };
}
