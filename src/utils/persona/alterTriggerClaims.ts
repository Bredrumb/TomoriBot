import type { StandardEmbedOptions } from "@/types/discord/embed";
import type { TomoriState } from "@/types/db/schema";
import { formatTriggerList } from "@/utils/persona/importSummary";
import { localizer } from "@/utils/text/localizer";
import { dedupeTriggerWords, normalizeTriggerWord, selectUnclaimedTriggerWords } from "@/utils/text/triggerWords";

export interface TakenTriggerWord {
  trigger: string;
  ownerNickname: string;
}

export interface AlterTriggerClaim {
  triggers: string[];
  taken: TakenTriggerWord[];
}

// Base trigger words belong to the main persona even when its own list omits them, because the loader keeps them
// on main.
export function claimAlterTriggerWords(
  candidates: readonly string[],
  personas: readonly Pick<TomoriState, "persona_nickname" | "trigger_words">[],
  main: { nickname: string; baseTriggerWords: readonly string[] },
): AlterTriggerClaim {
  const ownerByKey = new Map<string, string>();
  const claim = (trigger: string, ownerNickname: string) => {
    const key = normalizeTriggerWord(trigger);
    if (key.length > 0 && !ownerByKey.has(key)) ownerByKey.set(key, ownerNickname);
  };
  for (const trigger of main.baseTriggerWords) claim(trigger, main.nickname);
  for (const persona of personas) {
    for (const trigger of persona.trigger_words ?? []) claim(trigger, persona.persona_nickname);
  }

  const triggers = selectUnclaimedTriggerWords(candidates, ownerByKey.keys(), { lowercase: false });
  const taken = dedupeTriggerWords(candidates, { lowercase: false }).flatMap((trigger) => {
    const ownerNickname = ownerByKey.get(normalizeTriggerWord(trigger));
    return ownerNickname === undefined ? [] : [{ trigger, ownerNickname }];
  });
  return { triggers, taken };
}

export function buildNoAlterTriggersRefusal(
  locale: string,
  taken: readonly TakenTriggerWord[],
  retryKey: "commands.persona.import.alter_no_triggers_retry" | "commands.persona.import_now.no_triggers_retry",
): Pick<StandardEmbedOptions, "titleKey" | "description"> {
  const paragraphs = [localizer(locale, "commands.persona.import.alter_no_triggers_description")];
  if (taken.length > 0) {
    const items = taken.map(({ trigger, ownerNickname }) =>
      localizer(locale, "commands.persona.import.alter_no_triggers_taken_item", { trigger, persona: ownerNickname }),
    );
    paragraphs.push(
      localizer(locale, "commands.persona.import.alter_no_triggers_taken", {
        triggers: formatTriggerList(locale, items),
      }),
    );
  }
  paragraphs.push(localizer(locale, retryKey));
  return { titleKey: "commands.persona.import.alter_no_triggers_title", description: paragraphs.join("\n\n") };
}
