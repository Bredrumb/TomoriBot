export default {
  troubleshoot: {
    description: "Hol dir Hilfe, wenn sich TomoriBot unerwartet verhält.",
    chat: {
      description: "Erstelle eine private Diagnosedatei für ein kürzlich aufgetretenes Chatproblem.",
      message_description: "Optionaler Link zu deiner Nachricht oder zur Antwort von TomoriBot in diesem Kanal.",
      minutes_description: "Vor wie vielen Minuten ist das Problem ungefähr aufgetreten (1-60)?",
      invalid_request_title: "Ungültige Anfrage",
      choose_one: "Gib entweder einen Nachrichtenlink an oder sag, wie viele Minuten die Nachricht zurückliegt.",
      invalid_minutes: "Gib eine Zahl zwischen 1 und 60 Minuten an.",
      invalid_link: "Verwende einen Discord-Nachrichtenlink aus diesem Kanal.",
      no_recent_chat_title: "Keine aktuellen Chatdaten gefunden",
      no_recent_chat:
        "Ich konnte hier keine aktuellen Diagnosedaten zu einer deiner Nachrichten finden. Versuche es direkt nach dem Problem erneut oder verwende einen Nachrichtenlink aus der letzten Stunde.",
      dm_title: "Diagnosedatei für den Chat",
      dm_description:
        "Hier ist deine Diagnosedatei. Sie enthält Zeitangaben und die Anzahl der Ereignisse. Du kannst sie bei einer Supportanfrage teilen, denn sie enthält weder Chattexte noch Nutzer- oder Nachrichten-IDs im Klartext.",
      success_title: "Diagnosedatei bereit",
      dm_sent: "Ich habe dir die Diagnosedatei per Direktnachricht geschickt.",
      dm_fallback:
        "Ich konnte dir keine Direktnachricht schicken. Deshalb habe ich die Diagnosedatei hier angehängt. Nur du kannst sie sehen.",
    },
  },
};
