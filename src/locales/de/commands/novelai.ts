export default {
  novelai: {
    description: "Text- und Bilderstellung mit NovelAI für diesen Server einrichten.",
    usage: {
      description: "NovelAI-Opus-Verbrauch des Servers anzeigen (erfordert „Server verwalten“).",
      title: "Verbrauch bei NovelAI Opus",
      status_label: "Status",
      status_available: "Verfügbar",
      status_unavailable: "Derzeit nicht verfügbar",
      next_percent_label: "Nächstes +1 %",
      no_api_key_title: "NovelAI-API-Schlüssel erforderlich",
      no_api_key_description:
        "Für diesen Server fehlen NovelAI-Zugangsdaten. Speichere sie mit `/providers` oder wähle NovelAI als Hauptanbieter.",
      unavailable_title: "NovelAI-Verbrauch nicht abrufbar",
      unavailable_description:
        "NovelAI hat keine Opus-Verbrauchsdaten für dieses Konto geliefert. Prüfe API-Schlüssel und Abo und versuch es erneut.",
    },
    generate: {
      description: "Bilder und Medien mit NovelAI erstellen.",
      image: {
        model_description: "NovelAI-Modell nur für diese Erstellung verwenden. Leer lassen für dein Standardmodell",
        nsfw_description: "Bild bei Discord als Spoiler markieren. Erstellung und Inhaltsfilter bleiben unverändert",
        description: "NovelAI-Bild mit Imageboard-Tags und optionaler Figurenreferenz erstellen.",
        modal_title: "NovelAI-Bild erstellen",
        prompt_label: "Prompt-Tags",
        prompt_modal_description: "Imageboard-Tags für die Hauptszene.",
        prompt_placeholder: "z. B. 1girl, solo, cafe, window light, detailed eyes",
        negative_tags_label: "Zusätzliche negative Tags",
        negative_tags_modal_description: "Optionale Ausschlüsse nur für dieses Bild.",
        negative_tags_placeholder: "z. B. blurry, text, watermark, extra fingers",
        orientation_label: "Ausrichtung",
        orientation_modal_description: "Wähle den Bildausschnitt.",
        orientation_choice_portrait: "Hochformat",
        orientation_choice_landscape: "Querformat",
        orientation_choice_square: "Quadratisch",
        character_reference_label: "Figurenreferenz",
        character_reference_modal_description:
          "Mit V4.5 oder V5 eine Charakter- und Stilreferenz verwenden. Kostet 5 zusätzliche Anlas.",
        success_title: "NovelAI-Bild erstellt",
        field_model: "Modell",
        field_generation_time: "Erstellungsdauer",
        field_orientation: "Ausrichtung",
        no_model_title: "NovelAI-Bildmodell erforderlich",
        no_model_description:
          "Die Bilderstellung mit NovelAI ist gerade deaktiviert. Wähle unter `/config` > Modelle > Modelle wechseln > Verfügbare Bildmodelle ändern ein NovelAI-Modell.",
        no_api_key_title: "NovelAI-API-Schlüssel erforderlich",
        no_api_key_description:
          "Für diesen Server fehlen NovelAI-Zugangsdaten. Speichere sie mit `/providers` oder wähle NovelAI als Hauptanbieter.",
        invalid_reference_title: "Ungültige Figurenreferenz",
        invalid_reference_description: "Hänge als Figurenreferenz ein gültiges Bild an, das NovelAI lesen kann.",
        character_reference_requires_v4_title: "V4.5- oder V5-Modell erforderlich",
        character_reference_requires_v4_description:
          "**{model}** unterstützt keine Referenzbilder. Wähle ein NovelAI-V4.5- oder V5-Modell oder lass das Bild weg.",
        auth_error_title: "NovelAI-Authentifizierung fehlgeschlagen",
        auth_error_description:
          "NovelAI hat die Bildanfrage abgelehnt. Prüfe API-Schlüssel und Abostatus und versuch es erneut.",
        quota_error_title: "NovelAI-Kontingent aufgebraucht",
        quota_error_description:
          "NovelAI hat die Bildanfrage abgelehnt, weil das Kontingent oder Anlas-Guthaben des Kontos nicht mehr ausreicht. Lade Guthaben auf oder warte, bis das Kontingent zurückgesetzt wird, und versuch es dann erneut.",
        rate_limit_error_title: "NovelAI-Anfragelimit erreicht",
        rate_limit_error_description:
          "NovelAI hat die Bildanfrage wegen zu vieler Anfragen abgelehnt. Warte kurz und versuch es erneut.",
        error_title: "NovelAI-Bilderstellung fehlgeschlagen",
        error_description: "{error} Prüfe den Prompt und versuche es erneut.",
      },
    },
  },
};
