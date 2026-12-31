export default {
  general: {
    restarting_title: "Neustart",
    restarting: "TomoriBot startet gerade neu. Versuche es gleich noch einmal.",
    reply_controls: {
      unavailable: "Antwortsteuerung nicht verfügbar",
      only_triggerer:
        "Nur die Person, die diese Antwort ausgelöst hat, kann sie erneut generieren oder fortsetzen lassen.",
      stale: "Diese Bedienelemente für die Antwort sind nicht mehr verfügbar.",
      newer_messages: "Diese Bedienelemente sind verfügbar, wenn die Antwort die letzte Nachricht im Gespräch ist.",
    },
    panel_notice: {
      outdated_heading: "Ansicht veraltet",
      unavailable_heading: "Nicht verfügbar",
      empty_heading: "Keine Einträge",
      no_changes_heading: "Keine Änderungen",
      limit_heading: "Limit erreicht",
      not_available_heading: "Nicht verfügbar",
      invalid_heading: "Ungültige Auswahl",
      page_not_found_detail:
        "Unter diesem Namen ist hier keine Seite für dich verfügbar. Daher siehst du die erste Seite.",
      persona_not_found_detail: "Keine Persona hier hat genau diesen Namen. Daher siehst du die Hauptpersona.",
      modal_timeout_detail: "Ich konnte das Formular nicht rechtzeitig laden. Versuche es erneut.",
    },
    oauth: {
      invalid_callback: "Dieser Anmeldelink ist ungültig oder abgelaufen. Starte die Anmeldung erneut über TomoriBot.",
      server_error:
        "Wegen eines Dienstfehlers konnte TomoriBot die Anmeldung nicht abschließen. Versuche es später erneut.",
    },
    language_name: "Deutsch",
    yes: "Ja",
    confirm: "Bestätigen",
    none: "Keine",
    unknown: "Unbekannt",
    openrouter_model_moved_title: "Funktion verschoben",
    openrouter_model_moved_description:
      "Die Auswahl von `other-model` findest du jetzt unter {add_command}. Öffne danach erneut `/config` > Modelle > Modelle wechseln, um das Modell auszuwählen.",
    defaults: {
      bot_name: "Tomori",
      base_trigger_words: ["tomori", "tomo"],
    },
    docs: {
      open_button_label: "Mehr erfahren",
      prompt_macros_link: "[Prompt-Makros](https://docs.tomoribot.app/en/features/prompt-macros/)",
    },
    duration: {
      now: "jetzt",
      under_a_minute: "weniger als eine Minute",
    },
    legal: {
      policy_reference:
        "Die aktuellen Nutzungsbedingungen und die Datenschutzerklärung findest du jederzeit unter `/legal terms-of-service` und `/legal privacy-policy`.",
      setup_agreement:
        "Mit der Einrichtung von TomoriBot akzeptierst du die Nutzungsbedingungen (`/legal terms-of-service`) und die Datenschutzerklärung (`/legal privacy-policy`). Du erklärst dich außerdem bereit, deine Servermitglieder darüber zu informieren, wie TomoriBot mit ihren Nachrichten umgeht",
    },
    cooldown_title: "⌛ Bitte warte kurz!",
    cooldown: "Warte noch {seconds} Sekunden, bevor du erneut einen Befehl aus `/{category}` verwendest.",
    message_cooldown_title: "⌛ Bitte warte kurz!",
    message_cooldown:
      "Die Serververwaltung hat eine Abklingzeit festgelegt. Warte noch **{seconds}** Sekunden, bevor du **{botName}** erneut aktivierst.",
    message_cooldown_footer_per_user: "Servereinstellung: Abklingzeit pro Nutzer",
    message_cooldown_footer_per_channel: "Servereinstellung: Abklingzeit pro Kanal",
    message_cooldown_footer_server_wide: "Servereinstellung: Serverweite Abklingzeit",
    message_cooldown_footer_strict: "Servereinstellung: Strikte serverweite Abklingzeit",
    interaction: {
      cancel_title: "Befehl abgebrochen",
      cancel_description: "Der Befehl wurde abgebrochen.",
      timeout_title: "⏰ Zeit für den Befehl abgelaufen",
      timeout_description: "Du hast nicht rechtzeitig geantwortet. Versuche es erneut.",
    },
    text_preview: {
      truncated_footer: "Die ersten {shown} von {total} Zeichen werden angezeigt.",
      hidden_marker: "{count} weitere Zeichen sind ausgeblendet.",
      hidden_marker_action: "{count} weitere Zeichen sind ausgeblendet. Drücke auf {action}, um den Rest zu sehen.",
    },
    pagination: {
      page_info: "Seite {current} von {total}",
      previous: "← Zurück",
      next: "Weiter →",
      cancel: "Abbrechen",
      cancelled: "Auswahl abgebrochen.",
      timeout: "Du hast nicht rechtzeitig eine Auswahl getroffen. Versuche es erneut.",
      select_page_description: "Wähle eine Seite aus. Es gibt {totalItems} Einträge auf {totalPages} Seiten:",
      range: "{first}-{last}",
    },
    errors: {
      outdated_panel: "Diese Ansicht ist veraltet. Führe {command} erneut aus.",
      guild_only_title: "Nur auf Servern verfügbar",
      guild_only_description: "Diesen Befehl kannst du nur auf einem Server verwenden.",
      channel_only_title: "Kanal erforderlich",
      channel_only_description: "Für diesen Befehl brauchst du einen Kanal.",
      channel_not_supported_title: "Kanaltyp nicht unterstützt",
      channel_not_supported_description:
        "Ich kann nur in Textkanälen auf Servern oder in Direktnachrichten antworten. Gruppen-DMs und andere Kanaltypen unterstütze ich nicht.",
      tomori_not_setup_title: "Ersteinrichtung erforderlich",
      tomori_not_setup_description:
        "Dieser Server ist noch nicht eingerichtet. Ein Mitglied mit der Berechtigung **Server verwalten** muss zuerst `/setup` ausführen. Hilfe findest du in `/help` unter **Einrichtung** oder in der offiziellen [Kurzanleitung](https://docs.tomoribot.app/en/introduction/quickstart/).",
      tomori_updating_title: "Aktualisierung läuft…",
      tomori_updating_description:
        "Ich bekomme gerade ein Update und bin gleich zurück. Versuch es in ein paar Augenblicken noch einmal!",
      tomori_not_setup_dm_footer:
        "Direktnachrichten haben eine eigene private Einrichtung. Die meisten Servereinstellungen gelten daher sinngemäß auch dort.",
      api_key_missing_title: "API-Schlüssel fehlt",
      api_key_missing_description:
        "Damit ich antworten kann, brauche ich einen aktiven Anbieter. Ein Mitglied mit der Berechtigung **Server verwalten** kann mich mit `/setup` einrichten oder mit `/providers` einen Anbieter speichern.",
      api_key_error_title: "Fehler beim API-Schlüssel",
      api_key_error_description:
        "Ich konnte die gespeicherten Zugangsdaten des Anbieters nicht abrufen oder entschlüsseln. Richte sie mit `/providers` erneut ein.",
      database_unavailable_title: "Datenbank nicht erreichbar",
      database_unavailable_description:
        "Ich erreiche meine Datenbank gerade nicht und kann deshalb die Einstellungen dieses Servers nicht abrufen. Alles ist noch da und es wurden keine Einstellungen geändert. Versuch es gleich noch einmal.",
      blacklisted_title: "Du stehst auf der Sperrliste",
      blacklisted_description:
        "Die Serververwaltung hat dich auf die Sperrliste dieses Servers gesetzt. Deshalb antworte ich dir hier nicht und führe diesen Befehl nicht aus.",
      personal_provider_required_title: "Persönlicher Anbieter erforderlich",
      personal_provider_required_description:
        "Richte deinen Anbieter mit `/personal providers` ein und wähle ihn dann unter `/personal config` für Textantworten aus. Auf diesem Server verwenden Mitglieder für selbst ausgelöste Nachrichten ihren eigenen KI-Zugang. Hilfe findest du in `/help` unter **Einrichtung** > **Persönliches Profil** > **Persönliche Anbieter (fortgeschritten)**.",
      personal_provider_credentials_error_title: "Fehler beim persönlichen Anbieter",
      personal_provider_credentials_error_description:
        "Dein aktiver persönlicher Anbieter konnte nicht verwendet werden. Aktualisiere ihn mit `/personal providers` oder wähle mit `/personal config` ein anderes Modell aus.",
      critical_error_description: "Ein unerwarteter schwerwiegender Fehler ist aufgetreten.",
      update_failed_title: "Aktualisierung fehlgeschlagen",
      update_failed_description:
        "Die Einstellungen konnten in der Datenbank nicht aktualisiert werden. Versuche es erneut.",
      unknown_error_title: "Unbekannter Fehler",
      unknown_error_description:
        "Ein unerwarteter Fehler ist aufgetreten. Wenn das Problem weiterhin besteht, melde es über `/support discord`.",
      invalid_option_title: "Ungültige Option",
      invalid_option_description: "Die ausgewählte Option ist ungültig. Wähle eine gültige Option aus.",
      permission_denied_title: "Zugriff verweigert",
      permission_denied_description:
        "Dir fehlt die Berechtigung für diesen Befehl. Nur Mitglieder mit der Berechtigung `Server verwalten` können ihn verwenden.",
      server_not_found_title: "Server nicht gefunden",
      server_not_found_description:
        "In der Datenbank wurden keine Informationen zu diesem Server gefunden. Versuche es erneut oder wende dich an den Support, falls das Problem bestehen bleibt.",
      generic_error_title: "Fehler",
      generic_error_description:
        "Bei der Verarbeitung deiner Anfrage ist ein Fehler aufgetreten. Versuche es später erneut.",
      brave_api: {
        missing_key: {
          title: "Brave-API-Schlüssel fehlt",
          description:
            "Für die Suche brauche ich einen API-Schlüssel für Brave Search. Auf diesem Server ist noch keiner eingerichtet. Ein Mitglied mit der Berechtigung `Server verwalten` kann ihn unter `/providers` hinterlegen.",
          footer: "Öffne /help und wähle „Einrichtung“ > „Erste Schritte“ > „API-Schlüssel besorgen“",
        },
      },
      operation_failed_title: "Vorgang fehlgeschlagen",
      operation_failed_description: "Der Vorgang konnte nicht abgeschlossen werden. Versuche es erneut.",
      provider_not_supported_title: "Anbieter nicht unterstützt",
      provider_not_supported_description: "Der ausgewählte KI-Anbieter wird derzeit nicht unterstützt.",
      channel_missing_permissions_title: "Berechtigungen fehlen",
      channel_missing_permissions_description:
        "Ich kann den Nachrichtenverlauf in diesem Kanal nicht lesen. Gib mir bitte die Berechtigungen **Kanal ansehen** und **Nachrichtenverlauf anzeigen**. Für den Textchat eines Sprachkanals brauche ich zusätzlich **Verbinden**.",
      webhook_missing_permissions_title: "Webhook-Berechtigungen fehlen",
      webhook_missing_permissions_description:
        "Ich kann in diesem Kanal keine Webhooks erstellen. Nebenpersonas senden daher normale Bot-Nachrichten. Gib mir hier die Berechtigung **Webhooks verwalten**, damit Nebenpersonas eigene Avatare verwenden können.",
      webhook_limit_title: "Webhook-Limit erreicht",
      webhook_limit_description:
        "Dieser Kanal hat Discords Limit von 10 Webhooks erreicht. Nebenpersonas senden daher normale Bot-Nachrichten. Lösche ungenutzte Webhooks oder reduziere die Zahl der Nebenpersonas, die in diesem Kanal antworten.",
      webhook_unknown_error_title: "Webhook-Fehler",
      webhook_unknown_error_description:
        "Ich konnte in diesem Kanal keinen Webhook erstellen. Nebenpersonas senden daher normale Bot-Nachrichten. Prüfe meine Berechtigungen und versuche es erneut.",
      voice_transcription_failed_title: "Transkription fehlgeschlagen",
      voice_transcription_failed_description:
        "Ich konnte diese Sprachnachricht nicht transkribieren. Versuch es erneut oder schick die Nachricht als Text.",
      web_search_failed: {
        description:
          "Keine der hier verfügbaren Suchmaschinen hat funktioniert. Versuche es in ein paar Minuten erneut.",
        title: "Websuche fehlgeschlagen",
      },
      web_search_needs_setup: {
        description:
          "Hier ist keine funktionierende Suchmaschine eingerichtet. Ein Mitglied mit `Server verwalten` kann unter `/providers` einen Brave-Search-Schlüssel hinzufügen oder unter `/config` > Plugins > MCP-Server eine Such-MCP-Verbindung einrichten. Der Bot-Host kann auch SearXNG starten. Siehe [Websuche](https://docs.tomoribot.app/en/features/capabilities/tools-and-extensions/web-search/).",
        title: "Websuche muss eingerichtet werden",
      },
    },
  },
  rate_limit: {
    user_exceeded_title: "Anfragelimit erreicht",
    user_exceeded_description:
      "Über alle Server hinweg werden gerade zu viele deiner Nachrichten gleichzeitig verarbeitet. Zum Schutz vor Missbrauch habe ich deinen letzten Aufruf verworfen. Warte, bis einige Nachrichten verarbeitet sind, bevor du weitere sendest.",
    server_exceeded_title: "Server überlastet",
    server_exceeded_description:
      "Auf diesem Server werden gerade so viele Nachrichten gleichzeitig verarbeitet, dass ich ausgelastet bin! Versuch es gleich noch einmal oder schreib mir auf einem anderen Server oder per Direktnachricht.",
    error_memory_critical_title: "System überlastet",
    error_memory_critical_description:
      "Mein Arbeitsspeicher ist gerade so stark ausgelastet, dass ich keine Dateien annehmen kann. Versuch es gleich noch einmal.",
    error_quota_exceeded_title: "Tageslimit erreicht",
    error_quota_exceeded_description:
      "Du hast dein Tageslimit für diesen Befehl erreicht. Dein Kontingent wird um **{reset_time}** zurückgesetzt. Versuche es danach erneut.",
  },
  events: {
    addBot: {
      rejoin_title: "Ich bin zurück!",
      rejoin_description:
        "Anscheinend bin ich wieder auf diesem Server! Eure Einstellungen und Personas sind noch da. Mit `/config`, `/persona`, `/memories` und `/providers` könnt ihr sie prüfen oder ändern.{legalNotice}",
      setup_prompt_title: "Erfolgreich hinzugefügt",
      setup_prompt_description:
        "Zum Start sollte jemand mit der Berechtigung **Server verwalten** über `/setup` die erste Persona und den Anbieter auswählen. Hilfe findest du in `/help` unter **Einrichtung** oder in der offiziellen [Kurzanleitung](https://docs.tomoribot.app/en/introduction/quickstart/).{legalNotice}",
    },
  },
  reminders: {
    dual_time_display:
      "{server_time} ({server_offset}, Serverzeit) / {user_time} ({user_offset}, Ortszeit von {user_nickname})",
    reminder_set_title: "⏰ {persona_nickname} hat eine Erinnerung eingerichtet",
    reminder_set_description: "Ich erinnere {user_nickname} um `{reminder_time}` an „**{reminder_purpose}**“.",
    reminder_set_footer:
      "In {time_remaining} verschicke ich eine Erwähnung. Mit `/scheduled-task remove` kannst du Erinnerungen löschen.",
    recurring_reminder_set_footer:
      "Erste Erwähnung in {time_remaining}.\nWiederholung: {repeat_text}\nMit `/scheduled-task remove` kannst du Erinnerungen löschen.",
    recurring_task_set_title: "🔁 {persona_nickname} hat eine wiederkehrende Aufgabe eingerichtet",
    recurring_task_set_details:
      "Ich führe „**{reminder_purpose}**“ ab `{reminder_time}` aus.\nWiederholung: {repeat_text}",
    recurring_task_set_footer: "Mit `/scheduled-task remove` kannst du Erinnerungen löschen.",
    task_set_title: "✅ {persona_nickname} hat eine Aufgabe eingerichtet",
    task_set_description: "Ich führe „**{reminder_purpose}**“ um `{reminder_time}` aus.",
    task_set_footer:
      "Die Aufgabe wird in {time_remaining} ausgeführt. Mit `/scheduled-task remove` kannst du Erinnerungen löschen.",
    task_updated_title: "✅ {persona_nickname} hat eine geplante Aufgabe aktualisiert",
    task_updated_description:
      "Aktualisierte Erinnerung: „**{reminder_purpose}**“\nNächste Ausführung: `{reminder_time}`\nWiederholung: {repeat_text}",
    task_updated_footer:
      "Mit `/scheduled-task edit` und `/scheduled-task remove` kannst du geplante Aufgaben bearbeiten oder löschen.",
    task_deleted_title: "🗑️ {persona_nickname} hat eine geplante Aufgabe gelöscht",
    task_deleted_description: "Gelöscht: „**{reminder_purpose}**“",
    task_deleted_footer: "Diese geplante Aufgabe wird nicht mehr ausgeführt.",
    task_update_repeat_none: "einmalig",
    task_update_repeat_hours: "alle {repetition_interval_hours} Std.",
    task_update_repeat_months: "alle {repetition_interval_months} Mon.",
    task_update_repeat_minutes: "alle {repetition_interval_minutes} Min.",
    task_update_repeat_count: "verbleibende Zustellungen: {count}",
    task_update_repeat_until: "bis {time} ({offset})",
    task_update_repeat_window: "täglich von {start} bis {end} ({offset})",
    triggered_footer_recurring_completed:
      "Die Generierung ist fehlgeschlagen. Deshalb erscheint der geplante Inhalt unverändert. Die maximale Anzahl an Wiederholungen ist erreicht.",
    expand_task_button: "Ganze Aufgabe anzeigen",
    expand_task_title: "Vollständiger Aufgabeninhalt",
    reminder_triggered_title: "Erinnerung ausgelöst (Zustellung fehlgeschlagen)",
    task_triggered_title: "Aufgabe ausgelöst (Zustellung fehlgeschlagen)",
    triggered_description: "**ID des geplanten Eintrags:** `{reminder_id}`\n**Ursprünglicher Inhalt:**",
    triggered_footer_one_time:
      "Die Generierung ist mehrfach fehlgeschlagen. Deshalb erscheint der geplante Inhalt unverändert. Dieser einmalige Zeitplan ist abgeschlossen und wurde entfernt.",
    triggered_footer_recurring_retained:
      "Die Generierung ist mehrfach fehlgeschlagen. Deshalb erscheint der geplante Inhalt unverändert. Der nächste Termin bleibt wie geplant. Mit `/scheduled-task edit` oder `/scheduled-task remove` kannst du ihn verwalten.",
    triggered_footer_recurring_removed:
      "Die Generierung ist mehrfach fehlgeschlagen und der nächste Termin konnte nicht beibehalten werden. Der wiederkehrende Zeitplan wurde entfernt. Erstelle ihn erneut, sobald das Problem behoben ist.",
    reminder_quota_title: "Erinnerung ohne KI gesendet (Kontingent aufgebraucht)",
    task_quota_title: "Aufgabe übersprungen (Kontingent aufgebraucht)",
    reminder_quota_description:
      "Das Textkontingent des Mitglieds, das diese Erinnerung eingerichtet hat, ist aufgebraucht. Deshalb erscheint die Erinnerung ohne KI-Bearbeitung.\n**ID des geplanten Eintrags:** `{reminder_id}`\n**Ursprünglicher Inhalt:**",
    task_quota_description:
      "Dein Textkontingent ist aufgebraucht. Deshalb konnte diese Aufgabe nicht ausgeführt werden.\n**ID des geplanten Eintrags:** `{reminder_id}`\n**Ursprünglicher Inhalt:**",
    quota_footer_one_time: "Dieser einmalige Zeitplan ist abgeschlossen und wurde entfernt.",
    quota_footer_recurring_retained:
      "Der nächste Termin bleibt wie geplant. Sobald wieder Kontingent verfügbar ist, läuft die Ausführung wie gewohnt. Mit `/scheduled-task edit` oder `/scheduled-task remove` kannst du den Zeitplan verwalten.",
    quota_footer_recurring_completed: "Die maximale Anzahl an Wiederholungen ist erreicht.",
    quota_footer_recurring_removed:
      "Der nächste Termin konnte nicht beibehalten werden. Deshalb wurde dieser wiederkehrende Zeitplan entfernt.",
    removed_after_failures_title: "Geplanter Eintrag entfernt",
    removed_after_failures_description:
      "Der geplante Eintrag `{reminder_id}` ist {failed_occurrences} Mal in Folge fehlgeschlagen und konnte nicht in seinem Kanal veröffentlicht werden. Deshalb wurde er entfernt. Erstelle ihn erneut, sobald die Kanalberechtigungen oder der KI-Anbieter wieder funktionieren.\n**Ursprünglicher Inhalt:**",
    reminder_jail_description:
      "Die Persona, die diese Erinnerung eingerichtet hat, sitzt im Gefängnis. Deshalb sende ich sie automatisch.",
    reminder_jail_title: "Erinnerung",
    task_jail_description:
      "Die Persona, mit der du diese Aufgabe geplant hast, sitzt im Gefängnis und konnte sie nicht ausführen.",
    task_jail_title: "Aufgabe übersprungen",
  },
};
