import {
  ButtonStyle,
  MessageFlags,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import type { ModalCheckboxGroupField, ModalOptions } from "@/types/discord/modal";
import {
  SERVER_SKILL_LENGTHS,
  SERVER_SKILL_LIMIT,
  type ServerSkill,
  serverSkillInputSchema,
} from "@/types/serverSkill";
import { getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { resolveSelectedSkill } from "@/utils/discord/autocomplete/skillAutocomplete";
import type { CommandExecuteFunction } from "@/utils/discord/commandLoader";
import { promptWithUnacknowledgedConfirmation } from "@/utils/discord/ui/confirmation";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { promptWithRawModal } from "@/utils/discord/ui/modals";
import { ColorCode, log } from "@/utils/misc/logger";

type SkillInteraction = ChatInputCommandInteraction | ModalSubmitInteraction | ButtonInteraction;
const NOTICES = {
  server_only: ["commands.skills.server_only_title", "commands.skills.server_only_description", ColorCode.WARN],
  empty: ["commands.skills.empty_title", "commands.skills.empty_description", ColorCode.WARN],
  stale: ["commands.skills.stale_title", "commands.skills.stale_description", ColorCode.WARN],
  invalid: ["commands.skills.invalid_title", "commands.skills.invalid_description", ColorCode.WARN],
  limit: ["commands.skills.limit_title", "commands.skills.limit_description", ColorCode.WARN],
  duplicate: ["commands.skills.duplicate_title", "commands.skills.duplicate_description", ColorCode.WARN],
  saved: ["commands.skills.saved_title", "commands.skills.saved_description", ColorCode.SUCCESS],
  "remove.unchanged": [
    "commands.skills.remove.unchanged_title",
    "commands.skills.remove.unchanged_description",
    ColorCode.INFO,
  ],
  "remove.success": [
    "commands.skills.remove.success_title",
    "commands.skills.remove.success_description",
    ColorCode.SUCCESS,
  ],
  permission_denied: [
    "general.errors.permission_denied_title",
    "general.errors.permission_denied_description",
    ColorCode.ERROR,
  ],
  tomori_not_setup: [
    "general.errors.tomori_not_setup_title",
    "general.errors.tomori_not_setup_description",
    ColorCode.ERROR,
  ],
  unknown_error: ["general.errors.unknown_error_title", "general.errors.unknown_error_description", ColorCode.ERROR],
} as const;

function notice(
  interaction: SkillInteraction,
  locale: string,
  status: keyof typeof NOTICES,
  descriptionVars?: Record<string, string | number>,
) {
  const [titleKey, descriptionKey, color] = NOTICES[status];
  return replyInfoEmbed(interaction, locale, { titleKey, descriptionKey, color, descriptionVars });
}

function editor(original?: ServerSkill): ModalOptions {
  const fields = [
    ["name", "commands.skills.name", "commands.skills.name_placeholder"],
    ["purpose", "commands.skills.purpose", "commands.skills.purpose_placeholder"],
    ["prompt", "commands.skills.prompt", "commands.skills.prompt_placeholder"],
  ] as const;
  return {
    modalCustomId: original ? "skills_edit" : "skills_add",
    modalTitleKey: original ? "commands.skills.edit.title" : "commands.skills.add.title",
    textDisplayKey: "commands.skills.hint",
    components: fields.map(([field, labelKey, placeholder]) => ({
      customId: field,
      labelKey,
      descriptionKey: field === "purpose" ? "commands.skills.purpose_description" : undefined,
      placeholder,
      required: field !== "purpose",
      maxLength: SERVER_SKILL_LENGTHS[field],
      style: field === "prompt" ? TextInputStyle.Paragraph : TextInputStyle.Short,
      value: original?.[field],
    })),
  };
}

function removalGroups(skills: ServerSkill[]): ModalCheckboxGroupField[] {
  const groups: ModalCheckboxGroupField[] = [];
  for (let offset = 0; offset < skills.length; offset += 10) {
    const chunk = skills.slice(offset, offset + 10);
    groups.push({
      kind: "checkboxGroup",
      customId: `keep_${offset}`,
      labelKey: "commands.skills.remove.label",
      descriptionKey: "commands.skills.remove.instructions",
      minValues: 0,
      maxValues: chunk.length,
      required: false,
      options: chunk.map((skill) => ({ label: skill.name, value: String(skill.skill_id), default: true })),
    });
  }
  return groups;
}

function displayName(name: string): string {
  return name.replaceAll("`", "ˋ").replaceAll("$", "$$$$");
}

export const executeSkillManagement: CommandExecuteFunction = async (_client, interaction, _userData, locale) => {
  if (!interaction.guildId) return notice(interaction, locale, "server_only");
  if (!interaction.memberPermissions?.has("ManageGuild")) {
    return notice(interaction, locale, "permission_denied");
  }

  let reply: SkillInteraction = interaction;
  try {
    const state = await getCachedTomoriState(interaction.guildId);
    if (!state) return notice(interaction, locale, "tomori_not_setup");
    const serverId = state.server_id;
    const action = interaction.options.getSubcommand();
    const skills = action === "add" ? [] : await skillRepository.list(serverId);
    if (action !== "add" && !skills.length) return notice(interaction, locale, "empty");
    const original =
      action === "edit" ? resolveSelectedSkill(skills, interaction.options.getString("skill", true)) : undefined;
    if (action === "edit" && !original) return notice(interaction, locale, "stale");

    const groups = action === "remove" ? removalGroups(skills) : undefined;
    const modal = await promptWithRawModal(
      interaction,
      locale,
      groups
        ? { modalCustomId: "skills_remove", modalTitleKey: "commands.skills.remove.title", components: groups }
        : editor(original),
      MessageFlags.Ephemeral,
    );
    if (modal.outcome === "error") return notice(interaction, locale, "unknown_error");
    if (!modal.interaction) return;
    reply = modal.interaction;
    if (reply.guildId !== interaction.guildId || !reply.memberPermissions?.has("ManageGuild")) {
      return notice(reply, locale, "permission_denied");
    }
    if (groups) {
      const kept = new Set<string>();
      for (const group of groups) {
        const values = modal.multiValues?.[group.customId];
        if (!values || values.some((id) => !group.options.some((option) => option.value === id))) {
          return notice(reply, locale, "stale");
        }
        for (const value of values) kept.add(value);
      }
      const removed = skills.filter((skill) => !kept.has(String(skill.skill_id)));
      if (!removed.length) return notice(reply, locale, "remove.unchanged");
      const names = removed.map(({ name }) => `• \`${displayName(name)}\``).join("\n");
      const confirmation = await promptWithUnacknowledgedConfirmation(reply, locale, {
        embedTitleKey: "commands.skills.remove.confirm_title",
        embedDescriptionKey: "commands.skills.remove.confirm_description",
        embedDescriptionVars: { names },
        continueLabelKey: "commands.skills.remove.confirm",
        cancelLabelKey: "commands.skills.remove.cancel",
        continueCustomId: "skills_delete",
        cancelCustomId: "skills_cancel",
        continueStyle: ButtonStyle.Danger,
      });
      if (confirmation.outcome !== "continue" || !confirmation.interaction) return;
      reply = confirmation.interaction;
      await reply.deferUpdate();
      if (reply.guildId !== interaction.guildId || !reply.memberPermissions?.has("ManageGuild")) {
        return notice(reply, locale, "permission_denied");
      }
      const outcome = await skillRepository.remove(serverId, removed);
      if (outcome === "stale") return notice(reply, locale, "stale");
      return notice(reply, locale, "remove.success", { names });
    }
    const skill = serverSkillInputSchema.safeParse(modal.values);
    if (!skill.success) return notice(reply, locale, "invalid");
    const outcome = original
      ? await skillRepository.edit(serverId, original, skill.data)
      : await skillRepository.add(serverId, skill.data);
    if (outcome !== "success") return notice(reply, locale, outcome, { limit: SERVER_SKILL_LIMIT });
    return notice(reply, locale, "saved", { name: displayName(skill.data.name) });
  } catch (error) {
    log.error("Failed to manage server skills", error, { metadata: { guildId: interaction.guildId } });
    await notice(reply, locale, "unknown_error");
  }
};
