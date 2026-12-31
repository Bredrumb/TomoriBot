export default {
  shared: {
    character_reference: {
      invalid_image_title: "Ungültiges Bild",
      invalid_image_description: "Lade für die Charakterreferenz ein Bild als Anhang hoch.",
      download_failed_title: "Download fehlgeschlagen",
      download_failed_description: "Ich konnte das ausgewählte Bild nicht herunterladen. Versuch es bitte erneut.",
      conversion_failed_title: "Bildkonvertierung fehlgeschlagen",
      conversion_failed_description:
        "Ich konnte das Bild zum Speichern nicht in eine PNG-Datei umwandeln. Versuch es mit einem anderen Bild.",
      success_title: "Referenzbild aktualisiert",
      success_me_description: "Ich habe dein Referenzbild aktualisiert.",
      success_persona_description: "Ich habe das Referenzbild für **{persona_name}** aktualisiert.",
      cleared_title: "Referenzbild entfernt",
      cleared_me_description: "Ich habe dein Referenzbild entfernt.",
      cleared_persona_description: "Ich habe das Referenzbild für **{persona_name}** entfernt.",
    },
    rag: {
      disabled_title: "Dokumentensuche (RAG) deaktiviert",
      disabled_description:
        "Für die Dokumentensuche braucht deine PostgreSQL-Datenbank die Erweiterung [pgvector](https://github.com/pgvector/pgvector). Installiere pgvector und starte mich neu, um die Suche zu aktivieren. Die einzelnen Schritte findest du in der [Anleitung zum Selbsthosten](https://docs.tomoribot.app/en/self-hosting/manual-setup/).",
    },
    persona_select: {
      main_persona_description: "Hauptpersona",
      alter_persona_description: "Nebenpersona",
    },
    send_blocked: {
      cannot_send_title: "Ich kann hier keine Nachrichten senden",
      cannot_send_description:
        "Zum Antworten brauche ich hier die Berechtigungen **Kanal ansehen** und **Nachrichten senden** (in Threads **Nachrichten in Threads senden**). Mindestens eine davon fehlt. Bitte die Serverleitung, mir beide zu erteilen.",
      missing_permissions_description:
        "Ich konnte meine Berechtigungen für diesen Kanal nicht prüfen und antworte hier deshalb vorerst nicht. Versuch es gleich noch einmal. Falls das Problem bestehen bleibt, prüfe die Berechtigungen meiner Rolle.",
      timed_out_title: "Ich habe einen Timeout",
      timed_out_description:
        "Die Moderation hat mir auf diesem Server einen Timeout gegeben. Discord blockiert meine Nachrichten bis {time}. Wenn ich früher wieder antworten soll, hebe den Timeout in meinem Mitgliedsprofil auf.",
      send_refused_title: "Discord hat meine letzte Nachricht abgelehnt",
      send_refused_description:
        "Discord hat meine letzte Nachricht in diesem Kanal abgelehnt. Meistens liegt das an geänderten Berechtigungen oder einem Timeout. Ich versuche es hier {time} erneut.",
    },
  },
};
