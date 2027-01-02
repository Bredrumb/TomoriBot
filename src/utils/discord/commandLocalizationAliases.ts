const COMMAND_LOCALIZATION_ALIASES: Record<string, string> = {
  "commands.impersonate.persona.persona_description": "commands.impersonate.persona_description",
  "commands.impersonate.persona.message_description": "commands.impersonate.message_description",
  "commands.impersonate.user.user_description": "commands.impersonate.user_description",
  "commands.impersonate.system.prompt_description": "commands.impersonate.prompt_description",
  "commands.compact.type_choice_conversation": "commands.compact.modal.type_choice_conversation",
  "commands.compact.type_choice_roleplay": "commands.compact.modal.type_choice_roleplay",
  "commands.compact.type_choice_manual": "commands.compact.modal.type_choice_manual",
  "commands.memory.description": "commands.teach.memory.description",
  "commands.persona.attribute.description": "commands.teach.attribute.description",
  "commands.persona.sample-dialogue.description": "commands.teach.sampledialogue.description",
  "commands.persona.prompt.description": "commands.teach.personaprompt.description",
  "commands.memory.document.description": "commands.teach.document.description",
  "commands.memory.personal.description": "commands.teach.memory.personal.description",
  "commands.memory.server.description": "commands.teach.memory.server.description",
  "commands.persona.attribute.add.description": "commands.teach.attribute.description",
  "commands.persona.attribute.remove.description": "commands.forget.attribute.description",
  "commands.persona.sample-dialogue.add.description": "commands.teach.sampledialogue.description",
  "commands.persona.sample-dialogue.remove.description": "commands.forget.sampledialogue.description",
  "commands.persona.prompt.set.description": "commands.teach.personaprompt.description",
  "commands.persona.prompt.remove.description": "commands.forget.personaprompt.description",
  "commands.memory.document.add.description": "commands.teach.document.description",
  "commands.memory.document.remove.description": "commands.forget.document.description",
  "commands.memory.personal.add.description": "commands.teach.memory.personal.description",
  "commands.memory.personal.remove.description": "commands.forget.memory.personal.description",
  "commands.memory.server.add.description": "commands.teach.memory.server.description",
  "commands.memory.server.remove.description": "commands.forget.memory.server.description",
  "commands.nsfw.persona.default.type_description": "commands.persona.default.type_description",
  "commands.nsfw.persona.default.type_choice_default": "commands.persona.default.type_choice_default",
  "commands.nsfw.persona.default.type_choice_alter": "commands.persona.default.type_choice_alter",
  "commands.nsfw.persona.import.file_description": "commands.persona.import.file_description",
  "commands.nsfw.persona.import.type_description": "commands.persona.import.type_description",
  "commands.nsfw.persona.import.triggers_description": "commands.persona.import.triggers_description",
  "commands.nsfw.persona.import.memories_description": "commands.persona.import.memories_description",
  "commands.nsfw.persona.import.type_choice_main": "commands.persona.import.type_choice_main",
  "commands.nsfw.persona.import.type_choice_alter": "commands.persona.import.type_choice_alter",
  "commands.nsfw.persona.import.memories_choice_preserve": "commands.persona.import.memories_choice_preserve",
  "commands.nsfw.persona.import.memories_choice_fork": "commands.persona.import.memories_choice_fork",
  "commands.nsfw.persona.default.triggers_description": "commands.persona.default.triggers_description",
  "commands.config.send-limit.description": "commands.config.sendlimit.description",
  "commands.server.always-reply.description": "commands.server.alwaysreply.description",
  "commands.server.deliberate-trigger-mode.description": "commands.server.deliberatetriggermode.description",
  "commands.server.deliberate-tool-mode.description": "commands.server.deliberatetoolmode.description",
  "commands.personal.deliberate-trigger-mode.description": "commands.personal.deliberatetriggermode.description",
  "commands.personal.deliberate-tool-mode.description": "commands.personal.deliberatetoolmode.description",
  "commands.conditioning.reward.description": "commands.reward.description",
  "commands.conditioning.punish.description": "commands.punish.description",
};

export function getCommandLocalizationAliases(key: string): string[] {
  const aliases: string[] = [];
  const staticAlias = COMMAND_LOCALIZATION_ALIASES[key];

  if (staticAlias) {
    aliases.push(staticAlias);
  }

  const compatibilityPrefix = ["commands", "tool", "status"].join(".");
  if (key.startsWith(`${compatibilityPrefix}.`)) {
    aliases.push(key.replace(`${compatibilityPrefix}.`, "commands.status."));
  }

  if (key.includes(".deliberate-tool-mode.")) {
    aliases.push(key.replace(".deliberate-tool-mode.", ".deliberatetoolmode."));
  }

  const systemPromptMatch = key.match(/^commands\.config\.system-prompt\.(set|remove|preset)\.description$/);
  if (systemPromptMatch) {
    const aliasByAction: Record<string, string> = {
      set: "commands.config.prompt.change.command_description",
      remove: "commands.config.prompt.clear.command_description",
      preset: "commands.config.prompt.preset.command_description",
    };
    aliases.push(aliasByAction[systemPromptMatch[1]]);
  }

  const conditioningMatch = key.match(
    /^commands\.conditioning\.(reward|punish)\.([a-z0-9-]+)\.(description|reason_description)$/,
  );
  if (conditioningMatch) {
    const [, type, actionKey, suffix] = conditioningMatch;
    aliases.push(`commands.${type}.${actionKey}.${suffix}`);
  }

  return aliases;
}
