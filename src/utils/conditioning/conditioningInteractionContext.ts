import { escapeMarkdown } from "discord.js";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import {
  CONDITIONING_ACTION_LOCALE_KEYS,
  CONDITIONING_ACTION_TYPES,
  getConditioningContextPastParticiple,
  normalizeConditioningReason,
  type ConditioningActionKey,
} from "@/utils/conditioning/conditioning";
import { localizer } from "@/utils/text/localizer";

export const CONDITIONING_INTERACTION_RESPONSE_TEMPLATE =
  "{{if tool:interact_with_target}}You may use {conditioning_interaction_tool} to return the gesture.{{/if}}";

export function buildConditioningInteractionEvent(params: {
  locale: string;
  actorName: string;
  targetName: string;
  action: ConditioningActionKey;
  reason: string;
  food?: string;
  messageId: string;
}): StructuredContextItem {
  const action = getConditioningContextPastParticiple(CONDITIONING_ACTION_TYPES[params.action], params.action);
  const food = params.action === "feed" && params.food ? ` with ${normalizeConditioningReason(params.food)}` : "";
  const reason = params.reason ? `: ${params.reason}` : "";
  const keys = CONDITIONING_ACTION_LOCALE_KEYS[params.action];
  const description = localizer(
    params.locale,
    params.reason ? keys.embed_description_with_reason : keys.embed_description,
    {
      user: params.actorName,
      bot: params.targetName,
      food_text: params.food ? ` \`${params.food}\`` : "",
      reason: escapeMarkdown(params.reason),
    },
  );
  return {
    role: "user",
    metadataTag: ContextItemTag.DIALOGUE_HISTORY,
    messageId: params.messageId,
    completionText: `*${params.actorName} just ${action} ${params.targetName}${food}${reason}.*`,
    parts: [
      {
        type: "text",
        text: `[System: ${description}]`,
      },
    ],
  };
}
