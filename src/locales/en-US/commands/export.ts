export default {
  export: {
    description: "Export server settings or memories to a file.",
    config: {
      description: "Export this server's settings to a file.",
    },
    memories: {
      description: "Export server memories and lorebooks to a file.",
      scope_description: "Which memories to export.",
      persona_description: "The persona to export memories for. Only used by the Selected Persona scope.",
      scope_choice_main: "Main Persona",
      scope_choice_persona: "Selected Persona",
      scope_choice_all: "All Personas",
    },
  },
};
