export default {
  voice: {
    description: "Tritt einem Sprachkanal bei und sprich mit mir (experimentell).",
    join: {
      description: "Starte einen Sprachanruf oder verschiebe den laufenden Anruf.",
      guild_only_title: "Nur auf Servern",
      guild_only_description: "Verwende diesen Befehl auf einem Server.",
      not_in_voice_description: "Wähle einen Sprachkanal aus oder tritt zuerst einem bei.",
      unavailable_title: "Sprachchat nicht verfügbar",
      setup_title: "Sprachchat einrichten",
      setup_live_heading: "Gemini Live (Einzelgespräch)",
      setup_live_try: "Du hast Zugriff auf einen Google-Schlüssel. Probiere `/voice join mode:live` aus.",
      setup_live_solo:
        "Tritt allein einem Sprachkanal bei, hebe deine Taubschaltung auf und führe `/voice join mode:live` aus.",
      setup_live_voice:
        "Gemini übernimmt den ganzen Anruf mit einem Google-Schlüssel. Um die Stimme zu ändern, öffne `/config` > Persona > Stimme und wähle **Live-Stimme auswählen**.",
      setup_pipeline_heading: "Standard und Minimal (Gruppengespräche und eigene Stimmen)",
      unsupported_room: "Tritt einem normalen Sprachkanal bei.",
      already_starting: "Ein Sprachanruf wird bereits gestartet.",
      already_listening: "Ich bin bereits in diesem Kanal.",
      mode_description: "Wähle, wie Tomori während des Anrufs antwortet.",
      default_option: "Standard (langsamer, aber mit Websuche und weiteren Funktionen)",
      live_option: "Live (Gemini, eine sprechende Person)",
      live_solo: "Tritt allein bei. Gemini Live endet, wenn jemand anderes dazukommt.",
      live_move: "Beende den Anruf mit `/voice leave`, bevor du den Kanal oder den Modus wechselst.",
      live_stay: "Verwende Standard oder Minimal mit `stay`.",
      live_nudges: "Wähle Standard oder Minimal, damit ich in Gesprächspausen ein Thema starten kann.",
      live_key:
        "Aktiviere Google für Text unter `/personal providers` oder nutze einen unter `/providers` gespeicherten Google-Schlüssel, wenn du und der Server die Abrechnung über den Server erlauben.",
      live_quota:
        "Das Live-Kontingent des Google-Projekts ist erschöpft. Versuche es erneut, sobald wieder Kontingent verfügbar ist.",
      live_access: "Prüfe den Zugriff auf Gemini Live 1 und das Live-Preset der Persona.",
      live_failed: "Prüfe den Live-Zugriff des Google-Schlüssels, das Kontingent und das Live-Preset der Persona.",
      live_notice_personal: "Gemini Live verwendet deinen persönlichen Google-Schlüssel.",
      live_notice_server: "Gemini Live verwendet den Google-Schlüssel des Servers.",
      minimal_option: "Minimal (schneller, aber ohne Tools)",
      channel_description: "Sprachkanal für den Anruf (standardmäßig dein aktueller Kanal)",
      persona_description: "Wähle, wer in diesem Anruf spricht (standardmäßig die Hauptpersona).",
      invalid_persona:
        "Wähle eine Persona aus den Vorschlägen unter `/voice join` aus oder gib ihren vollständigen Namen ein.",
      persona_change: "Beende den Anruf mit `/voice leave`, bevor du eine andere Persona auswählst.",
      alter_joined:
        "Ich spreche als **{persona}** in {room}. Im Sprachkanal zeigt Discord den Namen und Avatar der Hauptpersona.",
      diagnostics_description: "Veröffentliche nach dem Verlassen des Kanals einen Bericht zur Sprachlatenz.",
      stay_description: "Verbunden bleiben, wenn alle den Kanal verlassen (Standard oder Minimal)",
      nudges_description: "Lass mich bei Stille ein Thema starten (standardmäßig in Standard und Minimal aktiv).",
      nudges_notice:
        "In einer Pause schlage ich eventuell ein Thema vor. Das kann Text- und Sprachguthaben kosten. Deaktiviere Themenvorschläge, indem du mit `nudges:false` erneut beitrittst.",
      whitelist_bot_description:
        "Erlaube einem anderen Bot, während dieses Anrufs mit mir zu sprechen (Standard oder Minimal)",
      invalid_peer: "Wähle für `whitelist_bot` ein anderes Botkonto aus.",
      group_notice:
        "Du kannst mit mir sprechen, ohne meinen Namen zu sagen. Sag meinen Namen, um mich auf dich aufmerksam zu machen. Schon die Entscheidung, ob ich antworte, kann Textguthaben kosten, auch wenn ich still bleibe.",
      solo_notice:
        "Sprich einfach mit mir. Wenn jemand anderes dazukommt, hilft mein Name mir zu erkennen, dass du mit mir sprichst.",
      live_turn_options: "Wähle Standard oder Minimal, um `whitelist_bot` zu verwenden.",
      move_forbidden: "Tritt dem Anruf bei oder bitte eine Moderation, ihn zu verschieben.",
      caller_permissions:
        "Bitte die Moderation um die Berechtigungen **Kanal ansehen**, **Verbinden** und **Sprechen**. Lass außerdem eine serverseitige Stummschaltung aufheben.",
      bot_voice_permissions:
        "Gib mir die Rechte **Kanal ansehen**, **Verbinden** und **Sprechen**. Hebe bei Bedarf meine Stummschaltung auf dem Server auf.",
      bot_text_permissions: "Gib mir in diesem Kanal die Berechtigung **Nachrichten senden**.",
      bot_diagnostics_permissions: "Gib mir die Berechtigung **Dateien anhängen** oder deaktiviere `diagnostics`.",
      bot_caption_permissions:
        "Gib mir die Berechtigung **Webhooks verwalten** oder deaktiviere **Sprachtranskripte** unter `/config` > Verhalten > Hinweisverhalten.",
      room_full: "Dieser Kanal ist voll. Mach Platz oder erhöhe das **Benutzerlimit**.",
      room_privacy:
        "Alle im Anruf brauchen unter `/personal config` > Privatsphäre die Stufe **Keine** oder **Teilweise**.",
      caller_privacy:
        "Deine Privatsphäre steht auf **Vollständig**. Für den Sprachchat brauchst du unter `/personal config` > Privatsphäre die Stufe **Teilweise** oder **Keine**.",
      persona_missing: "Richte die Hauptpersona unter `/config` ein.",
      persona_jailed: "Diese Persona ist im Gefängnis. Wähle eine andere Persona oder warte, bis sie entlassen wird.",
      permission_disabled:
        "Bitte die Serververwaltung, Sprachnachrichten und Sprachchat unter `/config` > Plugins > Verfügbare Tools zu aktivieren.",
      room_restricted:
        "Ich kann diesem Sprachkanal nicht beitreten. Bitte die Serververwaltung, deine Zugriffsrechte zu prüfen.",
      access_unavailable: "Ich konnte deinen Serverzugriff nicht prüfen. Versuch es gleich noch mal mit `/voice join`.",
      channel_restricted:
        "Bitte die Serververwaltung, diesen Sprachkanal unter `/config` > Verhalten > Auslöserzugriff > Kanäle freizugeben.",
      role_restricted:
        "Du brauchst eine der Rollen unter `/config` > Verhalten > Auslöserzugriff > Rollen. Bitte die Serververwaltung um Zugriff.",
      channel_and_role_restricted:
        "Bitte die Serververwaltung, diesen Sprachkanal und eine deiner Rollen unter `/config` > Verhalten > Auslöserzugriff freizugeben.",
      persona_restricted:
        "Bitte die Serververwaltung, diesen Sprachkanal unter `/config` > Verhalten > Auslöserzugriff > Personas zur Liste der gewählten Persona hinzuzufügen.",
      caller_blacklisted:
        "Du stehst auf der Sperrliste dieses Servers. Bitte die Serververwaltung, deinen Eintrag unter `/moderation` > Nutzersperrliste > Serversperrliste zu prüfen.",
      persona_blocked:
        "Eine Stummschaltung oder Sperre verhindert, dass du diese Persona anrufst. Bitte die Serververwaltung, `/moderation` > Nutzersperrliste > Persona-Sperren für Mitglieder zu prüfen.",
      text_model:
        "Wähle unter `/config` > Modelle > Modelle wechseln oder `/personal config` > Modelle ein Antwortmodell aus. Prüfe unter `/config` > Persona > Abweichungen, ob ein anderes Modell festgelegt ist.",
      text_key:
        "Füge unter `/providers` oder `/personal providers` Zugangsdaten für das Antwortmodell hinzu. Verwende bei Bedarf deinen eigenen Anbieter.",
      stt_model:
        "Wähle unter `/config` > Modelle > Modelle wechseln oder `/personal config` > Modelle ein Spracherkennungsmodell aus.",
      stt_key: "Füge unter `/providers` oder `/personal providers` Zugangsdaten für die Spracherkennung hinzu.",
      speech_model:
        "Wähle unter `/config` > Modelle > Modelle wechseln oder `/personal config` > Modelle ein Voice-Design- oder Voice-Clone-Modell aus.",
      speech_key: "Füge unter `/providers` oder `/personal providers` Zugangsdaten für die Sprachausgabe hinzu.",
      speech_voice:
        "Speichere unter `/config` > Persona > Stimme eine passende Stimmbeschreibung, Stimmprobe oder benannte Stimme für diese Persona.",
      speech_reference_transcript:
        "Local Fish S2 Pro benötigt eine Probe mit einem Referenztranskript. Lade sie unter `/config` > Modelle > TTS-Parameter und Stimmen hoch und weise sie anschließend unter Persona > Stimme zu.",
      text_endpoint: "Prüfe unter `/providers` oder `/personal providers`, ob ich den Antwort-Endpunkt erreichen kann.",
      stt_endpoint: "Prüfe unter `/providers`, ob ich den Spracherkennungs-Endpunkt erreichen kann.",
      speech_endpoint: "Prüfe unter `/providers`, ob ich den Sprachausgabe-Endpunkt erreichen kann.",
      caller_cooldown: "Das Abklinglimit für den Serverchat ist aktiv. Versuche es in {seconds} s erneut.",
      text_spend: "Prüfe das Ausgabenlimit des Antwortanbieters oder das Textkontingent des Servers.",
      speech_spend: "Prüfe das Budget und die Zugangsdaten des Sprachanbieters.",
      text_quota_unavailable:
        "Ich konnte das Textkontingent des Servers nicht prüfen. Versuch gleich noch mal beizutreten.",
      text_access_denied:
        "Der Antwortanbieter hat den Zugriff verweigert. Prüfe den API-Schlüssel und ob er für das ausgewählte Modell freigeschaltet ist.",
      text_limit:
        "Der Antwortanbieter hat ein Limit erreicht. Prüfe vor dem nächsten Versuch das Kontingent und den Abrechnungsstatus.",
      text_blocked:
        "Der Antwortanbieter hat die Vorab-Anfrage blockiert. Prüfe den Prompt und Beispieldialog der Persona.",
      text_unavailable:
        "Der Antwortanbieter ist vorübergehend nicht verfügbar. Versuche es in ein paar Minuten erneut.",
      stt_access_denied:
        "Der Transkriptionsanbieter hat den Zugriff verweigert. Prüfe den API-Schlüssel und ob er für das ausgewählte Modell freigeschaltet ist.",
      stt_limit:
        "Der Transkriptionsanbieter hat ein Limit erreicht. Prüfe vor dem nächsten Versuch das Kontingent und den Abrechnungsstatus.",
      text_warm_failed: "Prüfe das Antwortmodell und die Zugangsdaten beim Anbieter.",
      stt_warm_failed: "Prüfe den Spracherkennungsdienst, das Modell und die Zugangsdaten.",
      speech_conversion_failed: "Ich habe Audio empfangen, konnte es aber nicht für den Sprachkanal umwandeln.",
      speech_warm_failed: "Prüfe den Sprachausgabedienst und die Stimme der Persona.",
      text_timeout: "Zeitüberschreitung beim Antwortmodell. Versuche es erneut, sobald es bereit ist.",
      stt_timeout: "Zeitüberschreitung bei der Spracherkennung. Versuche es erneut, sobald sie bereit ist.",
      speech_timeout: "Zeitüberschreitung beim Sprachmodell. Versuche es erneut, sobald es bereit ist.",
      room_changed: "Dein Kanal hat sich geändert. Führe `/voice join` erneut aus.",
      setup_changed: "Die Einrichtung hat sich geändert. Führe `/voice join` erneut aus.",
      warming_title: "Sprachchat wird vorbereitet",
      move_warming_description: "Ich verschiebe den Anruf, sobald ich bereit bin.",
      warming_description: "Ich bereite den Beitritt zum Sprachkanal vor.",
      preparing_reference:
        "Dein Zonos-Server kodiert diese Stimme zum ersten Mal. Das kann einige Minuten dauern. Ich trete bei, sobald die Stimme bereit ist.",
      failed_description: "Prüfe meine Kanalberechtigungen und versuche es erneut.",
      move_restored: "Der Anruf ist wieder im ursprünglichen Kanal. Prüfe meine Berechtigungen im Zielkanal.",
      move_failed: "Der Kanalwechsel ist fehlgeschlagen. Prüfe meine Berechtigungen im Zielkanal.",
      success_title: "Bot hört zu",
      success_description: "Ich bin in {room}.",
      leave_hint: "Beende den Anruf mit `/voice leave`.",
      transcripts_on:
        "Ich poste Transkripte und Textantworten im Chat. Wer den Server verwaltet, kann das unter {settings} ausschalten.",
      transcripts_off:
        "Transkripte und geschriebene Antworten sind deaktiviert. Die Serververwaltung kann sie unter {settings} für künftige Anrufe aktivieren.",
      minimal_notice: "Im Minimalmodus kann der Bot nichts nachschlagen und keine Erinnerungen einrichten.",
    },
    diagnostics: {
      join_notice: "Ich veröffentliche nach dem Verlassen des Kanals einen Latenzbericht im Textchat des Sprachkanals.",
      title: "Sprachlatenzbericht",
      live: {
        title: "Gemini-Live-Latenzbericht",
        session: "| Sitzung | Wert |",
        session_rows: {
          model: "Modell",
          preflight: "Prüfungen vor dem Verbindungsaufbau (ms)",
          socket: "Google-Socket öffnen (ms)",
          setup: "Gemini einrichten (ms)",
          recheck: "Abschließende Zugriffsprüfungen (ms)",
          discord: "Discord-Verbindung und Kanalprüfungen (ms)",
          notice: "Hinweis zum Zuhören posten (ms)",
          ready: "Gesamte Beitrittszeit (ms)",
          go_away: "Geminis Trennhinweis (ms nach Beitritt)",
          go_away_remaining: "Verbleibende Verbindungszeit beim Trennhinweis (ms)",
          inputs: "Erfasste Eingaben",
          replies: "Erfasste Modellrunden",
          usage: "Erfasste Nutzungsaktualisierungen",
          limit: "Neueste Zeilen pro Tabelle",
        },
        summary: "| Latenz | Stichproben | Median (ms) | P95 (ms) |",
        hold: "Letztes Mikrofonpaket bis zum gesendeten Aktivitätsende",
        response: "Bestätigte Eingabe bis zum ersten Gemini-Audio",
        playback: "Erstes Gemini-Audio bis zum ersten gesendeten Discord-Paket",
        microphone: "Letztes Mikrofonpaket bis zum ersten gesendeten Discord-Paket",
        typed: "Von Live empfangene Texteingabe bis zum ersten gesendeten Discord-Paket",
        inputs:
          "| Eingabe | Quelle | Start (ms nach Beitritt) | Annahmeverzögerung (ms) | Verzögerung bis zum ersten Upload (ms) | PCM-Uploads | Hochgeladenes Audio (ms) | Wartezeit am Ende (ms) | Bestätigung (ms nach Beitritt) |",
        replies:
          "| Antwort | Eingabe | Erstes Gemini-Audio (ms nach Beitritt) | Zeit von Bestätigung bis Audio (ms) | Zeit von Audio bis Discord (ms) | Eingabeende bis Discord (ms) | Generierung beendet (ms nach Beitritt) | Runde beendet (ms nach Beitritt) | Unterbrochen (ms nach Beitritt) | Warten auf Eingabe (ms nach Beitritt) | Interaktionsstatus |",
        audio:
          "| Antwort | Gemini-Audioblöcke | Empfangener Ton (ms) | Längste Lücke zwischen Blöcken (ms) | Größte Wiedergabewarteschlange (ms) | An Discord gesendetes Audio (ms) | Lokaler Abbruch bei Zwischenruf (ms nach Beitritt) | Vom Abbruch bis zur Gemini-Unterbrechung (ms) | Discord-UDP-Rundlaufzeit (ms) | Discord-WebSocket-Rundlaufzeit (ms) |",
        usage_note:
          "Jede Zeile zeigt die Tokenzahlen, die Gemini in einer Nutzungsaktualisierung gemeldet hat. Aktualisierungen können den Gesprächsverlauf einschließen. Beim Addieren können dieselben Tokens mehrfach gezählt werden.",
        usage:
          "| Aktualisierung (ms nach Beitritt) | Prompt | Antwort | Zwischengespeichert | Denkprozess | Gesamt | Prompt-Audio | Prompt-Text | Antwort-Audio | Antwort-Text |",
      },
      highlights_heading: "Wichtige Zeiten",
      highlights_header: "| Messwert | Durchschnitt (ms) | P95 (ms) | Stichproben |",
      models_heading: "Verwendete Modelle",
      models_header: "| Phase | Anbieter oder Endpunkt | Modell |",
      no_models: "Keine Modellnutzung erfasst.",
      models_omitted: "Weitere Modelle fehlen, weil der Bericht sein Modelllimit erreicht hat.",
      model_stage: {
        text: "Antwortgenerierung",
        stt: "Spracherkennung",
        tts: "Sprachausgabe",
        turn: "Sprechwechselerkennung",
      },
      performance_heading: "Leistungsdaten im Detail",
      performance_header: "| Messwert | Einheit | Durchschnitt | Median | P95 | Stichproben |",
      metric_unit: {
        ms: "ms",
        tokens_per_second: "Tokens/s",
        characters_per_second: "Zeichen/s",
        audio_seconds_per_second: "Audiosekunden/s",
      },
      metric: {
        mic_to_packet: "Vom letzten Mikrofonpaket bis zum Versand des ersten Antwortpakets",
        speech_to_packet: "Vom letzten Mikrofonpaket mit Ton bis zum Versand des ersten Antwortpakets",
        typed_to_packet: "Von der Texteingabe bis zum Versand des ersten Antwortpakets",
        queue_wait: "Wartezeit in der Warteschlange für Sprachbeiträge",
        stt_ready: "Von der Transkriptionsanfrage bis zum fertigen Text",
        stt_batch: "Transkriptionsversuch im Batch-Modus (STT)",
        stt_stream: "Vom Abschluss der Audioeingabe bis zum fertigen Transkript (Streaming-STT)",
        turn_detector: "Antwortzeit der Sprechwechselerkennung",
        llm_first_text: "Zeit bis zum ersten Antworttext (TTFT)",
        llm_first_phrase: "Von der Anfrage bis zum ersten Teil der Antwort",
        llm_done: "Von der Anfrage bis zur vollständigen Antwort",
        tts_first_audio: "Zeit bis zum ersten Ton (TTS)",
        tts_total: "Gesamtdauer der Sprachsynthese pro Antwort",
        audio_to_packet: "Vom ersten Ton der Sprachsynthese bis zum Versand des ersten Antwortpakets",
        voice_udp: "Discord-Sprachchat: Umlaufzeit über UDP",
        voice_ws: "Discord-Sprachchat: Umlaufzeit über WebSocket",
        llm_rate: "Ausgaberate des Sprachmodells",
        tts_rate: "Eingaberate der Sprachsynthese (TTS)",
        stt_rate: "Audiodurchsatz der Spracherkennung im Batch-Modus (STT)",
      },
      turns_heading: "Zeitmessungen pro Gesprächsbeitrag",
      activity_heading: "Anrufaktivität",
      segments_heading: "Mikrofonsegmente",
      notes_heading: "Hinweise",
      minimal_on: "Der Minimalmodus war aktiviert.",
      minimal_off: "Der Minimalmodus war deaktiviert.",
      timing_origin:
        "Rundenzeiten werden in Millisekunden ab dem Empfang des letzten Mikrofonpakets oder ab dem Eintritt der Texteingabe in die Sprachwarteschlange gemessen. Ein Gedankenstrich bedeutet, dass es für diese Phase keinen Zeitwert gab.",
      timing_playback:
        "Bei gepufferter TTS ist das erste Audio bereit, sobald der Audiopuffer vorbereitet ist. Das erste Opus-Paket zeigt, wann der Bot Antwortaudio an Discord sendet. Höre auf einem verbundenen Discord-Client, um das erste tatsächlich hörbare Wort zu messen.",
      timing_ttft:
        "Antwort-TTFT misst die Zeit vom Anfordern einer Antwort bis zum ersten für die Sprachausgabe verfügbaren Text. Darin enthalten sind der Chataufbau und die Modellzuordnung.",
      timing_throughput:
        "Der Durchsatz basiert auf der gemessenen Anfragedauer. Dazu zählt die Tool-Arbeit bei LLM-Antworten und das Auslesen des Datenstroms bei TTS. Für LLM-Raten müssen ausgegebene Tokens gemeldet werden. Batch-STT-Raten verwenden die Dauer des pro Versuch eingereichten Audios.",
      timing_network:
        "Discord-Rundlaufzeiten sind Ping-Messungen zwischen Bot und Server nach der Wiedergabe. Die Verbindung der zuhörenden Person und die Pufferung im Client sind nicht enthalten. Zusammenfassungszeilen erscheinen nur, wenn Messwerte vorliegen.",
      timing_model_names:
        "Die Modelle umfassen Vorbereitungs- und Ersatzversuche. Eigene Endpunkte können hinter dem angeforderten Namen ein anderes Modell ausführen. Ein Gedankenstrich bedeutet, dass der Modellname nicht verfügbar war.",
      join_ready_summary:
        "Der Beitritt zum Sprachkanal dauerte **{ready} ms** vom Start des Befehls bis zur Bereitschaft (Modellvorbereitung {warmup} ms, Verbindungsaufbau {connect} ms).",
      reminder_summary:
        "Ausgesprochene Erinnerungen **{spoken}**, als Text gesendet **{fallback}**. Gespielte Statusabfragen **{checkUp}**. Beantwortete Serien **{answered}**, abgebrochene **{abandoned}**.",
      reminder_fallbacks: "Gründe für Textausgabe als Ersatz ({reasons}).",
      reminder_reason: {
        cancelled: "Zustellung abgebrochen",
        timeout: "Zustellung dauerte zu lange",
        room_unavailable: "Anruf nicht verfügbar",
        persona_changed: "Persona des Anrufs geändert",
        room_empty: "Niemand konnte die Erinnerung hören",
        recipient_left: "Empfänger hat den Kanal verlassen",
        recipient_deafened: "Empfänger hat die Taubschaltung aktiviert",
        quota: "Kontingent oder Ausgabenlimit des Antwortmodells erreicht",
        refused: "Anruf konnte die Erinnerung nicht annehmen",
        unheard: "Keine Erinnerung abgespielt",
        error: "Wiedergabe der Erinnerung fehlgeschlagen",
        session_ended: "Anruf beendet",
      },
      channel_looks: "Kanalabrufe ({looks}), angehängte Bilder ({images}), angehängte Videos ({videos}).",
      channel_look_refusals: "Abgelehnte Kanalabrufe ({reasons}).",
      channel_look_reason: {
        channel_not_found: "Kanal nicht gefunden",
        similar_channels: "Mehrere Kanalnamen stimmen überein",
        speaker_no_permission: "Sprecher konnte den Kanal nicht lesen",
        bot_no_permission: "Bot konnte den Kanal nicht lesen",
        private_to_call: "Zugriff ließ sich nicht für alle im Anruf bestätigen",
        nothing_recent: "Keine neueren Beiträge anzuzeigen",
        no_cached_channel: "Kein gespeicherter Beitrag von diesem Sprecher",
        blocked_channel: "Kanal durch Servereinstellungen gesperrt",
        history_unavailable: "Kanalverlauf konnte nicht geladen werden",
        unavailable: "Kanalabruf nicht verfügbar",
      },
      text_handoffs: "Im Sprachchat bearbeitete Nachrichten ({handled}).",
      text_handoff_fallbacks: "Nach Grund zurück in den Textchat gesendete Nachrichten ({reasons}).",
      text_handoff_reason: {
        refused: "Anruf konnte die Nachricht nicht annehmen",
        quota: "Kontingent oder Ausgabenlimit des Antwortmodells erreicht",
        replaced: "Durch eine neuere Nachricht ersetzt",
        room_changed: "Anruf verschoben oder beendet",
        interrupted: "Antwort vor der Wiedergabe unterbrochen",
        no_speech: "Keine Sprachantwort abgespielt",
      },
      turn_summary: "Angezeigte Beiträge: **{turns}**. Frühere Beiträge ausgelassen: **{omitted}**.",
      table_header:
        "| Beitrag | Eingabe | In Warteschlange | Gestartet | STT-Anfrage | STT bereit | Antwort angefordert | Erster Antworttext | Erster Satz | TTS-Anfrage | TTS-Audio | Erstes gesendetes Antwortpaket | Halteklasse | Fortsetzungen von Segmenten | Neu gestartete Antworten |",
      segment_summary: "Angezeigte Mikrofonsegmente: **{segments}**. Frühere Segmente ausgelassen: **{omitted}**.",
      segment_table_header:
        "| Abstand zum letzten Segment derselben Person (ms) | Stille Audioframes am Ende | STT-Versuche |",
      segment_table_header_with_model:
        "| Abstand zum letzten Segment derselben Person (ms) | Stille Audioframes am Ende | STT-Versuche | Antwortzeit der Sprechwechselerkennung (ms) |",
      speculative_saved_column: "Zeitersparnis vor der Bestätigung (ms)",
      tools_columns: "Tool-Aufrufe | Tool-Zeit (ms) | Gespielte Warteclips | Übersprungene Warteclips",
      speculative_summary:
        "**{hold} Wartezeit** · {started} Antwortversuche gestartet, {discarded} vor der Bestätigung verworfen.",
      early_batch_summary:
        "Die Batch-Transkription begann bei {started} Segmenten vorzeitig. Bei {discarded} davon wurde danach weitergesprochen.",
      group_summary:
        "Im Gruppengespräch gab es {direct} direkte Anfragen, {followup} Folgebeiträge, {undirected} Beiträge ohne klaren Adressaten, {peer} Bot-Beiträge, {listen} mitgehörte Beiträge und {quiet} Pausen. Das Modell lehnte {declined} Antworten ab. Die Warteschlange verwarf {dropped} Beiträge.",
      backchannel_summary:
        "Hörerfeedback · {requests} Clip-Anfragen, {kept} Clips behalten, {played} abgespielt, {late} verspätet übersprungen.",
      turn_model_summary:
        "Bei den angezeigten Runden stufte die Sprechwechselerkennung **{complete}** neutrale Haltezeiten als abgeschlossen und **{incomplete}** als unvollständig ein.",
      stt_socket_time: "Die STT-Verbindungen waren insgesamt {time} ms geöffnet.",
      stt_batch: "{provider} (Batch, {time} ms)",
      stt_stream: "{provider} (Streaming, {time} ms von der Bestätigung bis zum Ergebnis)",
      stt_stream_fallback: "{provider} (Streaming fiel auf Batch zurück)",
      hold_complete: "Abschlusssignal",
      hold_neutral: "Neutral",
      hold_incomplete: "Unvollständig",
      hold_wait: "Warten erbeten",
      microphone: "Mikrofon",
      typed: "Text",
    },
    refresh: {
      description: "Leere den Gesprächsverlauf deines aktiven Sprachanrufs.",
      title: "🧹 Verlauf des Sprachanrufs gelöscht",
      response: "Ich habe den Anrufverlauf und das Kurzzeitgedächtnis für {room} gelöscht.",
      stm_failed:
        "Ich habe den Anrufverlauf gelöscht, konnte aber das Kurzzeitgedächtnis des Sprachkanals nicht leeren. Führe `/voice refresh` erneut aus.",
      footer: "Sprich oder verwende `/voice say`, wenn du fortfahren möchtest.",
      failed_title: "Sprachverlauf konnte nicht geleert werden",
      live_failed:
        "Ich konnte kein neues Gemini-Live-Gespräch starten. Prüfe, ob der Anruf aktiv ist, und versuche es erneut.",
    },
    say: {
      description: "Gib einen Beitrag für den Sprachchat ein, ohne das Mikrofon zu verwenden.",
      text_description: "Was du im aktiven Sprachchat sagen möchtest",
      unavailable_title: "Anruf beitreten",
      unavailable_description: "Tritt meinem Sprachkanal bei oder starte einen Anruf mit `/voice join`.",
      empty_title: "Leere Nachricht",
      empty_description: "Gib eine Nachricht ein.",
      success_title: "Nachricht gesendet",
      submitted_description: "Antworten werden im Anruf laut abgespielt.",
    },
    turn: {
      cooldown_title: "Sprachchat-Abklinglimit",
      cooldown: "Ich habe wegen der Wartezeit auf diesem Server nicht geantwortet. Versuch es {retry} erneut.",
      unavailable_title: "Sprachrunde nicht verfügbar",
      live_ended_title: "Gemini-Live-Anruf beendet",
      live_quota:
        "Gemini Live hat ein Kontingent- oder Ratenlimit erreicht. Führe `/voice join mode:live` aus, sobald wieder Kontingent verfügbar ist.",
      live_access:
        "Gemini Live hat den Zugriff verweigert. Prüfe deinen Google-Schlüssel oder frage die Serververwaltung nach dem Serversschlüssel, bevor du erneut beitrittst.",
      live_failed:
        "Die Gemini-Live-Verbindung wurde geschlossen. Führe `/voice join mode:live` aus, um einen neuen Anruf zu starten.",
      stt_setup: "Prüfe unter `/config` oder `/personal config` das Transkriptionsmodell und dessen Zugangsdaten.",
      stt_failed:
        "Ich konnte den Beitrag nicht transkribieren. Nutze `/voice say` oder prüfe den Transkriptionsanbieter.",
      stt_quota:
        "Der Transkriptionsanbieter hat ein Kontingent- oder Ratenlimit erreicht. Du kannst weiterhin `/voice say` verwenden.",
      text_setup: "Prüfe unter `/config` oder `/personal config` das Antwortmodell und dessen Zugangsdaten.",
      text_failed: "Ich konnte keine Antwort erstellen. Versuche es erneut oder prüfe den Antwortanbieter.",
      text_quota:
        "Der Antwortanbieter hat ein Kontingent-, Raten- oder Ausgabenlimit erreicht. Versuche es erneut, sobald er wieder verfügbar ist.",
      speech_setup:
        "Prüfe unter `/config` oder `/personal config` das Sprachausgabemodell und dessen Zugangsdaten. Die ausgewählte Persona braucht eine passende Stimme.",
      playback_failed:
        "Ich konnte das Audio in diesem Sprachkanal nicht abspielen. Prüfe, ob ich hier sprechen darf, und versuche es erneut.",
      speech_failed:
        "Ich konnte die Antwort nicht sprechen. Prüfe den Sprachanbieter und die Stimme der ausgewählten Persona.",
      speech_quota:
        "Beim Sprachanbieter ist das Kontingent ausgeschöpft oder das Limit für Anfragen oder Ausgaben erreicht. Versuche es erneut, sobald der Dienst wieder verfügbar ist.",
    },
    leave: {
      description: "Beende den aktiven Anruf, wenn du teilnimmst oder ihn moderierst.",
      success_title: "Anruf beendet",
      success_description: "Ich habe den Kanal verlassen.",
      cancelled_title: "Anrufeinrichtung abgebrochen",
      forbidden_title: "Anruf kann nicht beendet werden",
      forbidden_description: "Tritt dem Anruf bei, um ihn zu beenden, oder bitte die Moderation um Hilfe.",
      not_connected_title: "Kein aktiver Anruf",
      not_connected_description: "Starte einen Anruf mit `/voice join`.",
    },
  },
};
