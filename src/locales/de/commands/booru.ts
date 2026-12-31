export default {
  booru: {
    description: "Anime-Bilder suchen",
    search: {
      description: "Zufällige gut bewertete Danbooru-Bilder zu einem oder zwei Tags posten",
      tag_description: "Figur, Serie oder Tag (Vorschläge erscheinen beim Tippen)",
      second_tag_description: "Optionaler zweiter Tag zum Eingrenzen der Suche",
      rating_description: "Inhaltseinstufung (Standard: allgemein und sensibel)",
      count_description: "Anzahl der Bilder von 1 bis 10 (Standard: 4, bei zu wenigen Treffern weniger)",
      general_option: "Allgemein",
      sensitive_option: "Sensibel",
      questionable_option: "Fragwürdig (nur Kanäle mit Altersbeschränkung)",
      explicit_option: "Explizit (nur Kanäle mit Altersbeschränkung)",
      rating_restricted_title: "Einstufung erfordert eine Altersbeschränkung",
      rating_restricted_description:
        "Fragwürdige und explizite Ergebnisse erscheinen nur in Kanälen mit Altersbeschränkung. Wähle „Allgemein“ oder „Sensibel“ oder nutze einen Kanal mit Altersbeschränkung.",
      no_results_title: "Keine Beiträge gefunden",
      no_results_description:
        "Danbooru hat keine gut bewerteten Beiträge für {query}. Prüfe die Schreibweise oder versuche es mit nur einem Tag.",
      error_title: "Danbooru hat nicht geantwortet",
      error_description: "Versuch es in einer Minute erneut.",
    },
  },
};
