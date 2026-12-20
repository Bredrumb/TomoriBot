export default {
  skill: {
    description: "最近の会話をもとに、このサーバーに保存したスキルを実行します。",
    skill_description: "このサーバーに保存したスキルを選ぶか、名前を省略せずに入力してください。",
    choice_separator: "：",
    persona_description: "ペルソナを選んでください。空欄にすると自動で選ばれます。",
    input_description: "スキルに渡すテキストや、今回の返信への追加の指示を入力してください。",
    input_required_title: "このスキルには入力が必要です",
    input_required_description: "`/skill`をもう一度実行し、`input`欄にテキストを入力してください。",
    prompt_too_long_title: "スキルのプロンプトが長すぎます",
    prompt_too_long_description:
      "保存したプロンプトには入力内容が複数回入るため、全体が4,000文字を超えました。入力を短くしてみてください。",
    success_title: "スキルの実行を開始しました",
    success_description: "最近の会話をもとに、**{skill}**を実行しています。",
    no_messages_description: "`/skill`を実行する前に、このチャンネルにメッセージを送信してください。",
    cooldown_active:
      "`/skill`を再び使うには、あと**{seconds}**秒お待ちください。メッセージでの呼び出しにも同じクールダウンが適用されます。",
    channel_not_whitelisted: "`/skill`を使えるのは、このサーバーであなたのロールに許可されたチャンネルだけです。",
    persona_access_blocked:
      "現在のホワイトリストと個人スポットライトの設定では、このチャンネルで`/skill`に使えるペルソナがありません。",
    persona_blocked_description:
      "{bot}があなたをブロックしているため、今は`/skill`で{bot}に返信してもらうことはできません。ブロックは{time}に解除されます。",
  },
};
