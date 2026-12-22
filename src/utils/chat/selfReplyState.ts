import type { Message } from "discord.js";
import {
  classifyDiscordDeliveryFailure,
  type DiscordDeliveryFailureKind,
} from "@/utils/discord/webhook/deliveryOutcome";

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

type PostOutcome = { id: string } | DiscordDeliveryFailureKind;

const selfReplyChainStates = new Map<string, SelfReplyChainState>();
// A queued or retried persona post is admitted again, possibly after another chain took over the channel.
const joinedSelfReplyChains = new WeakMap<Message, JoinedSelfReplyChain>();
const pendingPosts = new Map<string, Set<Promise<PostOutcome>>>();
const confirmedPosts = new Map<string, SelfReplyChainState>();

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

export function rememberChainedPost(messageId: string, chain: SelfReplyChainState): void {
  confirmedPosts.set(messageId, chain);
  setTimeout(() => confirmedPosts.delete(messageId), POST_ECHO_WINDOW_MS).unref();
}

export function trackChainedPost(channelId: string, chain: SelfReplyChainState, delivery: Promise<PostOutcome>): void {
  const pending = pendingPosts.get(channelId) ?? new Set<Promise<PostOutcome>>();
  const outcome = delivery.catch(classifyDiscordDeliveryFailure);
  pending.add(outcome);
  pendingPosts.set(channelId, pending);
  const forget = () => {
    pending.delete(outcome);
    if (!pending.size) pendingPosts.delete(channelId);
  };
  void outcome.then((result) => {
    if (typeof result !== "string") rememberChainedPost(result.id, chain);
    if (result === "unconfirmed") setTimeout(forget, POST_ECHO_WINDOW_MS).unref();
    else forget();
  });
}

export async function joinSelfReplyChain(message: Message): Promise<JoinedSelfReplyChain | undefined> {
  const joined = joinedSelfReplyChains.get(message);
  if (joined) return joined;

  const current = getSelfReplyChainState(message.channel.id);
  const currentOrigin = current.originUserDiscId;
  let posted = confirmedPosts.get(message.id);
  const pending = pendingPosts.get(message.channel.id);
  // The gateway can echo a post before its send resolves with the message ID.
  if (!posted && pending) {
    const outcomes = await Promise.all(pending);
    posted = confirmedPosts.get(message.id);
    if (!posted && outcomes.includes("unconfirmed")) return undefined;
  }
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
