export default {
  genai: {
    tool_failure: {
      endpoint_blocked: "Dieser Host erlaubt keine Anfragen an die Adresse dieses Endpunkts.",
      content_blocked: "Der Inhaltsfilter des Anbieters hat die Tool-Anfrage blockiert.",
      authentication: "Der Anbieter hat die Zugangsdaten für diese Tool-Anfrage abgelehnt.",
      quota: "Der Anbieter hat die Tool-Anfrage wegen eines Kontingent- oder Kostenlimits abgelehnt.",
      rate_limit: "Der Anbieter hat zu viele Anfragen erhalten und diese Tool-Anfrage abgelehnt.",
      timeout: "Der Anbieter hat die Tool-Anfrage nicht rechtzeitig abgeschlossen.",
      provider_overloaded: "Der Anbieter ist vorübergehend nicht verfügbar oder überlastet.",
      invalid_request: "Der Anbieter hat die Parameter dieser Tool-Anfrage abgelehnt.",
      malformed_response: "Der Anbieter hat eine ungültige oder unvollständige Antwort auf die Tool-Anfrage gesendet.",
      missing_voice: "Der Anbieter bietet die gewählte Stimme nicht mehr an.",
      script_too_long: "Der Text ist für das gewählte Sprachsynthesemodell zu lang.",
      cancelled: "Die Tool-Anfrage wurde abgebrochen.",
      model_error: "Der Anbieter hat das für diese Tool-Anfrage gewählte Modell abgelehnt.",
      model_files_missing: "Auf dem Generierungsserver fehlen folgende Modelldateien: {models}.",
      not_configured: "Für dieses Tool ist kein geeigneter Anbieter eingerichtet.",
      balance_exhausted: "Das Guthaben für diese Tool-Anfrage ist beim Anbieter aufgebraucht.",
      credit_limit: "Das Guthaben beim Anbieter reicht für die gewünschte Ausgabelänge nicht aus.",
      context_length: "Die Tool-Anfrage überschreitet das Kontextlimit des gewählten Modells.",
      provider_error: "Der Anbieter konnte die Tool-Anfrage nicht abschließen.",
      image_chat_completions_required: "Dieses Bildmodell erfordert das Anfrageformat Chat Completions.",
      output_too_large: "Die Antwort des Sprachmodells überschritt die zulässige Größe.",
      reference_transcript_required:
        "Breeze braucht ein genaues Transkript des Referenzclips. Bitte einen Serveradmin, die Probe samt Transkript erneut hinzuzufügen und der Persona zuzuweisen.",
      voice_sample_unavailable:
        "TomoriBot konnte die gespeicherte Stimmprobe nicht lesen. Lade den Referenzclip erneut hoch und weise ihn der Persona zu.",
    },
    generic_error_title: "Fehler bei der Generierung",
    error_stream_timeout_title: "Zeitüberschreitung bei der Verbindung",
    error_stream_timeout_description:
      "Falls das öfter passiert, hat dein KI-Anbieter vielleicht gerade Probleme. Versuch es später erneut oder aktualisiere den Gesprächskontext mit `/refresh`.",
    empty_response_title: "Leere Antwort",
    empty_response_description:
      "Die KI hat mir eine leere Antwort geschickt. Falls das öfter passiert, nutze `/refresh`.",
    max_iterations_title: "Gedankenschleife",
    max_iterations_streaming_description:
      "Ich habe mich im Kreis gedreht und konnte die Anfrage nicht abschließen. Falls das öfter passiert, nutze `/refresh`.",
    still_working_title: "Ich bin noch dran …",
    still_working_description:
      "Für diese Aufgabe brauche ich mehr Schritte als sonst. Falls du denkst, dass ich feststecke, kannst du mich mit `/kill` stoppen.",
    tool_error_loop_title: "Wiederholte Tool-Fehler",
    tool_error_loop_description:
      "Wiederholte Tool-Fehler haben mich daran gehindert, die Anfrage abzuschließen. Formuliere sie anders oder nutze `/refresh`, falls das Problem anhält.",
    fallback_used_title: "Ersatzmodell eingesprungen",
    fallback_used_details_description:
      "`{success_model}` hat als Ersatzmodell Nr. {slot} geantwortet. Zuvor sind diese Versuche fehlgeschlagen:\n{failure_list}",
    fallback_used_failure_line: "{index}. {model} meldete einen Fehler: {error_detail}",
    fallback_used_details_button: "Ersatzmodell verwendet",
    fallback_used_personal_opt_out_footer:
      "Unter `/personal config` > Modelle > Ersatzmodelle kannst du verhindern, dass das Servermodell bei Fehlern deines persönlichen Anbieters einspringt.",
    markdown_table: {
      show_button: "Markdown anzeigen",
      source_expired_title: "Tabellenquelltext abgelaufen",
      source_expired:
        "Das Markdown dieser Tabelle ist nicht mehr im Cache. Ich kann den Quelltext daher nicht mehr anzeigen.",
      source_attached: "Die Tabelle ist zu lang für eine Nachricht. Hier ist sie als Datei:",
    },
    no_response_title: "Keine Antwort",
    log_channel_chat_notice_title: "Chat im Protokollkanal deaktiviert",
    log_channel_chat_notice_description:
      "Dieser Kanal ist als Protokollkanal eingerichtet. Deshalb antworte ich hier nicht. Um hier zu chatten, ändere oder entferne die Zuordnung unter `/config` > Kanäle > Protokolle & Begrüßung.",
    thought_log: {
      title: "Gedankenprotokoll",
      description: "Quelle: {source_line}",
      personal_attribution: "Erstellt mit den persönlichen Einstellungen von {user_mention} für {provider}.",
      personal_attribution_title: "Hinweis zum persönlichen Anbieter",
      randomizer_attribution: "Zufallsauswahl: {model} hat geantwortet.",
      randomizer_attribution_title: "Hinweis zur zufälligen Modellauswahl",
      summary_field: "Zusammenfassung der Gedanken",
      raw_field: "Ungefilterte Gedanken",
      fetched_content_field: "Abgerufene Inhalte",
      footer: "Anbieter: {provider} | Modell: {model}",
      footer_with_generation_time: "Anbieter: {provider} | Modell: {model} | Generierungsdauer: {generation_time}",
      provider_with_serving: "{provider} über {serving_provider}",
    },
    message_interaction: {
      reply_context_author: "Antwort an {user}",
      reply_context_description: "{message_url}",
      reply_context_footer: "Antwort an {user} • {message_url}",
    },
    text_quota_exceeded_title: "Textkontingent ausgeschöpft",
    text_quota_exceeded_description: "Du hast dein Kontingent für die Texterstellung ausgeschöpft. {reset_info}",
    text_user_quota_exceeded_description:
      "Du hast dein Tageskontingent für die Texterstellung ausgeschöpft. {reset_info}",
    text_serverwide_quota_exceeded_description:
      "Der Server hat sein Textkontingent für diesen Zeitraum ausgeschöpft. {reset_info}",
    text_quota_resets_in_hours: "Das Kontingent wird in {hours} Std. zurückgesetzt.",
    text_quota_resets_in_days: "Das Kontingent wird in {days} Tag(en) zurückgesetzt.",
    text_quota_exceeded_footer: "Die Serververwaltung legt dieses Kontingent mit `/moderation` fest.",
    text_quota_unavailable_title: "Textkontingent nicht abrufbar",
    text_quota_unavailable_description:
      "Ich konnte das Textkontingent dieses Servers gerade nicht prüfen. Versuch es gleich noch einmal.",
    stream: {
      response_stopped_title: "Antwort unterbrochen",
      response_stopped_description:
        "Die Antwort wurde unterbrochen. Grund: {reason}. Prüfe, ob der KI-Anbieter die Datenmenge verarbeiten kann. Mit `/refresh` kannst du den Gesprächskontext leeren.",
      streaming_failed_description: "Beim Streamen der Antwort ist ein Fehler aufgetreten.",
      error_footer_server_provider:
        "Quelle: {provider} • Der Fehler liegt beim KI-Anbieter des Servers, nicht bei TomoriBot.",
      error_footer_dm_provider: "Quelle: {provider} • Der Fehler liegt beim KI-Anbieter, nicht bei TomoriBot.",
      error_footer_personal_provider:
        "Quelle: {provider} (persönlich) • Der Fehler liegt bei deinem persönlichen KI-Anbieter, nicht bei TomoriBot.",
      error_footer_tomoribot: "Quelle: TomoriBot • Der Fehler liegt bei TomoriBot, nicht bei deinem KI-Anbieter.",
      provider_error_interaction: "Antwortstream blockiert oder gestoppt. Grund: {reason}.",
      api_error_title: "API-Fehler beim Anbieter",
      privacy_error_title: "Datenschutzeinstellungen des Anbieters",
      model_error_title: "Fehler in der Modellkonfiguration",
      model_error_description:
        "Der Anbieter hat das gewählte Modell abgelehnt. Prüfe den Modellnamen und wähle eine Modell-ID, die der Anbieter unterstützt.",
      rate_limit_title: "Anfragelimit des Anbieters überschritten",
      rate_limit_title_all_rotation_keys: "Anfragelimit für alle Rotationsschlüssel erreicht",
      content_blocked_title: "Inhaltsfilter des Anbieters",
      timeout_title: "Zeitüberschreitung beim Anbieter",
      provider_overloaded_title: "Anbieter überlastet",
      provider_overloaded_description: "Der Anbieter ist gerade überlastet oder vorübergehend nicht verfügbar",
      connection_refused_description:
        "Die Verbindung zum Anbieter wurde abgelehnt. Prüfe, ob der Endpunkt läuft und die Adresse stimmt.",
      context_length_title: "Nachricht zu lang für dieses Modell",
      credit_limit_title: "Guthaben beim Anbieter reicht nicht aus",
      balance_exhausted_title: "Guthaben beim Anbieter aufgebraucht",
      endpoint_blocked_title: "Endpunkt nicht erlaubt",
      flush_limit_title: "Maximale Antwortlänge erreicht",
      flush_limit_description:
        "Die Antwort hat die maximale Nachrichtenlänge erreicht und wurde gestoppt. Du kannst sie bei Bedarf mit `/respond` fortsetzen.",
      inactivity_timeout_title: "Zeitüberschreitung bei der Antwort",
      inactivity_timeout_description:
        "Der KI-Anbieter hat nicht mehr reagiert und die Verbindung ist abgelaufen. Das kann bei Überlastung oder technischen Problemen passieren. Versuch es erneut.",
      first_token_timeout_description:
        "Der KI-Anbieter hat die Anfrage angenommen, aber bis zum Ablauf der Verbindung keine Antwort begonnen. Vermutlich ist die Warteschlange voll. Versuch es erneut oder wähle ein weniger ausgelastetes Modell.",
    },
    error_detail: {
      button: "Vollständigen Fehler anzeigen",
      title: "Vollständige Fehlermeldung des Anbieters",
      manage_server_only:
        "Nur Mitglieder mit der Berechtigung `Server verwalten` können den vollständigen Fehler sehen.",
      personal_only:
        "Der Fehler stammt von einem persönlichen Anbieter. Nur die Person, die ihn eingerichtet hat, kann den vollständigen Fehler sehen.",
    },
    tips: {
      title: "💡 Das kannst du tun",
      button: "Das kannst du tun",
      revise_tool_request: "Prüfe die Eingabe für das Tool und versuche es mit einer angepassten Anfrage erneut.",
      check_tool_configuration: "Prüfe das Modell und die Einstellungen für dieses Tool.",
      check_provider_quota: "Prüfe vor dem nächsten Versuch dein Kontingent und den Abrechnungsstatus beim Anbieter.",
      wait_and_retry: "Warte vor dem nächsten Versuch ein paar Minuten.",
      api_key_rotation:
        "Falls der Server mehrere Schlüssel hat, wähle unter `/providers` den Anbieter aus, um die Schlüsselrotation zu verwalten.",
      model_fallback:
        "Richte unter `/config` > Modelle > Ersatzmodelle & Zufallsauswahl Ersatzmodelle für Ausfälle ein.",
      model_fallback_personal: "Richte mit `/personal config` Ersatzmodelle für Ausfälle ein.",
      openrouter_free_models:
        "Füge mit `/providers` weitere Modelle aus der [Liste kostenloser OpenRouter-Modelle](https://openrouter.ai/models?max_price=0&output_modalities=text) hinzu.",
      openrouter_free_models_personal:
        "Füge mit `/personal providers` weitere Modelle aus der [Liste kostenloser OpenRouter-Modelle](https://openrouter.ai/models?max_price=0&output_modalities=text) hinzu.",
      openrouter_models:
        "Suche in der [OpenRouter-Modellliste](https://openrouter.ai/models) ein Modell, füge es mit `/providers` hinzu und wähle es unter `/config` > Modelle > Modelle wechseln aus.",
      openrouter_models_personal:
        "Suche in der [OpenRouter-Modellliste](https://openrouter.ai/models) ein Modell, füge es mit `/personal providers` hinzu und wähle es mit `/personal config` aus.",
      choose_supported_model:
        "Wähle unter `/config` > Modelle > Modelle wechseln oder in den Einstellungen deines eigenen Endpunkts eine unterstützte Modell-ID.",
      choose_supported_model_personal:
        "Wähle unter `/personal config` oder in den Einstellungen deines eigenen Endpunkts eine unterstützte Modell-ID.",
      verify_api_key: "Prüfe den API-Schlüssel des Servers und versuch es erneut.",
      verify_api_key_personal:
        "Prüfe deinen persönlichen API-Schlüssel mit `/personal providers` und versuch es erneut.",
      endpoint_not_allowed:
        "Wechsle mit `/providers` zu einem öffentlichen HTTPS-Endpunkt oder frag beim Host nach, ob sich ein lokaler Server zulassen lässt.",
      endpoint_not_allowed_personal:
        "Wechsle mit `/personal providers` zu einem öffentlichen HTTPS-Endpunkt oder frag beim Host nach, ob sich ein lokaler Server zulassen lässt.",
      verify_api_key_expiry:
        "NVIDIA NIM meldet bei abgelaufenen und falsch eingegebenen Schlüsseln denselben Fehler. Prüfe das Ablaufdatum auf [build.nvidia.com](https://build.nvidia.com) und erstelle bei Bedarf einen neuen Schlüssel.",
      nvidia_register_free_model:
        "Falls das Modell weiter ausfällt, hat NVIDIA es vielleicht eingestellt oder die kostenlose Warteschlange ist voll. Wähle einen aktuell verfügbaren [kostenlosen NVIDIA-Endpunkt](https://build.nvidia.com/models?filters=nimType%3Anim_type_preview), kopiere seine Modell-ID (zum Beispiel `nvidia/nemotron-3.5-super-vl-120b-a12b`) und füge sie unter `/providers` > NVIDIA NIM > **+ Neues Modell hinzufügen (Text)** hinzu.",
      nvidia_register_free_model_personal:
        "Falls das Modell weiter ausfällt, hat NVIDIA es vielleicht eingestellt oder die kostenlose Warteschlange ist voll. Wähle einen aktuell verfügbaren [kostenlosen NVIDIA-Endpunkt](https://build.nvidia.com/models?filters=nimType%3Anim_type_preview), kopiere seine Modell-ID (zum Beispiel `nvidia/nemotron-3.5-super-vl-120b-a12b`) und füge sie unter `/personal providers` > NVIDIA NIM > **+ Neues Modell hinzufügen (Text)** hinzu.",
      google_free_tier_daily:
        "Dieser API-Schlüssel hat alle kostenlosen Gemini-Anfragen für heute verbraucht. Um Mitternacht pazifischer Zeit wird das Kontingent zurückgesetzt.",
      google_free_tier_minute:
        "Mit diesem API-Schlüssel gehen mehr Anfragen ein, als der kostenlose Gemini-Tarif erlaubt. Warte eine Minute und versuch es erneut.",
      google_credential_type:
        "Das sieht nach einem OAuth- oder Dienstkonto-Token aus. Für `google` brauchst du einen normalen API-Schlüssel aus [Google AI Studio](https://aistudio.google.com/apikey). Für Google-Cloud-Zugangsdaten wähle `vertex`.",
      openrouter_privacy_settings:
        "Passe unter [OpenRouter Privacy Settings](https://openrouter.ai/settings/privacy) die „Data Policy“ an, um dieses Modell zuzulassen, oder wähle ein anderes.",
      openrouter_fund_account:
        "Lade dein OpenRouter-Konto mit mindestens 10 Credits auf, um täglich 1000 kostenlose Modellanfragen freizuschalten.",
      reduce_output_tokens:
        "Senke unter `/config` > Modelle > Text-Sampler & Parameter das Antwortlimit (Ausgabetokens), um Platz für den Chatverlauf zu schaffen.",
      reduce_output_tokens_personal:
        "Senke unter `/personal config` das Antwortlimit (Ausgabetokens), um Platz für den Chatverlauf zu schaffen.",
      openrouter_add_credits:
        "Lade unter [OpenRouter Credits](https://openrouter.ai/settings/credits) Guthaben auf oder senke unter `/config` > Modelle > Text-Sampler & Parameter das Antwortlimit (Ausgabetokens).",
      openrouter_add_credits_personal:
        "Lade unter [OpenRouter Credits](https://openrouter.ai/settings/credits) Guthaben auf oder senke unter `/personal config` das Antwortlimit (Ausgabetokens).",
      top_up_provider_balance:
        "Dein API-Schlüssel ist gültig, aber das Guthaben ist aufgebraucht. Lade es beim Anbieter auf und versuch es erneut. Kürzere Nachrichten oder ein niedrigeres Antwortlimit helfen hier nicht.",
      deepseek_top_up: "Lade auf der [DeepSeek-Seite für Guthaben](https://platform.deepseek.com/top_up) Guthaben auf.",
      adjust_parameters:
        "Passe unter `/config` > Modelle > Text-Sampler & Parameter **Temperatur** oder **Top P** so an, dass nur ein Wert gesendet wird.",
      adjust_parameters_personal:
        "Passe unter `/personal config` **Temperatur** oder **Top P** so an, dass nur ein Wert gesendet wird.",
      switch_model_provider:
        "Wechsle unter `/config` > Modelle > Modelle wechseln oder mit `/providers` das Modell oder den Anbieter.",
      switch_model_provider_personal:
        "Wechsle mit `/personal config` das Modell oder aktualisiere den Anbieter mit `/personal providers`.",
      disable_personal_text_override:
        "Der Fehler stammt von deinem [persönlichen Anbieter](https://docs.tomoribot.app/en/features/knowledge/personalization/#your-own-providers). Aktualisiere ihn mit `/personal providers` oder wähle mit `/personal config` ein funktionierendes Modell.",
      support_server: "Hilfe bekommst du auf dem [offiziellen Support-Server](https://discord.gg/bjCfHm9QsB).",
      shorten_message: "Kürze deine Nachricht und sende sie erneut.",
      refresh_context: "Leere den Gesprächskontext mit `/refresh`.",
      provider_overloaded_wait:
        "Der Anbieter ist gerade stark ausgelastet. Versuch es gleich erneut oder wechsle den Anbieter.",
      nsfw_jailbreaks:
        "Wenn du auf Befehle mit Altersbeschränkung zugreifen darfst, prüfe die Server-Prompteinstellungen mit `/nsfw jailbreaks`. Standardmäßig brauchst du dafür „Server verwalten“.",
      review_messages:
        "Falls frühere Nachrichten den Filter ausgelöst haben könnten, setze den Gesprächskontext dieses Kanals mit `/refresh` zurück.",
      review_memories:
        "Prüfe deine Daten mit `/personal export memories` und `/personal export config`. Serveradmins können außerdem `/export memories` und `/export config` prüfen.",
      use_personal_providers:
        "Richte mit `/personal providers` einen [persönlichen Anbieter](https://docs.tomoribot.app/en/features/knowledge/personalization/#your-own-providers) ein, damit deine Anfragen das Serverkontingent nicht belasten.",
      check_media_delivery:
        "Prüfe den Kanal, bevor du die Generierung erneut startest. So vermeidest du doppelte Nachrichten oder weitere Kosten.",
      check_tool_key: "Prüfe den API-Schlüssel, der für dieses Tool eingerichtet ist.",
      edit_voice_description:
        "Bearbeite die Stimme der Persona unter `/config` > Persona > Stimme > Stimmbeschreibung bearbeiten. Oder teste eine Beschreibung einmalig mit `voice_design` unter `/generate voice-message`. Vermeide Namen realer Personen, Beschreibungen Minderjähriger und sensible Formulierungen.",
      image_chat_completions:
        "Bitte einen Serveradmin, `/providers` zu öffnen, den eigenen Endpunkt auszuwählen, dessen Bildmodell zu bearbeiten und `Image Request Format` auf `Chat Completions` zu setzen.",
      image_chat_completions_personal:
        "Öffne `/personal providers`, wähle deinen eigenen Endpunkt aus, bearbeite dessen Bildmodell und setze `Image Request Format` auf `Chat Completions`.",
      revise_filtered_message: "Formuliere deine letzte Nachricht anders und sende sie erneut.",
      revise_image_prompt: "Überarbeite den Bildprompt und prüfe vor dem nächsten Versuch alle Referenzbilder.",
      revise_speech:
        "Probiere mit derselben Stimme und ohne Sprechhinweise eine kurze Begrüßung unter `/generate voice-message`.",
      switch_filtered_model:
        "Probiere unter `/config` > Modelle > Modelle wechseln ein anderes Modell oder bitte einen Serveradmin, es zu wechseln.",
      test_speech_model:
        "Teste dieselbe Persona und dasselbe Sprachmodell mit einer kurzen Nachricht unter `/generate voice-message`.",
      test_voice_description:
        "Probiere mit `voice_design` unter `/generate voice-message` eine andere Beschreibung. Vermeide Namen realer Personen, Beschreibungen Minderjähriger und sensible Formulierungen.",
    },
    google: {
      "400_default_message": "Deine Anfrage war falsch formatiert",
      "400_billing_default_message": "Für diesen Dienst musst du die Abrechnung einrichten",
      "401_default_message":
        "Google hat deine Zugangsdaten abgelehnt. Verwende einen API-Schlüssel aus Google AI Studio",
      "403_default_message":
        "Deinem API-Schlüssel fehlen die nötigen Berechtigungen. Verwende einen eigenen, rechtmäßig erworbenen API-Schlüssel aus Google AI Studio",
      "404_default_message": "Eine angegebene Ressource wurde nicht gefunden",
      "429_default_message": "Du hast zu viele Anfragen in kurzer Zeit gesendet",
      "503_default_message": "Das KI-Modell ist gerade überlastet",
      "504_default_message": "Die Verarbeitung deiner Anfrage hat zu lange gedauert",
      content_blocked_default_message: "Sicherheitsfilter haben deinen Inhalt blockiert",
      unknown_default_message: "Ein unerwarteter Fehler ist aufgetreten",
    },
    vertex: {
      config_error_message:
        "Vertex AI konnte die Anbietereinstellungen nicht lesen. Gib den Schlüssel unter `/providers` als `project-id::location` ein.",
      auth_error_message:
        "Vertex AI konnte sich nicht authentifizieren. Der Host von TomoriBot muss Google Cloud Application Default Credentials einrichten (`gcloud auth application-default login` oder `GOOGLE_APPLICATION_CREDENTIALS`).",
    },
    vertexexpress: {
      "403_predict_permission_message":
        "Dieser Schlüssel kann keine Vertex AI Express-Modelle aufrufen. Verwende einen Express-Schlüssel oder für vollständige Google-Cloud-Projekte den separaten Anbieter `vertex`.",
    },
    novelai: {
      tokenizer_setup:
        "Die NovelAI-Tokenizer fehlen oder sind ungültig. Bitte den Bot-Host, `bun run setup:tokenizers` auszuführen und TomoriBot neu zu starten.",
      input_complexity:
        "Dieser Prompt enthält zu viel Text oder ein ungewöhnlich langes Wort ohne Leerzeichen. Kürze ihn und versuch es erneut.",
      context_overflow:
        "Persona, erforderliche Beispiele und jüngster Gesprächsverlauf passen zusammen nicht ins Kontextfenster. Kürze sie oder wähle ein Modell mit größerem Kontextfenster.",
      subscription_unavailable: "Das NovelAI-Abo ließ sich nicht abrufen. Versuch es gleich erneut.",
      subscription_inactive: "Für diesen NovelAI-Schlüssel gibt es kein aktives Abo.",
      model_tier: "Dieses NovelAI-Abo umfasst das gewählte Textmodell nicht.",
      xialong_opus:
        "Xialong erfordert ein aktives NovelAI-Opus-Abo. Verwende einen Opus-Schlüssel oder wähle ein anderes Textmodell.",
      continuation_exhausted:
        "NovelAI hat im verfügbaren Ausgabelimit keine vollständige Antwort erstellt. Versuch es erneut oder erhöhe die Ausgabelänge.",
      "400_default_message":
        "Ungültiges Anfrageformat oder ungültige Parameter. Prüfe, ob du den richtigen API-Schlüssel eingegeben hast.",
      "400_trial_message":
        "Dein Testkonto verlangt für jede Generierung eine reCAPTCHA-Prüfung. Für API-Zugriff brauchst du ein kostenpflichtiges NovelAI-Abo. Schließe es unter https://novelai.net/ ab.",
      "401_default_message": "Dein NovelAI-API-Schlüssel ist ungültig oder abgelaufen",
      "402_default_message": "Dein Anlas-Guthaben reicht nicht aus",
      "429_default_message": "Du sendest zu viele Anfragen. Warte bitte kurz",
      "503_default_message": "Die NovelAI-Server sind gerade überlastet",
      "504_default_message": "Die Verarbeitung deiner Anfrage hat zu lange gedauert",
      unknown_default_message: "Ein unerwarteter Fehler ist aufgetreten",
    },
    openrouter: {
      "404_privacy_policy_error":
        "**Datenschutzeinschränkung**\nFür das gewählte Modell musst du die Nutzung deiner Daten zum Training kostenpflichtiger Modelle erlauben. Deine OpenRouter-Datenschutzeinstellungen verhindern das derzeit.",
      "400_default_message": "Ungültige Anfrage an OpenRouter",
      "401_default_message": "Dein OpenRouter-API-Schlüssel ist ungültig oder abgelaufen",
      "402_default_message": "Dein OpenRouter-Guthaben reicht nicht aus",
      "403_default_message": "Zugriff verweigert. Prüfe deine OpenRouter-Kontoeinstellungen",
      "408_default_message": "Zeitüberschreitung bei der OpenRouter-Anfrage",
      "429_default_message": "Anfragelimit von OpenRouter überschritten. Warte vor dem nächsten Versuch",
      "429_free_models_message": "OpenRouter-Anfragelimit für kostenlose Modelle überschritten.",
      "500_default_message": "Interner Serverfehler bei OpenRouter",
      "502_default_message": "Der zugrunde liegende KI-Anbieter ist vorübergehend nicht verfügbar",
      "503_default_message": "Das angefragte KI-Modell ist gerade überlastet",
      "504_default_message": "Zeitüberschreitung bei der Modellanfrage",
      unknown_default_message: "Ein unerwarteter Fehler ist aufgetreten",
      content_blocked_default_message: "Der Anbieter hat die Antwort durch seinen Inhaltsfilter gestoppt.",
    },
    anthropic: {
      "400_default_message": "Ungültige Anfrage an die Anthropic-API.",
      "401_default_message": "Dein Anthropic-API-Schlüssel ist ungültig. Prüfe ihn unter console.anthropic.com",
      "403_default_message": "Dein Anthropic-API-Schlüssel hat keine Berechtigung für diese Aktion.",
      "404_default_message": "Das angefragte Anthropic-Modell wurde nicht gefunden.",
      "429_default_message": "Anfragelimit von Anthropic überschritten. Warte kurz und versuch es erneut.",
      "500_default_message": "Anthropic hat einen internen Serverfehler gemeldet.",
      "503_default_message": "Anthropic ist gerade nicht verfügbar oder überlastet.",
      temperature_top_p_conflict_message:
        "Anthropic hat die Anfrage abgelehnt, weil sowohl Temperatur als auch Top-P gesendet wurden.",
      unknown_default_message: "Bei der Kommunikation mit Anthropic ist ein unerwarteter Fehler aufgetreten.",
    },
    custom: {
      "402_default_message": "Dein Guthaben bei diesem Endpunkt reicht nicht aus",
      PRIVATE_NETWORK_BLOCKED_default_message: "Dieser Host erlaubt keine Anfragen an die Adresse dieses Endpunkts.",
      REDIRECT_CREDENTIALS_WITHHELD_default_message:
        "Der Endpunkt leitet an eine andere Adresse weiter. TomoriBot hat seinen API-Schlüssel deshalb nicht dorthin gesendet. Wer den Endpunkt verwaltet, kann unter `/providers` die URL durch die Zieladresse der Weiterleitung ersetzen.",
      unknown_default_message: "Ein unerwarteter Fehler ist aufgetreten",
      "404_default_message":
        "Prüfe, ob der Modellname zu einem verfügbaren Modell passt und Basis-URL sowie Textanfrageformat mit dem Endpunkt übereinstimmen.",
    },
    deepseek: {
      "402_default_message": "Dein DeepSeek-Guthaben reicht nicht aus",
      unknown_default_message: "Ein unerwarteter Fehler ist aufgetreten",
    },
    zai: {
      "429_balance_default_message": "Dein Z.ai-Guthaben reicht nicht aus",
      "429_plan_access_default_message": "Dein Z.ai-Abo umfasst dieses Modell nicht",
      unknown_default_message: "Ein unerwarteter Fehler ist aufgetreten",
    },
    nvidia: {
      "401_default_message":
        "NVIDIA hat den Schlüssel nicht erkannt. Prüfe, ob du ihn vollständig samt Präfix `nvapi-` kopiert hast.",
      "403_default_message":
        "NVIDIA hat den Schlüssel abgelehnt. Er ist vielleicht falsch eingegeben oder abgelaufen, oder dem Konto fehlt der Zugriff auf die Inferenz.",
      "404_default_message":
        "Das angefragte NVIDIA-NIM-Modell wurde nicht gefunden. NVIDIA hat es möglicherweise eingestellt.",
      "500_default_message":
        "Das NVIDIA-Backend für dieses Modell ist ausgefallen. Meist ist das nur vorübergehend. Versuch es gleich erneut. Bei anhaltenden Fehlern kann der Host von TomoriBot den vollständigen NVIDIA-Bericht in den Bot-Protokollen nachlesen.",
      "500_parameter_default_message":
        "NVIDIA hat mindestens einen Anfrageparameter für dieses Modell abgelehnt. Setze unter `/config` > Modelle > Text-Sampler & Parameter nicht unterstützte Sampler wie `min_p` auf `0` und lösche gespeicherte `logit_bias`-Einträge.",
      unknown_default_message: "Ein unerwarteter Fehler ist aufgetreten",
    },
    self_teach: {
      memory_forgotten_description:
        "Um Platz zu schaffen, habe ich eine lange ungenutzte Erinnerung vergessen:\n```\n{forgotten_content}\n```",
      memory_saved_with_eviction_content: "Gespeichert:\n{memory_content}\n\nVergessen:\n{forgotten_content}",
      server_memory_learned_title: "🧠 {persona_nickname} hat etwas Neues gelernt!",
      server_memory_learned_description:
        "Eine **[Servererinnerung](https://docs.tomoribot.app/en/features/knowledge/memory/long-term-memory/)** wurde gespeichert:\n```\n{memory_content}\n```",
      server_memory_updated_title: "📝 {persona_nickname} hat eine Erinnerung aktualisiert!",
      server_memory_updated_description:
        "Eine **[Servererinnerung](https://docs.tomoribot.app/en/features/knowledge/memory/long-term-memory/)** wurde aktualisiert:\n```\n{memory_content}\n```",
      server_memory_deleted_title: "🗑️ {persona_nickname} hat eine Erinnerung gelöscht!",
      server_memory_deleted_description:
        "Eine **[Servererinnerung](https://docs.tomoribot.app/en/features/knowledge/memory/long-term-memory/)** wurde gelöscht:\n```\n{memory_content}\n```",
      personal_memory_learned_title: "💡 {persona_nickname} hat etwas Neues über {user_nickname} gelernt!",
      personal_memory_learned_description:
        "Eine **[persönliche Erinnerung](https://docs.tomoribot.app/en/features/knowledge/memory/long-term-memory/)** über {user_nickname} wurde gespeichert:\n```\n{memory_content}\n```",
      personal_memory_updated_title: "📝 {persona_nickname} hat eine Erinnerung über {user_nickname} aktualisiert!",
      personal_memory_updated_description:
        "Eine **[persönliche Erinnerung](https://docs.tomoribot.app/en/features/knowledge/memory/long-term-memory/)** über {user_nickname} wurde aktualisiert:\n```\n{memory_content}\n```",
      personal_memory_deleted_title: "🗑️ {persona_nickname} hat eine Erinnerung über {user_nickname} gelöscht!",
      personal_memory_deleted_description:
        "Eine **[persönliche Erinnerung](https://docs.tomoribot.app/en/features/knowledge/memory/long-term-memory/)** über {user_nickname} wurde gelöscht:\n```\n{memory_content}\n```",
      server_memory_footer: "Die Serververwaltung kann diese Erinnerung mit `/memories` verwalten.",
      personal_memory_footer_manage: "Du kannst deine persönlichen Erinnerungen mit `/personal memories` verwalten.",
      personal_memory_footer_personalization_disabled:
        "Die Erinnerung wurde gespeichert. Da die Personalisierung auf diesem Server deaktiviert ist, wirkt sie sich hier vorerst nicht aus. Mit `/personal export memories` kannst du sie ansehen. Unter `/personal config` kannst du die Personalisierung ablehnen.",
      personal_memory_footer_user_blacklisted:
        "Die Erinnerung wurde gespeichert. Das Mitglied steht auf der Sperrliste dieses Servers, daher ignoriere ich es hier und die Erinnerung bleibt wirkungslos. Mit `/personal export memories` kannst du sie ansehen. Unter `/personal config` kannst du die Personalisierung ablehnen.",
      expand_memory_button: "Ganze Erinnerung anzeigen",
      expand_memory_title: "Vollständige Erinnerung",
      voice_memories_attachment: "Die als Anhang gespeicherten Erinnerungen aus diesem Anruf findest du in der Datei.",
      voice_memories_title: "{persona_nickname} hat Erinnerungen aus dem Anruf gespeichert",
    },
    fallback_used_full_error_heading: "{index}. Vollständiger Fehler von {model}",
    silent_failure_description:
      "Alle Modelle sind fehlgeschlagen, daher wurde nichts gepostet. Automatische Antworten zeigen Fehler nicht im jeweiligen Kanal an. Die Fehler stehen hier:\n{failure_list}",
    silent_failure_title: "Automatische Antwort fehlgeschlagen",
  },
};
