export default {
  // Keep these keys because the Channels and Models panels still use them.
  model: {
    providerPicker: {
      no_providers_title: `No Saved Providers`,
      no_providers_description: `No saved providers are available for this capability. Add one with \`/providers\` first.`,
    },
    text: {
      no_models_title: `No Models Found`,
      no_models_description: `Could not load available AI models from the database.`,
      invalid_model_title: `Invalid Model`,
      invalid_model_description: `The selected model name is not valid or available.`,
      success_title: `Model Updated`,
      scope_set_persona_success: `Model for **{persona}** set to **{model}**`,
    },
    fallback: {
      no_models_description: `There are no models available for the selected provider.`,
    },
  },
};
