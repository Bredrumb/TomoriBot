export default {
  subscribe: {
    conversion_nudge: "用`/subscribe`订阅TomoriBot，每月$7起，即可享受更稳定的服务，还能使用部分无审查模型。",
    conversion_nudge_registration_failed:
      "无需自备API密钥或端点，你就能享受更稳定的服务，还能使用部分无审查模型。用`/subscribe`订阅TomoriBot，每月$7起。",
    request: {
      title: `订阅访问`,
      allowance_title: `配额不足`,
      minimum_balance_title: `模型配额要求`,
      model_unknown: `此模型`,
      minimum_balance: `剩余配额不足以让{model}开始生成图像或视频。你仍可以用其他模型使用剩下的配额。请在{config}中选择一个。{fallback}`,
      minimum_balance_reason: `剩余配额不足以让{model}开始生成图像或视频。请在{config}中选择其他模型来使用剩下的配额。`,
      scope: {
        personal: `你的订阅`,
        server: `此服务器的订阅`,
      },
      capabilities: {
        text: `文本`,
        vision: `图像分析`,
        image: `图像生成`,
        video: `视频生成`,
        voice: `语音生成`,
        decision: `Decision`,
        embedding: `嵌入`,
      },
      renewal: `配额将在{period_end}更新。`,
      renewal_unknown: `请在{subscription}中查看下一次续期时间。`,
      allowance_reason: `{scope}的剩余配额不足以处理此请求。{renewal}`,
      capacity_reason: `由于TomoriBot订阅服务的容量不足，{scope}无法完成此请求。`,
      fallback_failed: `配置的备用模型均无法完成此请求。`,
      exhausted: `{scope}的剩余配额不足以处理此请求。{renewal} {fallback}\n\n订阅者可以通过{subscription}选择更高档位。等待期间，你也可以通过{providers}使用其他AI提供方。`,
      retry_at: `请在{retry_at}重试。`,
      retry_later: `请几分钟后重试。`,
      capacity: `由于TomoriBot的订阅服务负载已满，{scope}暂时不可用。你的配额未受影响。{retry} {fallback}\n\n你也可以通过{providers}使用其他AI提供方。`,
      capacity_unavailable: `由于TomoriBot的订阅服务容量耗尽，{scope}不可用，且在服务恢复前重试无效。你的配额未受影响。{fallback}\n\n在此期间，你可以通过{providers}使用其他AI提供方。`,
      unsupported: `{scope}无法使用此{capability}模型。请选择受支持的模型，或通过{providers}使用其他AI提供方。`,
      voice_pricing_unavailable: `这个语音模型的价格尚未核实，暂时无法使用订阅额度。请在{providers}中使用你自己的OpenRouter密钥，或在{config}中选择其他模型。`,
      pricing_unavailable: `TomoriBot无法查询此{capability}模型的费用，因此未发送请求。请稍后重试，或在{config}中选择其他模型。`,
    },
    tiers: {
      unknown: `订阅`,
      mochi: `Mochi（$7/月）`,
      dango: `Dango（$12/月）`,
      taiyaki: `Taiyaki（$20/月）`,
    },
    description: `订阅或关联你的Patreon会员资格以获取TomoriBot AI访问权限。`,
    sponsorship: {
      errors: {
        title: `服务器赞助不可用`,
        billing_unavailable: `此机器人不提供订阅。`,
        unlinked: `你的Discord账号尚未关联Patreon会员资格。请运行 /subscribe 进行关联。`,
        inactive: `你的订阅当前未生效。`,
        inconsistent: `你的订阅数据有问题，因此赞助已暂停。请稍后重试或联系支持。`,
        unconfigured_tier: `你的订阅档位不包含服务器赞助。如果你认为有误，请联系支持。`,
        exhausted: `你的订阅配额在本周期已用完。`,
        missing_sponsorship: `此服务器当前没有订阅赞助。`,
        model_not_allowed: `此模型不适用于订阅访问。请在提供方设置中选择其他模型。`,
        exhausted_generation: `此服务器的订阅配额已用完。配额将在{period_end}左右续期。赞助者可以通过/subscribe升级。等待期间你可以使用其他AI提供方：使用/providers管理服务器提供方，或使用/personal providers管理个人提供方。`,
      },
    },
    callback: {
      success: {
        title: `Patreon关联完成`,
        message: `你的Patreon会员资格已关联。请返回Discord并在设置或订阅面板中选择「验证会员资格」。`,
        linked_account: `已关联的Discord账号：{account}`,
      },
      confirm: {
        title: `确认Patreon关联`,
        message: `要将此Patreon会员资格关联到Discord账号{account}吗？`,
        warning: `请仅在这是你自己的Discord账号时继续。发给你此链接的人会获得你的订阅配额。`,
        link: `关联会员资格`,
        cancel: `取消`,
      },
      link_cancelled: {
        title: `Patreon关联已取消`,
        message: `未进行任何关联。如需关联你的会员资格，请从你自己的Discord账号运行/subscribe。`,
      },
      authorization_denied: {
        title: `Patreon关联已取消`,
        message: `Patreon未授权本次关联。请返回Discord并在设置或订阅面板中选择「关联Patreon会员资格」以重试。`,
      },
      missing_code: {
        title: `Patreon关联失败`,
        message: `Patreon响应中未包含授权码。请返回Discord并重新尝试/subscribe。`,
      },
      invalid_state: {
        title: `Patreon关联失败`,
        message: `关联状态无效。请返回Discord并重新发起/subscribe关联。`,
      },
      expired_state: {
        title: `Patreon关联已过期`,
        message: `此关联在完成前已过期。请返回Discord并重新发起/subscribe关联。`,
      },
      state_replay: {
        title: `Patreon关联已使用`,
        message: `此链接已被使用或不再有效。请返回Discord并重新发起/subscribe关联。`,
      },
      invalid_payload: {
        title: `Patreon关联失败`,
        message: `Patreon返回的会员数据不完整。请返回Discord并稍后重试/subscribe。`,
      },
      unlinked_membership: {
        title: `没有符合资格的Patreon会员资格`,
        message: `此Patreon账号没有符合资格的会员资格。请在Patreon上选择一个会员等级，然后返回Discord并选择「验证会员资格」。`,
      },
      wrong_campaign: {
        title: `错误的Patreon创作者项目`,
        message: `此Patreon会员资格不属于TomoriBot的Patreon页面。未授予订阅访问权限。`,
      },
      inactive: {
        title: `未生效的Patreon会员资格`,
        message: `此Patreon会员资格当前未生效。未授予订阅访问权限。`,
      },
      unconfigured_tier: {
        title: `未配置的Patreon等级`,
        message: `此Patreon档位不包含TomoriBot访问权限。未授予订阅访问权限。`,
      },
      discord_mismatch: {
        title: `Patreon账号不匹配`,
        message: `此Patreon账号已连接到其他Discord账号。请从该账号运行/subscribe，或在Patreon上更改连接。`,
      },
      patreon_unavailable: {
        title: `Patreon关联不可用`,
        message: `无法连接到Patreon或收到了无效响应。请返回Discord并稍后重试。`,
      },
      server_error: {
        title: `Patreon关联失败`,
        message: `TomoriBot无法完成关联。请返回Discord并稍后重试。`,
      },
    },
  },
};
