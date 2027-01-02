export default {
  learn: {
    description: "Aus Chatverläufen lernen und das gewonnene Wissen speichern.",
    history: {
      description: "Lass die KI Wissen aus dem Chatverlauf dieses Kanals gewinnen.",
      name_description: "Name des neuen Dokuments. Er muss im gewählten Bereich eindeutig sein.",
      learner_description: "Wer soll daraus lernen? Für die Hauptpersona leer lassen.",
      learner_choice_automatic: "Automatisch (alle Personas, die mitgeredet haben)",
      learner_choice_global: "Global (alle Personas teilen sich das Wissen)",
      learner_unresolved_title: "Persona nicht gefunden",
      learner_unresolved_description:
        "Auf diesem Server gibt es keine Persona namens `{learner}`. Wähle eine Persona aus der Liste `learner` oder lass das Feld für die Hauptpersona leer.",
      start_message_id_description:
        "ID der ersten Nachricht im Abschnitt (Rechtsklick auf die Nachricht → Nachrichten-ID kopieren).",
      end_message_id_description:
        "Optional. ID der letzten Nachricht im Abschnitt (höchstens 100 Nachrichten ab dem Start).",
      limit_description: "Anzahl der zu verarbeitenden Nachrichten (50-100). Standardwert ist 100.",
      prompt_description:
        "Bearbeitbare Systemprompt-Vorlage für die KI (Gespräch, Rollenspiel oder aus Sicht einer Persona).",
      prompt_choice_conversation: "Gespräch",
      prompt_choice_roleplay: "Rollenspiel",
      prompt_choice_in_character: "Aus Sicht einer Persona",
      prompt_modal_title: "Systemprompt für die Auswertung",
      prompt_modal_label: "Systemprompt",
      prompt_modal_placeholder: "Anweisungen für die Auswertung des Chatverlaufs …",
      prompt_modal_channels_label: "Kanäle (optional)",
      prompt_modal_channels_description:
        "Dokument nur in diesen Kanälen und ihren Threads nutzen. Für alle Kanäle leer lassen.",
      in_character_scope_invalid_title: "Für diese Perspektive fehlt eine Persona",
      in_character_scope_invalid_description:
        "In diesem Modus hält eine einzelne Persona ihre Erinnerungen aus ihrer Sicht fest. Das geht weder mit „Automatisch“ noch mit „Global“. Wähle unter `learner` eine Persona oder lass das Feld für die Hauptpersona leer.",
      no_permission_title: "Keine Berechtigung",
      no_permission_description: "Um den Kanalverlauf auszuwerten, brauchst du die Berechtigung **Server verwalten**.",
      model_incompatible_title: "Modell nicht geeignet",
      model_incompatible_description:
        "Für die Auswertung des Chatverlaufs sind strukturierte Ausgaben erforderlich. Das aktuelle Modell unterstützt sie nicht. Wähle unter `/config` > Modelle > Modelle wechseln ein geeignetes Modell.",
      no_embedding_model_title: "Kein Embedding-Modell eingerichtet",
      no_embedding_model_description: "Wähle unter `/config` > Modelle > Modelle wechseln ein Embedding-Modell aus.",
      invalid_start_id_title: "Ungültige ID der ersten Nachricht",
      invalid_start_id_description:
        "In diesem Kanal wurde keine Nachricht mit der ID `{start_message_id}` gefunden. Prüfe, ob die ID stimmt und aus diesem Kanal stammt (Rechtsklick auf die Nachricht → Nachrichten-ID kopieren).",
      invalid_end_id_title: "Ungültige ID der letzten Nachricht",
      invalid_end_id_description:
        "In diesem Kanal wurde keine Nachricht mit der ID `{end_message_id}` gefunden. Prüfe, ob die ID stimmt und aus diesem Kanal stammt (Rechtsklick auf die Nachricht → Nachrichten-ID kopieren).",
      end_not_after_start_title: "Die letzte Nachricht muss später sein",
      end_not_after_start_description:
        "Die Nachricht mit der ID `end_message_id` muss nach der Nachricht mit der ID `start_message_id` gesendet worden sein. Prüfe beide IDs und versuche es erneut.",
      end_too_far_title: "Zu viele Nachrichten im Abschnitt",
      end_too_far_description:
        "`{end_message_id}` liegt mehr als 100 Nachrichten hinter `start_message_id`. Discord erlaubt nur 100 Nachrichten pro Abruf. Wähle eine frühere Endnachricht oder lass die ID weg und verwende `limit`.",
      no_messages_title: "Kanalende erreicht",
      no_messages_description:
        "Nach der angegebenen Startnachricht gibt es in diesem Kanal keine weiteren Nachrichten.",
      no_extractable_content_title: "Keine verwertbaren Inhalte",
      no_extractable_content_description:
        "Dieser Abschnitt enthält nur Systemnachrichten oder leere Nachrichten. Mit der unten angegebenen Nachrichten-ID kannst du beim nächsten Abschnitt weitermachen.",
      no_facts_extracted_title: "Keine Fakten gefunden",
      no_facts_extracted_description:
        "Die KI konnte in diesem Abschnitt keine relevanten Fakten finden. Vielleicht war das Gespräch zu kurz oder bestand nur aus belanglosen Nachrichten.",
      extraction_failed_title: "Auswertung fehlgeschlagen",
      extraction_failed_description:
        "Das Modell konnte keine strukturierten Daten ausgeben, daher konnten keine Fakten gewonnen werden ({failed_windows} von {total_windows} Abschnitten fehlgeschlagen). Meist unterstützt das Modell keine Ausgabe nach JSON-Schema. Probiere ein anderes Modell. Meldung des Anbieters:",
      duplicate_title: "Dokumentname bereits vergeben",
      duplicate_description:
        "In diesem Bereich gibt es bereits ein Dokument namens `{name}`. Wähle einen anderen Namen.",
      limit_exceeded_title: "Dokumentlimit erreicht",
      limit_exceeded_description:
        "In diesem Bereich ({scope}) gibt es bereits {current_count} von maximal {max_allowed} Dokumenten. Entferne mit `/memories` einige davon, bevor du weitere hinzufügst.",
      server_chunk_limit_title: "Limit für Textabschnitte erreicht",
      server_chunk_limit_description:
        "Damit wären es zu viele Textabschnitte für {scope}. Das Limit liegt bei {max_chunks}. Entferne zuerst einige Dokumente.",
      progress_fetching: "Kanalnachrichten werden abgerufen …",
      progress_extracting: "{message_count} Nachrichten werden ausgewertet (Abschnitt {current}/{total}) …",
      success_title: "Chatverlauf ausgewertet",
      success_description:
        "Aus **{message_count}** Nachrichten wurden **{fact_count}** Fakten gewonnen und unter **{name}** gespeichert ({chunk_count} Textabschnitte). Geltungsbereich: {scope}.",
      success_automatic_description:
        "Aus **{message_count}** Nachrichten wurden **{fact_count}** Fakten gewonnen.\n\n  {persona_list}",
      success_automatic_persona_line:
        "**{persona_name}**: als **{doc_name}** gespeichert ({chunk_count} Textabschnitte)",
      success_automatic_global_fallback:
        "Keine Persona erkannt. Das Wissen wurde unter **{name}** für den ganzen Server gespeichert.",
      scope_label_persona: "Persona „{persona_name}“",
      scope_label_global: "gesamter Server",
      success_footer:
        "**Zeitraum:** <t:{first_unix}:f> → <t:{last_unix}:f>\n  **ID der letzten Nachricht:** `{last_message_id}` ([zur Nachricht]({jump_link}))\n\n  {end_status}",
      end_status_reached_end: "**Das Ende des Kanals ist erreicht.**",
      end_status_more_available:
        "Trage die Nachrichten-ID oben als `start_message_id` ein, um an dieser Stelle fortzufahren.",
    },
  },
};
