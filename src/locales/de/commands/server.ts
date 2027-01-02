export default {
  server: {
    timezone: {
      value_description: "Zeitverschiebung zu UTC in Stunden, z. B. 8, -5, 0 oder 5:30 (Standard: 0).",
    },
    stm: {
      parameters: {
        supersede_option: "Ersetzen (Kategorien statt Originalnachrichten)",
        crude_summary_option: "Ergänzen (Originalnachrichten und Zusammenfassung)",
      },
      "categories-edit": {
        slot_1_label: "Kategorie 1",
        slot_2_label: "Kategorie 2",
        slot_3_label: "Kategorie 3",
        slot_4_label: "Kategorie 4",
        slot_5_label: "Kategorie 5",
        slot_instructions:
          "„Name: Beschreibung“, z. B. „Ziele: Aufträge“. Leer = überspringen, alle leer = zurücksetzen.",
      },
    },
    "crosschannel-blocklist": {
      channel_label_forum: "{channel_name} [Forum]",
      channel_label_media: "{channel_name} [Medien]",
    },
    cooldown: {
      triggers: {
        cooldown_type_description:
          "Geltungsbereich der Abklingzeit (pro Nutzer, pro Kanal oder serverweit, standardmäßig aus).",
        cooldown_length_description: "Abklingzeit in Sekunden (1-86400, Standard: 5).",
        type: {
          choice_off: "Aus",
          choice_per_user: "Pro Nutzer",
          choice_per_channel: "Pro Kanal",
          choice_server_wide: "Serverweit",
          choice_strict_server_wide: "Serverweit (streng)",
        },
      },
    },
    "member-permissions": {
      servermemories_option: "Servererinnerungen",
      promptsnapshot_option: "Prompt-Schnappschüsse",
      personaexport_option: "Persona-Exporte",
      personaexport_desc: "Persona-Karten und Pakete mit Stimmproben öffentlich exportieren",
      servermemories_desc: "Eigene Servererinnerungen ansehen, hinzufügen, bearbeiten oder löschen",
      promptsnapshot_desc: "Vollständige Prompts über /context und /tool prompt snapshot ansehen",
      select_placeholder: "Wähle aus, was Mitglieder mit mir tun dürfen",
      select_embed_title: "Berechtigungen für Servermitglieder",
      select_embed_description:
        "Wähle aus, was Mitglieder ohne Adminrechte tun dürfen. Ein Häkchen erlaubt die jeweilige Aktion.",
    },

    alwaysreply: {
      description: "Schalte „Immer antworten“ für die Hauptpersona ein oder aus.",
    },
    deliberatetriggermode: {
      description: "Schalte „Gezielte Ansprache“ (DTM) für diesen Server ein oder aus.",
    },
    deliberatetoolmode: {
      description: "Schalte die gezielte Tool-Auswahl für diesen Server ein oder aus.",
    },
    "deliberate-tool-mode": {
      description: "Schalte die gezielte Tool-Auswahl für diesen Server ein oder aus.",
    },
  },
};
