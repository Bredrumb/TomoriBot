export default {
  subscribe: {
    conversion_nudge:
      "用 `/subscribe` 訂閱TomoriBot，每月$7起，即可享有更穩定的服務，還能使用部分無審查模型。",
    conversion_nudge_registration_failed:
      "無須自備API金鑰或端點，就能享有更穩定的服務，還能使用部分無審查模型。用 `/subscribe` 訂閱TomoriBot，每月$7起。",
    request: {
      title: `訂閱存取`,
      allowance_title: `配額不足`,
      minimum_balance_title: `模型配額要求`,
      model_unknown: `此模型`,
      minimum_balance: `剩餘配額不足以讓{model}開始生成圖像或影片。你仍可以用其他模型使用剩下的配額。請在{config}中選擇一個。{fallback}`,
      minimum_balance_reason: `剩餘配額不足以讓{model}開始生成圖像或影片。請在{config}中選擇其他模型來使用剩下的配額。`,
      scope: {
        personal: `你的訂閱`,
        server: `此伺服器的訂閱`,
      },
      capabilities: {
        text: `文字`,
        vision: `圖像分析`,
        image: `圖像生成`,
        video: `影片生成`,
        voice: `語音生成`,
        decision: `Decision`,
        embedding: `嵌入`,
      },
      renewal: `配額將於{period_end}續期。`,
      renewal_unknown: `請在{subscription}中查看下次續期時間。`,
      allowance_reason: `{scope}的剩餘配額不足以處理此請求。{renewal}`,
      capacity_reason: `由於TomoriBot訂閱服務的容量不足，{scope}無法完成此請求。`,
      fallback_failed: `設定的備用模型皆無法完成此請求。`,
      exhausted: `{scope}的剩餘配額不足以處理此請求。{renewal} {fallback}\n\n訂閱者可以透過{subscription}選擇更高的方案。等待期間，你也可以透過{providers}使用其他AI供應商。`,
      retry_at: `請於{retry_at}再試。`,
      retry_later: `請幾分鐘後再試。`,
      capacity: `由於TomoriBot的訂閱服務負載已滿，{scope}暫時無法使用。你的配額未受影響。{retry} {fallback}\n\n你也可以透過{providers}使用其他AI供應商。`,
      capacity_unavailable: `由於TomoriBot的訂閱服務容量耗盡，{scope}無法使用，且在服務恢復前重試無效。你的配額未受影響。{fallback}\n\n在此期間，你可以透過{providers}使用其他AI供應商。`,
      unsupported: `{scope}無法使用此{capability}模型。請選擇受支援的模型，或透過{providers}使用其他AI供應商。`,
      voice_pricing_unavailable: `這個語音模型的訂閱額度費率尚未確認。請在{providers}使用你自己的OpenRouter金鑰，或在{config}選擇其他模型。`,
      pricing_unavailable: `TomoriBot無法查詢此{capability}模型的費用，因此未發送請求。請稍後再試，或在{config}中選擇其他模型。`,
    },
    tiers: {
      unknown: `訂閱`,
      mochi: `Mochi（$7/月）`,
      dango: `Dango（$12/月）`,
      taiyaki: `Taiyaki（$20/月）`,
    },
    description: `訂閱或連結你的Patreon會員資格以取得TomoriBot AI存取權限。`,
    sponsorship: {
      errors: {
        title: `無法使用伺服器贊助`,
        billing_unavailable: `此機器人不提供訂閱。`,
        unlinked: `你的Discord帳號尚未連結Patreon會員資格。請執行 /subscribe 進行連結。`,
        inactive: `你的訂閱目前未啟用。`,
        inconsistent: `你的訂閱資料有問題，因此贊助已暫停。請稍後再試或聯絡支援。`,
        unconfigured_tier: `你的訂閱方案不包含伺服器贊助。如果你認為這有誤，請聯絡支援。`,
        exhausted: `你的訂閱配額在本週期已用完。`,
        missing_sponsorship: `此伺服器目前沒有訂閱贊助。`,
        model_not_allowed: `此模型不適用於訂閱存取。請在供應商設定中選擇其他模型。`,
        exhausted_generation: `此伺服器的訂閱配額已用完。配額將在{period_end}左右續期。贊助者可以透過/subscribe升級。等待期間你可以使用其他AI供應商：使用/providers管理伺服器供應商，或使用/personal providers管理個人供應商。`,
      },
    },
    callback: {
      success: {
        title: `Patreon連結完成`,
        message: `你的Patreon會員資格已連結。請返回Discord並在設定或訂閱面板中選擇「驗證會員資格」。`,
        linked_account: `已連結的Discord帳號：{account}`,
      },
      confirm: {
        title: `確認Patreon連結`,
        message: `要將此Patreon會員資格連結至Discord帳號{account}嗎？`,
        warning: `請僅在這是你的Discord帳號時繼續。傳送此連結給你的人將會取得你的訂閱配額。`,
        link: `連結會員資格`,
        cancel: `取消`,
      },
      link_cancelled: {
        title: `Patreon連結已取消`,
        message: `未進行任何連結。若要連結你的會員資格，請從你自己的Discord帳號執行/subscribe。`,
      },
      authorization_denied: {
        title: `Patreon連結已取消`,
        message: `Patreon未授權本次連結。請返回Discord並在設定或訂閱面板中選擇「連結Patreon會員資格」以重試。`,
      },
      missing_code: {
        title: `Patreon連結失敗`,
        message: `Patreon回應中未包含授權碼。請返回Discord並重新嘗試/subscribe。`,
      },
      invalid_state: {
        title: `Patreon連結失敗`,
        message: `連結狀態無效。請返回Discord並重新發起/subscribe連結。`,
      },
      expired_state: {
        title: `Patreon連結已過期`,
        message: `此連結在完成前已過期。請返回Discord並重新發起/subscribe連結。`,
      },
      state_replay: {
        title: `Patreon連結已使用`,
        message: `此連結已被使用或已失效。請返回Discord並重新發起/subscribe連結。`,
      },
      invalid_payload: {
        title: `Patreon連結失敗`,
        message: `Patreon傳回的會員資料不完整。請返回Discord並稍後重試/subscribe。`,
      },
      unlinked_membership: {
        title: `沒有符合資格的Patreon會員資格`,
        message: `此Patreon帳號沒有符合資格的會員資格。請在Patreon上選擇一個會員方案，然後返回Discord並選擇「驗證會員資格」。`,
      },
      wrong_campaign: {
        title: `錯誤的Patreon創作者專案`,
        message: `此Patreon會員資格不屬於TomoriBot的Patreon頁面。未授予訂閱存取權限。`,
      },
      inactive: {
        title: `未生效的Patreon會員資格`,
        message: `此Patreon會員資格目前未啟用。未授予訂閱存取權限。`,
      },
      unconfigured_tier: {
        title: `未設定的Patreon方案`,
        message: `此Patreon方案不包含TomoriBot存取權限。未授予訂閱存取權限。`,
      },
      discord_mismatch: {
        title: `Patreon帳號不相符`,
        message: `此Patreon帳號已連結至其他Discord帳號。請從該帳號執行/subscribe，或在Patreon上變更連結。`,
      },
      patreon_unavailable: {
        title: `Patreon連結無法使用`,
        message: `無法連線至Patreon或收到無效回應。請返回Discord並稍後再試。`,
      },
      server_error: {
        title: `Patreon連結失敗`,
        message: `TomoriBot無法完成連結。請返回Discord並稍後再試。`,
      },
    },
  },
};
