// locales/ja/commands/subscribe.ts

export default {
  subscribe: {
    conversion_nudge:
      "`/subscribe`でTomoriBotのサブスクリプション（月額$7から）に加入すると、より安定したサービスと一部の無検閲モデルを利用できます。",
    conversion_nudge_registration_failed:
      "`/subscribe`でTomoriBotのサブスクリプション（月額$7から）に加入すると、より安定したサービスと一部の無検閲モデルを利用できます。ご自身でAPIキーやエンドポイントを用意する必要はありません。",
    request: {
      title: `サブスクリプションの利用`,
      allowance_title: `利用枠が不足しています`,
      minimum_balance_title: `モデルの利用枠要件`,
      model_unknown: `このモデル`,
      minimum_balance: `残りの利用枠が足りないため、{model}で画像や動画の生成を開始できません。残りの利用枠は別のモデルで引き続き使用できます。{config}でモデルを選択してください。{fallback}`,
      minimum_balance_reason: `残りの利用枠が足りないため、{model}で画像や動画の生成を開始できません。{config}で別のモデルを選択すると、残りの利用枠を使用できます。`,
      scope: {
        personal: `あなたのサブスクリプション`,
        server: `このサーバーのサブスクリプション`,
      },
      capabilities: {
        text: `テキスト生成`,
        vision: `画像解析`,
        image: `画像生成`,
        video: `動画生成`,
        voice: `音声生成`,
        decision: `Decision`,
        embedding: `埋め込み生成`,
      },
      renewal: `利用枠は{period_end}に更新されます。`,
      renewal_unknown: `次の更新日は{subscription}で確認できます。`,
      allowance_reason: `{scope}の残りの利用枠では、このリクエストを処理できません。{renewal}`,
      capacity_reason: `TomoriBotのサブスクリプションサービスの容量が不足しているため、{scope}ではこのリクエストを処理できませんでした。`,
      fallback_failed: `設定済みの代替モデルでは、このリクエストを完了できませんでした。`,
      exhausted: `{scope}の残りの利用枠では、このリクエストを処理できません。{renewal}{fallback}\n\n契約者は{subscription}から上位プランを選べます。更新を待つ間、{providers}から別のAIプロバイダーを利用することもできます。`,
      retry_at: `{retry_at}に再度お試しください。`,
      retry_later: `数分後に再度お試しください。`,
      capacity: `TomoriBotのサブスクリプションサービスが混み合っているため、{scope}は一時的に利用できません。利用枠は消費されていません。{retry}{fallback}\n\n{providers}から別のAIプロバイダーを利用することもできます。`,
      capacity_unavailable: `TomoriBotのサブスクリプションサービスの容量が不足しているため、{scope}は利用できません。容量が回復するまで再試行しても成功しません。利用枠は消費されていません。{fallback}\n\nその間は{providers}から別のAIプロバイダーを利用できます。`,
      unsupported: `{scope}では、この{capability}モデルを利用できません。{providers}から対応モデルまたは別のAIプロバイダーを選んでください。`,
      voice_pricing_unavailable: `この音声モデルは、サブスクリプションのクレジットで利用する場合の料金が確認できていません。{providers}でご自身のOpenRouterキーを設定するか、{config}で別のモデルを選んでください。`,
      pricing_unavailable: `この{capability}モデルの費用を確認できなかったため、リクエストは送信されませんでした。しばらくしてから再試行するか、{config}で別のモデルを選択してください。`,
    },
    tiers: {
      unknown: `サブスクリプション`,
      mochi: `もち（$7/月）`,
      dango: `だんご（$12/月）`,
      taiyaki: `たい焼き（$20/月）`,
    },
    description: `TomoriBotのAI利用のためにPatreonメンバーシップを契約または連携します。`,
    sponsorship: {
      errors: {
        title: `サーバースポンサーを利用できません`,
        billing_unavailable: `このボットではサブスクリプションを利用できません。`,
        unlinked: `あなたのDiscordアカウントはまだPatreonメンバーシップにリンクされていません。/subscribe を実行してリンクしてください。`,
        inactive: `現在、サブスクリプションはアクティブではありません。`,
        inconsistent: `サブスクリプションデータに問題があるため、スポンサーは一時停止中です。後でもう一度試すか、サポートにお問い合わせください。`,
        unconfigured_tier: `あなたのサブスクリプションティアにはサーバースポンサーが含まれていません。誤りと思われる場合はサポートにお問い合わせください。`,
        exhausted: `この期間のサブスクリプション利用枠を使い切りました。`,
        missing_sponsorship: `このサーバーは現在、サブスクリプションでスポンサーされていません。`,
        model_not_allowed: `このモデルはサブスクリプションでは利用できません。プロバイダー設定で別のモデルを選んでください。`,
        exhausted_generation: `このサーバーのサブスクリプション利用枠は使い切られました。{period_end}頃に更新されます。スポンサーは /subscribe からアップグレードできます。更新を待つ間は別のAIプロバイダーを利用できます：サーバープロバイダーは /providers、個人プロバイダーは /personal providers で管理してください。`,
      },
    },
    callback: {
      success: {
        title: `Patreonリンクが完了しました`,
        message: `Patreonメンバーシップを連携しました。Discordに戻り、セットアップまたはサブスクリプションパネルで「メンバーシップを確認」を選択してください。`,
        linked_account: `連携したDiscordアカウント：{account}`,
      },
      confirm: {
        title: `Patreonリンクの確認`,
        message: `このPatreonメンバーシップをDiscordアカウント {account} に連携しますか？`,
        warning: `自分のDiscordアカウントの場合のみ続けてください。他の人から送られたリンクで続けると、その人があなたのサブスクリプション利用枠を受け取ります。`,
        link: `メンバーシップを連携`,
        cancel: `キャンセル`,
      },
      link_cancelled: {
        title: `Patreonリンクをキャンセルしました`,
        message: `何も連携されていません。メンバーシップを連携するには、自分のDiscordアカウントから /subscribe を実行してください。`,
      },
      authorization_denied: {
        title: `Patreonリンクをキャンセルしました`,
        message: `Patreonでリンクが承認されませんでした。Discordに戻り、セットアップまたはサブスクリプションパネルで「Patreonメンバーシップを連携」を選択してもう一度お試しください。`,
      },
      missing_code: {
        title: `Patreonリンクに失敗しました`,
        message: `Patreonの応答に認可コードが含まれていませんでした。Discordに戻って /subscribe をもう一度試してください。`,
      },
      invalid_state: {
        title: `Patreonリンクに失敗しました`,
        message: `リンク状態が無効でした。Discordに戻って新しい /subscribe リンクを開始してください。`,
      },
      expired_state: {
        title: `Patreonリンクの期限が切れました`,
        message: `完了前にこのリンクの期限が切れました。Discordに戻って新しい /subscribe リンクを開始してください。`,
      },
      state_replay: {
        title: `Patreonリンクは使用済みです`,
        message: `このリンクはすでに使用されたか、無効になっています。Discordに戻って新しい /subscribe リンクを開始してください。`,
      },
      invalid_payload: {
        title: `Patreonリンクに失敗しました`,
        message: `Patreonから不完全なメンバーシップデータが返されました。後でDiscordに戻って /subscribe をもう一度試してください。`,
      },
      unlinked_membership: {
        title: `対象のPatreonメンバーシップがありません`,
        message: `このPatreonアカウントには対象メンバーシップがありません。Patreonでメンバーシップを選択してからDiscordに戻り、「メンバーシップを確認」を選択してください。`,
      },
      wrong_campaign: {
        title: `Patreonキャンペーンが違います`,
        message: `このPatreonメンバーシップはTomoriBotのPatreonページのものではありません。サブスクリプションの利用は付与されませんでした。`,
      },
      inactive: {
        title: `Patreonメンバーシップが非アクティブです`,
        message: `このPatreonメンバーシップは現在アクティブではありません。サブスクリプションの利用は付与されませんでした。`,
      },
      unconfigured_tier: {
        title: `Patreonティアが未設定です`,
        message: `このPatreonティアにはTomoriBotの利用が含まれていません。サブスクリプションの利用は付与されませんでした。`,
      },
      discord_mismatch: {
        title: `Patreonアカウントが一致しません`,
        message: `このPatreonアカウントは別のDiscordアカウントに接続されています。そのアカウントから /subscribe を実行するか、Patreonで接続を変更してください。`,
      },
      patreon_unavailable: {
        title: `Patreonリンクを利用できません`,
        message: `Patreonに接続できないか、無効な応答が返されました。後でもう一度試してください。`,
      },
      server_error: {
        title: `Patreonリンクに失敗しました`,
        message: `TomoriBotはリンクを完了できませんでした。後でもう一度試してください。`,
      },
    },
  },
};
