export default {
  model: {
    providerPicker: {
      no_providers_title: `Nenhum Provedor Salvo`,
      no_providers_description: `Nenhum provedor salvo está disponível para esta capacidade. Adicione um com \`/providers\` primeiro.`,
    },
    text: {
      no_models_title: `Nenhum Modelo Encontrado`,
      no_models_description: `Não foi possível carregar os modelos de IA disponíveis do banco de dados.`,
      invalid_model_title: `Modelo Inválido`,
      invalid_model_description: `O nome do modelo selecionado não é válido ou não está disponível.`,
      success_title: `Modelo Atualizado`,
      scope_set_persona_success: `Modelo para **{persona}** definido como **{model}**`,
    },
    fallback: {
      no_models_description: `Não há modelos disponíveis para o provedor selecionado.`,
    },
  },
};
