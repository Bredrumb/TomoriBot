import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
  TextInputStyle,
  type ComponentInContainerData,
  type InteractionButtonComponentData,
} from "discord.js";
import type { PanelReceipt } from "@/types/discord/panel";
import type { RawDiscordComponent } from "@/types/discord/rawApiTypes";
import { SERVER_SKILL_LENGTHS, SERVER_SKILL_LIMIT, type ServerSkill } from "@/types/serverSkill";
import { resolveRangeSelection } from "@/utils/discord/interactions/panelController";
import {
  SKILLS_ROUTE_NAMESPACE,
  SKILLS_ROUTE_VERSION,
  buildSkillsRouteId,
  skillFieldId,
  skillFingerprint,
  skillsViewSegments,
} from "@/utils/discord/skillsPanelCatalog";
import { DISCORD_SELECT_OPTIONS_MAX } from "@/utils/discord/ui/componentsV2Limits";
import { safeSelectOptionText } from "@/utils/discord/ui/modals";
import { buildPaginationRow, buildPanelContainer, buildPanelReceiptContainer } from "@/utils/discord/ui/panel";
import { escapeDiscordMarkdown } from "@/utils/text/discordMarkdown";
import { localizer } from "@/utils/text/localizer";
import { renderFencedPreview } from "@/utils/text/textPreview";

export function skillNameForReceipt(name: string): string {
  return name.replaceAll("`", "ˋ").replaceAll("$", "$$$$");
}

export function skillsRange(skills: readonly ServerSkill[], page?: number, selectedIndex = 0) {
  const canAdd = skills.length < SERVER_SKILL_LIMIT;
  const reservedOptions = canAdd ? 1 : 0;
  const selectedPage = Math.floor(selectedIndex / (DISCORD_SELECT_OPTIONS_MAX - reservedOptions));
  return { ...resolveRangeSelection(skills, page ?? selectedPage, { reservedOptions }), canAdd };
}

function button(label: string, customId: string, danger = false): InteractionButtonComponentData {
  return {
    type: ComponentType.Button,
    style: danger ? ButtonStyle.Danger : ButtonStyle.Secondary,
    label,
    customId,
  };
}

export function buildSkillsPanelPayload(input: {
  locale: string;
  serverId: number;
  actorId: string;
  skills: readonly ServerSkill[];
  selectedId?: number;
  page?: number;
  confirm?: boolean;
  receipt?: PanelReceipt;
}) {
  const { locale, skills, selectedId } = input;
  const t = (key: string) => localizer(locale, key);
  const index = Math.max(
    0,
    skills.findIndex((skill) => skill.skill_id === selectedId),
  );
  const selected = skills[index];
  const { rangeIndex, rangeCount, visibleItems, canAdd } = skillsRange(skills, input.page, index);
  const add = t("commands.skills.manage.add");
  const hint = !selected
    ? "commands.skills.manage.empty"
    : canAdd
      ? "commands.skills.manage.select"
      : "commands.skills.manage.full";
  const components: ComponentInContainerData[] = [
    {
      type: ComponentType.TextDisplay,
      content: `### ${t("commands.skills.manage.title")} (${skills.length}/${SERVER_SKILL_LIMIT})\n${t(hint)}`,
    },
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.StringSelect,
          customId: buildSkillsRouteId({ action: "select", locale, page: rangeIndex }),
          placeholder: selected?.name ?? add,
          options: [
            ...(canAdd ? [{ label: add, value: "add" }] : []),
            ...visibleItems.map((skill) => ({
              label: skill.name,
              value: String(skill.skill_id),
              description: skill.purpose ? safeSelectOptionText(skill.purpose) : undefined,
              default: skill.skill_id === selected?.skill_id,
            })),
          ],
        },
      ],
    },
  ];
  if (selected) {
    const skillId = selected.skill_id;
    const pagination = buildPaginationRow({
      namespace: SKILLS_ROUTE_NAMESPACE,
      version: SKILLS_ROUTE_VERSION,
      locale,
      rangeIndex,
      rangeCount,
      buildSegments: { page: (next) => skillsViewSegments(locale, skillId, next) },
    });
    if (pagination && !input.confirm) components.push(pagination);
    const target = { locale, skillId, fp: skillFingerprint(input.serverId, input.actorId, selected) };
    const edit = t("commands.skills.edit.title");
    const remove = t("commands.skills.remove.title");
    const usage = selected.purpose
      ? `**${t("commands.skills.purpose")}** ${escapeDiscordMarkdown(selected.purpose)}`
      : t("commands.skills.manage.manual");
    components.push({
      type: ComponentType.TextDisplay,
      content: `> ${usage}\n${renderFencedPreview(locale, selected.prompt, { actionLabel: edit })}`,
    });
    if (input.confirm) {
      const heading = localizer(locale, "commands.skills.remove.confirm_title", {
        name: skillNameForReceipt(selected.name),
      });
      components.push({
        type: ComponentType.TextDisplay,
        content: `**${heading}**\n${t("commands.skills.remove.confirm_description")}`,
      });
    }
    components.push({
      type: ComponentType.ActionRow,
      components: input.confirm
        ? [
            button(remove, buildSkillsRouteId({ ...target, action: "confirm" }), true),
            button(
              t("commands.skills.remove.cancel"),
              buildSkillsRouteId({ action: "view", locale, skillId, page: rangeIndex }),
            ),
          ]
        : [
            button(edit, buildSkillsRouteId({ ...target, action: "edit" })),
            button(remove, buildSkillsRouteId({ ...target, action: "remove" }), true),
          ],
    });
  }
  return {
    components: [
      buildPanelContainer(components),
      ...(input.receipt ? [buildPanelReceiptContainer(input.receipt)] : []),
    ],
    flags: MessageFlags.IsComponentsV2 as const,
  };
}

export function buildSkillsUnavailablePayload(locale: string, receipt?: PanelReceipt) {
  return {
    components: [
      buildPanelContainer(
        [
          { type: ComponentType.TextDisplay, content: localizer(locale, "commands.skills.manage.unavailable") },
          {
            type: ComponentType.ActionRow,
            components: [
              button(
                localizer(locale, "commands.skills.manage.retry"),
                buildSkillsRouteId({ action: "view", locale, skillId: 0, page: 0 }),
              ),
            ],
          },
        ],
        "warning",
      ),
      ...(receipt ? [buildPanelReceiptContainer(receipt)] : []),
    ],
    flags: MessageFlags.IsComponentsV2 as const,
  };
}

export function buildSkillEditor(locale: string, fp: string, nonce: string, original?: ServerSkill) {
  const fields = [
    ["name", "commands.skills.name", "commands.skills.name_placeholder"],
    ["purpose", "commands.skills.purpose", "commands.skills.purpose_placeholder"],
    ["prompt", "commands.skills.prompt", "commands.skills.prompt_placeholder"],
  ] as const;
  const components: RawDiscordComponent[] = [
    { type: ComponentType.TextDisplay, content: localizer(locale, "commands.skills.hint") },
    ...fields.map(([field, label, placeholder]) => ({
      type: 18,
      label: localizer(locale, label),
      description: field === "purpose" ? localizer(locale, "commands.skills.purpose_description") : undefined,
      component: {
        type: ComponentType.TextInput,
        custom_id: skillFieldId(nonce, field),
        placeholder: localizer(locale, placeholder),
        required: field !== "purpose",
        max_length: SERVER_SKILL_LENGTHS[field],
        style: field === "prompt" ? TextInputStyle.Paragraph : TextInputStyle.Short,
        value: original?.[field],
      },
    })),
  ];
  return {
    custom_id: buildSkillsRouteId({ action: "save", locale, fp, nonce, skillId: original?.skill_id ?? 0 }),
    title: localizer(locale, original ? "commands.skills.edit.title" : "commands.skills.add.title"),
    components,
  };
}
