export default {
  impersonate: {
    persona: { description: "Sende eine Nachricht als eine der Personas dieses Servers." },
    user: { description: "Der Bot schreibt und sendet eine Nachricht, als wäre er dieses Mitglied." },
    system: { description: "Füge dem Gesprächskontext eine Systemnachricht hinzu." },
    persona_description: "Die Persona, in deren Rolle du schreiben möchtest.",
    message_description: "Die Nachricht, die du senden möchtest.",
    user_description: "Das Mitglied, dessen Rolle übernommen werden soll.",
    prompt_description: "Die Anweisungen für das System.",
    description: "Als Persona schreiben, ein Mitglied nachahmen oder einen Systemprompt einfügen.",
    persona_success_title: "Nachricht gesendet",
    persona_success_description: "Nachricht als {persona} gesendet.",
    persona_impersonation_notice_footer: "Rollenübernahme durch {user}",
    user_impersonation_teach_hint:
      "Unter `/personal config` kannst du mir zeigen, wie ich in deiner Rolle schreiben soll.",
    user_impersonation_notice_footer: "{user} hat den Bot als {target} schreiben lassen",
    me_success_title: "Rollenübernahme gestartet",
    me_success_description: "Nachricht als {user} erstellt.",
    user_generation_skipped_description:
      "Die Rollenübernahme hat keine Nachricht erzeugt. Prüfe auf diesem Server die Zugriffsrechte sowie die Einstellungen für Personas, Kontingente und Anbieter. Versuch es dann noch einmal.",
    no_messages_title: "Keine Nachrichten gefunden",
    no_messages_description:
      "In diesem Kanal gibt es noch keine Nachrichten. Sende zuerst eine Nachricht, bevor du die Rollenübernahme nutzt.",
    cooldown_active_user:
      "Auf diesem Server gilt eine Abklingzeit. Warte **{seconds}** Sekunden, bevor du `/impersonate user` erneut verwendest. Die Abklingzeit gilt auch für Nachrichtenauslöser und `/respond`.",
    channel_not_whitelisted:
      "Für `/impersonate persona` müssen der Kanal und mindestens eine deiner Rollen auf der Freigabeliste des Servers stehen. Du kannst nur Personas nutzen, die in diesem Kanal zugelassen sind.",
    channel_not_whitelisted_user:
      "Für `/impersonate user` müssen der Kanal und mindestens eine deiner Rollen auf der Freigabeliste des Servers stehen. Du kannst nur Personas nutzen, die in diesem Kanal zugelassen sind.",
    persona_access_blocked:
      "Die Freigabeliste und deine persönlichen Spotlight-Einstellungen lassen in diesem Kanal keine Persona für `/impersonate persona` zu.",
    main_persona_access_blocked:
      "Wegen deiner Freigabeliste und deiner persönlichen Spotlights darf die Hauptpersona in diesem Kanal nicht schreiben. Deshalb kann der Bot hier auch keine Mitglieder nachahmen.",
    system_title: "Systemnachricht",
    system_injected_footer: "Eingefügt von {user}",
    system_success_title: "Systemprompt eingefügt",
    system_success_description:
      "Der Systemprompt gehört jetzt zum Gesprächskontext. Der Bot sieht ihn bei den nächsten Nachrichten.",
    missing_permissions_title: "Fehlende Berechtigungen",
    missing_permissions_description:
      "Ich habe hier nicht die nötigen Rechte zum Senden von Nachrichten oder zum Verwalten von Webhooks.",
    webhook_error_title: "Webhook-Fehler",
    webhook_error_description: "Webhook für die Rollenübernahme konnte nicht erstellt werden. Fehler: {error}",
    no_personas_title: "Keine Personas gefunden",
    no_personas_description: "Auf diesem Server sind noch keine Personas eingerichtet. Führe zuerst `/setup` aus.",
  },
};
