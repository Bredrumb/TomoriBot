export default {
  nuke: {
    description: "Lösche alle Serverdaten. Danach musst du /setup erneut ausführen.",
    confirmation_description: "Bestätige, dass du die Serverdaten unwiderruflich löschen möchtest.",
    confirmation_choice_yes: "Ja, Daten löschen",
    confirmation_choice_no: "Nein, abbrechen",
    preserve_personas_description: "Behalte alle Personas samt Eigenschaften, Einstellungen und Erinnerungen.",
    cancelled_title: "Löschvorgang abgebrochen",
    cancelled_description: "Alle Serverdaten sind unverändert.",
    success_full_title: "Serverdaten gelöscht",
    success_full_description:
      "Ich habe alle Serverdaten einschließlich der Personas gelöscht. Auf Discord gelöschte Webhooks: **{webhooks_deleted}** (fehlgeschlagen: **{webhooks_failed}**). Richte mich mit `/setup` neu ein.",
    success_preserved_title: "Serverdaten gelöscht (Personas erhalten)",
    success_preserved_description:
      "Ich habe Servereinstellungen, Freigabelisten, Kontingente, Auslöser und Integrationen gelöscht. Die Personas samt Eigenschaften und Erinnerungen bleiben erhalten. Auf Discord gelöschte Webhooks: **{webhooks_deleted}** (fehlgeschlagen: **{webhooks_failed}**). Jetzt gelten wieder die Standardwerte. Füge mit `/providers` erneut einen Anbieter hinzu und passe die übrigen Einstellungen mit `/config` an.",
  },
};
