export default {
  respond: {
    description: "Lass mich auf die letzte Nachricht in diesem Kanal antworten.",
    persona_description: "Als welche Persona soll ich antworten? Lass das Feld für die automatische Auswahl leer.",
    reasoning_description: "Nutze das Reasoning-Modell dieses Anbieters mit dem höchsten verfügbaren Denkbudget.",
    prompt_description: "Optionaler Systemprompt, den ich am Ende des Kontexts einfüge.",
    prefill_description: "Optionaler Antwortanfang, den ich fortsetzen soll.",
    prefill_instruction_notice:
      "Dieses Modell kann keinen vorgegebenen Antwortanfang fortsetzen. Ich habe ihn deshalb als Anweisung weitergegeben.",
    success_title: "Antwort manuell ausgelöst",
    success_description: "Ich antworte auf die letzte Nachricht in diesem Kanal …",
    invalid_persona_description:
      "Wähle eine verfügbare Persona aus den Vorschlägen oder gib ihren vollständigen Namen ein.",
    no_smart_model_title: "Kein Reasoning-Modell gefunden",
    no_smart_model_description:
      "Bei deinem aktuellen KI-Anbieter habe ich kein Reasoning-Modell gefunden. Wähle unter `/config` > Modelle > Modelle wechseln einen Anbieter, der solche Modelle unterstützt.",
    no_messages_title: "Keine Nachrichten gefunden",
    no_messages_description:
      "In diesem Kanal gibt es noch keine Nachrichten. Sende mindestens eine Nachricht, bevor du `/respond` verwendest.",
    cooldown_active:
      "Auf diesem Server gilt eine Abklingzeit. Warte **{seconds}** Sekunden, bevor du `/respond` erneut verwendest. Die Abklingzeit gilt auch für Nachrichtenauslöser.",
    channel_not_whitelisted:
      "Für `/respond` müssen der Kanal und mindestens eine deiner Rollen auf der Freigabeliste des Servers stehen. Du kannst nur Personas nutzen, die in diesem Kanal zugelassen sind.",
    persona_access_blocked:
      "Die Freigabeliste und deine persönlichen Spotlight-Einstellungen lassen in diesem Kanal keine Persona für `/respond` zu.",
    persona_blocked_title: "{bot} ignoriert dich",
    persona_blocked_description:
      "{bot} hat dich blockiert. Deshalb kannst du mit `/respond` gerade keine Antwort von {bot} auslösen. Die Blockierung endet {time}.",
    jailed_description: "{bot} darf ab {time} wieder sprechen.",
    jailed_title: "Im Gefängnis",
    notice_footer: "Gestartet von {user}",
  },
};
