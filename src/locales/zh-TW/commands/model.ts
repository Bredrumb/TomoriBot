export default {
  model: {
    providerPicker: {
      no_providers_title: `沒有已儲存的供應商`,
      no_providers_description: `這項功能沒有已儲存的供應商可用。請先用 \`/providers\` 新增一個。`,
    },
    text: {
      no_models_title: `找不到模型`,
      no_models_description: `無法從資料庫載入可用的 AI 模型。`,
      invalid_model_title: `模型無效`,
      invalid_model_description: `選取的模型名稱無效或無法使用。`,
      success_title: `模型已更新`,
      scope_set_persona_success: `**{persona}** 的模型已設為 **{model}**`,
    },
    fallback: {
      no_models_description: `選取的供應商沒有可用的模型。`,
    },
  },
};
