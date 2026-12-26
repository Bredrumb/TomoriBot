import { RESTJSONErrorCodes } from "discord.js";
import { log } from "@/utils/misc/logger";

export function isUnknownInteractionError(error: unknown): boolean {
  return (error as { code?: unknown } | null | undefined)?.code === RESTJSONErrorCodes.UnknownInteraction;
}

export function isAlreadyAcknowledgedError(error: unknown): boolean {
  return (
    (error as { code?: unknown } | null | undefined)?.code === RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged
  );
}

export function interactionRejection(error: unknown) {
  if (!isUnknownInteractionError(error) && !isAlreadyAcknowledgedError(error)) return null;
  const { code, status, interactionAgeAtRequestMs, requestDurationMs } = error as {
    code: number;
    status?: number;
    interactionAgeAtRequestMs?: number;
    requestDurationMs?: number;
  };
  return { code, status, interactionAgeAtRequestMs, requestDurationMs };
}

export async function safeReply(promise: Promise<unknown>, context?: string): Promise<void> {
  try {
    await promise;
  } catch (err) {
    if (isUnknownInteractionError(err) || isAlreadyAcknowledgedError(err)) return;
    log.warn(`safeReply: unexpected Discord error${context ? ` (${context})` : ""}`, err);
  }
}
