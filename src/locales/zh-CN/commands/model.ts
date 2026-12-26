export default {
  model: {
    providerPicker: {
      no_providers_title: `没有已保存的提供方`,
      no_providers_description: `这个能力还没有已保存的提供方可用。请先用 \`/providers\` 添加一个。`,
    },
    text: {
      no_models_title: `没有找到模型`,
      no_models_description: `无法从数据库加载可用的 AI 模型。`,
      invalid_model_title: `模型无效`,
      invalid_model_description: `所选的模型名称无效或不可用。`,
      success_title: `模型已更新`,
      scope_set_persona_success: `**{persona}** 的模型已设为 **{model}**`,
    },
    fallback: {
      no_models_description: `所选的提供方没有可用的模型。`,
    },
  },
};
