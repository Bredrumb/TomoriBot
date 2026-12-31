export default {
  context: {
    description: "Zeige, wie viel Platz der Prompt einer Persona im Kontextfenster des Modells belegt.",
    persona_description: "Zu prüfende Persona. Standardmäßig die Hauptpersona.",
    title: "Geschätzte Kontextbelegung",
    target_line: "**{persona_name}** mit `{model}` ({provider})",
    usage_line: "Etwa **{used}** von **{window}** Token belegt ({share})",
    usage_unknown_window:
      "Etwa **{used}** Token belegt. Ich kenne die Größe des Kontextfensters dieses Modells nicht. Deshalb zeigt das Raster nur, wie sich der Prompt zusammensetzt.",
    scale_line: "Ein Quadrat entspricht etwa **{tokens}** Token",
    circle_line: "Ein Kreis steht für einen Anteil unter einem Quadrat",
    cost_line: "Etwa **{cost}** Eingabekosten pro Antwort vor möglichen Cache-Rabatten",
    last_reply_line: "Letzte Antwort · **{tokens}** Eingabetoken laut {provider}",
    legend_line: "{emoji} {label}: {tokens} ({share})",
    legend_detail_line: "Enthält {tokens} Token für {label}",
    segment_instructions: "Systemprompt und Anweisungen",
    segment_persona: "Persona und Beispieldialog",
    segment_server: "Serverinformationen",
    segment_emoji_definitions: "Emoji-Definitionen",
    segment_sticker_definitions: "Sticker-Definitionen",
    segment_memory: "Erinnerungen und Dokumente",
    segment_people: "Gesprächsteilnehmer",
    segment_conversation: "Chatverlauf",
    segment_tools: "Tools",
    segment_builtin_tools: "integrierte Tools",
    segment_mcp_tools: "Tools des MCP-Servers",
    segment_free: "Freier Platz",
    segment_reserved: "Für die Antwort reserviert",
    novelai_measurement_note:
      "Die Eingabetoken werden lokal am fertigen NovelAI-Prompt gezählt. Die Anteile der Abschnitte sind Näherungswerte.",
    estimate_note: "Geschätzt mit etwa 4 Zeichen pro Token.",
    not_counted_note: "Bilder, Videos und die Formatierung des Anbieters sind in der Schätzung nicht enthalten.",
    fit_title:
      "[Kontext anpassen](https://docs.tomoribot.app/en/features/knowledge/inside-the-prompt/#context-fitting)",
    fit_input_budget:
      "Vor der Anpassung · **{before}** von **{budget}** Token ({share})\nNach der Anpassung · **{after}** Token",
    fit_input_no_budget:
      "Vor der Anpassung · **{before}** Token\nNach der Anpassung · **{after}** von **{budget}** verfügbaren Token",
    truncated_note: "Ausgelassene ältere Gesprächswechsel · **{count}**",
    fit_history_turns: "Ausgelassene ältere Beiträge · **{count}**",
    fit_sample_turns: "Ausgelassene Beiträge aus Beispieldialogen · **{count}**",
    fit_memories: "Ausgelassene Erinnerungen · **{count}**",
    fit_transcript_trimmed: "Das Aufgabenprotokoll wurde gekürzt.",
    fit_reply_cut: "Das Antwortlimit wurde von **{requested}** auf **{available}** Token gesenkt.",
    fit_over_budget: "Der verbleibende Prompt überschreitet das Eingabelimit noch um etwa **{tokens}** Token.",
    fit_over_budget_with_tools:
      "Durch die Tool-Schemata überschreitet der Prompt das Limit um etwa **{tokens}** Token.\nDer Anbieter kann den Kontext weiter kürzen oder die Anfrage ablehnen.",
    text_locked_note: "Für den vollständigen Prompt brauchst du auf diesem Server zusätzliche Rechte.",
    view_text_button: "Als Text anzeigen",
    view_json_button: "Als JSON anzeigen",
    persona_not_found_title: "Persona nicht gefunden",
    persona_not_found_description: "Diese Persona gibt es auf dem Server nicht mehr. Wähle eine aus der Liste.",
    build_failed_title: "Kontext nicht verfügbar",
    novelai_unavailable_description:
      "Der angepasste NovelAI-Prompt lässt sich gerade nicht prüfen. Prüfe den Schlüssel und den lokalen Tokenizer. Sende dann eine normale Nachricht, damit die Abodaten geladen werden, und versuche es erneut.",
    build_failed_description:
      "Ich konnte den Kanalverlauf für den Prompt nicht lesen. Versuche es in einem Textkanal, den ich sehen kann.",
    no_permission_title: "Zugriff verweigert",
    no_permission_description:
      "Du brauchst das Recht **Server verwalten**. Alternativ kann die Serververwaltung unter `/moderation` vollständige Prompts für Mitglieder freigeben.",
  },
};
