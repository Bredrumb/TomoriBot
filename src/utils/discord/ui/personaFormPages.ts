import { createHash } from "node:crypto";
import { ButtonStyle, ComponentType, type ButtonComponentData, type ComponentInContainerData } from "discord.js";
import type { PersonaPageTarget } from "@/utils/discord/panelRouteCodec";
import { DISCORD_ACTION_ROW_BUTTONS_MAX } from "@/utils/discord/ui/componentsV2Limits";
import { paginatePersonas, personaPageLabel } from "@/utils/persona/personaPages";
import { localizer } from "@/utils/text/localizer";

const PAGES_PER_PICKER = 10;

interface PersonaFormPageInput<T> {
  locale: string;
  personas: readonly T[];
  pageSize: number;
  questionKey: string;
  target?: PersonaPageTarget;
  pageId: (target: PersonaPageTarget) => string;
  cancelId: string;
}

function labelFingerprint(label: string): string {
  return createHash("sha256").update(label).digest("base64url").slice(0, 8);
}

export function resolvePersonaFormPage<T extends { persona_nickname: string }>(
  input: PersonaFormPageInput<T>,
):
  | { kind: "form"; personas: readonly T[] }
  | { kind: "picker"; components?: ComponentInContainerData[]; stale: boolean } {
  const { locale, personas, pageSize, target, pageId } = input;
  if (personas.length <= pageSize) {
    return target ? { kind: "picker", stale: true } : { kind: "form", personas };
  }

  const pages = paginatePersonas(personas, locale, pageSize);
  const index = target?.index ?? 0;
  const selected = pages[index];
  if (target?.fp && selected && labelFingerprint(personaPageLabel(selected, locale)) === target.fp) {
    return { kind: "form", personas: selected.personas };
  }

  const start = Math.floor(Math.min(index, pages.length - 1) / PAGES_PER_PICKER) * PAGES_PER_PICKER;
  const visible = pages.slice(start, start + PAGES_PER_PICKER);
  const components: ComponentInContainerData[] = [
    { type: ComponentType.TextDisplay, content: `### ${localizer(locale, input.questionKey)}` },
  ];
  const button = (customId: string, label: string, disabled = false): ButtonComponentData => ({
    type: ComponentType.Button,
    style: ButtonStyle.Secondary,
    customId,
    label,
    disabled,
  });
  for (let offset = 0; offset < visible.length; offset += DISCORD_ACTION_ROW_BUTTONS_MAX) {
    components.push({
      type: ComponentType.ActionRow,
      components: visible.slice(offset, offset + DISCORD_ACTION_ROW_BUTTONS_MAX).map((page, i) => {
        const label = personaPageLabel(page, locale);
        return button(pageId({ index: start + offset + i, fp: labelFingerprint(label) }), label);
      }),
    });
  }
  if (pages.length > PAGES_PER_PICKER) {
    const next = start + PAGES_PER_PICKER;
    components.push({
      type: ComponentType.ActionRow,
      components: [
        button(
          pageId({ index: Math.max(0, start - PAGES_PER_PICKER) }),
          localizer(locale, "general.pagination.previous"),
          start === 0,
        ),
        button(pageId({ index: next }), localizer(locale, "general.pagination.next"), next >= pages.length),
      ],
    });
  }
  components.push({
    type: ComponentType.ActionRow,
    components: [button(input.cancelId, localizer(locale, "general.pagination.cancel"))],
  });
  return { kind: "picker", components, stale: target?.fp !== undefined || !selected };
}
