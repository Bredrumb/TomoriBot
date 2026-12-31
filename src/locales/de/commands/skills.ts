export default {
  skills: {
    description: "Verwalte gespeicherte Prompts für diesen Server. Dafür brauchst du **Server verwalten**.",
    manage: {
      description: "Zeige, füge hinzu, bearbeite oder entferne Skills für diesen Server.",
      title:
        "[Server-Skills](https://docs.tomoribot.app/en/features/chatting-personality/chatting-and-triggers/#server-skills)",
      select: "Wähle einen Skill aus, um seinen Prompt anzusehen, oder füge einen neuen hinzu.",
      full: "Wähle einen Skill aus, um seinen Prompt anzusehen. Entferne einen Skill, um Platz für einen weiteren zu schaffen.",
      empty: "Füge einen Skill hinzu, den Mitglieder mit `/skill` ausführen können.",
      add: "+ Skill hinzufügen",
      manual: "Nur manuell. Führe ihn mit `/skill` aus.",
      unchanged: "Dieser Skill hat bereits diese Einstellungen.",
      stale: "Die Liste hat sich geändert oder das Formular ist abgelaufen. Wähle den Skill erneut aus.",
      unavailable: "Ich konnte die Skills für diesen Server nicht laden. Versuch es erneut.",
      retry: "Erneut versuchen",
    },
    add: {
      title: "Skill hinzufügen",
    },
    edit: {
      title: "Skill bearbeiten",
    },
    remove: {
      title: "Skill entfernen",
      confirm_title: "`{name}` entfernen?",
      confirm_description:
        "Alle Mitglieder dieses Servers verlieren den Zugriff auf diesen Skill. Du kannst ihn aus einem Konfigurationsexport wiederherstellen, der ihn enthält.",
      cancel: "Abbrechen",
      success_title: "Skill entfernt",
      success_description:
        "`{name}` wurde entfernt. Um ihn wiederherzustellen, importiere einen Konfigurationsexport, der ihn enthält.",
    },
    name: "Skill-Name",
    name_placeholder: "Übersetzer",
    purpose: "Wann verwenden",
    purpose_description: "Wann darf ich den Skill selbst wählen? Leer lassen, wenn er nur über `/skill` starten soll.",
    purpose_placeholder: "Wenn jemand um eine Übersetzung ins Englische bittet.",
    prompt: "Auszuführender Prompt",
    prompt_placeholder: "Übersetze {input} ins Englische. Behalte den Ton des Originals bei.",
    hint: "Setze `{input}` dort ein, wo der Text aus `/skill` stehen soll. Gibst du `bonjour` ein, wird aus `Übersetze {input} ins Englische.` der Prompt `Übersetze bonjour ins Englische.`\n\nOhne Eingabe bleibt `{input}` leer. Fehlt `{input}` im Prompt, hänge ich deine Eingabe an den Prompt an.",
    server_only_title: "Server-Skills",
    server_only_description: "Verwende diesen Befehl auf einem Server.",
    empty_title: "Noch keine Skills",
    empty_description: "Bitte die Serververwaltung, einen Skill hinzuzufügen.",
    stale_title: "Skill-Liste geändert",
    stale_description: "Führe den Befehl erneut aus und wähle aus der aktuellen Liste.",
    invalid_title: "Prüfe deinen Skill",
    invalid_description:
      "Gib einen Namen und einen Prompt ein. Name und Verwendungshinweis müssen jeweils in eine Zeile passen. Namen wie `skill:123` sind reserviert.",
    limit_title: "Skill-Limit erreicht",
    limit_description: "Auf diesem Server sind höchstens {limit} Skills möglich. Entferne zuerst einen Skill.",
    duplicate_title: "Name wird bereits verwendet",
    duplicate_description: "Wähle einen anderen Namen oder bearbeite den vorhandenen Skill.",
    saved_title: "Skill gespeichert",
    saved_description: "Mitglieder können `{name}` jetzt mit `/skill` ausführen.",
    starters: {
      catch_up: {
        name: "Bring mich auf den neuesten Stand",
        prompt:
          "Fasse jemanden mit wenigen kurzen Aufzählungspunkten über das jüngste Gespräch auf den aktuellen Stand. Nenne das Hauptthema, getroffene Entscheidungen und offene Punkte. Beschränke dich auf Inhalte, die du in diesem Kanal sehen kannst.",
      },
      explain: {
        name: "Erklär es so, als wäre ich fünf",
        prompt:
          "Erkläre das Thema unten oder, wenn das Feld leer ist, das aktuelle Gesprächsthema. Verwende Alltagssprache, einen vertrauten Vergleich und ein konkretes Beispiel. Setze kein Vorwissen voraus.\n\n{input}",
      },
      advocate: {
        name: "Gegenposition",
        prompt:
          "Hinterfrage das wichtigste Argument im Gespräch. Finde seine schwächste Annahme, formuliere das stärkste plausible Gegenargument und schlage vor, wie sich die ursprüngliche Idee verbessern lässt. Bleib in deiner Rolle.",
      },
      fact_check: {
        name: "Faktencheck",
        prompt:
          "Prüfe die Behauptung unten oder, falls das Feld leer ist, die jüngste sachliche Behauptung im Gespräch. Suche nach Möglichkeit zuerst im Web. Sage, ob sie zutrifft, irreführend oder falsch ist, erkläre kurz warum und nenne deine Sicherheit. Bleib in deiner Rolle.\n\n{input}",
      },
    },
  },
};
