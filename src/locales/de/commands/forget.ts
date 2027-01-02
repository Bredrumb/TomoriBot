export default {
  forget: {
    sampledialogue: {
      description: "Entferne einen Beispieldialog zwischen Nutzer und Bot aus meinem Gedächtnis.",
    },
    attribute: {
      description: "Entferne ein Persönlichkeitsmerkmal aus meinem Gedächtnis.",
    },
    document: {
      description: "Entferne ein Dokument aus der Wissensdatenbank des Servers.",
    },
    personaprompt: {
      description: "Lösche den Prompt einer Persona.",
      no_prompt_title: "Kein Persona-Prompt",
      no_prompt_description:
        "Es ist kein Persona-Prompt hinterlegt. Lege einen unter `/config` > Persona > Erweitert fest.",
      success_title: "Persona-Prompt gelöscht",
      success_description: "Der Prompt für „{persona_name}“ wurde gelöscht.",
      success_description_with_prompt:
        "Der Prompt für „{persona_name}“ wurde gelöscht. Hier ist er zum Kopieren:\n```\n{removed_prompt}\n```",
    },
    memory: {
      personal: {
        description: "Entferne eine persönliche Erinnerung.",
      },
      server: {
        description: "Entferne eine Servererinnerung aus meinem Gedächtnis.",
      },
    },
  },
};
