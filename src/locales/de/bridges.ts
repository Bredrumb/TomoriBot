export default {
  matrix: {
    encryption_unlinked: {
      title: "Matrix-Brücke beendet",
      description:
        "Im Matrix-Raum `{room_id}` wurde die Ende-zu-Ende-Verschlüsselung aktiviert. Ich habe die Verbindung zu diesem Kanal getrennt und leite keine Nachrichten mehr weiter. Die Verschlüsselung lässt sich in Matrix nicht abschalten.\n\nErstelle einen neuen unverschlüsselten Raum, lade das Bot-Konto ein und verknüpfe den Raum mit {link_command}.",
    },
    notices: {
      invited:
        "TomoriBot ist diesem Raum beigetreten.\n\nSo schließt du die Einrichtung ab:\n1. Führe in Discord im gewünschten Kanal {link_command} aus.\n2. Füge die interne Raum-ID aus {room_id_path} ein.\n\nWichtig:\n- Dieser Raum muss unverschlüsselt bleiben.\n- Nach dem Verknüpfen kannst du hier ganz normal schreiben.\n- In Matrix funktionieren nur die Textbefehle {kill_command} und {refresh_command}.\n\nDie vollständige Anleitung und alle Einschränkungen findest du in Discord unter {help_command}.",
      linked:
        "Dieser Raum ist jetzt mit dem Discord-Kanal {channel_name} verbunden.\n\nEin paar Tipps:\n- Schreib hier wie gewohnt, um mit TomoriBot zu sprechen.\n- In Matrix funktionieren nur die Textbefehle {kill_command} und {refresh_command}.\n- Slash-Befehle, Direktnachrichten und Anheften sind in Matrix nicht verfügbar.\n- Eigene Emojis und Markdown erscheinen mitunter fehlerhaft. Einbettungen werden als Klartext übertragen.\n- Für Matrix-Nutzer werden persönliche Erinnerungen als Servererinnerungen behandelt.\n\nDie vollständige Anleitung und die aktuellen Einschränkungen findest du in Discord unter {help_command}.",
    },
  },
};
