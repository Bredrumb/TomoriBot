import { log } from "@/utils/misc/logger";
import { resolveToolsEnabled } from "@/utils/tools/toolUseGate";
import type { Message } from "discord.js";
import type { LlmRow, TomoriState } from "@/types/db/schema";
import { getCachedChannelLlm } from "@/utils/cache/channelLlmCache";
import { llmModelRepo } from "@/utils/db/repositories";
import {
  CredentialUnavailableError,
  PersonalProviderRequiredError,
  resolveCapabilityCredentials,
  resolvePersonalCapabilityCredentials,
  getResolvedCapabilityModelId,
  type ResolvedCredentials,
} from "@/utils/provider/credentialResolver";
import { applyPersonalProviderSelectionsToTomoriState } from "@/utils/provider/personalProviderRuntime";
import { isIdentityImpersonation } from "@/utils/chat/impersonationIdentity";
import { GenerationModelUnavailableError } from "@/utils/provider/generationModels";
import type { GenerationModelSelection } from "@/types/provider/generationModels";
import { withSavedProviderConfig } from "@/utils/provider/savedProviderConfig";

export async function resolveTextCredentialState(
  state: TomoriState,
  credentials: ResolvedCredentials,
  capability: "text" | "vision" = "text",
): Promise<TomoriState> {
  const modelId = getResolvedCapabilityModelId(credentials, capability);
  const model = modelId === null ? null : await llmModelRepo.loadById(modelId);
  if (!model || model.is_deprecated || model.llm_provider.toLowerCase() !== credentials.provider)
    throw new CredentialUnavailableError(credentials.provider, capability, "missing_model_id", credentials.source);
  const base = withSavedProviderConfig(state, credentials.savedConfig);
  return {
    ...base,
    llm: model,
    config: {
      ...base.config,
      llm_id: modelId,
      llm_max_output_tokens: credentials.savedConfig?.llm_max_output_tokens ?? base.config.llm_max_output_tokens,
      custom_endpoint_url: credentials.customEndpoint?.endpoint_url ?? null,
      custom_model_name: credentials.customEndpoint?.model_name ?? null,
      custom_num_ctx: credentials.customEndpoint?.num_ctx ?? null,
    },
  };
}

export async function resolveTextRouteCredentials(params: {
  state: TomoriState;
  channel: Message["channel"];
  userId: number | null;
  isUserImpersonation: boolean;
  replyAsPersona?: boolean;
  llmOverrideCodename?: string;
  llmOverrideProvider?: string;
  modelSelection?: GenerationModelSelection;
}): Promise<ResolvedCredentials> {
  if (params.replyAsPersona && params.userId === null && params.state.config.user_byok_mode) {
    throw new PersonalProviderRequiredError("text");
  }
  if (params.modelSelection) {
    return resolveCapabilityCredentials(params.state.server_id, "text", {
      userId: params.userId,
      modelSelection: params.modelSelection,
    });
  }
  if (params.userId !== null) {
    const personal = await resolvePersonalCapabilityCredentials(params.userId, "text");
    if (personal) return personal;
  }
  const textModel = await resolveServerTextModel(
    params.state,
    params.channel,
    isIdentityImpersonation(params),
    params.llmOverrideCodename,
    params.llmOverrideProvider,
    params.replyAsPersona,
  );
  return resolveCapabilityCredentials(params.state.server_id, "text", { userId: params.userId, textModel });
}

// Only personal planned routes use the personal overlay and skip the channel override.
export async function resolveRouteTextModel(params: {
  state: TomoriState;
  route: "planned" | "server";
  textCredentialSource: "server" | "personal" | "supporter";
  personalRoutingUserId: number | null;
  personalTextProvider: string | null;
  supporterFundingScope: "personal" | "server" | null;
  channel: Message["channel"];
  isUserImpersonation: boolean;
  replyAsPersona?: boolean;
  hasSceneModelSelection: boolean;
  llmOverrideCodename?: string;
  llmOverrideProvider?: string;
}): Promise<{ base: TomoriState; llm: LlmRow }> {
  if (params.hasSceneModelSelection) return { base: params.state, llm: params.state.llm };
  const usesPersonalRoute = params.textCredentialSource === "personal" || params.supporterFundingScope === "personal";
  if (params.route === "server" || !usesPersonalRoute) {
    return {
      base: params.state,
      llm: await resolveServerTextModel(
        params.state,
        params.channel,
        isIdentityImpersonation(params),
        params.llmOverrideCodename,
        params.llmOverrideProvider,
        params.replyAsPersona,
      ),
    };
  }
  const base = (
    await applyPersonalProviderSelectionsToTomoriState(
      params.state,
      params.personalRoutingUserId,
      params.personalTextProvider === "supporter",
    )
  ).tomoriState;
  if (!params.llmOverrideCodename || params.replyAsPersona) return { base, llm: base.llm };
  const provider = params.llmOverrideProvider ?? base.llm.llm_provider;
  return {
    base,
    llm:
      (await llmModelRepo.loadByProviderAndCodename(provider, params.llmOverrideCodename)) ??
      applyOverride(base.llm, params.llmOverrideCodename, params.llmOverrideProvider),
  };
}

// A codename alone preserves the current provider's endpoint so model selection does not change the connection.
function applyOverride(model: LlmRow, codename: string, provider?: string): LlmRow {
  return { ...model, llm_codename: codename, ...(provider ? { llm_provider: provider } : {}) };
}

export async function resolveServerTextModel(
  state: TomoriState,
  channel: Message["channel"],
  isUserImpersonation: boolean,
  overrideCodename?: string,
  overrideProvider?: string,
  requireRegisteredOverride = false,
): Promise<LlmRow> {
  const channelModel = isUserImpersonation
    ? null
    : await getCachedChannelLlm(state.server_id, channel.id, channel.isThread() ? channel.parentId : null);
  const model = isUserImpersonation ? state.llm : (state.persona_llm ?? channelModel ?? state.llm);
  const provider = overrideProvider ?? model.llm_provider;
  if (!overrideCodename) return model;
  if (!requireRegisteredOverride && overrideCodename === model.llm_codename && provider === model.llm_provider)
    return model;
  const override = await llmModelRepo.loadByProviderAndCodename(provider, overrideCodename);
  if (requireRegisteredOverride && (!override || override.is_deprecated)) throw new GenerationModelUnavailableError();
  return override ?? applyOverride(model, overrideCodename, overrideProvider);
}

export function resolveEffectivePersona(
  persona: TomoriState,
  isRpChannel: boolean,
  disableAllTools: boolean,
): TomoriState {
  // Zero RP emoji/sticker flags before `has_tools=false` so context builders skip DB fallbacks and the sticker
  // tool stays unregistered.
  const rpBasePersona = isRpChannel
    ? {
        ...persona,
        config: { ...persona.config, emoji_usage_enabled: false, sticker_usage_enabled: false },
      }
    : persona;
  return disableAllTools && rpBasePersona.llm.has_tools
    ? { ...rpBasePersona, llm: { ...rpBasePersona.llm, has_tools: false } }
    : rpBasePersona;
}

// Prompt state must re-narrow has_tools against server and turn switches, because channel or persona model rows
// bypass the narrowing persona cache.
export async function resolvePromptPersona(
  params: Omit<Parameters<typeof resolveRouteTextModel>[0], "route">,
  disableAllTools: boolean,
): Promise<{ promptPersona: TomoriState; base: TomoriState }> {
  const effectivePersona = params.state;
  let route: Awaited<ReturnType<typeof resolveRouteTextModel>>;
  try {
    route = await resolveRouteTextModel({ ...params, route: "planned" });
  } catch (error) {
    log.warn("Could not resolve the planned text model for context assembly; gating on the persona model.", error);
    return { promptPersona: effectivePersona, base: effectivePersona };
  }
  const { llm, base } = route;
  if (llm === effectivePersona.llm) return { promptPersona: effectivePersona, base };
  const hasTools = !disableAllTools && resolveToolsEnabled({ llm, config: effectivePersona.config }, llm.has_tools);
  return { promptPersona: { ...effectivePersona, llm: { ...llm, has_tools: hasTools } }, base };
}
