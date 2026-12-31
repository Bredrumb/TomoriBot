export default {
  matrix: {
    description: "Verbinde Discord-Kanäle mit Matrix-Räumen und leite Nachrichten in beide Richtungen weiter.",
    link: {
      description: "Verbinde einen Discord-Kanal mit einem Matrix-Raum für den Austausch in beide Richtungen.",
      channel_description: "Der Discord-Kanal, den du verknüpfen möchtest.",
      room_description: "Die ID des Matrix-Raums, den du verknüpfen möchtest (z. B. !abc:matrix.org).",
      success_title: "Matrix-Raum verknüpft",
      success_description:
        "<#{channel_id}> ist jetzt mit `{room_id}` verknüpft. Meine Nachrichten erscheinen im Matrix-Raum und Nachrichten aus Matrix erscheinen hier.\n\nÖffne {help_matrix} und wähle „Plugins > Matrix“. Dort findest du die Anleitung zur Einrichtung, Hinweise zu Befehlen, die es nur in Matrix gibt, und die aktuellen Einschränkungen.",
      invalid_room_title: "Ungültige Raum-ID",
      invalid_room_description:
        "Die ID des Matrix-Raums muss mit `!` beginnen und einen Doppelpunkt `:` enthalten (z. B. `!abc:matrix.org`). Prüfe die ID und versuch es erneut.",
      join_failed_description:
        "<#{channel_id}> ist jetzt mit `{room_id}` verknüpft. Ich konnte dem Matrix-Raum jedoch nicht automatisch beitreten. Lade `{bot_user_id}` bitte manuell in den Raum ein. Die Anleitung zur Einrichtung und die aktuellen Einschränkungen findest du unter {help_matrix} > Plugins > Matrix.",
      encrypted_room_title: "Verschlüsselter Raum nicht verknüpfbar",
      encrypted_room_description:
        "Für `{room_id}` ist die Ende-zu-Ende-Verschlüsselung aktiviert. Bei Matrix lässt sie sich danach nicht mehr abschalten. Deshalb kann dieser Raum nicht verknüpft werden. Erstelle einen neuen Matrix-Raum **ohne** Verschlüsselung und lade `{bot_user_id}` dorthin ein.",
      encryption_unknown_title: "Verschlüsselung konnte nicht geprüft werden",
      encryption_unknown_description:
        "Ich konnte nicht feststellen, ob `{room_id}` unverschlüsselt ist. Da ich Nachrichten im Klartext weiterleite, verknüpfe ich nur Räume, bei denen ich das bestätigen kann.\n\nLade `{bot_user_id}` in den Raum ein. Warte, bis der Bot beigetreten ist, und führe den Befehl erneut aus. Wenn der Bot schon im Raum ist, ist der Homeserver vielleicht gerade nicht erreichbar. Versuch es in ein paar Minuten noch einmal.",
      matrix_not_configured_title: "Matrix-Bridge nicht verfügbar",
      matrix_not_configured_description:
        "Für diese Bot-Instanz ist keine Matrix-Bridge eingerichtet. Bitte den Betreiber des Bots, sie zu aktivieren.",
    },
    unlink: {
      description: "Hebe die Verknüpfung eines Discord-Kanals mit einem Matrix-Raum auf.",
      channel_description: "Der Discord-Kanal, dessen Verknüpfung mit dem Matrix-Raum du aufheben möchtest.",
      success_title: "Matrix-Verknüpfung aufgehoben",
      success_description: "<#{channel_id}> ist mit keinem Matrix-Raum mehr verknüpft.",
      not_linked_title: "Keine Verknüpfung",
      not_linked_description: "<#{channel_id}> ist mit keinem Matrix-Raum verknüpft.",
    },
  },
};
