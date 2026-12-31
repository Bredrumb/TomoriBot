export default {
  tool: {
    description: "Hilfsfunktionen für Gesprächskontext, Prompts und Diagnose.",
    estimate: {
      description: "Verbrauch und Kosten schätzen",
      cost: {
        description: "API-Kosten für kostenpflichtige KI-Anbieter schätzen",
        title: "Geschätzte API-Kosten",
        embed_description:
          "Hier siehst du **SEHR GROBE** Kostenschätzungen pro Auslösung in einem Discord-Kanal bei kostenpflichtigen KI-Anbietern. Als Beispiel dienen die Preise von **{provider}** (Eingabe: {inputPrice}, Ausgabe: {outputPrice} pro Mio. Tokens).",
        current_context_description:
          "Kostenschätzung **nur für deinen aktuellen Kontext**. Die API von **{provider}** zählt die Eingabetokens für Modell **{model}** anhand deiner Einstellungen und des jüngsten Kanalverlaufs. Die Ausgabetokens bleiben geschätzt. Preise pro Mio. Tokens: Eingabe {inputPrice}, Ausgabe {outputPrice}.",
        current_context_estimated_description:
          "Kostenschätzung **nur für deinen aktuellen Kontext**. **{provider}** (Modell **{model}**) bietet keine API zur Live-Zählung. Ich **schätze die Eingabetokens anhand der Zeichenzahl** deiner Einstellungen und des jüngsten Kanalverlaufs (ca. 4 Zeichen pro Token). Die Genauigkeit hängt von der Sprache ab. Für japanischen Text etwa fallen meist mehr Tokens an. Auch die Ausgabetokens sind geschätzt. Preise pro Mio. Tokens: Eingabe {inputPrice}, Ausgabe {outputPrice}.",
        current_input_title: "Gezählte Eingabetokens (aktueller Kontext)",
        current_input_estimated_title: "Geschätzte Eingabetokens (aktueller Kontext)",
        current_input_value: "**Eingabe:** {inputTokens} Tokens\n**Nur Eingabekosten:** ca. {inputCost} pro Auslösung",
        current_output_typical_title: "Geschätzte Ausgabe: typischer Wert",
        current_output_persona_average_title: "Geschätzte Ausgabe: Persona-Durchschnitt",
        current_output_band_value:
          "**Geschätzte Ausgabe:** {outputTokens} Tokens\n**Geschätzte Ausgabekosten:** ca. {outputCost} pro Auslösung",
        average_total_cost_title: "Mittlere Gesamtkosten pro Auslösung",
        average_total_cost_value:
          "**Geschätzte Summe:** {totalTokens} Tokens\nCa. {costPerMessage} pro Auslösung (ca. {costPer100} pro 100 Auslösungen)",
        current_footer:
          "Nur Anbieter mit Live-Zählung messen die Eingabetokens. Die Ausgabetokens sind geschätzt. Der „Persona-Durchschnitt“ berücksichtigt Antworten aus Beispieldialogen und die letzten Beiträge der Persona in diesem Kanal. Fehlt beides, verwende ich einen typischen Schätzwert.",
        current_estimated_footer:
          "Dieser Anbieter hat keine API zur Live-Zählung. Die Eingabetokens sind daher nur grob aus der Zeichenzahl geschätzt, besonders bei Japanisch oder viel JSON im Kontext. Auch die Ausgabetokens sind geschätzt. Der „Persona-Durchschnitt“ berücksichtigt Antworten aus Beispieldialogen und die letzten Beiträge der Persona in diesem Kanal. Fehlt beides, verwende ich einen typischen Schätzwert.",
        no_cost_provider_description: "Keine Kostenangaben für diesen Anbieter",
        unavailable_description:
          "Für den aktuellen Anbieter (**{provider}**) ist keine Live-Kostenschätzung verfügbar.",
        fallback_notice_title: "Live-Zählung nicht verfügbar",
        fallback_notice_value:
          "Mit deinen Einstellungen konnte der Anbieter die Tokens nicht live zählen. Diese Ansicht zeigt daher eine grobe Schätzung.",
        minimum_scenario_title: "Minimum (geringe Nutzung)",
        minimum_scenario_value:
          "**Kontext:** 1 Person ohne Erinnerungen, 1 Absatz zur Persona, weniger als ein Satz pro Nachricht\n**Tokens:** {inputTokens} Eingabe + {outputTokens} Ausgabe",
        average_scenario_title: "Durchschnitt (mäßige Nutzung)",
        average_scenario_value:
          "**Kontext:** 3 Personen mit je 10 Erinnerungen, ca. 16 Absätze zur Persona (mit Eigenschaften und Dialogen), 1-2 Sätze pro Nachricht\n**Tokens:** {inputTokens} Eingabe + {outputTokens} Ausgabe",
        maximum_scenario_title: "Maximum (intensive Nutzung)",
        maximum_scenario_value:
          "**Kontext:** 5 Personen mit je 25 Erinnerungen, ca. 31 Absätze zur Persona (mit Eigenschaften und Dialogen), 2 Absätze pro Nachricht\n**Tokens:** {inputTokens} Eingabe + {outputTokens} Ausgabe",
        breakdown_title: "Was beeinflusst die Kosten?",
        breakdown_value:
          "**Eingabetokens (Kontext für die KI):**\n- Absätze zur Persona mit Eigenschaften und Beispieldialogen\n- Servererinnerungen und persönliche Erinnerungen\n- Aktive Tools, falls vorhanden\n- Nutzerstatus und Erinnerungen an Termine\n- Jüngster Gesprächsverlauf mit Bildern, Videos, Stickern, Emojis und Einbettungen, soweit unterstützt\n- Server-Emojis (immer 10)\n\n**Ausgabetokens (KI-Antwort):**\n- Die Antwortlänge hängt von der Komplexität der Anfrage ab\n- Detailliertere Fragen führen zu längeren Antworten und höheren Kosten\n\n**Tipps zum Kostensparen:**\nIch helfe schon dabei, die Kosten durch Missbrauch und Spam auf deinem Server zu begrenzen. Zusätzlich kannst du Folgendes tun:\n- Weniger Absätze für Eigenschaften und Dialoge der Persona verwenden\n- Erinnerungen kurz halten\n- Kostenlose KI-Angebote nutzen (z. B. den Gratistarif von Google Gemini)\n- Automatische Auslöser auf wenige Kanäle beschränken",
        footer:
          "Der Gratistarif von Google Gemini und einige OpenRouter-Modelle sind kostenlos! Mit einem NovelAI-Abo kannst du den Dienst unbegrenzt nutzen. Mehr erfährst du unter `/help` > Einrichtung > Schritt 1: API-Schlüssel besorgen.",
        live_estimate_failed_description: "Ich konnte für **{model}** keine aktuelle Kostenschätzung abrufen.",
      },
    },
    delete: {
      description: "Beiträge oder andere Kanalinhalte löschen.",
      turn: {
        description: "Letzten Beitrag einer Persona aus dem Kanal löschen.",
        regenerate_description: "Bei „Ja“ die Persona nach dem Löschen erneut auslösen.",
        no_permission_title: "Zugriff verweigert",
        no_permission_description:
          "Du brauchst die Berechtigung „Server verwalten“ oder musst den Befehl in einem ausgewiesenen RP-Kanal nutzen.",
        already_running_title: "Löschvorgang läuft bereits",
        already_running_description: "In diesem Kanal läuft bereits ein Löschvorgang. Bitte warte.",
        no_persona_found_title: "Kein Persona-Beitrag gefunden",
        no_persona_found_description:
          "Ich konnte im jüngsten Verlauf keinen zusammenhängenden Block von Persona-Nachrichten finden.",
        deleting_title: "⏳ Lösche Beitrag",
        deleting_description: "Ich lösche Nachrichten von **{persona_name}** (Anzahl: {count}) …",
        success_title: "✅ Beitrag gelöscht",
        success_description: "Gelöschte Nachrichten von **{persona_name}**: {count}.",
        success_regenerate_description:
          "Gelöschte Nachrichten von **{persona_name}**: {count}. Ich löse die Persona erneut aus …",
        partial_title: "Nur teilweise gelöscht",
        partial_description:
          "Gelöschte Nachrichten von **{persona_name}**: {deleted_count}/{total_count}. Einige Nachrichten ließen sich nicht löschen.",
        partial_no_manage_messages_description:
          "Gelöschte Nachrichten von **{persona_name}**: {deleted_count}/{total_count}. Für die übrigen fehlt mir die Berechtigung **Nachrichten verwalten**.",
        bot_no_delete_title: "Nachrichten können nicht gelöscht werden",
        bot_no_delete_description:
          "Mir fehlt hier die Berechtigung **Nachrichten verwalten**. Auch per Webhook konnte ich keine Nachrichten löschen. Gib mir die Berechtigung **Nachrichten verwalten** oder stelle sicher, dass mein Webhook verfügbar ist.",
        bot_failed_delete_description: "Beim Löschen der Nachrichten ist ein unerwarteter Fehler aufgetreten.",
        persona_description:
          "Persona, deren letzte Antwort gelöscht wird. Standard ist die zuletzt sprechende Persona.",
        persona_not_found_description: "Diese Persona gibt es auf diesem Server nicht. Wähle eine aus der Liste.",
        persona_not_found_title: "Persona nicht gefunden",
      },
    },
    prompt: {
      description: "Prompts prüfen, die TomoriBot an das Modell sendet.",
      snapshot: {
        description: "Aktuellen Prompt einer Persona zur Fehlersuche rekonstruieren und als Datei exportieren.",
        persona_description: "Persona für die Momentaufnahme. Standard ist die Hauptpersona.",
        format_description: "Dateiformat für die Momentaufnahme.",
        text_option: "Text",
        json_tools_option: "JSON mit Tools",
        json_option: "JSON ohne Tools",
        no_permission_title: "Zugriff verweigert",
        no_permission_description:
          "Du brauchst die Berechtigung **Server verwalten**, sofern der Serverinhaber diese Funktion nicht mit `/moderation` für Mitglieder freigibt.",
        persona_not_found_title: "Persona nicht gefunden",
        persona_not_found_description: "Diese Persona gibt es auf dem Server nicht mehr. Wähle eine aus der Liste.",
        file_title: "Prompt-Momentaufnahme",
        file_description: "Hier ist die Prompt-Momentaufnahme für **{persona_name}** (Format: {format}).",
        file_scope_note:
          "Diese Datei rekonstruiert den aktuellen Prompt. Der Anbieter kann ihn noch umformatieren oder kürzen, bevor das Modell ihn liest.",
        file_txt_headers_note:
          "Die Anfrageeinstellungen oben in der TXT-Datei und die Überschriften `=== Title (/command) ===` und `== SubTitle ==` zeigen, welcher Befehl den jeweiligen Abschnitt steuert. Sie gehören **nicht** zum Prompt, den das Sprachmodell erhält. „Untagged“ bedeutet, dass eine eigene ST-Vorlage den Abschnitt umsortiert hat oder er aus ihr stammt.",
        file_hint_try_json:
          "Wähle beim nächsten Aufruf ein JSON-Format für die Rohdaten. `JSON mit Tools` enthält auch die Tool-Definitionen.",
        file_hint_try_text: "Für eine besser lesbare Ansicht nutze den Befehl erneut mit `format: Text`.",
        file_privacy_warning:
          "**Gib diese Datei an niemanden weiter.** Sie kann Serverprompts, Erinnerungen und Gespräche enthalten, auch Dinge, die du mir privat erzählt hast.",
        no_personas_title: "Keine Personas gefunden",
        no_personas_description: "Für diesen Server wurden keine Personas gefunden.",
        build_failed_title: "Momentaufnahme fehlgeschlagen",
        build_failed_description: "Die Prompt-Momentaufnahme ließ sich nicht erstellen. Versuch es erneut.",
        guild_only_title: "Nur auf Servern",
        guild_only_description: "Diesen Befehl kannst du nur in einem Serverkanal nutzen.",
        file_tools_filtering_note:
          "Bei aktivierter gezielter Tool-Auswahl werden Tools für den letzten sichtbaren Beitrag gefiltert. Ein früherer Beitrag kann daher andere Tools verwendet haben.",
        file_roleplay_channel_note:
          "In diesem Rollenspielkanal sind Emojis, Sticker und eigene Ausdrücke ausgeschaltet. Ändere das unter `/config` > Kanäle > Kanalregeln.",
      },
    },
    visualize: {
      missing_permissions_title: "Berechtigungen fehlen",
      missing_permissions_description:
        "Für ein Szenenbild muss ich hier den Kanal ansehen, den Nachrichtenverlauf lesen, Nachrichten senden und Dateien anhängen dürfen.",
      cooldown_active:
        "Die Serververwaltung hat eine Abklingzeit festgelegt. Warte **{seconds}** Sekunden, bevor du `/generate image` im Modus **Zeichnen, was gerade passiert** wieder nutzt. Diese Abklingzeit gilt auch für Nachrichtenauslöser und andere manuelle Befehle.",
      channel_not_whitelisted:
        "Auf diesem Server gilt eine Freigabeliste. Für `/generate image` im Modus **Zeichnen, was gerade passiert** brauchst du eine freigegebene Rolle in einem freigegebenen Kanal. Du kannst nur dort zugelassene Personas auswählen.",
      persona_access_blocked:
        "Wegen der Freigabeliste und deiner persönlichen Spotlight-Einstellungen steht in diesem Kanal keine Persona für `/generate image` im Modus **Zeichnen, was gerade passiert** zur Verfügung.",
      no_backend_title: "Kein Bilddienst verfügbar",
      no_backend_description:
        "Wähle unter **Modelle** > **Modelle wechseln** > **Verfügbare Bildmodelle ändern** in **/config** oder **/personal config** ein Modell aus oder gib im Befehl ein Modell an.",
      planner_unavailable_title: "Kein Planungsmodell verfügbar",
      planner_unavailable_description:
        "Ich finde beim aktuellen Anbieter kein Modell mit strukturierter Ausgabe und kann daher gerade kein Szenenbild planen.",
      planner_failed_title: "Szenenplanung fehlgeschlagen",
      planner_failed_description: "Ich konnte aus dem jüngsten Kanalverlauf keinen Bildentwurf erstellen: {error}",
      success_title: "Szenenbild gepostet",
      success_description:
        "Ich habe den Bildaufbau anhand des jüngsten Kanalverlaufs geplant und das Bild hier gepostet.",
      modal: {
        title: "Szenenbild",
        prompt_label: "Weitere Vorgaben (optional)",
        prompt_description:
          "Welche Korrekturen, Stimmungen oder Details soll ich bei der Szenenplanung berücksichtigen?",
        prompt_placeholder: "z. B. den Regen betonen, weicher zeichnen, beide Figuren klar zeigen",
        setting_label: "Vorlage für den Bildausschnitt",
        setting_description: "Wähle für dieses einzelne Szenenbild eine Vorlage für Bildausschnitt und Stil",
        setting_storybeat_label: "Moment der Handlung",
        setting_storybeat_description: "Filmische Weitwinkelansicht der aktuellen Szene",
        setting_character_label: "Figur im Fokus",
        setting_character_description: "Nahaufnahme der Hauptfigur oder der sprechenden Person",
        setting_snapshot_label: "Quadratischer Schnappschuss",
        setting_snapshot_description: "Ausgewogener quadratischer Bildaufbau für diesen Moment",
        setting_vertical_label: "Handyhintergrund",
        setting_vertical_description: "Hochformat mit markanter Silhouette",
      },
    },
  },
};
