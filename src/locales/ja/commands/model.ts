export default {
  model: {
    providerPicker: {
      no_providers_title: `保存済みプロバイダーがありません`,
      no_providers_description: `この機能で使える保存済みプロバイダーがありません。先に \`/providers\` で追加してください。`,
    },
    text: {
      no_models_title: `モデルが見つかりません`,
      no_models_description: `データベースから利用可能なAIモデルを読み込めませんでした。`,
      invalid_model_title: `無効なモデル`,
      invalid_model_description: `選択されたモデル名は無効か、利用できません。`,
      success_title: `モデルが更新されました`,
      scope_set_persona_success: `**{persona}** のモデルを **{model}** に設定しました`,
    },
    fallback: {
      no_models_description: `選択したプロバイダーで利用可能なモデルがありません。`,
    },
  },
};
