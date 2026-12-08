export default {
  voice: {
    description: `ボイスチャンネルに参加して、私と音声で会話できます（試験機能）。`,
    join: {
      description: `参加中のボイスチャンネルで通話を始めるか、進行中の通話を移動します`,
      guild_only_title: `サーバー内でのみ利用可能`,
      guild_only_description: `ボイスチャットはサーバー内でのみ使えます。`,
      not_in_voice_description: `ボイスチャンネルに参加してから、もう一度このコマンドを実行してください。`,
      failed_description: `ボイスチャンネルで私に「接続」と「発言」の権限があるか確認してください。詳しくはボットのログをご覧ください。`,
      success_title: `音声を聞き取っています`,
      success_description: `{room}で発言を聞いています。`,
    },
    say: {
      description: `マイクを使わずにテキストでボイスチャットに発言します`,
      text_description: `ボイスチャットで話したい内容`,
      unavailable_title: `ボイスチャットに参加してください`,
      unavailable_description: `私がいるボイスチャンネルに参加してください。必要なら先に\`/voice join\`を実行してください。`,
      empty_title: `メッセージが空です`,
      empty_description: `空白以外の文字を入力してください。`,
      success_title: `発言を受け付けました`,
    },
    leave: {
      description: `通話の参加者とモデレーターが、進行中の通話を終了できます`,
      success_title: `ボイスチャットを終了しました`,
      success_description: `ボイスチャンネルから退出しました。`,
      not_connected_title: `ボイスチャンネルに未接続`,
      not_connected_description: `このサーバーではボイスチャンネルに接続していません。`,
    },
  },
};
