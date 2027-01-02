export default {
  setup: {
    description: "Richte TomoriBot ein und wähle den KI-Anbieter und die Persönlichkeit aus.",
    language_description: "In welcher Sprache möchtest du die Einrichtung durchlaufen?",
    humanizer_option_none_label: "Aus",
    humanizer_option_none_desc:
      "Nutzt deinen Systemprompt und fasst den Text zwischen zwei Tool-Aufrufen zu einer Antwort zusammen.",
    humanizer_option_light_label: "Leicht",
    humanizer_option_light_desc:
      "Nutzt deinen Systemprompt und sendet jede Nachricht sofort einzeln, ohne Tippanzeige.",
    humanizer_option_default_label: "Standard",
    humanizer_option_default_desc: "Wie „Leicht“, mit Tippanzeige und zufälligen Denkpausen zwischen den Nachrichten.",
    humanizer_option_heavy_label: "Stark",
    humanizer_option_heavy_desc:
      "Wie „Standard“, aber Sätze werden einzeln gesendet und lockerer geschrieben (klein, weniger Satzzeichen).",
    next_steps_title: "Empfohlene nächste Schritte",
    learn_more_title: "Mehr erfahren",
    heads_up_title: "Noch ein paar Hinweise",
    channel_access_warning_field: "Hier kann ich noch nicht schreiben",
    channel_access_warning_value:
      "Die Einrichtung ist abgeschlossen. Ich kann hier nicht antworten, weil meiner Rolle die Berechtigung fehlt, den Kanal zu sehen oder Nachrichten zu senden. Gib meiner Rolle im Kanal oder in der Kategorie die Berechtigungen **Kanal anzeigen**, **Nachrichten senden** und **Nachrichtenverlauf anzeigen**.",
    zai_tos_warning_field: "Nutzungsbedingungen von Z.ai",
    zai_tos_warning_value:
      "Z.ai erlaubt inzwischen nur noch Programmieraufgaben und den Einsatz von Agenten. Allgemeine Chats mit Z.ai erfolgen auf eigenes Risiko und können gegen die Nutzungsbedingungen verstoßen.",
    byok_bootstrap_field: "Eigene Schlüssel (BYOK)",
    byok_bootstrap_value:
      "Bei der Einrichtung aktiviert. Für selbst ausgelöste Nachrichten brauchen Mitglieder einen eigenen Anbieter. Mit {toggle_command} kannst du das später abschalten. Die Anleitung findest du unter {help_personal_provider} bei Einrichtung > Persönliches Profil > Persönliche Anbieter (fortgeschritten).",
    dm_context_explanation_title: "Über Direktnachrichten",
    dm_context_explanation:
      "Auch diesen privaten Chat nenne ich „Server“. Hier funktionieren alle Serverfunktionen genauso wie sonst, nur unter uns. Meine Servererinnerungen aus diesem Chat gelten also nur hier.",
    already_setup_title: "Bereits eingerichtet",
    already_setup_summary_description:
      "Dieser Server ist schon eingerichtet. Hier siehst du den aktuellen Textanbieter und wie du ihn ändern kannst.",
    current_provider_field: "Aktueller Textanbieter",
    current_byok_field: "Eigene Schlüssel (BYOK)",
    current_byok_enabled_value:
      "Aktiv. Mitglieder brauchen für selbst ausgelöste Nachrichten eigene Anbieter. Ändern mit {toggle_command}.",
    current_byok_disabled_value:
      "Inaktiv. Ohne persönlichen Anbieter kann für selbst ausgelöste Nachrichten der Serveranbieter einspringen. Ändern mit {toggle_command}.",
    already_setup_next_steps_field: "Nächste Schritte",
    already_setup_next_steps_value:
      "Mit {provider_add_command} speicherst du einen weiteren Serveranbieter. Über {model_text_command} wechselst du das aktive Textmodell. Mit {byok_toggle_command} schaltest du BYOK um. Hilfe für Mitglieder gibt es unter {help_personal_provider} bei Einrichtung > Persönliches Profil > Persönliche Anbieter (fortgeschritten).",
    broken_state_title: "Einrichtung unvollständig",
    broken_state_description:
      "Es gibt eine Persona, aber die Serverkonfiguration oder der Verweis auf das KI-Modell fehlt.\n\nWähle mit {model_text_command} ein funktionierendes Modell oder registriere mit {provider_add_command} einen neuen Anbieter.",
    already_setup_description:
      "Ich bin für diesen Server schon eingerichtet. Ändere meine Einstellungen über `/config`, `/persona` oder `/memories`.\n\nWenn du meinen Anbieter wechseln möchtest, kannst du mit `/providers` einen neuen Standardanbieter für Text registrieren und aktivieren.",
    wizard: {
      title: "TomoriBot einrichten",
      intro: "Erledige alle Punkte und schließe die Einrichtung ab.",
      intro_ready: "Alles bereit. Prüfe deine Angaben und schließe die Einrichtung ab.",
      progress: "{done} von {total} erledigt",
      policies_name: "Richtlinien",
      policies_description: "Lies und akzeptiere die Nutzungsbedingungen und die Datenschutzerklärung.",
      policies_pending: "Noch nicht geprüft.",
      policies_completed: "Gelesen und akzeptiert.",
      policies_button_start: "Richtlinien lesen und akzeptieren",
      policies_button_edit: "Richtlinien lesen",
      policies_modal_title: "Richtlinien",
      policies_modal_context:
        "Bitte lies die Richtlinien von TomoriBot, bevor du die Einrichtung abschließt.\n\nTomoriBot speichert deinen Chatverlauf nicht. Für Antworten liest der Bot die letzten Nachrichten im jeweiligen Kanal und sendet sie als Kontext an den KI-Anbieter dieses Servers. Prüfe die eigenen Nutzungsbedingungen und Datenschutzregeln der Anbieter und benutzerdefinierten Endpunkte separat.",
      policies_modal_acceptance:
        "Wenn du fortfährst, bestätigst du, dass du die [Nutzungsbedingungen]({terms_url}) und die [Datenschutzerklärung]({privacy_url}) von TomoriBot gelesen hast und akzeptierst. Mitglieder können beide jederzeit mit `/legal` aufrufen. Bitte informiere sie selbst darüber, dass hier eine KI antwortet und welche Inhalte sie dafür liest.",
      policies_modal_choice_label: "Bestätige alle drei Punkte",
      policies_choice_terms: "Ich akzeptiere TomoriBots Nutzungsbedingungen",
      policies_choice_privacy: "Ich habe TomoriBots Datenschutzerklärung gelesen",
      policies_choice_members:
        "Ich erkläre Mitgliedern TomoriBots Datennutzung und helfe, Alters- und Nutzungsregeln durchzusetzen.",
      policies_required: "Bestätige alle drei Punkte, um fortzufahren.",
      policies_denied: "Bei dieser Einrichtung musst du keine Richtlinien bestätigen.",
      provider_name: "KI-Anbieter",
      provider_description: "Wie soll der Bot für seine Antworten auf ein KI-Modell zugreifen?",
      provider_pending: "Kein Anbieter ausgewählt.",
      provider_hint:
        "Du brauchst einen API-Schlüssel? Öffne {help} und dann Einrichtung > Erste Schritte > API-Schlüssel besorgen.",
      provider_catalog_encrypted: "Der API-Schlüssel ist verschlüsselt.",
      provider_byok_summary: "Eigene Schlüssel (BYOK) aktiviert.",
      provider_custom_pending: "Der Endpunkt muss noch eingerichtet werden.",
      provider_custom_summary: "{label}\nModell: {model}",
      provider_select_placeholder: "Zugriff auswählen ...",
      provider_option_catalog: "KI-Anbieter (empfohlen)",
      provider_option_catalog_description: "Gib einen API-Schlüssel ein. Unter /help erfährst du, wo du ihn bekommst.",
      provider_option_custom: "Eigener Endpunkt",
      provider_option_custom_description: "Verbinde deinen KI-Server oder einen OpenAI-kompatiblen Endpunkt.",
      provider_option_byok: "Eigene Schlüssel (BYOK)",
      provider_option_byok_description:
        "Jedes Mitglied richtet mit /personal providers einen eigenen API-Schlüssel oder Endpunkt ein.",
      settings_name: "Starteinstellungen",
      settings_description: "Wähle die erste Persona, den Antwortstil und optionale Funktionen.",
      settings_pending: "Noch nicht eingerichtet.",
      settings_button_start: "Starteinstellungen festlegen",
      settings_button_edit: "Starteinstellungen bearbeiten",
      settings_modal_title: "Starteinstellungen",
      settings_persona_label: "Persona",
      settings_persona_description: "Wähle, als welche Persona ich nach der Einrichtung antworte.",
      settings_persona_placeholder: "Persona-Vorlage auswählen ...",
      settings_humanizer_label: "Humanizer-Vorlage",
      settings_humanizer_description:
        "Wie menschlich soll ich antworten? Regelbasiert, ohne Mehrkosten oder Wartezeit. Ändern in /config.",
      settings_humanizer_placeholder: "Antwortstil auswählen ...",
      settings_timezone_label: "Zeitverschiebung",
      settings_timezone_description: "Für Erinnerungen und Ortszeit. Leer lassen für UTC.",
      settings_timezone_placeholder: "z. B. 8, -5, 0, 5:30",
      settings_system_prompt_label: "Standard-Systemprompt",
      settings_system_prompt_description: "Wähle die grundlegenden Anweisungen für Antworten.",
      settings_system_prompt_placeholder: "Standard-Systemprompt auswählen ...",
      settings_features_label: "Optionale Funktionen",
      settings_features_description:
        "Wähle die Funktionen aus, die du einschalten möchtest. Du kannst das später unter `/config` ändern.",
      settings_features_invalid: "Ungültige Auswahl. Öffne die Starteinstellungen erneut und versuche es noch einmal.",
      settings_features: {
        expressions: {
          label: "Ausdrucksmittel verwenden",
          description: "Emojis in Antworten verwenden, mit Emojis reagieren und Serversticker senden.",
        },
        playful_interactions: {
          label: "Spielerische Interaktionen",
          description: "Personas können Gefühle durch Umarmungen, Bisse, Kopfnüsse und kleine Snacks zeigen.",
        },
        danbooru: {
          label: "Danbooru-Tools",
          description: "Tags für Animefiguren nachschlagen und Bilder von Danbooru teilen.",
        },
        natural_nudges: {
          label: "Gesprächsimpulse",
          description: "Personas können ohne Erwähnung Gespräche beginnen und sich an laufenden Chats beteiligen.",
        },
        dice_rolls: {
          label: "Würfeln",
          description: "Personas können im Chat für Spiele, Proben und Zufallsentscheidungen würfeln.",
        },
        self_message_management: {
          label: "Eigene Nachrichten und Threads",
          description:
            "Eigene Nachrichten ändern oder löschen, neue Nachrichten anheften und öffentliche Threads erstellen.",
        },
        user_blocking: {
          label: "Mitglieder blockieren",
          description:
            "Personas können Mitglieder vorübergehend ignorieren oder deren Nachrichten im Kontext ausblenden.",
        },
        user_info_updates: {
          label: "Nutzerdaten automatisch aktualisieren",
          description: "Spitznamen, Pronomen und Zeitzonen anhand von Gesprächen aktualisieren.",
        },
        short_term_memory: {
          label: "Kurzzeitgedächtnis zusammenfassen",
          description: "Neue Gespräche automatisch zusammenfassen und so das Kurzzeitgedächtnis aktuell halten.",
        },
        response_drafting: {
          description: "Prüfe Antworten vor dem Senden. Das dauert länger und kostet zusätzliche Tokens.",
          label: "Antwortentwürfe",
        },
      },
      settings_built_in_prompt: "Integrierter Standard (empfohlen)",
      settings_built_in_prompt_description: "Kurze Antworten, eigenständige Nutzung von Erinnerungen und Tools.",
      settings_built_in_prompt_summary: "Integrierter Standard",
      settings_prompt_unknown: "Nicht im Prompt-Katalog",
      settings_persona_unknown: "Nicht im Persona-Katalog",
      settings_catalog_unavailable: "Prüfung gerade nicht möglich",
      settings_persona_stale: "Diese Vorlage ist nicht mehr verfügbar. Wähle eine andere.",
      settings_timezone_invalid:
        "Gib die Zeitverschiebung in ganzen, halben oder Viertelstunden an, z. B. 8, -5, 5:30 oder 5:45.",
      settings_timezone_out_of_range: "Die Zeitverschiebung muss zwischen -12 und 14 Stunden liegen.",
      settings_unavailable: "Solange die Vorlagenkataloge fehlen, kannst du die Starteinstellungen nicht ändern.",
      settings_summary_persona: "Persona: {persona}",
      settings_summary_reply_style: "Antwortstil: {style}",
      settings_summary_timezone: "Zeitzone: {tz}",
      settings_summary_system_prompt: "Systemprompt: {prompt}",
      settings_summary_features: "Optionale Funktionen: {enabled} von {total} aktiv",
      finish_label: "Einrichtung abschließen",
      cancel_label: "Abbrechen",
      cancelled_title: "Einrichtung abgebrochen",
      cancelled_description: "Die Einrichtung wurde abgebrochen. Eingegebene Zugangsdaten wurden entfernt.",
      session_ended_title: "Sitzung beendet",
      session_ended_description: "Diese Einrichtung ist nicht mehr verfügbar. Starte sie mit /setup erneut.",
      commit_failed_title: "Einrichtung nicht bestätigt",
      commit_failed_description: "Prüfe mit /setup, ob die Einrichtung abgeschlossen wurde.",
      change_failed_title: "Änderung nicht gespeichert",
      commit_in_progress: "Die Einrichtung wird bereits gespeichert. Warte einen Moment.",
      commit_in_progress_title: "Einrichtung wird gespeichert",
      receipt_footer_avatar_skipped_dm:
        "In Direktnachrichten sind keine Avatar-Updates möglich. Der Avatar der Vorlage wurde übersprungen.",
      receipt_footer_avatar_failed:
        "Der Avatar der Vorlage konnte auf diesem Server nicht aktualisiert werden. Du kannst ihn später erneut festlegen.",
      receipt_title: "Einrichtung abgeschlossen!",
      receipt_desc: "Ich bin jetzt als `{persona}` auf diesem Server startklar!",
      receipt_desc_with_model:
        "Ich bin startklar! Auf diesem Server antworte ich als `{persona}` mit `{model_name}`, dem Standardmodell von `{provider}`.",
      receipt_desc_custom_endpoint:
        "Ich bin startklar! Auf diesem Server antworte ich als `{persona}` mit `{model_name}` über deinen Endpunkt `{endpoint}`.",
      receipt_desc_byok:
        "Ich bin als `{persona}` auf diesem Server startklar! Solange BYOK aktiv ist, nutzt jedes Mitglied den eigenen Anbieter.",
      receipt_desc_dm: "Ich bin jetzt als `{persona}` in unserem privaten Chat startklar!",
      receipt_desc_dm_with_model:
        "Ich bin startklar! In unserem privaten Chat antworte ich als `{persona}` mit `{model_name}` über `{provider}`.",
      receipt_desc_custom_endpoint_dm:
        "Ich bin startklar! In unserem privaten Chat antworte ich als `{persona}` mit `{model_name}` über deinen Endpunkt `{endpoint}`.",
      receipt_desc_byok_dm:
        "Ich bin als `{persona}` in unserem privaten Chat startklar! Solange BYOK aktiv ist, nutze ich für deine Nachrichten deinen eigenen Anbieter.",
      receipt_next_steps:
        "- **Erwähne mich im Chat**, um loszulegen!\n- Mit `/persona` änderst du meinen Namen, mein Aussehen und meine Persönlichkeit.\n- Mit `/config` legst du fest, wie ich mich verhalte und was ich kann.\n- Mit `/memories` bringst du mir etwas über dich und diesen Server bei.\n- Mit `/expressions initialize` kann ich die Emojis und Sticker dieses Servers nutzen.",
      receipt_next_steps_dm:
        "- **Schreib mir einfach hier**, um loszulegen!\n- Mit `/persona` änderst du meinen Namen, mein Aussehen und meine Persönlichkeit.\n- Mit `/config` legst du fest, wie ich mich verhalte und was ich kann.\n- Mit `/memories` bringst du mir etwas über dich bei.",
      receipt_learn_more:
        "Was ich alles kann, erfährst du im [offiziellen Wiki](https://docs.tomoribot.app/en/features/) oder unter {help} bei Funktionen.\n- [Mehrere Personas](https://docs.tomoribot.app/en/features/chatting-personality/multiple-personas/) für Aussehen, Stimmen und Auslöser\n- [Chat und Auslöser](https://docs.tomoribot.app/en/features/chatting-personality/chatting-and-triggers/) für meine Beteiligung am Gespräch\n- [Erinnerungen](https://docs.tomoribot.app/en/features/knowledge/memory/long-term-memory/) für Personen, Fakten und Kontext\n- [Personalisierung](https://docs.tomoribot.app/en/features/knowledge/personalization/) für deine Vorlieben\n- [Medienerstellung](https://docs.tomoribot.app/en/features/capabilities/media-generation/image-generation/) für Bilder, Videos und Sprache\n- [Tools und Erweiterungen](https://docs.tomoribot.app/en/features/capabilities/tools-and-extensions/built-in-tools/) für Websuche und eigene Tools",
      permission_denied: "Zum Einrichten brauchst du das Recht „Server verwalten“.",
      env_mismatch: "Die Umgebungseinstellungen haben sich geändert. Starte die Einrichtung erneut.",
      forbidden: "Diese Einrichtung gehört zu einem anderen Nutzer oder Kanal.",
      finish_incomplete: "Erfülle alle Voraussetzungen, bevor du die Einrichtung abschließt.",
      provider_validation_failed_title: "API-Schlüssel nicht gespeichert",
      provider_validation_failed:
        "Der Anbieter hat den API-Schlüssel abgelehnt oder konnte ihn nicht prüfen. Es wurde nichts gespeichert.",
      provider_validation_no_balance:
        "Der Anbieter erkennt deinen API-Schlüssel, aber dein Konto hat kein Guthaben für Antworten. Lade auf der Website des Anbieters Guthaben auf und gib den Schlüssel erneut ein. Es wurde nichts gespeichert.",
      provider_invalid:
        "Dieser Anbieter wird nicht unterstützt. Öffne das Menü erneut und wähle einen verfügbaren Anbieter.",
      catalog_modal_title: "API-Schlüssel des Anbieters",
      catalog_provider_label: "Anbieter",
      catalog_provider_description: "Wähle den KI-Anbieter aus, zu dem dein API-Schlüssel gehört.",
      catalog_api_key_label: "API-Schlüssel",
      catalog_api_key_description:
        "Wird geprüft und verschlüsselt. Die Speicherung erfolgt erst nach Abschluss der Einrichtung.",
      catalog_api_key_help:
        "Du weißt nicht, wo du einen API-Schlüssel bekommst? Öffne {help} > Einrichtung > Erste Schritte > API-Schlüssel besorgen.",
      catalog_api_key_placeholder: "Gib diesen Schlüssel niemals weiter",
      custom_endpoint_hint: "Für erfahrene Nutzer, die einen eigenen oder vertrauenswürdigen Endpunkt verwenden.",
      custom_endpoint_connection_pending: "Verbindung: nicht eingerichtet",
      custom_endpoint_connection_configured: "Verbindung: {label}",
      custom_endpoint_model_pending: "Textmodell: nicht eingerichtet",
      custom_endpoint_model_configured: "Textmodell: {model}",
      custom_endpoint_button_connection_start: "Verbindung einrichten",
      custom_endpoint_button_connection_edit: "Verbindung bearbeiten",
      custom_endpoint_button_model_start: "Textmodell einrichten",
      custom_endpoint_button_model_edit: "Textmodell bearbeiten",
      custom_endpoint_failed_title: "Eigener Endpunkt nicht gespeichert",
      custom_endpoint_unreachable:
        "Der Endpunkt ist nicht erreichbar. Prüfe die URL und die Zugangsdaten und versuche es erneut.",
      custom_endpoint_unreachable_detail:
        "Der Endpunkt hat mit diesem API-Protokoll nicht geantwortet. Es wurde nichts gespeichert. Grund: {reason}",
      custom_endpoint_api_style_invalid:
        "Dieses API-Format wird nicht unterstützt. Öffne das Menü erneut und wähle ein Format für Text.",
      custom_endpoint_model_invalid:
        "Ungültige Einstellungen für das Textmodell. Öffne das Formular erneut und versuche es noch einmal.",
      custom_endpoint_connection_modal_title: "Verbindung zum Endpunkt",
      custom_endpoint_api_style_label: "API-Format",
      custom_endpoint_api_style_description: "Wähle das API-Protokoll für deinen Textendpunkt.",
      custom_endpoint_style_openai: "OpenAI-kompatibel",
      custom_endpoint_style_openai_desc: "Standardprotokoll für OpenAI-kompatible APIs.",
      custom_endpoint_style_ollama: "Ollama",
      custom_endpoint_style_ollama_desc: "Natives API-Protokoll von Ollama.",
      custom_endpoint_label_label: "Name des Endpunkts",
      custom_endpoint_label_description: "Ein eindeutiger Name für diesen Endpunkt.",
      custom_endpoint_label_placeholder: "z. B. Mein lokales LLM",
      custom_endpoint_url_label: "Endpunkt-URL",
      custom_endpoint_url_description: "Die Basis-URL, unter der dein Endpunkt erreichbar ist.",
      custom_endpoint_url_placeholder: "https://api.example.com/v1 oder http://localhost:11434",
      custom_endpoint_auth_token_label: "Zugriffstoken",
      custom_endpoint_auth_token_description: "Optionaler Bearer-Token oder API-Schlüssel zur Anmeldung.",
      custom_endpoint_auth_token_placeholder: "Leer lassen, wenn keine Anmeldung nötig ist",
      custom_endpoint_model_modal_title: "Textmodell",
      custom_endpoint_model_code_label: "Modellkennung",
      custom_endpoint_model_code_description: "Die Modellkennung, die dein Endpunkt erwartet.",
      custom_endpoint_model_code_placeholder: "z. B. llama3, gpt-4o, mistral",
      custom_endpoint_num_ctx_label: "Kontextgröße",
      custom_endpoint_num_ctx_description:
        "Kontextfenster in Token (mindestens 512). Leer übernimmt den Standard des Endpunkts.",
      custom_endpoint_num_ctx_placeholder: "z. B. 4096, 8192, 32768 oder leer lassen",
      custom_endpoint_capabilities_label: "Funktionen",
      custom_endpoint_capabilities_description: "Wähle die Funktionen, die dieses Modell unterstützt.",
      custom_endpoint_cap_tools: "Tool-Aufrufe",
      custom_endpoint_cap_tools_desc: "Kann Tool-Anfragen empfangen und beantworten.",
      custom_endpoint_cap_vision: "Bilderkennung",
      custom_endpoint_cap_vision_desc: "Kann Bilder in Nachrichten analysieren.",
      custom_endpoint_cap_structured_output: "Strukturierte Ausgabe",
      custom_endpoint_cap_structured_output_desc: "Unterstützt Ausgaben nach einem festgelegten JSON-Schema.",
      custom_endpoint_cap_json: "JSON-Modus",
      custom_endpoint_cap_json_desc: "Garantiert gültiges JSON als Ausgabe.",
      custom_endpoint_cap_strict_role_alternation: "Strikter Rollenwechsel",
      custom_endpoint_cap_strict_role_alternation_desc: "Nutzer und Assistent müssen sich abwechseln.",
      custom_endpoint_cap_prefix_completion: "Präfix ergänzen",
      custom_endpoint_cap_prefix_completion_desc:
        "Braucht `prefix: true`, um angefangene Antworten fortzusetzen (DeepSeek, Z.ai).",
      custom_endpoint_cap_assistant_prefill: "Antwortanfang vorgeben",
      custom_endpoint_cap_assistant_prefill_desc:
        "Setzt einen vorgegebenen Antwortanfang fort, ohne neu anzufangen oder abzulehnen.",
      custom_endpoint_cap_verbatim_tool_calling: "Tool-Aufrufe im Text",
      custom_endpoint_cap_verbatim_tool_calling_desc:
        "Liest Aufrufe aus dem Text, wenn der Endpunkt keine nativen Tool-Aufrufe unterstützt.",
      provider_byok_guild_only:
        "BYOK für Mitglieder ist nur auf Servern verfügbar. Wähle für Direktnachrichten einen anderen Modus.",
      byok_modal_title: "Eigene Schlüssel (BYOK) bestätigen",
      byok_modal_notice:
        "Mit BYOK verwenden Mitglieder dieses Servers für Antworten ihre eigenen gespeicherten Anbieter. Der Server stellt keinen Ersatz bereit. Mitglieder können ihren Anbieter mit {command} einrichten. [Mehr zu BYOK](https://docs.tomoribot.app/en/features/setup-administration/server-moderation/#user-byok-bring-your-own-key)",
      byok_confirm_label: "BYOK aktivieren",
      byok_confirm_yes: "Ja, BYOK aktivieren",
      byok_confirm_no: "Nein, bisherige Einstellungen behalten",
      byok_choice_invalid: "Ungültige Auswahl. Öffne das Menü erneut und wähle eine Option.",
    },
  },
};
