export default {
  teach: {
    sampledialogue: {
      description: "Zeig mir mit einem Beispieldialog, wie ich auf eine Nachricht antworten soll.",
    },
    attribute: {
      description: "Gib mir für diesen Server eine neue Charaktereigenschaft.",
    },
    document: {
      description: "Lade ein Dokument hoch, in dem ich bei Bedarf per RAG nachschlagen kann.",
      main_persona_description: "Hauptpersona",
      alter_persona_description: "Nebenpersona",
    },
    personaprompt: {
      description: "Lege einen Prompt für diese Persona fest, der auf den Systemprompt folgt.",
      modal_title: "Persona-Prompt festlegen",
      part1_placeholder: "Beispiel: Sprich wie ein erfahrener Taktiker, knapp und ruhig.",
      part2_placeholder: "Weitere Anweisungen für diese Persona …",
      part3_placeholder: "Zusätzliche Anweisungen für diese Persona …",
      part4_placeholder: "Abschließende Anweisungen für diese Persona …",
      success_title: "Persona-Prompt aktualisiert",
      success_description: "Ich habe den Persona-Prompt für „{persona_name}“ aktualisiert.",
    },
    memory: {
      description: "Meine Erinnerungen verwalten",
      personal: {
        description: "Sag mir etwas über dich, das ich mir auf allen Servern merken soll.",
      },
      server: {
        description: "Bring mir etwas bei, das ich mir für den ganzen Server merken soll.",
      },
    },
  },
};
