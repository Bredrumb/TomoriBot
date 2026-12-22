// locales/en-US/commands/subscribe.ts

export default {
  subscribe: {
    conversion_nudge:
      "For more reliable service and access to select uncensored models, subscribe to TomoriBot with `/subscribe` from $7/month.",
    conversion_nudge_registration_failed:
      "Get more reliable service and access to select uncensored models without your own API key or endpoint. Subscribe to TomoriBot with `/subscribe` from $7/month.",
    request: {
      title: `Subscription Access`,
      allowance_title: `Not Enough Allowance`,
      minimum_balance_title: `Model Allowance Requirement`,
      model_unknown: `This model`,
      minimum_balance: `{model} needs more allowance left than you have to start an image or video generation. You can still use what's left with another model. Choose one in {config}. {fallback}`,
      minimum_balance_reason: `{model} needs more allowance left than you have to start an image or video generation. Choose another model in {config} to use what's left.`,
      scope: {
        personal: `Your subscription`,
        server: `This server's subscription`,
      },
      capabilities: {
        text: `text`,
        vision: `image analysis`,
        image: `image generation`,
        video: `video generation`,
        voice: `voice generation`,
        decision: `Decision`,
        embedding: `embedding`,
      },
      renewal: `The allowance renews {period_end}.`,
      renewal_unknown: `Check {subscription} for the next renewal.`,
      allowance_reason: `{scope} does not have enough allowance remaining for this request. {renewal}`,
      capacity_reason: `{scope} could not complete this request because TomoriBot's subscription service is at capacity.`,
      fallback_failed: `No configured fallback could complete this request.`,
      exhausted: `{scope} does not have enough allowance remaining for this request. {renewal} {fallback}\n\nThe subscriber can choose a higher tier through {subscription}. You can also use another AI provider through {providers} while waiting.`,
      retry_at: `Try again {retry_at}.`,
      retry_later: `Try again in a few minutes.`,
      capacity: `{scope} is temporarily unavailable because TomoriBot's subscription service is at capacity. Your allowance is unaffected. {retry} {fallback}\n\nYou can also use another AI provider through {providers}.`,
      capacity_unavailable: `{scope} is unavailable because TomoriBot's subscription service is out of capacity, and retrying will not help until it is restored. Your allowance is unaffected. {fallback}\n\nYou can use another AI provider through {providers} in the meantime.`,
      unsupported: `{scope} cannot use this {capability} model. Choose a supported model or another AI provider through {providers}.`,
      voice_pricing_unavailable: `This speech model has no verified price for subscription credit. Use your own OpenRouter key in {providers} or choose another model in {config}.`,
      pricing_unavailable: `TomoriBot could not check the cost of this {capability} model. Try again later, choose another model in {config}, or use your own API key.`,
    },
    tiers: {
      unknown: `Subscription`,
      mochi: `Mochi ($7/month)`,
      dango: `Dango ($12/month)`,
      taiyaki: `Taiyaki ($20/month)`,
    },
    description: `Subscribe or link your Patreon membership for TomoriBot AI access.`,
    sponsorship: {
      errors: {
        title: `Server Sponsorship Unavailable`,
        billing_unavailable: `Subscriptions are not available on this bot.`,
        unlinked: `Your Discord account is not linked to a Patreon membership yet. Run /subscribe to link it.`,
        inactive: `Your subscription is not active right now.`,
        inconsistent: `Something is wrong with your subscription data, so sponsoring is paused. Try again later or contact support.`,
        unconfigured_tier: `Your subscription tier does not include server sponsorship. Contact support if this seems wrong.`,
        exhausted: `Your subscription allowance is used up for this period.`,
        missing_sponsorship: `This server is not sponsored by a subscription right now.`,
        model_not_allowed: `This model is unavailable for subscription access. Choose another model in your provider settings.`,
        exhausted_generation: `This server's subscription allowance is used up. It renews around {period_end}. The sponsor can upgrade through /subscribe. You can use another AI provider while waiting: manage server providers with /providers or personal providers with /personal providers.`,
      },
    },
    callback: {
      success: {
        title: `Patreon link complete`,
        message: `Your Patreon membership was linked. Return to Discord and choose Verify Membership in your setup or subscription panel.`,
        linked_account: `Linked Discord account: {account}`,
      },
      confirm: {
        title: `Confirm Patreon link`,
        message: `Link this Patreon membership to the Discord account {account}?`,
        warning: `Continue only if this is your Discord account. Someone who sent you this link would receive your Subscription allowance.`,
        link: `Link membership`,
        cancel: `Cancel`,
      },
      link_cancelled: {
        title: `Patreon link cancelled`,
        message: `Nothing was linked. To link your membership, run /subscribe from your own Discord account.`,
      },
      authorization_denied: {
        title: `Patreon link cancelled`,
        message: `Patreon did not authorize the link. Return to Discord and choose Link Patreon Membership in your setup or subscription panel to try again.`,
      },
      missing_code: {
        title: `Patreon link failed`,
        message: `The Patreon response did not include an authorization code. Return to Discord and try /subscribe again.`,
      },
      invalid_state: {
        title: `Patreon link failed`,
        message: `The link state was invalid. Return to Discord and start a fresh /subscribe link.`,
      },
      expired_state: {
        title: `Patreon link expired`,
        message: `This link expired before it was completed. Return to Discord and start a fresh /subscribe link.`,
      },
      state_replay: {
        title: `Patreon link already used`,
        message: `This link was already used or is no longer valid. Return to Discord and start a fresh /subscribe link.`,
      },
      invalid_payload: {
        title: `Patreon link failed`,
        message: `Patreon returned incomplete membership data. Return to Discord and try /subscribe again later.`,
      },
      unlinked_membership: {
        title: `No eligible Patreon membership`,
        message: `This Patreon account does not have an eligible membership. Choose a membership on Patreon, then return to Discord and choose Verify Membership.`,
      },
      wrong_campaign: {
        title: `Wrong Patreon campaign`,
        message: `This Patreon membership is not for TomoriBot's Patreon page. No subscription access was granted.`,
      },
      inactive: {
        title: `Inactive Patreon membership`,
        message: `This Patreon membership is not currently active. No subscription access was granted.`,
      },
      unconfigured_tier: {
        title: `Patreon tier not configured`,
        message: `This Patreon tier does not include TomoriBot access. No subscription access was granted.`,
      },
      discord_mismatch: {
        title: `Patreon account mismatch`,
        message: `This Patreon account is connected to a different Discord account. Run /subscribe from that account, or change the connection on Patreon.`,
      },
      patreon_unavailable: {
        title: `Patreon link unavailable`,
        message: `Patreon could not be reached or returned an invalid response. Return to Discord and try again later.`,
      },
      server_error: {
        title: `Patreon link failed`,
        message: `TomoriBot could not finish the link. Return to Discord and try again later.`,
      },
    },
  },
};
