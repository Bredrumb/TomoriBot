import type { Message } from "discord.js";

const SELF_REPLY_CHAIN_TTL_MS = 30 * 60 * 1000;
const POST_ECHO_WINDOW_MS = 60_000;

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

interface ChainedPost {
  chain: SelfReplyChainState;
  messageId: Promise<string | undefined>;
  expiresAt: number;
}

const selfReplyChainStates = new Map<string, SelfReplyChainState>();
// A queued or retried persona post is admitted again, possibly after another chain took over the channel.
const joinedSelfReplyChains = new WeakMap<Message, JoinedSelfReplyChain>();
const chainedPosts = new Map<string, ChainedPost[]>();

export function getSelfReplyChainState(channelId: string): SelfReplyChainState {
  const existing = selfReplyChainStates.get(channelId);

  if (existing && Date.now() - existing.updatedAt < SELF_REPLY_CHAIN_TTL_MS) {
    return existing;
  }

  return startSelfReplyChain(channelId, null);
}

export function createSelfReplyChain(originUserDiscId: string | null): SelfReplyChainState {
  return {
    triggerCount: 0,
    lastWasSelf: false,
    updatedAt: Date.now(),
    lastRespondedPersonaId: null,
    originUserDiscId,
  };
}

export function startSelfReplyChain(channelId: string, originUserDiscId: string | null): SelfReplyChainState {
  const chain = createSelfReplyChain(originUserDiscId);
  selfReplyChainStates.set(channelId, chain);
  return chain;
}

export function trackChainedPost(
  channelId: string,
  chain: SelfReplyChainState,
  messageId: Promise<string | undefined>,
): void {
  const now = Date.now();
  const recent = chainedPosts.get(channelId)?.filter((post) => post.expiresAt > now) ?? [];
  chainedPosts.set(channelId, [...recent, { chain, messageId, expiresAt: now + POST_ECHO_WINDOW_MS }]);
}

async function findPostedChain(message: Message): Promise<SelfReplyChainState | undefined> {
  // The gateway can echo a post before its send resolves with the message ID.
  for (const post of chainedPosts.get(message.channel.id) ?? []) {
    if ((await post.messageId) === message.id) return post.chain;
  }
  return undefined;
}

export async function joinSelfReplyChain(message: Message): Promise<JoinedSelfReplyChain | undefined> {
  const joined = joinedSelfReplyChains.get(message);
  if (joined) return joined;

  const current = getSelfReplyChainState(message.channel.id);
  const currentOrigin = current.originUserDiscId;
  const posted = await findPostedChain(message);
  const originUserDiscId = posted ? posted.originUserDiscId : currentOrigin;
  if (!originUserDiscId) return undefined;
  const joining = { chain: posted ?? current, originUserDiscId };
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
