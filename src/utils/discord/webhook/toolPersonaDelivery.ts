import type { TomoriState } from "@/types/db/schema";
import { isIdentityImpersonation } from "@/utils/chat/impersonationIdentity";
import type { ToolContext } from "@/types/tool/interfaces";
import type { SendableChannel } from "@/utils/discord/resolveSendableChannel";
import {
  type PersonaPostAppearance,
  type PersonaPostContext,
  type PersonaPostOutcome,
  type PersonaPostPayload,
  sendPersonaPost,
} from "@/utils/discord/webhook/personaPost";

export function buildToolPersonaPostContext(
  context: ToolContext,
  persona: TomoriState,
  destination: SendableChannel = context.channel as SendableChannel,
): PersonaPostContext {
  return {
    channel: destination,
    persona,
    deliveryMode:
      context.deliveryMode ??
      context.streamContext?.deliveryMode ??
      (isIdentityImpersonation(context) ? "user_impersonation" : "persona"),
    webhook: context.webhook,
    impersonatedIdentity: context.personaUsername
      ? {
          username: context.personaUsername,
          avatarUrl: context.personaAvatarUrl,
          avatarDataUri: context.personaAvatarUrl?.startsWith("data:image/") ? context.personaAvatarUrl : undefined,
        }
      : undefined,
    locale: context.locale,
    deliveryState: context.streamContext?.deliveryState,
    abortSignal: context.abortSignal ?? context.streamContext?.abortSignal,
    isExecutionCancelled: context.isExecutionCancelled,
    deliveryReceipts: context.streamContext?.deliveryReceipts,
  };
}

export function sendToolPersonaPost(
  context: ToolContext,
  persona: TomoriState,
  payload: PersonaPostPayload,
  options?: { destination?: SendableChannel; appearance?: PersonaPostAppearance },
): Promise<PersonaPostOutcome> {
  return sendPersonaPost(
    { ...buildToolPersonaPostContext(context, persona, options?.destination), appearance: options?.appearance },
    payload,
  );
}
