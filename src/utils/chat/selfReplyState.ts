import type { Message } from "discord.js";

const SELF_REPLY_CHAIN_TTL_MS = 30 * 60 * 1000;
export interface SelfReplyChainState {
  triggerCount: number;
  lastWasSelf: boolean;
  updatedAt: number;
  lastRespondedPersonaId: number | null;
  originUserDiscId: string | null;
}

interface JoinedSelfReplyChain {
  chain: SelfReplyChainState;
  originUserDiscId: string;
}

const selfReplyChainStates = new Map<string, SelfReplyChainState>();
// A queued or retried persona post is admitted again, possibly after another chain took over the channel.
const joinedSelfReplyChains = new WeakMap<Message, JoinedSelfReplyChain>();

export function getSelfReplyChainState(channelId: string): SelfReplyChainState {
  const existing = selfReplyChainStates.get(channelId);

  if (existing && Date.now() - existing.updatedAt < SELF_REPLY_CHAIN_TTL_MS) {
    return existing;
  }

  return startSelfReplyChain(channelId, null);
}

export function startSelfReplyChain(channelId: string, originUserDiscId: string | null): SelfReplyChainState {
  const chain: SelfReplyChainState = {
    triggerCount: 0,
    lastWasSelf: false,
    updatedAt: Date.now(),
    lastRespondedPersonaId: null,
    originUserDiscId,
  };
  selfReplyChainStates.set(channelId, chain);
  return chain;
}

export function joinSelfReplyChain(message: Message): JoinedSelfReplyChain | undefined {
  const joined = joinedSelfReplyChains.get(message);
  if (joined) return joined;

  const chain = getSelfReplyChainState(message.channel.id);
  if (!chain.originUserDiscId) return undefined;
  const joining = { chain, originUserDiscId: chain.originUserDiscId };
  joinedSelfReplyChains.set(message, joining);
  return joining;
}

export function getMessageSelfReplyChain(message: Message): SelfReplyChainState {
  return joinedSelfReplyChains.get(message)?.chain ?? getSelfReplyChainState(message.channel.id);
}

export function resumeSelfReplyChain(
  channelId: string,
  chain: SelfReplyChainState,
  originUserDiscId: string | null,
): SelfReplyChainState {
  chain.originUserDiscId = originUserDiscId;
  chain.updatedAt = Date.now();
  selfReplyChainStates.set(channelId, chain);
  return chain;
}

export function updateSelfReplyChainState(channelId: string, isSelfMessage: boolean): SelfReplyChainState {
  const state = getSelfReplyChainState(channelId);
  state.updatedAt = Date.now();

  if (!isSelfMessage) {
    state.originUserDiscId = null;
    return state;
  }

  if (!state.lastWasSelf) {
    state.lastWasSelf = true;
  }

  return state;
}
