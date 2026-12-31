export default {
  generate: {
    model_personal_suffix: " ({provider}) (persönlicher Anbieter)",
    model_server_suffix: " ({provider})",
    model_unavailable_title: "Modell nicht verfügbar",
    model_unavailable_description:
      "Dieses Modell ist beim gewählten Anbieter nicht mehr verfügbar. Wähle eines aus den Vorschlägen und versuch es erneut.",
    delivery_failed_title: "Medien konnten nicht gesendet werden",
    delivery_failed: "Die Generierung wurde abgeschlossen, aber Discord hat den Upload abgelehnt.",
    delivery_unconfirmed: "Die Generierung wurde abgeschlossen, aber Discord hat den Upload nicht bestätigt.",
    description: "KI-Bilder, Videos und Sprachnachrichten erstellen.",
    image: {
      nsfw_description: "Bild bei Discord als Spoiler markieren. Erstellung und Inhaltsfilter bleiben unverändert",
      model_description: "Modell nur für diese Erstellung verwenden. Leer lassen für dein Standardmodell",
      description: "KI-Bild aus deinem Prompt oder der aktuellen Szene im Kanal erstellen",
      mode_description: "Wie soll das Bild entstehen?",
      mode_choice_manual: "Meinen eigenen Prompt schreiben",
      mode_choice_auto: "Zeichnen, was gerade passiert",
      modal: {
        title: "Bild erstellen",
        prompt_label: "Bildprompt",
        prompt_description: "Beschreibe dein Wunschbild",
        prompt_placeholder: "Ein niedliches Anime-Elfenmädchen mit kurzen Haaren isst eine Banane, Manga-Stil",
        image_upload_label: "Referenzbild (optional)",
        image_upload_2_label: "Referenzbild 2 (optional)",
        image_upload_3_label: "Referenzbild 3 (optional)",
        image_upload_description: "Lade ein Referenzbild für die Bild-zu-Bild-Generierung hoch",
        aspect_ratio_label: "Seitenverhältnis",
        aspect_ratio_description: "Gewünschtes Seitenverhältnis auswählen",
      },
      success_title: "Bild erfolgreich erstellt!",
      field_prompt: "Prompt",
      prompt_embedded_footer: "Die Metadaten der Bilddatei enthalten deinen Prompt.",
      prompt_attached_footer: "Deinen Prompt findest du in image_prompt.txt.",
      prompt_file_negative_prompt: "Negativer Prompt",
      recovery_file_footer: "Deine Eingaben sind als image_generation_input.txt angehängt.",
      recovery_reupload_references: "Lade diese Referenzbilder beim nächsten Versuch erneut hoch.",
      field_model: "Modell",
      field_generation_time: "Erstellungsdauer",
      field_aspect_ratio: "Seitenverhältnis",
      reference_images_ignored_title: "Referenzbilder ignoriert",
      zai_no_img2img_warning:
        "Z.ai unterstützt keine Bild-zu-Bild-Generierung. Deine Referenzbilder werden ignoriert. Das Bild entsteht allein aus deinem Textprompt.",
      nvidia_no_img2img_warning:
        "NVIDIA NIM unterstützt keine Bild-zu-Bild-Generierung. Deine Referenzbilder werden ignoriert. Das Bild entsteht allein aus deinem Textprompt.",
      disabled_title: "Bilderstellung deaktiviert",
      disabled_description:
        "Die Bilderstellung ist auf diesem Server deaktiviert. Mitglieder mit der Berechtigung `Server verwalten` können sie unter `/config` > Plugins > Verfügbare Tools aktivieren.",
      no_api_key_title: "Kein API-Schlüssel",
      no_api_key_description: "Für den gewählten Bildanbieter sind keine Zugangsdaten gespeichert. Nutze `/providers`.",
      no_diffusion_model_title: "Kein Bildmodell",
      no_diffusion_model_description: "Für deinen Anbieter ist kein Diffusionsmodell eingerichtet.",
      novelai_redirect_title: "Bilderstellung mit NovelAI",
      novelai_redirect_description:
        "NovelAI erstellt Bilder mit einem eigenen tagbasierten Verfahren. Nutze dafür `/novelai generate image`.",
      unsupported_provider_title: "Anbieter nicht unterstützt",
      unsupported_provider_description: "Der Anbieter **{provider}** unterstützt keine Bilderstellung.",
      error_billing_title: "Bildkontingent oder Abrechnungslimit des Anbieters",
      error_billing_description: "Der Bildanbieter meldet ein Kontingent- oder Abrechnungslimit.",
      error_safety_title: "Inhalt blockiert",
      error_safety_description: "Der Bildanbieter hat diese Anfrage durch seinen Inhaltsfilter blockiert.",
      error_generation_failed_title: "Erstellung fehlgeschlagen",
      error_generation_failed_description: "Bild konnte nicht erstellt werden: {error}",
      invalid_image_title: "Ungültiges Bild",
      invalid_image_description: "Lade gültige Bilddateien hoch (PNG, JPG usw.).",
      quota_exceeded_title: "Bildkontingent ausgeschöpft",
      quota_exceeded_description: "Du hast dein Bildkontingent ausgeschöpft. {reset_info}",
      user_quota_exceeded_description: "Du hast dein Tageskontingent für die Bilderstellung ausgeschöpft. {reset_info}",
      serverwide_quota_exceeded_description:
        "Der Server hat sein Bildkontingent für diesen Zeitraum ausgeschöpft. {reset_info}",
      quota_resets_in_hours: "Das Kontingent wird in {hours} Std. zurückgesetzt.",
      quota_resets_in_days: "Das Kontingent wird in {days} Tag(en) zurückgesetzt.",
      quota_exceeded_footer: "Die Serververwaltung legt dieses Kontingent mit `/moderation` fest.",
      quota_unavailable_description:
        "Ich konnte das Bildkontingent des Servers gerade nicht prüfen. Versuch es gleich erneut.",
      error_access_description: "Der Bildanbieter hat den Zugriff auf das ausgewählte Modell verweigert.",
      error_no_image: "Der Anbieter hat kein Bild zurückgegeben.",
      error_rate_description:
        "Der Bildanbieter hat zu viele Anfragen erhalten. Versuche es in ein paar Minuten erneut.",
      persona_changed_description:
        "Jemand hat diese Persona entfernt oder du kannst sie in diesem Kanal nicht mehr verwenden. Wähle eine andere Persona.",
      persona_description: "Wähle, wer das Bild postet. Funktioniert nur für **Zeichnen, was gerade passiert**.",
      persona_unavailable_description:
        "Wähle eine Persona aus den Vorschlägen oder gib einen eindeutigen Namen ein, den du in diesem Kanal verwenden kannst.",
      persona_unavailable_title: "Persona nicht verfügbar",
      style_snippet_description:
        "Wende eine gespeicherte Prompt-Vorlage auf dieses Bild an. Suche nach Stilname oder Zweck.",
      style_unavailable_title: "Stilvorlage nicht verfügbar",
      webhook_unavailable_description:
        "Ich brauche einen Webhook, um als diese Persona zu posten. Bitte die Serververwaltung, mir in diesem Kanal **Webhooks verwalten** zu erlauben, oder wähle die Hauptpersona.",
    },
    video: {
      nsfw_description: "Video bei Discord als Spoiler markieren. Erstellung und Inhaltsfilter bleiben unverändert",
      model_description: "Modell nur für diese Erstellung verwenden. Leer lassen für dein Standardmodell",
      description: "KI-Video mit Google Gemini Omni, OpenRouter oder Z.ai erstellen",
      modal: {
        title: "Video erstellen",
        prompt_label: "Videoprompt",
        prompt_description: "Beschreibe dein Wunschvideo",
        prompt_placeholder: "Ein ruhiger Sonnenaufgang über einem Bergsee, sanfte Wellen kräuseln das Wasser",
        image_upload_label: "Referenzbild (optional)",
        image_upload_description: "Lade ein Referenzbild für die Videoerstellung hoch",
        aspect_ratio_label: "Seitenverhältnis",
        aspect_ratio_description: "Gewünschtes Seitenverhältnis auswählen",
        duration_label: "Dauer (Sekunden)",
        duration_description: "Gewünschte Länge. Der Anbieter wählt die nächstgelegene unterstützte Dauer.",
        duration_placeholder: "5",
        fps_label: "Bilder pro Sekunde (optional)",
        fps_description: "Zielbildrate. Nur bei unterstützten Anbietern (z. B. ComfyUI-Workflows) wirksam.",
        fps_placeholder: "z. B. 16",
      },
      invalid_duration_title: "Ungültige Dauer",
      invalid_duration_description: "Gib eine ganze Zahl zwischen 1 und {max} Sekunden ein.",
      invalid_fps_title: "Ungültige Bildrate",
      invalid_fps_description: "Gib eine ganze Zahl zwischen 1 und {max} ein oder lass das Feld leer.",
      success_title: "Video erfolgreich erstellt!",
      success_description: "Mit `{model}` in {elapsed} s erstellt.\n**Prompt:** {prompt}",
      generating_title: "🎬 Video wird erstellt …",
      generating_description: "Dein Video wird erstellt. Das dauert meist 1-3 Minuten. Bitte warte …",
      disabled_title: "Videoerstellung deaktiviert",
      disabled_description:
        "Die Videoerstellung ist auf diesem Server deaktiviert. Mitglieder mit der Berechtigung `Server verwalten` können sie unter `/config` > Plugins > Verfügbare Tools aktivieren.",
      no_api_key_title: "Kein API-Schlüssel",
      no_api_key_description:
        "Für den gewählten Videoanbieter sind keine Zugangsdaten gespeichert. Nutze `/providers`.",
      no_video_model_title: "Kein Videomodell",
      no_video_model_description:
        "Für deinen Anbieter ist kein Videomodell eingerichtet. Wähle eines unter `/config` > Modelle > Modelle wechseln.",
      error_title: "Videoerstellung fehlgeschlagen",
      unsupported_provider_description: "Der Anbieter **{provider}** unterstützt keine Videoerstellung.",
      no_data_description:
        "Die API hat keine Videodaten geliefert. Die Erstellung wurde möglicherweise blockiert oder ist fehlgeschlagen.",
      file_too_large_title: "Video zu groß",
      file_too_large_description:
        "Das erstellte Video ({size_mb} MB) überschreitet das Discord-Dateilimit von 25 MB. Versuche es mit einem kürzeren Prompt oder einem anderen Seitenverhältnis.",
      invalid_image_title: "Ungültiges Bild",
      invalid_image_description:
        "Das hochgeladene Referenzbild ließ sich nicht verarbeiten. Versuche es mit einem anderen Bild.",
      reference_unsupported_description:
        "Das gewählte OpenRouter-Modell `{model}` unterstützt kein Referenzbild als erstes Videobild. Entferne das Bild oder wähle ein kompatibles Videomodell.",
      loop_unsupported_description:
        "Beim gewählten OpenRouter-Modell `{model}` lässt sich das für eine Schleife nötige Schlussbild nicht festlegen. Deaktiviere die Schleife oder wähle ein kompatibles Videomodell.",
      timeout_description:
        "Zeitüberschreitung bei der Videoerstellung. Der Anbieter ist möglicherweise stark ausgelastet. Versuch es später erneut.",
      blocked_description:
        "Der Inhaltsfilter des Anbieters hat die Videoerstellung blockiert. Versuche es mit einem anderen Prompt.",
      generic_error_description:
        "Bei der Videoerstellung ist ein unerwarteter Fehler aufgetreten. Versuch es später erneut.",
      quota_exceeded_title: "Videokontingent ausgeschöpft",
      quota_exceeded_description: "Du hast dein Videokontingent ausgeschöpft. {reset_info}",
      user_quota_exceeded_description:
        "Du hast dein Tageskontingent für die Videoerstellung ausgeschöpft. {reset_info}",
      serverwide_quota_exceeded_description:
        "Der Server hat sein Videokontingent für diesen Zeitraum ausgeschöpft. {reset_info}",
      quota_resets_in_hours: "Das Kontingent wird in {hours} Std. zurückgesetzt.",
      quota_resets_in_days: "Das Kontingent wird in {days} Tag(en) zurückgesetzt.",
      quota_exceeded_footer: "Die Serververwaltung legt dieses Kontingent mit `/moderation` fest.",
      quota_unavailable_description:
        "Ich konnte das Videokontingent des Servers gerade nicht prüfen. Versuch es gleich erneut.",
      download_failed_description:
        "Der Anbieter hat das Video fertiggestellt, aber ich konnte es nicht herunterladen. Eine erneute Generierung kann zusätzliche Kosten verursachen.",
      download_failed_title: "Video konnte nicht heruntergeladen werden",
    },
    scene: {
      model_description: "Modell nur für diese Erstellung verwenden. Leer lassen für dein Standardmodell",
      description: "Kurze Dialogszene mit ausgewählten Personas nach Vorgaben erstellen.",
      missing_permissions_title: "Berechtigungen fehlen",
      missing_permissions_description:
        "Um hier eine Szene zu erstellen, muss ich den Kanal ansehen, den Nachrichtenverlauf lesen und Nachrichten senden dürfen.",
      cooldown_active:
        "Die Serververwaltung hat eine Abklingzeit festgelegt. Warte **{seconds}** Sekunden, bevor du `/generate scene` wieder nutzt. Diese Abklingzeit gilt auch für Nachrichtenauslöser und andere manuelle Befehle.",
      channel_not_whitelisted:
        "Auf diesem Server gilt eine Freigabeliste. Für `/generate scene` brauchst du eine freigegebene Rolle in einem freigegebenen Kanal. Du kannst nur dort zugelassene Personas auswählen.",
      not_enough_personas_title: "Zu wenige Personas",
      not_enough_personas_description: "Für eine Szene müssen mindestens zwei Personas verfügbar sein.",
      no_messages_title: "Keine Nachrichten gefunden",
      no_messages_description:
        "In diesem Kanal gibt es keine Nachrichten. Sende mindestens eine Nachricht, bevor du `/generate scene` nutzt.",
      invalid_personas_title: "Ungültige Persona-Auswahl",
      invalid_personas_description:
        "Wähle mindestens zwei verschiedene Personas. Du kannst keine Figur doppelt auswählen.",
      invalid_cycles_title: "Ungültige Rundenzahl",
      invalid_cycles_description: "Die Rundenzahl muss eine ganze Zahl zwischen **1** und **{max}** sein.",
      persona_1_description: "Persona, die zuerst spricht",
      persona_2_description: "Persona, die als Zweite spricht",
      persona_3_description: "Persona, die als Dritte spricht. Für eine Szene mit zwei Personas leer lassen.",
      persona_unavailable_description:
        "`{option}` passt zu keiner Persona, die du in diesem Kanal verwenden kannst. Wähle eine aus den Vorschlägen.",
      speakers_changed_description:
        "Eine ausgewählte Persona wurde entfernt oder kann in diesem Kanal nicht mehr sprechen. Führe `/generate scene` erneut aus.",
      success_title: "🎬 Szene wird erstellt …",
      success_order_line: "**Sprechreihenfolge:** {order}",
      success_rounds_line: "**Runden:** {rounds} · Beiträge: {turns}",
      success_instructions_line: "**Anweisungen:** {instructions}",
      success_footer: "Ausgelöst von {user}",
      modal: {
        title: "Szene erstellen",
        cycles_label: "Runden",
        cycles_description: "In jeder Runde kommt jede gewählte Figur der Reihe nach einmal zu Wort",
        cycles_placeholder: "1 bis {max}",
        instructions_label: "Weitere Anweisungen (optional)",
        instructions_description: "Regieanweisung nur für diese Szene. Sie wird an jeden generierten Beitrag angehängt",
        instructions_placeholder: "z. B. Spannung halten, in der Taverne bleiben, kurz antworten",
      },
    },
    "voice-message": {
      model_description: "Modell nur für diese Erstellung verwenden. Leer lassen für dein Standardmodell",
      success_routing_field: "Auswahl der Sprachausgabe",
      routing_server: "Sprachsynthesemodell des Servers",
      routing_personal: "Persönliches Sprachsynthesemodell",
      routing_server_fallback: "Sprachsynthesemodell des Servers nach Ausfall des persönlichen Anbieters",
      incompatible_upload_title: "Modell zum Klonen von Stimmen erforderlich",
      incompatible_upload_description:
        "Für den Upload unter `voice_sample` brauchst du ein kompatibles Modell für `TTS (Stimme klonen)`. Wähle eines unter `/config` > Modelle > Modelle wechseln oder für deine eigenen Modelle unter `/personal config`. Für das Stimmdesign entferne den Upload und beschreibe die Stimme unter `voice_design`.",
      incompatible_design_title: "Modell für Stimmdesign erforderlich",
      incompatible_design_description:
        "Für die Beschreibung unter `voice_design` brauchst du ein kompatibles Modell für `TTS (Stimmdesign)`. Wähle eines unter `/config` > Modelle > Modelle wechseln oder für deine eigenen Modelle unter `/personal config`. Zum Klonen entferne die Beschreibung und hänge unter `voice_sample` eine Stimmprobe an.",
      description: "Nachricht mit einer Stimme deiner Wahl sprechen lassen",
      persona_description: "Persona, die die Nachricht spricht",
      voice_sample_description: "Stimme nur für diese Nachricht klonen. Die Probe wird nicht gespeichert",
      voice_design_description: "Stimme nur für diese Nachricht beschreiben. Die Beschreibung wird nicht gespeichert",
      channel_only_title: "Serverkanal erforderlich",
      channel_only_description:
        "Sprachnachrichten werden unter dem Namen und Avatar einer Persona gesendet, dafür ist ein Webhook nötig. In Direktnachrichten gibt es keine Webhooks. Führe den Befehl in einem Textkanal oder Thread auf einem Server aus.",
      disabled_title: "Sprachnachrichten deaktiviert",
      disabled_description:
        "Sprachnachrichten sind auf diesem Server deaktiviert. Mitglieder mit der Berechtigung `Server verwalten` können sie unter `/config` > Plugins > Verfügbare Tools aktivieren.",
      cooldown_active:
        "Die Serververwaltung hat eine Abklingzeit festgelegt. Warte **{seconds}** Sekunden, bevor du `/generate voice-message` wieder nutzt. Diese Abklingzeit gilt auch für Nachrichtenauslöser und andere manuelle Befehle.",
      channel_not_whitelisted:
        "Auf diesem Server gilt eine Freigabeliste. Für `/generate voice-message` brauchst du eine freigegebene Rolle in einem freigegebenen Kanal. Du kannst nur dort zugelassene Personas auswählen.",
      persona_access_blocked:
        "Die Freigabeliste und deine persönlichen Spotlight-Einstellungen erlauben dieser Persona nicht, hier zu sprechen. Daher wurde keine Sprachnachricht erstellt.",
      upload_invalid_format_title: "Audioformat nicht unterstützt",
      upload_invalid_format_description: "Hänge einen Audioclip an, z. B. als WAV, MP3, OGG, FLAC, M4A oder AAC.",
      upload_too_large_title: "Stimmprobe zu groß",
      upload_too_large_description: "Der angehängte Clip überschreitet die für Stimmproben erlaubten **{max} MB**.",
      upload_too_long_title: "Stimmprobe zu lang",
      upload_too_long_description:
        "Der angehängte Clip überschreitet die erlaubten **{max} Sekunden**. Eine kurze, klare Aufnahme eignet sich besser zum Klonen als eine lange.",
      upload_failed_title: "Download fehlgeschlagen",
      upload_failed_description: "Ich konnte die angehängte Stimmprobe nicht herunterladen. Fehler: {error}",
      upload_normalize_failed_title: "Audiokonvertierung fehlgeschlagen",
      upload_normalize_failed_description:
        "Der Clip ließ sich nicht in ein unterstütztes Format umwandeln. Versuche es mit einer anderen Datei oder einer Mono-WAV mit 22 kHz.",
      no_voice_source_title: "Keine Stimme verfügbar",
      no_voice_source_description:
        "Für diese Persona ist keine Stimme eingerichtet. Auch eine Stimmprobe oder Beschreibung fehlt. Die Serververwaltung kann unter `/config` > Persona > Stimme eine Stimme zuweisen. Du kannst auch mit `voice_sample` einen Clip anhängen oder mit `voice_design` eine Stimme beschreiben.",
      empty_script_title: "Leerer Sprechtext",
      empty_script_description: "Gib vor dem Absenden ein, was gesprochen werden soll.",
      webhook_error_title: "Webhook-Fehler",
      webhook_error_description:
        "Ich konnte keinen Webhook erstellen, um als diese Persona zu sprechen. Fehler: {error}",
      stale_title: "Stimmeinstellungen geändert",
      stale_description:
        "Die gewählte Stimme oder das Ziel für die Sprachausgabe hat sich geändert, während das Formular offen war. Führe den Befehl erneut aus.",
      synthesis_failed_title: "Sprachausgabe fehlgeschlagen",
      synthesis_failed_description: "Der Endpunkt für die Sprachausgabe hat kein Audio geliefert. Fehler: {error}",
      script_too_long_title: "Sprechtext zu lang",
      script_too_long_description:
        "Bei dieser Stimme teilen sich die Persona-Beschreibung und der Sprechtext einen Prompt. Kürze den Sprechtext und versuch es erneut.",
      delivery_failed_title: "Zustellung fehlgeschlagen",
      delivery_failed_description:
        "Die Zustellung der Sprachnachricht wurde nicht bestätigt. Prüfe vor einem neuen Versuch den Kanal, um die Nachricht nicht doppelt zu senden.",
      success_title: "Sprachnachricht gesendet",
      success_description: "**{persona}** hat diese Nachricht über `{backend}` in {elapsed} s gesprochen.",
      success_target_field: "Ziel der Sprachausgabe",
      success_source_field: "Verwendete Stimme",
      backend_elevenlabs: "ElevenLabs",
      backend_tts_clone: "Lokal geklonte Stimme",
      backend_openrouter_speech: "Sprachausgabe über OpenRouter",
      backend_google_speech: "Stimmdesign mit Gemini",
      backend_vertex_speech: "Stimmdesign mit Vertex",
      backend_tts_voice_design: "Lokales Stimmdesign",
      source_upload_fallback: "Hochgeladener Clip",
      source_sample_fallback: "Zugewiesene Stimmprobe",
      source_elevenlabs: "ElevenLabs-Stimme der Persona",
      authentication_failed: "Der Sprachanbieter hat den Zugriff auf das ausgewählte Sprachmodell verweigert.",
      backend_openai_compatible_tts: "OpenAI-kompatible TTS",
      breeze_transcript_required_description:
        "Breeze benötigt den genauen Wortlaut aus dem Referenzclip. Gib ihn im Formular für die Sprachnachricht ein oder füge die gespeicherte Stimmprobe erneut mit ihrem Transkript hinzu und weise sie der Persona zu.",
      design_blocked_description:
        "Der Sicherheitsfilter des Sprachanbieters hat die Stimmbeschreibung beim Erstellen der Stimme blockiert.",
      design_blocked_title: "Stimmbeschreibung abgelehnt",
      elevenlabs_clone_plan_required:
        "Für diese Stimmprobe ist Instant Voice Cloning nötig. Verwende einen ElevenLabs-Tarif mit dieser Funktion oder wähle ein anderes Voice-Clone-Modell.",
      elevenlabs_sample_upload_description:
        "Um diesen Clip mit ElevenLabs zu verwenden, füge ihn unter `/config` zur Stimmenbibliothek hinzu und weise ihn der Persona zu.",
      elevenlabs_verification_required:
        "ElevenLabs verlangt für diesen Klon eine Verifizierung. Schließe sie dort ab, bevor du die Stimme verwendest.",
      elevenlabs_voice_not_found:
        "Diese Persona verwendet eine Stimme aus einem anderen ElevenLabs-Konto. Erlaube den Server als Ersatz oder nutze einen Schlüssel mit Zugriff auf diese Stimme.",
      elevenlabs_voice_plan_required:
        "Mit dem Tarif dieses ElevenLabs-Kontos kann diese Stimme nicht über die API verwendet werden. Wechsle zu einem passenden Tarif oder wähle eine der Standardstimmen von ElevenLabs.",
      elevenlabs_voice_slots_full:
        "Das ElevenLabs-Konto hat sein Limit für gespeicherte Stimmen erreicht. Gib dort einen Platz frei oder wähle ein anderes Voice-Clone-Modell.",
      output_too_large_description:
        "Die Antwort des Sprachmodells überschreitet das Größenlimit. Kürze den Sprechtext oder versuche es mit einem anderen Sprachmodell.",
      personal_endpoint_source_description:
        "Füge mit `voice_sample` einen eigenen Clip an oder gib mit `voice_design` eine Beschreibung ein, um einen persönlichen Breeze-Endpunkt zu verwenden.",
      routing_source_fallback:
        "Die Stimmbeschreibung der Persona wurde verwendet, weil die Referenzaufnahme fehlgeschlagen ist.",
      source_server_voice: "Bei dieser Persona registrierte Serverstimme",
      speech_blocked_description: "Der Sicherheitsfilter des Sprachanbieters hat diese Sprachanfrage blockiert.",
      speech_limit: "Der Sprachanbieter hat ein Anfragelimit erreicht oder benötigt mehr Guthaben.",
      unusable_audio: "Ich konnte das Audio des Sprachdienstes nicht lesen.",
      modal: {
        title: "Sprachnachricht",
        script_label: "Sprachnachricht",
        script_description: "Genauer Wortlaut. Sprechhinweise steuern den Vortrag und werden nicht vorgelesen",
        script_placeholder_bracket_tags: "[happy] Guten Morgen! [laughs] Hast du gut geschlafen?",
        script_placeholder_emoji: "Guten Morgen! 😊 Hast du gut geschlafen?",
        script_placeholder_plain: "Guten Morgen! Hast du gut geschlafen?",
        voice_source_label: "Stimmquelle",
        voice_source_description: "Wähle die Stimme für diese Nachricht",
        mode_clone: "Klon",
        mode_design: "Design",
        source_sample_fallback: "zugewiesene Stimmprobe",
        source_upload_label: "Hochgeladene Stimme verwenden",
        source_typed_design_label: "Eingegebene Stimmbeschreibung verwenden",
        source_persona_sample_label: "Zugewiesene Stimme der Persona verwenden",
        source_persona_design_label: "Stimmbeschreibung der Persona verwenden",
        source_elevenlabs_label: "ElevenLabs-Stimme der Persona verwenden",
        direction_label: "Sprechanweisung (optional)",
        direction_description: "Nur für Stimmdesign. Beeinflusst die Sprechweise und wird nicht vorgelesen",
        direction_placeholder: "z. B. müde und leise, den Tränen nah, fröhlich und neckisch",
        transcript_label: "Transkript der Stimmprobe (optional)",
        transcript_description: "Wortlaut des hochgeladenen Clips. Hilft beim genaueren Klonen der Stimme",
        transcript_placeholder: "z. B. Guten Morgen! Hast du gut geschlafen?",
        expressiveness_label: "Ausdrucksstärke",
        expressiveness_description: "Wie viel Gefühl Chatterbox in den Vortrag legt",
        stability_label: "Stimmstabilität",
        stability_description: "Wie nah die Stimme an ihrem gewohnten Klang bleibt",
        preset_subtle_label: "Dezent",
        preset_subtle_description: "Gleichmäßiger und ruhiger, am nächsten an der Stimmprobe",
        preset_server_default_label: "Serverstandard",
        preset_server_default_description: "Einstellung dieses Servers unter /config",
        preset_expressive_label: "Ausdrucksstark",
        preset_expressive_description: "Mehr emotionale Bandbreite und stärkere Tonhöhenwechsel",
        preset_very_expressive_label: "Sehr ausdrucksstark",
        preset_very_expressive_description: "Stärkste Emotionen. Die Stimme kann schwanken",
        preset_stable_label: "Stabil",
        preset_stable_description: "Gleichmäßigster Vortrag mit den geringsten Abweichungen zwischen Durchläufen",
        preset_natural_label: "Natürlich",
        preset_natural_description: "Ausgewogener Standard von ElevenLabs",
        preset_creative_label: "Kreativ",
        preset_creative_description: "Am ausdrucksstärksten. Kann vom Stimmklang abweichen",
        breeze_transcript_description:
          "Gib den genauen Wortlaut des hochgeladenen Clips ein, damit Breeze die Stimme klonen kann.",
        clone_direction_description: "Beschreibe, wie die Zeile gesprochen werden soll, etwa geflüstert.",
        mode_server_voice: "Serverstimme",
        script_placeholder_breeze: "Guten Morgen! [laugh] Hast du gut geschlafen?",
        script_placeholder_irodori_v5: "[soft laugh] おはよう。<whisper>まだ寝てる？</whisper>",
        script_placeholder_paired_tags: "[soft laugh] Guten Morgen! <whisper>Hast du gut geschlafen?</whisper>",
        source_server_voice_label: "Serverstimme der Persona verwenden",
        transcript_required_label: "Referenztranskript",
        zonos_direction_description:
          "Gib eine der unten angezeigten Stimmungen für Zonos ein. Leer lassen für eine neutrale Stimme.",
      },
    },
  },
};
