export default {
  nsfw: {
    description: "Befehle und Einstellungen mit Altersbeschränkung.",
    persona: {
      description: "Persona-Befehle mit Altersbeschränkung.",
      default: {
        description: "Übernimm die Persönlichkeit einer NSFW-Vorlage.",
      },
      import: {
        description: "Importiere eine Persona aus einer PNG-, JSON- oder CHARX-Datei. NSFW-Personas sind erlaubt.",
      },
    },
    jailbreaks: {
      description: "Verwalte optionale Jailbreak-Strategien für meine Prompts auf diesem Server.",
      modal_title: "Jailbreak-Strategien verwalten",
      checkbox_label: "Aktive Jailbreak-Strategien",
      checkbox_description:
        "Markierte Strategien bleiben aktiv. Entferne das Häkchen, um eine Strategie zu deaktivieren.",
      injection_option: "Prompt-Injektion (Bestätigung ab 18)",
      unicode_spaces_option: "Leerzeichen durch Unicode-Zeichen ersetzen",
      sanitize_option: "Sensible Wörter entschärfen",
      no_changes_title: "Keine Änderungen",
      no_changes_description: "Du hast die Auswahl der Jailbreak-Strategien unverändert gelassen.",
      success_title: "Jailbreak-Strategien aktualisiert",
      success_description:
        "Ich habe deine Einstellungen für Jailbreak-Strategien aktualisiert. Aktive Optionen: **{enabled_count}**.",
    },
  },
};
