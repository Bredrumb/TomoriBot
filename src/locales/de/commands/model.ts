export default {
  model: {
    providerPicker: {
      no_providers_title: "Keine Anbieter gespeichert",
      no_providers_description:
        "Für diese Funktion ist kein Anbieter gespeichert. Füge zuerst mit `/providers` einen hinzu.",
    },
    text: {
      no_models_title: "Keine Modelle gefunden",
      no_models_description: "Die verfügbaren KI-Modelle ließen sich nicht aus der Datenbank laden.",
      invalid_model_title: "Ungültiges Modell",
      invalid_model_description: "Der gewählte Modellname ist ungültig oder nicht verfügbar.",
      success_title: "Modell aktualisiert",
      scope_set_persona_success: "Modell für **{persona}** auf **{model}** gesetzt",
    },
    fallback: {
      no_models_description: "Für den gewählten Anbieter sind keine Modelle verfügbar.",
    },
  },
};
