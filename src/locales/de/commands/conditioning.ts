export default {
  conditioning: {
    description: "Verwalte dauerhafte Erinnerungen an Belohnungen und Bestrafungen.",
    shared: {
      target_conflict_description: "Wähle für diese Interaktion entweder ein Mitglied oder eine Persona.",
      sent_title: "Gesendet",
      sent_description: "Unter deinem Namen in diesem Kanal veröffentlicht.",
      user_footer: "{bot} wird sich daran erinnern.",
      reward_footer: "❤️ {bot} wird sich daran erinnern. Verwalte den Eintrag mit /conditioning.",
      punish_footer: "💀 {bot} wird sich daran erinnern. Verwalte den Eintrag mit /conditioning.",
      persona_access_blocked_title: "Keine Personas verfügbar",
      persona_access_blocked_description:
        "Aufgrund deiner Kanalrechte und persönlichen Spotlights steht in diesem Kanal keine Persona für diese Interaktion zur Verfügung.",
      ignored_title: "{bot} ignoriert dich",
      ignored_until: "{bot} hört {time} auf, dich zu ignorieren.",
      marker_reward: "❤️",
      marker_punish: "💀",
      option_reason_description: "{count} insgesamt • Grund: „{reason}“",
      option_reason_description_single: "Grund: „{reason}“",
      option_label: "{type_marker} {persona_name} • {action}",
      image_attach_permission: "Ich brauche die Berechtigung `Dateien anhängen`, um Bilder in diesem Kanal zu posten.",
      image_error_button: "Bildfehler",
      image_error_expired: "Die Details zu diesem Bildfehler sind nicht mehr verfügbar.",
      image_unavailable: "Ich konnte diesem Beitrag kein Bild hinzufügen.",
      persona_appearance_hint:
        "Um zu ändern, wie ich deine Figur zeichne, öffne `/config` > **Persona** > **Details zur Bilderstellung**.",
      reason_button: "Grund",
      reason_unavailable: "Der Grund für diese Geste ist nicht mehr verfügbar.",
      stand_in_button: "Wer ist DAS?",
      stand_in_description:
        "Wenn für eine Figur kein Aussehen festgelegt ist, zeichne ich eine gesichtslose Ersatzfigur.",
      style_requires_image:
        "Lass `generate_image` aktiviert, um einen gespeicherten Stil zu verwenden, oder entferne `style_snippet`.",
      user_appearance_hint: "Um zu ändern, wie ich dich zeichne, öffne `/personal config` > **Profil** > **Aussehen**.",
    },
    manage: {
      description: "Verwalte den eingebundenen Konditionierungsverlauf aller Personas auf diesem Server.",
    },
    remove: {
      description: "Entferne Konditionierungseinträge für alle Personas auf diesem Server.",
      empty_title: "Keine Konditionierung",
      empty_description: "Auf diesem Server gibt es keine dauerhaften Konditionierungseinträge.",
      page_select_prompt: "{total} Einträge gefunden. Wähle aus, welche du entfernen möchtest.",
      page_select_prompt_capped:
        "{total} Einträge gefunden. Hier siehst du die neuesten {shown}.\nEntferne einige, um ältere Einträge zu sehen.",
    },
    panel: {
      remove_modal_title: "Konditionierung entfernen",
      remove_checkbox_label: "Konditionierungseinträge",
      remove_checkbox_label_continued: "Konditionierungseinträge (Fortsetzung)",
      remove_checkbox_description: "Entferne die Häkchen bei den Einträgen, die du löschen möchtest.",
      stale_heading: "Ansicht veraltet",
      stale_detail: "Die Einträge haben sich geändert. Die Ansicht wurde aktualisiert.",
      no_changes_heading: "Keine Änderungen",
      no_changes_detail: "Du hast keine Einträge abgewählt.",
      success_heading: "Konditionierung entfernt",
      success_detail: "Entfernte Einträge: {count}.",
      write_failed_heading: "Aktualisierung fehlgeschlagen",
      write_failed_detail: "Die Änderung konnte nicht gespeichert werden. Versuche es erneut.",
    },
  },
};
