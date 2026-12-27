export default {
  reset: {
    description: "Reset server configuration to defaults.",
    config: {
      description: "Reset this server's configuration to database defaults.",
      confirm_title: "Reset Server Configuration",
      confirm_description:
        "> This restores server settings to database defaults.\n> This deletes all server skills, including starter skills, and resets authored prompts, notes, and tag lists.\n\n**Affected sections:**\n> • Persona: 0 settings (all personas are preserved)\n> • Behavior: 9 settings (system prompt, notes, triggers)\n> • Channels: 6 settings (channel rules, auto-triggers)\n> • Permissions: 11 settings (capabilities, permissions)\n> • Models: 3 settings (samplers, fallbacks; IDs preserved)\n\n**Not touched:**\n> Personas: {persona_remove}\n> Memories: {memories} or {personal_memories}\n> Providers: {providers} or {personal_providers}\n> Scheduled tasks: {scheduled_task_remove}\n> Full server wipe: {nuke}\nRecorded quota consumption and external integrations are kept intact.",
      confirm_button: "Reset Configuration",
      no_permission_title: "Permission Denied",
      no_permission_description: "You need the Manage Server permission to reset this server's configuration.",
      no_server_data_title: "No Server Data",
      no_server_data_description: "No configuration was found for this server.",
      success_title: "Configuration Reset",
      success_description: "Server configuration has been reset to database defaults.",
    },
  },
};
