export default {
  export: {
    description: `設定または記憶をファイルとしてエクスポートします。`,
    config: {
      description: `このサーバーの設定をファイルとしてエクスポートします。`,
    },
    memories: {
      description: `記憶をファイルとしてエクスポートします。`,
      scope_description: `エクスポートする記憶の範囲。`,
      persona_description: `記憶をエクスポートするペルソナ。「選択したペルソナ」の範囲でのみ使用されます。`,
      scope_choice_main: `メインペルソナ`,
      scope_choice_persona: `選択したペルソナ`,
      scope_choice_all: `すべてのペルソナ`,
    },
  },
};
