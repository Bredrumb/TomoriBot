export default {
  skills: {
    description: "このサーバーに保存したプロンプトを管理します。「サーバーの管理」権限が必要です。",
    add: {
      description: "このサーバーに新しいスキルを保存します。",
      title: "スキルを追加",
    },
    edit: {
      description: "スキルの名前やプロンプト、私がスキルを使える条件を変更します。",
      skill_description: "編集するスキルを選んでください。",
      title: "スキルを編集",
    },
    remove: {
      description: "このサーバーから削除するスキルを選びます。",
      title: "スキルを削除",
      label: "残すスキル",
      instructions: "削除したいスキルのチェックを外してください。削除する前に選択内容を確認できます。",
      confirm_title: "以下のスキルを削除しますか？",
      confirm_description:
        "このサーバーの全メンバーが以下のスキルを使えなくなります。設定をエクスポートしてあれば、そのファイルから復元できます。\n\n{names}",
      confirm: "スキルを削除",
      cancel: "キャンセル",
      unchanged_title: "変更はありません",
      unchanged_description: "すべてのスキルを残しました。",
      success_title: "スキルを削除しました",
      success_description:
        "このサーバーから以下のスキルを削除しました。復元するには、これらのスキルを含む設定ファイルをインポートしてください。\n\n{names}",
    },
    name: "スキル名",
    name_placeholder: "翻訳係",
    purpose: "使用条件",
    purpose_description: "私がこのスキルを自分で選んでよい場面を説明してください。空欄にすると、/skillでのみ使えます。",
    purpose_placeholder: "英語に訳してほしいと頼まれたとき。",
    prompt: "実行するプロンプト",
    prompt_placeholder: "{input}を英語に訳してください。原文の語調は保ってください。",
    hint: "`/skill`の入力内容を差し込みたい場所に`{input}`と書きます。たとえば、`{input}を英語に訳してください。`というプロンプトで`bonjour`と入力すると、`bonjourを英語に訳してください。`になります。\n\n入力を省略すると、`{input}`は空になります。プロンプトに`{input}`がない場合は、末尾に入力内容を追加します。",
    server_only_title: "サーバーのスキル",
    server_only_description: "このコマンドはサーバー内で使ってください。",
    empty_title: "スキルはまだありません",
    empty_description: "サーバー管理者にスキルの追加を依頼してください。",
    stale_title: "スキルの一覧が変わりました",
    stale_description: "コマンドをもう一度実行し、最新の一覧から選んでください。",
    invalid_title: "スキルの内容を確認してください",
    invalid_description:
      "名前とプロンプトを入力してください。名前と使用条件はそれぞれ1行に収めてください。`skill:123`のような名前は予約済みです。",
    limit_title: "スキルの上限に達しました",
    limit_description:
      "このサーバーに保存できるスキルは{limit}件までです。新しく追加する前に、`/skills remove`で1件削除してください。",
    duplicate_title: "その名前はすでに使われています",
    duplicate_description: "別の名前を選ぶか、`/skills edit`でこのスキルを更新してください。",
    saved_title: "スキルを保存しました",
    saved_description: "メンバーが`/skill`で`{name}`を実行できるようになりました。",
    starters: {
      catch_up: {
        name: "ここまでの流れ",
        prompt:
          "今来た人にも話の流れがわかるように、最近の会話の要点を短い箇条書きにまとめてください。主な話題、決まったこと、まだ決まっていないことを含めてください。このチャンネルで確認できる内容だけを使ってください。",
      },
      explain: {
        name: "5歳でもわかる解説",
        prompt:
          "以下の話題を、予備知識がなくてもわかるように説明してください。空欄なら、今の会話の話題を取り上げてください。普段使う言葉で、身近なたとえ話を1つと具体例を交えてください。\n\n{input}",
      },
      advocate: {
        name: "あえて反論",
        prompt:
          "今の議論の中心となる主張に、あえて反論してください。いちばん根拠の弱い前提を指摘し、筋の通った反論の中で最も説得力のあるものを示したうえで、元の案をどう改善できるか提案してください。キャラクターは崩さないでください。",
      },
      fact_check: {
        name: "ファクトチェック",
        prompt:
          "以下の主張の事実関係を確認してください。空欄なら、会話の中で最も新しい事実に関する主張を取り上げてください。可能であればまずWeb検索を行ってください。内容が正確か、誤解を招くか、誤りかを述べ、その理由を数文で説明したうえで、確信度も伝えてください。キャラクターは崩さないでください。\n\n{input}",
      },
    },
  },
};
