export default {
  help: {
    description: "Anleitungen zu Einrichtung, Funktionen, Anbietern, Gedächtnis, Verhalten, Tools, Medien und Plugins.",
    page_description: "Welche Anleitung möchtest du öffnen?",
    dashboard: {
      categories: {
        setup: "Einrichtung",
        features: "Funktionen",
        moderation: "Moderation",
        plugins: "Plugins",
      },
      pages: {
        custom_endpoints: "Eigene Endpunkte",
      },
      page_reference: "der Seite **{page}** unter `/help`",
      page_select_placeholder: "Seite auswählen",
      subsection_select_placeholder: "Thema auswählen",
      provider_select_placeholder: "Anbieter auswählen",
      optional_provider_select_placeholder: "Optionale Dienste",
      previous_button: "← Zurück",
      next_button: "Weiter →",
      docs_link_label: "Im Browser lesen",
      support_link_label: "Technische Hilfe anfordern",
      sections: {
        getting_started: "Erste Schritte",
        getting_started_description: "API-Schlüssel, Auslöser, Persona und erste Ideen zum Ausprobieren",
        personal_profile: "Persönliches Profil",
        personal_profile_description: "Dein Spitzname, deine Erinnerungen und dein eigener Anbieter",
        custom_endpoints: "Eigene Endpunkte (fortgeschritten)",
        custom_endpoints_description: "Einen eigenen oder vertrauenswürdigen Endpunkt einrichten",
        multiple_personas: "Mehrere Personas",
        multiple_personas_description: "Mehrere Identitäten verwalten und Charakterkarten importieren",
        media_generation: "Medien erstellen",
        media_generation_description: "Bilder, Videos und Sprachnachrichten erstellen",
        tons_of_tweakability: "Einstellungen im Überblick",
        tons_of_tweakability_description: "Hier findest du Einstellungen für mein Verhalten, den Server und dich",
        memory: "Gedächtnis",
        memory_description: "Was ich mir merke und wie lange",
        scheduled_tasks: "Geplante Aufgaben",
        scheduled_tasks_description: "Erinnerungen und Aufgaben, für die ich mich von selbst melde",
        server_moderation: "Servermoderation",
        server_moderation_description: "Wer mich hier wo nutzen darf",
        quotas: "Kontingente",
        quotas_description: "Wie viel ich auf diesem Server generieren darf",
        age_restricted_commands: "Befehle mit Altersbeschränkung",
        age_restricted_commands_description: "Funktionen für Erwachsene und was ich ungefiltert lasse",
        user_byok: "BYOK für Mitglieder (fortgeschritten)",
        user_byok_description: "Jedes Mitglied braucht einen eigenen API-Schlüssel",
        sillytavern_presets: "SillyTavern-Vorlagen",
        sillytavern_presets_description: "Meine Prompts nach einer importierten Vorlage aufbauen",
        mcp_servers: "MCP-Server",
        mcp_servers_description: "Externe Tools anschließen, die ich selbst nutzen kann",
        matrix: "Matrix",
        matrix_description: "Einen Matrix-Raum mit einem Discord-Kanal verbinden",
      },
      subsections: {
        get_api_key: "API-Schlüssel besorgen",
        get_api_key_description: "Wo du einen bekommst und wie du ihn schützt",
        change_trigger_behavior: "Auslöser anpassen",
        change_trigger_behavior_description: "Wann und wo ich antworten darf",
        create_first_persona: "Deine erste Persona erstellen",
        create_first_persona_description: "Mich bearbeiten, eine neue Persona erstellen oder eine importieren",
        explore_features: "Entdecke meine Funktionen!",
        explore_features_description: "Ein kurzer Rundgang durch meine Funktionen",
        nickname_pronouns: "Dein Spitzname und deine Pronomen",
        nickname_pronouns_description: "Wie ich dich auf allen Servern anspreche",
        personal_memories: "Persönliche Erinnerungen",
        personal_memories_description: "Was ich mir über dich merke",
        personal_providers: "Persönliche Anbieter (fortgeschritten)",
        personal_providers_description: "Antworten mit deinem eigenen API-Schlüssel und Modell",
        text_models: "Textmodelle",
        text_models_description: "Einen Chat-Endpunkt und das zugehörige Modell einrichten",
        comfyui: "ComfyUI für Bilder und Videos",
        comfyui_description: "Einen Workflow hochladen und damit Medien erstellen",
        text_to_speech: "Sprachausgabe (TTS)",
        text_to_speech_description: "Jeder Persona eine eigene Stimme geben",
        image_generation: "Bilder erstellen",
        image_generation_description: "Deinen Prompt oder die aktuelle Szene zeichnen lassen",
        video_generation: "Videos erstellen",
        video_generation_description: "Kurze Clips mit optionalem Startbild",
        speech_generation: "Sprachnachrichten erstellen",
        speech_generation_description: "Text in eine Sprachnachricht umwandeln",
        art_search: "Bildersuche",
        art_search_description: "Anime-Bilder von Danbooru posten",
        behavior_tuning: "Verhalten anpassen",
        behavior_tuning_description: "Modell, Schreibstil, Anweisungen und Tools",
        server_wide_settings: "Serverweite Einstellungen",
        server_wide_settings_description: "Regeln, die für alle auf diesem Server gelten",
        personal_settings: "Persönliche Einstellungen",
        personal_settings_description: "Deine Einstellungen auf allen Servern",
        long_term_memory: "Langzeitgedächtnis",
        long_term_memory_description: "Was ich mir dauerhaft merke",
        short_term_memory: "Kurzzeitgedächtnis",
        short_term_memory_description: "Meine laufende Zusammenfassung unseres Gesprächs",
        rewards_punishments: "Belohnungen und Strafen",
        rewards_punishments_description: "Gesten, die ich wahrnehme und mir merke",
        memory_tagging: "Persönliche Erinnerungen mit Tags (fortgeschritten)",
        memory_tagging_description: "Persönliche Erinnerungen nur dann abrufen, wenn sie zum Gespräch passen",
        blacklisting: "Nutzersperrliste",
        blacklisting_description: "Ein bestimmtes Mitglied vollständig ignorieren",
      },
    },
    breadcrumbs: {
      persona: {
        general: "Persona > Identität & Persönlichkeit",
        advanced: "Persona > Erweitert",
        voice: "Persona > Stimme",
        sprites: "Persona > Sprites",
        triggers: "Persona > Auslöser",
      },
      behavior: {
        general: "Verhalten > Allgemeines Verhalten",
        trigger: "Verhalten > Reaktion auf Auslöser",
        "trigger-access": "Verhalten > Auslöserzugriff",
        memory: "Verhalten > Erweiterte Gedächtniseinstellungen",
      },
      channels: {
        destinations: "Kanäle > Protokolle & Begrüßung",
        "auto-trigger": "Kanäle > Automatische Antworten",
        overrides: "Kanäle > Kanaleinstellungen",
      },
      plugins: {
        "available-tools": "Plugins > Verfügbare Tools",
        "mcp-servers": "Plugins > MCP-Server",
        "sillytavern-presets": "Plugins > SillyTavern-Vorlagen",
      },
      models: {
        switch: "Modelle > Modelle wechseln",
        voices: "Modelle > TTS-Parameter & Stimmen",
        image: "Modelle > Vorgaben für die Bilderstellung",
        parameters: "Modelle > Text-Sampler & Parameter",
      },
      personal: {
        profile: {
          general: "Profil > Allgemeine Einstellungen",
        },
        privacy: {
          controls: "Privatsphäre > Privatsphäre einstellen",
        },
        models: {
          switch: "Modelle > Modelle wechseln",
        },
        advanced: {
          spotlight: "Erweitert > Persönliches Spotlight",
        },
      },
      moderation: {
        "member-access": "Mitgliederzugriff",
        "user-blacklist": "Nutzersperrliste",
        quotas: "Kontingente",
      },
    },
    matrix: {
      bot_user_fallback: "das eingerichtete Matrix-Botkonto",
    },
    "api-key": {
      provider_choice_brave: "Brave Search",
      provider_choice_google: "Google Gemini (empfohlen, kostenlos)",
      provider_choice_deepseek: "DeepSeek",
      provider_choice_custom: "Eigener Endpunkt",
      provider_choice_nvidia: "NVIDIA NIM (kostenlos)",
      provider_choice_novelai: "NovelAI",
      provider_choice_openrouter: "OpenRouter (empfohlen)",
      provider_description_google: "Vielseitig und mit großzügigem Gratiskontingent",
      provider_description_openrouter:
        "Kostenpflichtig, zuverlässig und vielseitig. Erstellt auch Bilder, Videos und Sprachnachrichten",
      provider_description_deepseek: "Günstiger kostenpflichtiger Anbieter mit wenigen Inhaltsfiltern",
      provider_description_novelai: "Für unzensierte Rollenspiele, Geschichten und Bilder",
      provider_description_nvidia: "Gehostete Modelle für Text, Embeddings und Bilder",
      provider_description_zai: "GLM-Text- und Bildmodelle, nur für Programmieraufgaben und KI-Agenten",
      provider_description_vertexexpress: "Gemini über Google Cloud mit API-Schlüssel",
      provider_description_vertex: "Gemini für Unternehmen mit Google-Cloud-Anmeldedaten",
      provider_description_custom: "Eigener Server oder Proxy, je nach Endpunkt auch ohne Anmeldung",
      provider_description_brave: "Optionale Suche im Web, in Bildern, Videos und Nachrichten",
      provider_description_elevenlabs: "API für Sprachausgabe und Transkription ohne Textmodell",
      provider_choice_zai: "Z.ai",
      provider_choice_vertex: "Google Vertex AI",
      provider_choice_vertexexpress: "Google Vertex AI Express",
      provider_choice_elevenlabs: "ElevenLabs TTS",
      brave_title: "API-Schlüssel für Brave Search einrichten",
      brave_description:
        "Brave Search ist optional und erweitert nur meine Suche. Die KI dahinter stellt weiterhin dein Hauptanbieter bereit.\n- Ermöglicht die Suche nach Bildern, Videos und Nachrichten\n- Liefert aktuelle Informationen aus dem Internet\n- Hilft mir, Fragen zu aktuellen Ereignissen zu beantworten",
      brave_getting_key_title: "So erhältst du deinen API-Schlüssel",
      brave_getting_key_description:
        "1. Öffne [Brave Search API](https://brave.com/search/api/).\n2. Erstelle ein kostenloses Konto.\n3. Öffne im Dashboard den Bereich [API Keys](https://api-dashboard.search.brave.com/app/keys).\n4. Erstelle einen neuen API-Schlüssel.\n5. Kopiere den Schlüssel und gib ihn über {configBraveapiSet} ein.",
      brave_important_title: "Wichtige Hinweise",
      brave_important_description:
        "- Brave Search ist unabhängig von deinem KI-Hauptanbieter.\n- Auch ohne Brave-Schlüssel kann ich antworten. Für die Websuche nutze ich dann SearXNG, OpenRouter oder einen MCP-Server für die Suche, sofern eingerichtet.\n- Brave schenkt dir monatlich 5 US-Dollar Guthaben. Darüber hinaus können Kosten anfallen. Wenn du nur das Gratisangebot nutzen möchtest, lege in den [Nutzungslimits von Brave](https://api-dashboard.search.brave.com/app/subscriptions/usage-limits) ein Limit von 5 US-Dollar fest.",
      brave_footer: "Für deine KI wählst du unter `/help` auf der Seite für API-Schlüssel einen anderen Anbieter.",
      google_title: "API-Schlüssel für Google Gemini einrichten",
      google_description:
        "Google Gemini bietet leistungsstarke KI-Modelle in kostenlosen und kostenpflichtigen Tarifen an.\n- Kostenloser Einstieg möglich\n- [Datenschutz bei Gemini](https://ai.google.dev/gemini-api/terms)",
      google_getting_key_title: "So erhältst du deinen API-Schlüssel",
      google_getting_key_description:
        "1. Öffne [Google AI Studio](https://aistudio.google.com/apikey).\n2. Klicke oben rechts auf `Create API Key`. Erstelle bei Bedarf ein Projekt.\n3. Kopiere den API-Schlüssel und füge ihn über {configSetup} oder {configApikeySet} ein.",
      google_footer: "Nach der Einrichtung kannst du das Standardmodell mit {configModel} ändern.",
      deepseek_title: "API-Schlüssel für DeepSeek einrichten",
      deepseek_description:
        "DeepSeek rechnet Text nach Verbrauch ab.\n- [API-Dokumentation](https://api-docs.deepseek.com/)",
      deepseek_getting_key_title: "So erhältst du deinen API-Schlüssel",
      deepseek_getting_key_description:
        "1. Öffne [DeepSeek API Keys](https://platform.deepseek.com/api_keys).\n2. Melde dich auf der DeepSeek-Plattform an oder erstelle ein Konto.\n3. Erstelle einen neuen API-Schlüssel.\n4. Lade bei Bedarf vor der ersten Nutzung Guthaben auf dein DeepSeek-Konto.\n5. Kopiere den API-Schlüssel und füge ihn über {configSetup} oder {configApikeySet} ein.",
      deepseek_footer: "Nach der Einrichtung kannst du das Standardmodell mit {configModel} ändern.",
      custom_title: "Eigenen Endpunkt einrichten",
      custom_description:
        "Eigene Anbieter richtest du jetzt an anderer Stelle ein.\n\nFür einen Endpunkt auf dem ganzen Server wählst du in {configSetup} die Option **Eigener Endpunkt**. Führe anschließend {configCustomModelsAdd} aus und wähle das Modell mit {configModel} aus.\n\nFür persönliche Endpunkte verwendest du {personalCustomModelsAdd}.\n\nUnter {helpCustomModels} findest du alle Befehle, die unterstützten Endpunkttypen und Hinweise zu ihren Funktionen.",
      nvidia_title: "API-Schlüssel für NVIDIA NIM einrichten",
      nvidia_description: "NVIDIA NIM stellt über NVIDIA Build gehostete APIs für Text, Embeddings und Bilder bereit.",
      nvidia_getting_key_title: "So erhältst du deinen API-Schlüssel",
      nvidia_getting_key_description:
        "1. Öffne [NVIDIA Build](https://build.nvidia.com/).\n2. Melde dich an oder erstelle ein NVIDIA-Entwicklerkonto.\n3. Unter [API Keys](https://build.nvidia.com/settings/api-keys) kannst du API-Schlüssel erstellen und verwalten.\n4. Kopiere den API-Schlüssel und füge ihn über {configSetup} oder {configApikeySet} ein.",
      nvidia_important_title: "Wichtige Hinweise",
      nvidia_important_description:
        "- Für Text und Embeddings nutze ich NVIDIAs API unter `integrate.api.nvidia.com`.\n- Für die native Bilderstellung nutze ich NVIDIAs FLUX-Endpunkt unter `ai.api.nvidia.com`.",
      nvidia_footer:
        "Nach der Einrichtung wechselst du das Textmodell mit {configModel}, das Embedding-Modell mit {configModelEmbedding} und das Bildmodell mit {configModelImage}.",
      zai_title: "API-Schlüssel für Z.ai einrichten",
      zai_description:
        "Z.ai bietet Zugriff auf die GLM-Modelle über eine allgemeine API und einen eigenen Endpunkt für Programmieraufgaben.\n\n🟡 **Geänderte Nutzungsbedingungen:** Z.ai erlaubt nur noch die Nutzung für Programmieraufgaben und KI-Agenten. Wenn du den allgemeinen Endpunkt für andere Chats nutzt, tust du das auf eigenes Risiko und verstößt möglicherweise gegen die Nutzungsbedingungen.",
      zai_getting_key_title: "So erhältst du deinen API-Schlüssel",
      zai_getting_key_description:
        "1. Öffne die [Z.ai-Plattform](https://z.ai).\n2. Melde dich an oder erstelle ein Konto.\n3. Öffne im Dashboard den Bereich API Keys.\n4. Erstelle einen neuen API-Schlüssel.\n5. Kopiere den API-Schlüssel und füge ihn über {configSetup} oder {configApikeySet} ein.",
      zai_important_title: "Wichtige Hinweise",
      zai_important_description:
        "- Der allgemeine Endpunkt unterstützt Chat, Reasoning und die native Bilderstellung.\n  - Für Programmieraufgaben gibt es einen eigenen Coding-Endpunkt.\n  - 🟡 Z.ai erlaubt nur die Nutzung für Programmieraufgaben und KI-Agenten. Allgemeine Chats und Rollenspiele erfolgen auf eigenes Risiko.",
      zai_footer: "Nach der Einrichtung kannst du das Standardmodell mit {configModel} ändern.",
      novelai_title: "API-Schlüssel für NovelAI einrichten",
      novelai_description:
        "NovelAI ist ein Abo-Dienst für kreatives Schreiben und Rollenspiele.\n- Unbegrenzt viele unzensierte Nachrichten\n- Unzensierte Textgenerierung und separat einrichtbare Bilderstellung mit NovelAI\n- Die Textmodelle von NovelAI können keine Bilder lesen.\n- [Nutzungsbedingungen von NovelAI](https://novelai.net/terms)",
      novelai_getting_key_title: "So erhältst du deinen API-Schlüssel",
      novelai_getting_key_description:
        "1. Öffne [NovelAI](https://novelai.net/stories).\n2. Öffne oben links über ⚙️ die Einstellungen.\n3. Gehe zu `Account`.\n4. Wähle `Get Persistent API Token`. Dafür brauchst du ein Abo.\n5. Kopiere den API-Schlüssel und füge ihn über {configSetup} oder {configApikeySet} ein.",
      novelai_footer: "Nach der Einrichtung kannst du das Standardmodell mit {configModel} ändern.",
      openrouter_title: "API-Schlüssel für OpenRouter einrichten",
      openrouter_description:
        "Über OpenRouter nutzt du KI-Modelle verschiedener Anbieter und zahlst nach Verbrauch.\n - Zugriff auf aktuelle Spitzenmodelle, einige davon kostenlos\n - [Nutzungsbedingungen von OpenRouter](https://openrouter.ai/terms)",
      openrouter_getting_key_title: "So erhältst du deinen API-Schlüssel",
      openrouter_getting_key_description:
        "1. Öffne [OpenRouter](https://openrouter.ai/settings/keys).\n2. Klicke auf `Create API Key`.\n3. Kopiere den API-Schlüssel und füge ihn über {configSetup} oder {configApikeySet} ein.",
      openrouter_important_title: "Wichtige Hinweise",
      openrouter_important_description:
        "- **Kostenlose Modelle begrenzen die Anfragerate stark.** Kostenpflichtige Modelle sind meist zuverlässiger.\n- **Prüfe immer die Preise**, bevor du ein Modell auswählst.\n- Die Einstellungen deines OpenRouter-Kontos gelten auch hier.\n- Fehlt dir ein Modell? Schlage es auf {supportServer} vor.",
      openrouter_footer: "Nach der Einrichtung kannst du das Standardmodell mit {configModel} ändern.",
      vertex_title: "Google Vertex AI einrichten",
      vertex_description:
        "Google Vertex AI bietet Unternehmen über Google Cloud Zugriff auf Gemini-Modelle.\n- Die Anmeldung erfolgt über Application Default Credentials (ADC). Du musst keinen API-Schlüssel verwalten.\n- Möglich sind lokale gcloud-ADC oder in der Cloud eine Workload-Identität bzw. ein Dienstkonto.\n- [Dokumentation zu Vertex AI](https://cloud.google.com/vertex-ai/docs)",
      vertex_getting_key_title: "Einrichtung",
      vertex_getting_key_description:
        '**1. Installiere die [Google Cloud CLI](https://cloud.google.com/cli).**\n\n**2. Erstelle ein Google-Cloud-Projekt.**\nFühre `gcloud projects create PROJECT_ID --name="Vertex AI Project"` aus.\nNutze als `PROJECT_ID` eine weltweit eindeutige ID wie `my-vertex-project-12345`.\n\n**3. Aktiviere das Projekt.**\n`gcloud config set project PROJECT_ID`\n\n**4. Verknüpfe ein Rechnungskonto.**\nMit `gcloud billing accounts list` findest du die ID deines Rechnungskontos.\nFühre dann `gcloud billing projects link PROJECT_ID --billing-account=ACCOUNT_ID` aus.\n\n**5. Aktiviere die Vertex AI API.**\n`gcloud services enable aiplatform.googleapis.com`\n\n**6. Richte Application Default Credentials ein.**\nFühre `gcloud auth application-default login` aus und melde dich im Browser an.\n\n**7. Gib deine Einstellungen ein.**\nTrage `{project_id}::{location}` über {configSetup} oder {configApikeySet} ein.\n- Für die beste Verfügbarkeit und Vorschaumodelle empfiehlt sich `global`.\n- Beispiel: `my-vertex-project-12345::global`',
      vertex_important_title: "Wichtige Hinweise",
      vertex_important_description:
        "- Ich speichere nur die **Konfiguration** (Projekt und Standort), keine geheimen Zugangsdaten.\n- Alle Vertex-Anfragen laufen über die ADC-Identität des Hosts.\n- Ein API-Schlüssel aus AI Studio allein reicht nicht aus. Aktiviere im Projekt die Abrechnung und die Vertex AI API und gewähre der Host-Identität Zugriff auf Vertex.\n- Unterstützt Chat, Tool-Aufrufe, Streaming, strukturierte Ausgaben, Kontextverdichtung, Embeddings und das Erstellen von Vorlagen.",
      vertex_footer: "Nach der Einrichtung kannst du das Standardmodell mit {configModel} ändern.",
      vertexexpress_title: "Google Vertex AI Express einrichten",
      vertexexpress_description:
        "Mit Google Vertex AI Express greifst du per API-Schlüssel auf Gemini in Vertex AI zu.\n- Du nutzt deinen eigenen Google-Cloud-API-Schlüssel anstelle der Application Default Credentials des Hosts.\n- Gut geeignet für TomoriBot-Installationen mit BYOK, bei denen alle ihren eigenen Schlüssel hinterlegen.\n- Vorschau mit einer kleineren Auswahl an Gemini-Modellen\n- [Überblick über den Expressmodus von Vertex AI](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/start/express-mode/overview)",
      vertexexpress_getting_key_title: "So richtest du den Dienst ein",
      vertexexpress_getting_key_description:
        "1. Öffne den [Expressmodus von Vertex AI](https://console.cloud.google.com/expressmode).\n2. Leitet Google dich zur normalen Google Cloud weiter, verwende den separaten Anbieter `vertex`. Der Expressmodus funktioniert nur mit Google-Konten, über die noch kein kostenpflichtiges GCP-Konto erstellt wurde.\n3. Öffne in der Express-Konsole **APIs & Services > Credentials** und kopiere den Express-API-Schlüssel.\n4. Füge den Schlüssel unverändert über {configSetup} oder {configApikeySet} ein.\n5. Wähle mit {configModel} ein Modell für Vertex AI Express aus.",
      vertexexpress_important_title: "Wichtige Hinweise",
      vertexexpress_important_description:
        "- Speichere den reinen API-Schlüssel ohne `{project_id}::{location}`.\n- Du brauchst hier keinen Standort. `global` gilt nur für den separaten Anbieter `vertex`.\n- Verwende für reguläre Vertex-Projekte in Google Cloud `vertex` anstelle von `vertexexpress`.\n- Zur Auswahl stehen nur Gemini-Modelle aus dem Katalog von Vertex AI Express.\n- Bilder kannst du erstellen, Videos und Embeddings sind nicht verfügbar.\n- Google bietet den Expressmodus derzeit als Vorschau an.",
      vertexexpress_footer: "Nach der Einrichtung kannst du das Standardmodell mit {configModel} ändern.",
    },
    elevenlabs: {
      description: "So richtest du die Sprachausgabe von ElevenLabs ein",
      title: "Sprachausgabe von ElevenLabs einrichten",
      getting_key_title: "So erhältst du deinen API-Schlüssel",
      getting_key_description:
        "1. Öffne [ElevenLabs](https://elevenlabs.io/app/settings/api-keys).\n2. Registriere dich oder melde dich an.\n3. Erstelle einen neuen API-Schlüssel.\n4. Kopiere den API-Schlüssel und füge ihn über {configSpeechElevenlabs} ein.",
      choosing_voice_title: "Stimme auswählen",
      choosing_voice_description:
        "Nach der Einrichtung deines API-Schlüssels findest du unter {configSpeechVoiceAssign} die verfügbaren Stimmen.\n- In der [Stimmbibliothek](https://elevenlabs.io/app/voice-library) kannst du weitere Stimmen hinzufügen und eigene Stimmen klonen.",
      free_voices_title: "Vorgefertigte Stimmen im Gratistarif",
      free_voices_description:
        "Im Gratistarif funktionieren nur vorgefertigte Stimmen. Die vollständige Liste findest du unter [ElevenLabs Premade Voices](https://elevenlabs-sdk.mintlify.app/voices/premade-voices). Weise anschließend jeder Persona über {configSpeechElevenlabs} oder {configSpeechVoiceAssign} eine Stimme zu.",
      important_notes_title: "Wichtige Hinweise",
      important_notes_description:
        "- Beim Erstellen und Vorlesen von Sprachnachrichten zählt jedes Zeichen.\n- Im Gratistarif gelten monatliche Limits. Deinen Verbrauch siehst du im ElevenLabs-Dashboard.\n- Ob ich den Text sichtbar mitposte, legst du separat unter {configSpeechTranscripts} fest.",
      footer: "Führe {configSpeechElevenlabs} erneut aus, um den ElevenLabs-Schlüssel zu ändern.",
    },
    getting_started: {
      title: "Erste Schritte",
      description: "So richtest du mich ein und lernst meine Funktionen kennen.",
      get_api_key: {
        title: "API-Schlüssel besorgen",
        description:
          "Mit einem API-Schlüssel kann ich das Modell eines KI-Anbieters nutzen. Alles, was ich erstelle, wird über diesen Schlüssel abgerechnet. Schütze ihn deshalb wie ein Passwort. Zum Abschluss der Einrichtung brauche ich einen Schlüssel.\n> **1.** Wähle unten einen Anbieter aus, um die Anleitung zu öffnen.\n> **2.** Kopiere den Schlüssel, den du dort erhältst. **Gib ihn niemals weiter.** Füge ihn nur in das Eingabefeld von {setup} ein, niemals in einen Kanal.\n> **3.** Starte {setup} und füge den Schlüssel ein, wenn ich dich darum bitte.",
        picker_footer:
          "-# Dein Endpunkt fehlt in der Liste? Überspringe den Schlüssel und lies unter Einrichtung **Eigene Endpunkte (fortgeschritten)**.",
      },
      change_trigger_behavior: {
        title: "Auslöser anpassen",
        description:
          "Auf Servern antworte ich normalerweise, wenn du meinen Namen nennst, mich mit @ erwähnst oder auf die Webhook-Nachricht einer Persona antwortest. Bei Antworten an mein Botkonto lass die Erwähnung auf `@ AN`. Du kannst für jeden Kanal festlegen, wann ich antworte.\n\n**Wo darf ich sprechen?**\nUnter {configTriggerAccess} kannst du mich auf freigegebene Kanäle beschränken.\n> In allen anderen Kanälen bleibe ich dann still.\n\n**Wann melde ich mich von selbst?**\nUnter {configAutoTrigger} kannst du einstellen, dass ich mich nach einer bestimmten Anzahl von Nachrichten oder nach dem Zufallsprinzip melde.\n\n**Wie reagiere ich nur auf direkte Ansprache?**\nAktiviere unter {configBehaviorTrigger} die gezielte Ansprache. Dann reicht mein Name allein nicht mehr aus. Erwähne mich stattdessen mit @.",
      },
      create_first_persona: {
        title: "Deine erste Persona erstellen",
        description:
          "Mit einer *Persona* kannst du mir einen anderen Namen, Avatar und Charakter geben. Meine Funktionen bleiben gleich! Du kannst die vorhandene Persona bearbeiten oder weitere erstellen.\n\n**Vorhandene Persona ändern**\nUnter {configPersonaGeneral} bestimmst du meinen Namen, meine Persönlichkeit und wie ich andere anspreche. Meinen Avatar legst du unter {configPersonaAppearance} fest.\n\n**Aus einem Satz eine Persona erstellen**\n{personaGenerate} erstellt aus einer kurzen Beschreibung eine komplette Persona. Mit {personaCreate} startest du mit einer leeren Vorlage.\n\n**Persona importieren**\nMit {personaImport} kannst du Charakterkarten von Seiten wie botbooru oder chub importieren.",
        footer: "Du kannst mehrere Personas gleichzeitig nutzen. Mehr dazu unter Funktionen > **Mehrere Personas**.",
      },
      explore_features: {
        title: "Entdecke meine Funktionen!",
        description:
          "Die Einrichtung ist abgeschlossen. Jetzt können wir uns unterhalten! Probiere doch gleich ein paar Funktionen aus.\n- **Server-Emojis und Sticker** kann ich nutzen, sobald du {expressionsInitialize} ausgeführt hast.\n- **Neue Mitglieder begrüßen** kann ich, wenn du das unter {configWelcome} einrichtest.\n- **Erinnerungen** richte ich auf Zuruf ein. Sag mir, was ich mir merken oder woran ich dich erinnern soll.\n- **Websuche** und weitere Tools aktivierst du unter {configTools}.\n- **Bilder, Videos und Sprachnachrichten** erstellst du mit {generateImage}, {generateVideo} und {generateVoice}.\n\nDie meisten Einstellungen findest du unter {config}.",
        footer:
          "**Brave Search** ergänzt meine Suche um weitere Webtreffer. Dafür brauchst du einen eigenen Schlüssel. Die Anleitung findest du unter Einrichtung > Erste Schritte > **API-Schlüssel besorgen** bei den optionalen Diensten. Die Online-Dokumentation erklärt alle Einstellungen ausführlich.",
      },
    },
    personal_profile: {
      title: "Persönliches Profil",
      description: "Diese Einstellungen gelten für dich auf allen Servern, auf denen ich bin.",
      nickname_pronouns: {
        title: "Dein Spitzname und deine Pronomen",
        description:
          "Sag mir, wie ich dich auf allen Servern ansprechen soll.\n\nUnter {personalProfile} kannst du Folgendes festlegen.\n> Spitzname: So nenne ich dich anstelle deines Discord-Namens.\n> Präfix und Suffix: Titel oder Anredezusätze wie `-san`.\n> Pronomen: `sie/ihr`, `they/them`, `alle` oder dein Name.\n\nLässt du ein Feld leer, orientiere ich mich an deinem aktuellen Discord-Namen und der üblichen Anrede der Persona.",
        footer:
          "Du möchtest, dass dich eine bestimmte Persona anders anspricht? Das geht unter Profil > Einstellungen je Persona.",
      },
      personal_memories: {
        title: "Persönliche Erinnerungen",
        description:
          "Was ich mir auf allen Servern über dich merke.\n\n**Erzähl es mir einfach**\nWenn ich mir etwas aus dem Chat merke, siehst du eine Bestätigung.\n\n**Erinnerungen selbst verwalten**\nUnter {personalMemories} siehst du alles, was ich mir über dich gemerkt habe. Du kannst jeden Eintrag bearbeiten oder löschen.\n\n**Wie viel darf ich davon nutzen?**\nUnter {personalPrivacy} legst du deine Privatsphäre fest. Du kannst die Personalisierung vollständig zulassen, einschränken oder ganz abschalten.",
        footer:
          "Deine persönlichen Erinnerungen sind getrennt von den Servererinnerungen, die hier alle einsehen und bearbeiten können.",
      },
      personal_providers: {
        title: "Persönliche Anbieter (fortgeschritten)",
        description:
          "Überall, wo du mit mir sprichst, kann ich für deine Antworten deinen API-Schlüssel und dein Modell anstelle der Servervorgaben verwenden.\n\n**Anbieter speichern**\nMit {personalProviders} speicherst du deinen Schlüssel und aktivierst sofort dein persönliches Textmodell.\n\n**Modell wechseln**\nUnter {personalModels} wechselst du das Modell. Sampler und Ersatzmodelle findest du in derselben Kategorie.\n> Deine Einstellungen gelten nur für Antworten, die du selbst auslöst.\n> Für alle anderen auf dem Server bleibt alles wie bisher.\n\nAuf manchen Servern ist das Pflicht. Ist BYOK für Mitglieder aktiv, kann ich dir erst antworten, wenn du hier einen Anbieter gespeichert hast.",
      },
    },
    custom_endpoints: {
      title: "Eigene Endpunkte (fortgeschritten)",
      description:
        "Verbinde mich mit einem Endpunkt, den du selbst betreibst oder dem du vertraust, etwa Ollama, LM Studio, LiteLLM, KoboldCPP, ComfyUI oder einem eigenen Sprachserver.\n> Mit {providers} richtest du einen Endpunkt für den ganzen Server ein.\n> Mit {personalProviders} richtest du ihn nur für dich ein.",
      text_models: {
        title: "Textmodelle",
        description:
          "Wähle **+ Eigenen Endpunkt hinzufügen** und gib einen Namen, die Basis-URL und die API-Kompatibilität an. Ergänze bei Bedarf ein Authentifizierungstoken.\n\nWähle den gespeicherten Namen und dann **+ Neues Modell hinzufügen (Text)**. Gib die Modellkennung genau so ein, wie der Endpunkt sie erwartet. Das Modell ist danach sofort aktiv.\n> Gib Bilderkennung, Tool-Nutzung und strukturierte Ausgaben nur an, wenn das Modell sie unterstützt.\n> Nach diesen Angaben entscheide ich, was ich sende.\n\nSpäter kannst du unter {configSwitchModels} zu diesem Modell wechseln.",
        footer: "Alle API-Formate und Hinweise zur Kompatibilität findest du in der Online-Dokumentation.",
      },
      comfyui: {
        title: "ComfyUI für Bilder und Videos",
        description:
          "Erstelle und teste deinen Workflow zuerst in ComfyUI. Exportiere ihn dann mit **Save (API Format)**.\n\nSetze den Platzhalter für den Prompt ins Promptfeld. Weitere Platzhalter setzt du dort ein, wo ich Größe, Dauer oder Modellkennung eintragen soll.\n\nRegistriere den Endpunkt (z. B. `http://127.0.0.1:8188`) mit der API-Kompatibilität `ComfyUI`. Füge dann ein Bild- oder Videomodell hinzu und lade die exportierte JSON-Datei hoch.\n> Am Ende des Workflows muss ein Knoten die Datei speichern. Bei einer reinen Vorschau kann ich nichts herunterladen.",
        footer:
          "Fertige Workflows findest du im GitHub-Repository, die vollständige Liste der Platzhalter in der Online-Dokumentation.",
      },
      text_to_speech: {
        title: "Sprachausgabe (TTS)",
        description:
          "Richte einen Endpunkt für die Sprachausgabe genauso ein und gib dann jeder Persona eine Stimme.\n\nDu kannst externe Dienste oder eigene Server verwenden, etwa Chatterbox-Turbo, Qwen3-TTS, IrodoriTTS und ElevenLabs. Registriere den Endpunkt und füge ein Modell für die Sprachausgabe hinzu.\n> Weise unter {configPersonaVoice} eine Stimme zu.\n> Passe unter {configVoices} das Sprechtempo und die Standardwerte an.",
        footer:
          "Für die Transkription deiner Sprachnachrichten nutze ich dieselbe Endpunktliste. Die Einrichtung läuft genauso ab. Für Stimmen von ElevenLabs gibt es unter Einrichtung > Erste Schritte > **API-Schlüssel besorgen** bei den optionalen Diensten eine eigene Anleitung.",
      },
    },
    multiple_personas: {
      title: "Mehrere Personas",
      description: "Jede Persona auf deinem Server hat einen eigenen Namen, eigene Erinnerungen und eigene Pläne!",
      mains_alters_title: "Hauptpersona und Nebenpersonas",
      mains_alters_body:
        "Die Hauptpersona vertritt mich auf dem Server. Als Nebenpersona kann ich unter einer weiteren Identität sprechen. Ihr eigener Name und Avatar erscheinen direkt an der Nachricht.",
      bringing_in_title: "Persona importieren",
      bringing_in_body:
        "Mit {personaImport} kannst du eine Charakterkarte als Datei hochladen.\n> `.png`-Karte aus TomoriBot oder SillyTavern\n> `.json`-Karte aus TomoriBot oder SillyTavern\n> `.charx`-Archiv im Format Character Card V3\n\nIch lese nur den Text der Karte. Enthaltene Sprites, Audio- und Videodateien überspringe ich derzeit. Richte das Aussehen und die Sprites selbst unter {configPersonaAppearance} und {configPersonaSprites} ein.",
      where_to_find_title: "Wo finde ich Charakterkarten?",
      where_to_find_body:
        "Erstelle deine eigene Karte mit {personaGenerate} oder {personaCreate} oder suche dir eine fertige aus.\n\nAuf externen Seiten wie botbooru und chub findest du Tausende von Karten. Karten für andere Bots lassen sich manchmal nur teilweise übernehmen.",
      talking_title: "Personas miteinander reden lassen",
      talking_body:
        "Lege unter {configPersonaTriggers} für jede Persona eigene Auslöser und Kanäle fest. Dann können mehrere Personas im selben Gespräch antworten.",
      footer: "Mit {personaExport} kannst du deine eigene Persona teilen.",
    },
    media_generation: {
      title: "Medien erstellen",
      description:
        "Ich kann auf Befehl oder auf eine Bitte im Gespräch Bilder, Videos und Sprachnachrichten erstellen.\n> Jede Erstellung zählt zum Serverkontingent. Mehr dazu unter Moderation > **Kontingente**.",
      image_generation: {
        title: "Bilder erstellen",
        description:
          "{generateImage} öffnet ein Eingabefeld für deinen Prompt. Schreibe selbst einen Prompt oder wähle **Zeichnen, was gerade passiert**, damit ich die aktuelle Szene illustriere.\n> Füge bis zu drei Referenzbilder hinzu, um das Ergebnis zu beeinflussen.\n> Im selben Fenster wählst du das Seitenverhältnis.\n\nUnter {providers} siehst du, welche deiner Anbieter und Endpunkte Bilder erstellen können. Falls ein Modell keine Referenzbilder unterstützt, erhältst du einen Hinweis und ich zeichne nach deiner Textbeschreibung.",
        footer: "Die Standardwerte findest du unter {configImageDefaults}.",
      },
      video_generation: {
        title: "Videos erstellen",
        description:
          "Bei {generateVideo} gibst du einen Prompt ein. Als Startbild kannst du ein Bild aus dem Kanal auswählen.\n\nUnter {providers} siehst du, welche deiner Anbieter und Endpunkte Videos erstellen können. Das geht auch mit Video-Workflows für ComfyUI.\n> Videos kosten bei allen Anbietern viel Zeit und Geld. Plane etwas Wartezeit ein.",
      },
      speech_generation: {
        title: "Sprachnachrichten erstellen",
        description:
          "{generateVoice} wandelt Text in eine Sprachnachricht mit der Stimme der aktuellen Persona um.\n\nRichte zuerst einen externen oder selbst gehosteten Endpunkt für die Sprachausgabe ein. Mehr dazu unter Einrichtung > **Eigene Endpunkte (fortgeschritten)**.\n> Jede Persona kann anders klingen. Die Stimme legst du unter {configPersonaVoice} fest.",
      },
      art_search: {
        title: "Bildersuche",
        description:
          "{booruSearch} postet zu einem oder zwei Tags vier zufällig ausgewählte, gut bewertete Bilder von Danbooru. Beim Tippen siehst du Vorschläge. Auch bei Spitznamen oder Tippfehlern finde ich den passenden Tag.\n> Anzügliche und explizite Treffer erscheinen nur in Kanälen mit Altersbeschränkung.\n\nDu kannst mich auch im Chat um Bilder bitten. Dafür gibt es unter {configTools} den Schalter **Danbooru-Suche**. Wer den Befehl nutzen darf, legst du unter Servereinstellungen > Integrationen fest.",
      },
    },
    tons_of_tweakability: {
      title: "Einstellungen im Überblick",
      description: "Passe mich an deine Wünsche und die der anderen Servermitglieder an.",
      behavior_tuning: {
        title: "Verhalten anpassen",
        description:
          "So legst du fest, wie ich schreibe, wie ich denke und was ich tun darf.\n> **Modell**: Unter {configSwitchModels} wählst du das Modell für meine Antworten und seine Parameter.\n> **Humanizer**: Unter {configBehaviorGeneral} bestimmst du, wie natürlich ich schreibe, von förmlich bis ganz locker.\n> **Systemanweisungen**: Ebenfalls unter {configBehaviorGeneral} legst du fest, was ich bei jeder Antwort beachten soll.\n> **Tools**: Unter {configTools} erlaubst du mir Funktionen wie die Websuche und die Bilderstellung.",
        footer:
          "Unter {configParameters} steuerst du mit der Temperatur und anderen Sampler-Einstellungen unter anderem, wie zufällig meine Antworten ausfallen.",
      },
      server_wide_settings: {
        title: "Serverweite Einstellungen",
        description:
          "Diese Regeln gelten für alle auf dem Server. Ändern darf sie nur, wer den Server verwaltet.\n> **Wo ich antworte**: Unter {configTriggerAccess} findest du freigegebene Kanäle, Kanalbeschränkungen je Persona und Abklingzeiten.\n> **Wann ich mich von selbst melde**: Das bestimmst du unter {configAutoTrigger}.\n> **Wer mich ansprechen darf**: Rollen gibst du ebenfalls unter {configTriggerAccess} frei.\n> **Wohin ich Hinweise sende**: Unter {configWelcome} wählst du die Kanäle für Protokolle und Begrüßungen.",
        footer:
          "Kanäle bearbeitest du unter {configChannelOverrides}. Mit `/overrides` findest und entfernst du Ausnahmen für Kanäle oder Personas.",
      },
      personal_settings: {
        title: "Persönliche Einstellungen",
        description:
          "Deine Einstellungen gelten auf allen Servern und haben bei Antworten an dich Vorrang vor den Servervorgaben.\n> Spitzname, Pronomen und Privatsphäre legst du unter {personalProfile} fest.\n> Anbieter und Modell wählst du unter {personalProviders}.\n> Antwortmodi und persönliches Spotlight findest du unter {personalConfig}.\n\nMit `/personal` kannst du persönliche Einstellungen exportieren, importieren oder zurücksetzen. Mit `/personal export config` speicherst du zum Beispiel eine Kopie.",
        footer:
          "Mit dem persönlichen Spotlight unter {personalSpotlight} kannst du eine Persona auswählen, die sich auf dich konzentriert.",
      },
    },
    memory_catalog: {
      title: "Gedächtnis",
      description:
        "Ich merke mir manche Dinge dauerhaft. Für das laufende Gespräch halte ich außerdem fest, was gerade passiert.",
      long_term_memory: {
        title: "Langzeitgedächtnis",
        description:
          "Was ich mir für diesen Server oder für dich dauerhaft merke.\n\n**Bring mir etwas bei**\nErzähl es mir im Chat oder trage es selbst ein. Für den Server geht das unter {memories}, für dich unter {personalMemories}.\n\n**Lass mich etwas vergessen**\nMit denselben beiden Befehlen kannst du alle Einträge einsehen und einzelne löschen.\n\n**Gib mir Dokumente**\nUnter {memories} kannst du auch Dateien hochladen. Mit Retrieval-Augmented Generation (RAG) lese ich bei Bedarf nur die Stellen nach, die zum Gespräch passen.\n> Servererinnerungen gelten für alle hier. Auf deine persönlichen Erinnerungen greife ich nur zu, wenn du am Gespräch beteiligt bist.",
      },
      short_term_memory: {
        title: "Kurzzeitgedächtnis",
        description:
          "Für jeden Kanal führe ich eine eigene Notiz zum aktuellen Gespräch.\n\nIch fasse das Geschehen laufend zusammen. So behalte ich auch bei langen Gesprächen den Überblick, ohne jede Nachricht erneut zu senden.\n> **Aktualisierung**: Wie oft ich die Notiz überarbeite.\n> **Darstellung**: Ob die Zusammenfassung die letzten Nachrichten ersetzt oder ergänzt.\n> **Kategorien**: Bis zu fünf benannte Felder wie `Ziele` oder `Inventar` anstelle einer freien Notiz.\n\nWer den Server verwaltet, kann das unter {configAdvancedMemory} einstellen. Mit {memories} lässt sich die aktuelle Notiz löschen.",
        footer: "Bitte mich, mir etwas dauerhaft zu merken, dann landet es im Langzeitgedächtnis.",
      },
      rewards_punishments: {
        title: "Belohnungen und Strafen",
        description:
          "Diese kleinen Gesten merke ich mir. Je nachdem, wie du mich behandelst, reagiere ich auch darauf.\n> Mit {reward} kannst du mir über den Kopf streicheln, mich umarmen, küssen, kitzeln oder füttern.\n> Mit {punish} kannst du mir einen Klaps geben, mich beißen, kneifen, mir den Hintern versohlen oder mich quetschen.",
        footer: "Sind mehrere Personas aktiv, wähle aus, welche du meinst.",
      },
      memory_tagging: {
        title: "Persönliche Erinnerungen mit Tags (fortgeschritten)",
        description:
          "Du kannst persönliche Erinnerungen mit Stichwörtern oder `#channel`-Tags versehen. Ob diese Tags den Abruf einschränken, legst du in den Einstellungen fest.\n> **Stichwörter**: Eine Erinnerung mit Stichwort rufe ich nur ab, wenn das Wort im Gespräch fällt. Eine Erinnerung ohne Tags ist immer aktiv.\n> **Kanäle**: Mit einem `#channel`-Tag beschränkst du eine persönliche Erinnerung auf einen Kanal. Für Servererinnerungen und Dokumente wählst du die Kanäle unter `/memories` aus.\n\nAktiviere die Tags unter {configAdvancedMemory}. Mit {toolPromptSnapshot} siehst du genau, welche Erinnerungen gerade aktiv sind.\n> Für das Wissen über deine Welt gelten eigene Regeln. Lorebucheinträge unter `/memories` haben eigene Stichwörter und die Einstellung „Immer aktiv“.",
        footer: "Auch hochgeladene Dokumente und Wissen aus Chatverläufen kannst du auf bestimmte Kanäle beschränken.",
      },
    },
    scheduled_tasks: {
      title: "Geplante Aufgaben",
      description: "Ich kann mich zu festen Zeiten melden, einmalig oder regelmäßig.",
      making_title: "Aufgabe erstellen",
      making_body:
        "Sag einfach „Erinnere mich um 14:30 Uhr ans Dehnen“ oder „Poste jeden Morgen die Frage fürs Stand-up“. Ich richte die Aufgabe ein und bestätige dir die Einzelheiten.",
      changing_title: "Aufgabe ändern oder löschen",
      changing_body:
        "Mit {scheduledTaskEdit} bearbeitest du Inhalt, nächsten Termin und Wiederholungsintervall einer Aufgabe. Dort bestimmst du auch, ob ich dich dabei erwähne. Mit {scheduledTaskRemove} löschst du die Aufgabe.",
      who_title: "Wer darf was bearbeiten?",
      who_body:
        "Eigene Aufgaben kannst du immer bearbeiten. Wer den Server verwaltet, darf alle Aufgaben bearbeiten, weil die Nachrichten in einem gemeinsamen Kanal erscheinen.\n> Für alle Termine gilt die bei der Einrichtung gewählte Zeitzone. Prüfe sie lieber, bevor du dich auf einen Wecker für 6 Uhr morgens verlässt.",
    },
    server_moderation: {
      title: "Servermoderation",
      description:
        "Mit der Berechtigung „Server verwalten“ kannst du unter {configTriggerAccess} einschränken, welche Kanäle, Rollen und Personas mich auslösen dürfen. Unter {moderation} findest du diese Servereinstellungen.\n> **Mitgliederzugriff**: Was Mitglieder verwalten dürfen und welche Modelle sie nutzen können.\n> **Kontingente**: Wie viel ich auf diesem Server generieren darf.\n> **Nutzersperrliste**: Welche Mitglieder ich ignorieren muss.",
      blacklisting: {
        title: "Nutzersperrliste",
        description:
          "Gesperrte Mitglieder ignoriere ich vollständig. Sie können in keinem Kanal und bei keiner Persona eine Antwort auslösen. Ihre Nachrichten gelangen nie in meinen Kontext. Befehle wie `/respond`, `/reward` und `/punish` lehne ich für sie ab. Auch Servererinnerungen, Eigenschaften und Beispieldialoge können sie nicht ändern.\n\nUnter {moderationBlacklist} kannst du Mitglieder sperren. Dort siehst du alle Einträge und kannst sie einzeln oder gesammelt entfernen.\n> Eine Sperre entzieht den Zugriff. Erinnerungen an das Mitglied bleiben erhalten, bis sie jemand löscht.",
        footer: "Lege unter „Triggerzugriff“ fest, in welchen Kanälen ich antworten darf.",
      },
    },
    quotas: {
      title: "Kontingente",
      description: "Mit Kontingenten vermeidest du, dass jemand versehentlich das ganze Monatsguthaben verbraucht.",
      spent_title: "Wie wird der Verbrauch gezählt?",
      spent_body:
        "Für Text, Bilder und Videos gibt es getrennte Kontingente. Jede Anfrage zählt sowohl für das Mitglied als auch für den gesamten Server. Sobald eines der beiden Kontingente erschöpft ist, lehne ich die Anfrage ab.\n> Dann sage ich dir, welches Kontingent aufgebraucht ist und wann es wieder zur Verfügung steht.",
      limits_title: "Limits festlegen",
      limits_body:
        "Unter {moderationQuotas} legst du das Tageslimit für jedes Kontingent fest. Du kannst einzelne Kontingente auch unbegrenzt lassen.",
      starting_over_title: "Verbrauch zurücksetzen",
      starting_over_body:
        "Mit {quotaResetUser} setzt du den Tagesverbrauch eines Mitglieds zurück, mit {quotaResetGlobal} den des ganzen Servers. Für beides brauchst du die Berechtigung „Server verwalten“.",
      footer:
        "Ich setze den Verbrauch täglich zurück. Soll jemand nicht so lange warten müssen, kannst du das auch selbst tun.",
    },
    age_restricted_commands: {
      title: "Befehle mit Altersbeschränkung",
      description: "Nur für Erwachsene. Lies diesen Abschnitt, bevor du eine Funktion aktivierst.",
      filter_title: "Standardmäßig filtere ich keine Inhalte",
      filter_body:
        "Ich habe keinen eigenen Inhaltsfilter, weil ein solcher Filter auch gewöhnliche Antworten beeinträchtigt. Wer den Server verwaltet, entscheidet, was hier angemessen ist.\n> Dein KI-Anbieter setzt weiterhin seine eigenen Regeln durch und kann Anfragen unabhängig von deinen Einstellungen ablehnen.",
      gated_title: "Zugriff auf Funktionen für Erwachsene",
      gated_body:
        "Ausdrücklich für Erwachsene gedachte Funktionen findest du unter {nsfw}. Sie funktionieren nur in Kanälen, die Discord mit einer Altersbeschränkung kennzeichnet.\n\nUnter {nsfwJailbreaks} bestimmst du, welche Prompt-Strategien auf diesem Server aktiv sind. Alle sind ausgeschaltet, bis jemand mit der Berechtigung „Server verwalten“ sie aktiviert.\n> Diese Strategien verändern die Anweisungen, die ich erhalte. Das kann zu weniger Ablehnungen, aber auch zu unerwartetem Verhalten führen.",
      footer:
        "Wer diese Funktionen aktiviert, bestätigt, dass der Kanal nur Erwachsenen zugänglich ist, und übernimmt dafür die Verantwortung.",
    },
    user_byok: {
      title: "BYOK für Mitglieder (fortgeschritten)",
      description: "Bei BYOK („Bring Your Own Key“) zahlt jedes Mitglied die eigenen Antworten beim eigenen Anbieter.",
      changes_title: "Was ändert sich?",
      changes_body:
        "Bei aktivem BYOK antworte ich nur Mitgliedern, die einen persönlichen Anbieter gespeichert haben. Auf den Serveranbieter greife ich für sie auch im Ausnahmefall nicht zurück.\n> Aktiviere BYOK unter {moderationMemberAccess} oder wähle es gleich bei {setup} aus.",
      suits_title: "Für wen lohnt sich das?",
      suits_body:
        "Auf großen oder öffentlichen Servern kann das Guthaben eines gemeinsamen API-Schlüssels schnell aufgebraucht sein. Auf kleinen Servern ist ein gemeinsamer Anbieter meist praktischer.",
      members_title: "Was müssen Mitglieder tun?",
      members_body:
        "Jedes Mitglied speichert unter {personalProviders} einen Schlüssel. Die Anleitung dazu steht unter Einrichtung > Persönliches Profil > **Persönliche Anbieter (fortgeschritten)**.",
      footer:
        "Diese Option gibt es nur auf Servern. In Direktnachrichten gibt es keine weiteren Mitglieder, die eigene Schlüssel mitbringen könnten.",
    },
    sillytavern_presets: {
      title: "SillyTavern-Vorlagen",
      description:
        "Importiere eine Prompt-Vorlage aus SillyTavern. Ich baue meine Prompts dann nach dieser Vorlage auf.",
      importing_title: "Vorlage importieren",
      importing_body:
        "Lade die exportierte JSON-Vorlage unter {configStPresets} hoch. Dort kannst du sie später aktivieren, deaktivieren oder entfernen.",
      controls_title: "Was bestimmt die Vorlage?",
      controls_body:
        "Die Vorlage bestimmt die Reihenfolge der Prompt-Teile und die Anweisungen vor und nach dem Gespräch.\n> Eine aktive Vorlage ersetzt den Systemprompt aus {configBehaviorGeneral} und den Persona-Prompt aus {configPersonaAdvanced}.",
      still_applies_title: "Was bleibt erhalten?",
      still_applies_body:
        "Ich sende weiterhin die Eigenschaften der Persona, Beispieldialoge, Erinnerungen und Tools. Die Vorlage legt fest, wo diese Inhalte stehen.",
      footer: "Deaktiviere die Vorlage, um wieder meinen eigenen Prompt-Aufbau zu nutzen. Dabei geht nichts verloren.",
    },
    mcp_servers: {
      title: "MCP-Server",
      description:
        "MCP ist ein Standard, über den KI-Modelle auf Tools zugreifen können. Sobald du einen MCP-Server verbindest, kann ich seine Tools nutzen.",
      hosted_title: "Gehostete Server",
      hosted_body:
        "Gib unter {configMcp} die URL und bei Bedarf ein Zugriffstoken ein. Alle Tools, die der Server bereitstellt, erscheinen in meiner Tool-Liste.",
      local_title: "Lokale Server",
      local_body:
        "Ein Server auf deinem eigenen Rechner funktioniert genauso, sobald er erreichbar ist. Eine Anleitung findest du in der Online-Dokumentation.",
      before_title: "Vor dem Verbinden",
      before_body:
        "> Die Tools eines MCP-Servers haben alle Zugriffsrechte, die du ihm erteilt hast. Ich nutze sie, wenn sie zu einer Anfrage passen. Verbinde nur vertrauenswürdige Server und informiere dich vorher, was ihre Tools tun.",
      footer: "Einzelne Tools kannst du jederzeit unter {configTools} ausschalten.",
    },
    matrix_bridge: {
      title: "Matrix",
      description: "Ich kann ein Gespräch zwischen einem Matrix-Raum und einem Discord-Kanal übertragen.",
      linking_title: "Raum verbinden",
      linking_body:
        "Mit {matrixLink} verbindest du den aktuellen Kanal über eine Raum-ID wie `!abcdef:matrix.org` mit einem Matrix-Raum. Lade zuerst {matrixBotUser} in den Raum ein.",
      reads_title: "So läuft das Gespräch",
      reads_body:
        "Ich sehe Nachrichten von beiden Seiten als ein gemeinsames Gespräch und antworte auf beiden Seiten.\n> Text wird zuverlässig übertragen. Bei Anhängen, Änderungen und Reaktionen kann etwas verloren gehen.",
      footer: "Keine Verbindung? Prüfe zuerst, ob die Einladung angenommen wurde.",
    },
  },
};
