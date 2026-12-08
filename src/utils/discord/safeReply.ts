import { RESTJSONErrorCodes } from "discord.js";
import { log } from "@/utils/misc/logger";

export function isUnknownInteractionError(error: unknown): boolean {
  return (error as { code?: unknown } | null | undefined)?.code === RESTJSONErrorCodes.UnknownInteraction;
}

export async function safeReply(promise: Promise<unknown>, context?: string): Promise<void> {
  try {
    await promise;
  } catch (err) {
    if (
      isUnknownInteractionError(err) ||
      (err as { code?: unknown } | null | undefined)?.code === RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged
    )
      return;
    log.warn(`safeReply: unexpected Discord error${context ? ` (${context})` : ""}`, err);
  }
}
