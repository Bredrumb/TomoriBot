export default {
  skill: {
    description: "Führe einen auf diesem Server gespeicherten Skill im aktuellen Gespräch aus.",
    skill_description: "Wähle einen auf diesem Server gespeicherten Skill oder gib seinen vollständigen Namen ein.",
    choice_separator: ": ",
    persona_description: "Wähle eine Persona aus oder lasse das Feld leer, damit ich automatisch eine auswähle.",
    input_description: "Gib den Skill-Text oder zusätzliche Anweisungen für diese Antwort ein.",
    input_required_title: "Dieser Skill benötigt eine Eingabe",
    input_required_description: "Führe `/skill` erneut aus und ergänze den Text im Feld `input`.",
    prompt_too_long_title: "Skill-Prompt zu lang",
    prompt_too_long_description:
      "Versuche es mit einer kürzeren Eingabe. Der gespeicherte Prompt verwendet deine Eingabe mehrmals und überschreitet dadurch 4.000 Zeichen.",
    success_title: "Skill gestartet",
    success_description: "Ich führe **{skill}** im aktuellen Gespräch aus.",
    no_messages_description: "Sende zuerst eine Nachricht in diesem Kanal, bevor du `/skill` ausführst.",
    cooldown_active:
      "Warte **{seconds}** Sekunden, bevor du `/skill` erneut verwendest. Nachrichten teilen sich dieses Abklinglimit.",
    channel_not_whitelisted:
      "Du kannst `/skill` nur in einem Kanal ausführen, den dein Server für deine Rollen freigegeben hat.",
    persona_access_blocked:
      "Mit deinen Freigaben und persönlichen Spotlight-Einstellungen ist hier keine Persona für `/skill` verfügbar.",
    persona_blocked_description:
      "{bot} hat dich blockiert, daher kann {bot} gerade nicht mit `/skill` antworten. Die Sperre endet {time}.",
  },
};
