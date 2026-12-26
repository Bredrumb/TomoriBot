import { StreamUiUpdater } from "@/utils/discord/stream/uiUpdater";
import { createDefaultStreamState } from "@/types/stream/types";
import type { StreamContext } from "@/types/stream/interfaces";
import { ToolRegistry } from "@/tools/toolRegistry";
import type { LLMProvider, StreamResult } from "@/types/provider/interfaces";
import type { ToolResult } from "@/types/tool/interfaces";
import type { ChatTurnContext, ToolHistoryEntry } from "@/utils/chat/types";
import { createExpressionDeliveryState } from "@/utils/chat/expressionDelivery";
import { runToolLoop } from "@/utils/chat/toolLoop";
import { PermissionFlagsBits, REST, type ButtonInteraction } from "discord.js";
import { afterEach, beforeAll, expect, it, mock, spyOn } from "bun:test";
import { Collection, MessageFlags, type EmbedBuilder, type Message, type Webhook } from "discord.js";
import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import * as notices from "@/utils/discord/minimalNoticeBodies";
import type { ConditioningPost } from "@/utils/conditioning/conditioningEmbed";
import { buildConditioningRouteId } from "@/utils/discord/conditioningPanelCatalog";
import { createConditioningInteractionRoute } from "@/utils/discord/interactions/conditioningRoutes";
import { InteractionRouteRegistry } from "@/utils/discord/interactions/routeRegistry";
import { buildRestrictedErrorDetail } from "@/utils/discord/stream/errorUi";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { ConditioningInteractionTool } from "@/tools/functionCalls/conditioningInteractionTool";
import type { ToolContext } from "@/types/tool/interfaces";
import * as personaCache from "@/utils/cache/tomoriStateCache";
import * as userCache from "@/utils/cache/userCache";
import * as targetResolver from "@/utils/discord/targetResolver";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import * as spotlightCache from "@/utils/cache/personalSpotlightCache";
import * as chat from "@/events/messageCreate/tomoriChat";
import { conditioningMemoryRepository } from "@/utils/db/repositories/ConditioningMemoryRepository";
import { personaJailRepository } from "@/utils/db/repositories/PersonaJailRepository";
import { isBuiltInToolAvailable } from "@/tools/availability";
import { getAutonomousDeliberateToolNames } from "@/utils/tools/deliberateToolMode";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createPersona } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";
import { createRouteInteraction } from "../../helpers/routeInteraction";
import * as lifecycle from "@/utils/discord/webhook/lifecycle";
import * as identity from "@/utils/discord/webhook/identity";
import { clearPersonaAppearances, getPersonaAppearance } from "@/utils/cache/personaAppearanceCacheStore";
import { buildPersonaSpriteContextItem } from "@/utils/text/context/personaSprites";
import { clearPersonaSpriteCache, setPersonaSpriteCache } from "@/utils/cache/personaSpriteCacheStore";
import { clearPersonaSpriteMessageCache } from "@/utils/cache/personaSpriteMessageCache";
import { personaSpriteMessageRepository } from "@/utils/db/repositories/PersonaSpriteMessageRepository";
import {
  clearAllChannelDeliveryContinuity,
  getChannelLastDelivery,
  recordChannelDeliveredWebhookIdentity,
} from "@/utils/discord/stream/channelDeliveryContinuity";

beforeAll(initializeLocalizer);
const spies: { mockRestore(): void }[] = [];
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  clearAllChannelDeliveryContinuity();
  clearPersonaAppearances();
  clearPersonaSpriteCache();
  clearPersonaSpriteMessageCache();
});
function track<T extends { mockRestore(): void }>(spy: T): T {
  spies.push(spy);
  return spy;
}

const CHANNEL = "channel";
const ACTOR_ID = 1;

function fixture(targetType: "persona" | "user" = "persona") {
  const actor = createPersona({
    persona_id: ACTOR_ID,
    persona_nickname: "Juno",
    webhook_avatar_url: "https://example.com/juno.png",
    config: { conditioning_interactions_enabled: true, imagegen_enabled: false },
  });
  const target = {
    ...createPersona({ persona_lineage_id: 102, persona_nickname: "Mirri", is_alter: true }),
    persona_id: 2,
  };
  const invoker = {
    id: "123456789012345678",
    user: { username: "Bau", bot: false },
    roles: { cache: new Collection() },
  };
  const guild = {
    id: "guild",
    members: { me: { id: "bot", displayAvatarURL: () => undefined }, fetch: async () => invoker },
  };
  const delivered: Message[] = [];
  const channel: Record<string, unknown> = {
    id: CHANNEL,
    client: { user: { id: "bot" }, rest: new REST() },
    guildId: guild.id,
    lastMessageId: null as string | null,
    guild,
    isThread: () => false,
    fetchWebhooks: mock(),
    createWebhook: mock(),
    permissionsFor: () => ({ has: () => true }),
    send: mock(async () => {
      const id = `14000000000000000${delivered.length + 10}`;
      const message = {
        id,
        channelId: CHANNEL,
        url: `https://discord.com/channels/guild/channel/${id}`,
        webhookId: null,
        channel,
        author: { id: "bot", bot: true },
      } as unknown as Message;
      delivered.push(message);
      return message;
    }),
  };
  channel.parent = channel;
  const context = {
    client: {},
    channel,
    guildId: guild.id,
    tomoriState: actor,
    activePersonaId: ACTOR_ID,
    deliveryMode: "persona",
    locale: "en-US",
    provider: "google",
    userId: invoker.id,
    streamContext: { disableYouTubeProcessing: false },
  } as unknown as ToolContext;
  track(spyOn(personaCache, "getCachedAllPersonas").mockResolvedValue([actor, target]));
  track(
    spyOn(targetResolver, "resolveIdentityTarget").mockResolvedValue(
      targetType === "persona"
        ? {
            status: "resolved",
            targetType: "persona",
            persona: target,
            displayLabel: target.persona_nickname,
          }
        : {
            status: "resolved",
            targetType: "user",
            targetId: "223456789012345678",
            displayLabel: "Mirri",
            isBridgeUser: false,
            source: "conversation",
          },
    ),
  );
  const whitelist = {
    isTriggerAllowed: true,
    hasActivePersonaWhitelist: false,
    whitelistedPersonaIds: [],
    restrictedPersonaIds: [],
    hasActiveWhitelist: false,
    hasActiveChannelWhitelist: false,
    isChannelWhitelisted: false,
    hasActiveRoleWhitelist: false,
    isRoleWhitelisted: false,
    hasChannelCooldownOverride: false,
  };
  const whitelistSpy = track(spyOn(whitelistCache, "getCachedWhitelistStatus").mockResolvedValue(whitelist));
  track(spyOn(spotlightCache, "getCachedPersonalSpotlightStatus").mockResolvedValue(null));
  const record = track(
    spyOn(conditioningMemoryRepository, "recordEvent").mockResolvedValue({
      server_id: actor.server_id,
      persona_lineage_id: 102,
      conditioning_type: "reward",
      action_key: "feed",
      reason_text: "sharing snacks",
      reason_normalized: "sharing snacks",
      user_id: null,
      actor_persona_id: 1,
      count: 1,
    }),
  );
  const queued = track(spyOn(chat, "tomoriChat").mockResolvedValue("queued"));
  const recordNotice = track(spyOn(notices, "recordMinimalNoticeRef").mockResolvedValue(undefined));
  track(spyOn(chat, "suppressNextSelfReply").mockImplementation(() => undefined));
  return {
    context,
    actor,
    target,
    channel: channel as unknown as {
      id: string;
      lastMessageId: string | null;
      isThread: () => boolean;
      send: ReturnType<typeof mock>;
    },
    message: delivered[0],
    delivered,
    record,
    recordNotice,
    queued,
    whitelistSpy,
    whitelist,
  };
}

function spriteRow(isIdentity = false) {
  return {
    sprite_id: 3,
    persona_id: ACTOR_ID,
    sprite_name: "shy",
    sprite_key: "shy",
    avatar_url: "https://example.com/shy.png",
    usage_instructions: "",
    is_identity: isIdentity,
  };
}

function webhookFixture() {
  const messages: Array<Record<string, unknown>> = [];
  const webhook = {
    id: "sprite-webhook",
    channelId: CHANNEL,
    guildId: "guild",
    token: "fixture",
    client: { rest: new REST() },
    send: mock(async (payload: Record<string, unknown>) => {
      messages.push(payload);
      return {
        id: `1400000000000000002`,
        channelId: CHANNEL,
        url: "https://discord.com/channels/guild/channel/1400000000000000002",
        webhookId: webhook.id,
        channel: {},
        author: {},
      };
    }),
  };
  track(spyOn(lifecycle, "getOrCreateWebhook").mockResolvedValue({ webhook: webhook as unknown as Webhook }));
  track(
    spyOn(identity, "resolvePersonaWebhookIdentity").mockImplementation(async (persona) => ({
      username: persona.persona_nickname,
      avatarUrl: persona.webhook_avatar_url ?? undefined,
    })),
  );
  track(spyOn(personaSpriteMessageRepository, "record").mockResolvedValue(true));
  track(spyOn(personaSpriteMessageRepository, "pruneOlderThanDays").mockResolvedValue(0));
  return { webhook, messages };
}

function queuedEvent(queued: ReturnType<typeof spyOn>, call: number): string {
  const args = (queued.mock.calls[call][0] ?? {}) as unknown as Record<string, unknown>;
  const item = (args.injectedContextItems as Array<{ parts: Array<{ text?: string }> }>)[0];
  return item.parts[0].text ?? "";
}

it.each([
  "hug",
  "jail",
  "pardon",
])("illustrates %s and keeps the reason in the modal and the queued event", async (action) => {
  const f = fixture();
  f.actor.config.imagegen_enabled = true;
  const source = { provider: "google", model: "illustrator" };
  const reason = "sharing snacks";
  const generate = track(
    spyOn(GenerateImageTool.prototype, "generate").mockImplementation(async (input) => {
      if ("build" in input)
        input.build({
          source: "server",
          kind: "image",
          modelId: 1,
          name: source.model,
          provider: source.provider,
          providerLabel: "Google",
          purpose: "Illustrations",
          enabled: true,
          textToImage: true,
          imageToImage: false,
          inpaint: false,
          outpaint: false,
          negativePrompt: false,
        });
      return {
        buffer: Buffer.from("drawing"),
        filename: "art.png",
        source,
        prompt: action,
        metricKey: source.model,
        referencedIdentities: [],
      };
    }),
  );
  const result = await new ConditioningInteractionTool().execute({ target: "Mirri", action, reason }, f.context);
  expect(result.data).toMatchObject({ image_attached: true, ...source });
  expect(f.queued.mock.calls[0][0].conditioningInteraction?.textOnly).toBe(true);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(f.channel.send).toHaveBeenCalledTimes(1);
  const post = f.channel.send.mock.calls[0][0] as ConditioningPost;
  const embed = post.embeds[0].data;
  expect(embed.image?.url).toBe("attachment://art.png");
  expect(post.files?.[0].name).toBe("art.png");
  expect(embed.description).not.toContain(reason);
  const locale = "en-US";
  expect(embed.footer?.text).toBe(
    localizedCopy(
      locale,
      action === "jail" ? "commands.conditioning.shared.punish_footer" : "commands.conditioning.shared.reward_footer",
      { bot: "Mirri" },
    ),
  );
  expect(post.components?.[0].toJSON().components).toMatchObject([
    { custom_id: buildConditioningRouteId({ action: "reason", locale }) },
    { custom_id: buildConditioningRouteId({ action: "stand-in", locale, subject: "persona" }) },
  ]);
  expect(f.recordNotice).toHaveBeenCalledTimes(1);
  expect(f.recordNotice).toHaveBeenCalledWith(f.delivered[0].id, {
    kind: "generation",
    source: { ...source, interactionReason: reason },
    prompt: action,
  });
  expect(f.record).toHaveBeenCalledTimes(1);
  expect(f.queued).toHaveBeenCalledTimes(1);
  expect(queuedEvent(f.queued, 0)).toContain(reason);
});

it.each(["jail", "pardon"])("plays out %s without granting the tool server manager powers", async (action) => {
  const f = fixture();
  const jail = track(spyOn(personaJailRepository, "jail").mockResolvedValue({ created: true, releaseAt: new Date() }));
  const release = track(spyOn(personaJailRepository, "release").mockResolvedValue(null));
  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action, reason: "the cookie incident" },
    f.context,
  );
  expect(result.responseDelivered).toBe(true);
  expect(f.record).toHaveBeenCalledWith(expect.objectContaining({ actorPersonaId: ACTOR_ID, actionKey: action }));
  const key = action === "jail" ? "commands.punish.jail" : "commands.reward.pardon";
  expect(queuedEvent(f.queued, 0)).toContain(
    localizedCopy("en-US", `${key}.embed_description_with_reason`, {
      user: "Juno",
      bot: "Mirri",
      reason: "the cookie incident",
    }),
  );
  expect(jail).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
});

it("stops a pending gesture when the actor has been jailed since the turn began", async () => {
  const f = fixture();
  f.actor.jailed_until = new Date(Date.now() + 3_600_000);
  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action: "jail", reason: "the cookie incident" },
    f.context,
  );
  expect(result.success).toBe(false);
  expect(f.record).not.toHaveBeenCalled();
  expect(f.delivered).toHaveLength(0);
});

it("keeps a playful pardon from waking a persona serving a real sentence", async () => {
  const f = fixture();
  f.target.jailed_until = new Date(Date.now() + 3_600_000);
  const result = await new ConditioningInteractionTool().execute({ target: "Mirri", action: "pardon" }, f.context);
  expect(result.responseDelivered).toBe(true);
  expect(f.queued).not.toHaveBeenCalled();
});

it("keeps the author of a borrowed message out of gesture billing and the target's next turn", async () => {
  const f = fixture();
  f.actor.config.imagegen_enabled = true;
  f.context.borrowsTriggerMessage = true;
  f.context.streamContext = { disableYouTubeProcessing: false, triggererUserId: 12 };
  const generate = track(spyOn(GenerateImageTool.prototype, "generate").mockResolvedValue({ success: false }));
  const result = await new ConditioningInteractionTool().execute({ target: "Mirri", action: "hug" }, f.context);
  expect(result).toMatchObject({ success: true, responseDelivered: true });
  expect(generate).not.toHaveBeenCalled();
  expect(f.whitelistSpy.mock.calls[0][2]).toBeUndefined();
  expect(spotlightCache.getCachedPersonalSpotlightStatus).not.toHaveBeenCalled();
  const receiver = f.queued.mock.calls[0][0];
  expect(receiver.borrowsTriggerMessage).toBe(true);
  expect(receiver.manualTriggerInvoker).toBeUndefined();
});

it("keeps returned gestures text-only when the original command opted out of images", async () => {
  const f = fixture();
  f.actor.config.imagegen_enabled = true;
  f.context.conditioningInteraction = { actorType: "user", type: "reward", action: "hug", textOnly: true };
  const generate = track(spyOn(GenerateImageTool.prototype, "generate").mockResolvedValue({ success: false }));
  const result = await new ConditioningInteractionTool().execute({ target: "Mirri", action: "hug" }, f.context);
  expect(result).toMatchObject({ success: true, responseDelivered: true });
  expect(generate).not.toHaveBeenCalled();
  expect(f.queued.mock.calls[0][0].conditioningInteraction?.textOnly).toBe(true);
});

it.each([
  true,
  false,
])("allows one reply to illustrate a plain gesture even if generation fails (success=%s)", async (success) => {
  const f = fixture();
  f.actor.config.imagegen_enabled = true;
  f.context.conditioningInteraction = { actorType: "persona", type: "reward", action: "hug", textOnly: false };
  const generate = track(
    spyOn(GenerateImageTool.prototype, "generate").mockResolvedValue(
      success
        ? {
            buffer: Buffer.from("drawing"),
            filename: "hug.png",
            source: { provider: "google", model: "illustrator" },
            prompt: "hug",
            metricKey: "illustrator",
            referencedIdentities: [],
          }
        : { success: false },
    ),
  );
  const result = await new ConditioningInteractionTool().execute({ target: "Mirri", action: "hug" }, f.context);
  expect(result).toMatchObject({ responseDelivered: true, data: { image_attached: success } });
  expect(generate).toHaveBeenCalledTimes(1);
  expect(f.queued.mock.calls[0][0].conditioningInteraction?.textOnly).toBe(true);
});

it("delivers a text gesture when the turn disallows image generation", async () => {
  const f = fixture();
  f.actor.config.imagegen_enabled = true;
  const generate = track(spyOn(GenerateImageTool.prototype, "generate").mockResolvedValue({ success: false }));
  const tool = new ConditioningInteractionTool();
  f.context.streamContext = { disableYouTubeProcessing: false, deliberateToolAllowedNames: [tool.name] };
  const reason = "stealing a cookie";
  const result = await tool.execute({ target: "Mirri", action: "bonk", reason }, f.context);
  expect(result).toMatchObject({ success: true, responseDelivered: true });
  expect(f.record).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
  const post = f.channel.send.mock.calls[0][0] as ConditioningPost;
  expect(post.embeds[0].data.description).toBe(
    localizedCopy("en-US", "commands.punish.bonk.embed_description", { user: "Juno", bot: "Mirri" }),
  );
  expect(post.components?.[0].toJSON().components).toMatchObject([
    { custom_id: buildConditioningRouteId({ action: "reason", locale: f.context.locale }) },
  ]);
  expect(f.recordNotice).toHaveBeenCalledWith(f.delivered[0].id, { kind: "interaction_reason", body: reason });
  expect(f.queued.mock.calls[0][0].conditioningInteraction?.textOnly).toBe(false);
});

it.each([
  "provider",
  "permission",
])("posts a text gesture with an image error button on %s failure", async (failure) => {
  const f = fixture();
  const locale = f.context.locale;
  f.actor.config.imagegen_enabled = true;
  const raw = "private upstream diagnostic";
  const reason = "sharing snacks";
  if (failure === "permission") {
    Object.assign(f.channel, {
      permissionsFor: () => ({ has: (permission: unknown) => permission !== PermissionFlagsBits.AttachFiles }),
    });
  }
  const generate = track(
    spyOn(GenerateImageTool.prototype, "generate").mockImplementation(async (_input, _context, onDetail) => {
      onDetail?.(buildRestrictedErrorDetail(raw, { textCredentialSource: "server" }));
      return createProviderToolFailure(new Error(raw), { locale, provider: "google", credentialScope: "server" });
    }),
  );
  const tool = new ConditioningInteractionTool();
  f.context.streamContext = {
    disableYouTubeProcessing: false,
    deliberateToolAllowedNames: [tool.name, "generate_image"],
  };
  const result = await tool.execute({ target: "Mirri", action: "kiss", reason }, f.context);
  expect(generate).toHaveBeenCalledTimes(failure === "permission" ? 0 : 1);
  expect(result).toMatchObject({ success: true, responseDelivered: true, data: { image_attached: false } });
  expect(f.queued.mock.calls[0][0].conditioningInteraction?.textOnly).toBe(false);
  const post = f.channel.send.mock.calls[0][0] as ConditioningPost;
  expect(post.embeds[0].data.description).not.toContain(reason);
  expect(post.embeds[0].data.image).toBeUndefined();
  expect(post.files).toBeUndefined();
  expect(JSON.stringify({ post, result })).not.toContain(raw);
  const customId = buildConditioningRouteId({ action: "image-error", locale });
  expect(post.components?.[0].toJSON().components).toMatchObject([
    { custom_id: buildConditioningRouteId({ action: "reason", locale }) },
    { custom_id: customId, label: localizedCopy(locale, "commands.conditioning.shared.image_error_button") },
  ]);
  expect(f.recordNotice).toHaveBeenCalledWith(f.delivered[0].id, { kind: "interaction_reason", body: reason });
  expect(f.record).toHaveBeenCalledTimes(1);
  expect(f.queued).toHaveBeenCalledTimes(1);

  track(spyOn(userCache, "getCachedUserRow").mockResolvedValue(null));
  const click = createRouteInteraction({ customId, guildId: f.context.guildId, isManager: false });
  Object.assign(click.message, { id: f.delivered[0].id });
  click.fetchReply = async () => ({
    id: "error-reply",
    createdTimestamp: Date.now(),
    createMessageComponentCollector: () => ({ on: mock() }),
  });
  const registry = new InteractionRouteRegistry([createConditioningInteractionRoute()]);
  await registry.dispatch(f.context.client, click as unknown as ButtonInteraction);
  expect(click.replies[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
  const reply = click.replies[0] as ConditioningPost;
  expect(JSON.stringify(reply)).not.toContain(raw);
  if (failure === "permission") {
    expect(reply.embeds[0].data.description).toBe(
      localizedCopy(locale, "commands.conditioning.shared.image_attach_permission"),
    );
    expect(reply.components).toEqual([]);
  } else {
    expect(JSON.stringify(reply.components)).toContain(localizedCopy(locale, "genai.error_detail.button"));
    const expired = createRouteInteraction({ customId, guildId: f.context.guildId, isManager: false });
    Object.assign(expired.message, { id: "older-gesture" });
    await registry.dispatch(f.context.client, expired as unknown as ButtonInteraction);
    const unavailable = expired.replies[0] as ConditioningPost;
    expect(unavailable.embeds[0].data.description).toBe(
      localizedCopy(locale, "commands.conditioning.shared.image_error_expired"),
    );
    expect(unavailable.components).toEqual([]);
  }
});

it("selects a sprite for a playful interaction without a preceding text reply", async () => {
  const f = fixture("user");
  const { messages } = webhookFixture();
  setPersonaSpriteCache(ACTOR_ID, [spriteRow(true)]);
  const item = await buildPersonaSpriteContextItem({
    client: f.context.client,
    guildId: "guild",
    tomoriState: f.actor,
    tomoriConfig: f.actor.config,
    botName: "Juno",
    isUserImpersonation: false,
    convertMentions: async (text) => text,
  });
  f.context.contextItems = item ? [item] : [];
  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action: "hug", sprite: "shy" },
    f.context,
  );
  expect(result.success).toBe(true);
  expect(messages[0]).toMatchObject({ username: "shy (Juno)", avatarURL: spriteRow().avatar_url });
  expect(getPersonaAppearance(CHANNEL, ACTOR_ID)?.sprite).toMatchObject({ spriteName: "shy", isIdentity: true });
  expect(f.channel.send).not.toHaveBeenCalled();
});

it("rejects an invalid interaction sprite before saving conditioning or posting", async () => {
  const f = fixture();
  const { messages } = webhookFixture();
  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action: "hug", reason: "sharing snacks", sprite: "shy" },
    f.context,
  );
  expect(result.success).toBe(false);
  expect(result.error).toBe(localizedCopy("en-US", "tools.sprite_selection.unavailable"));
  expect(f.record).not.toHaveBeenCalled();
  expect(f.channel.send).not.toHaveBeenCalled();
  expect(messages).toHaveLength(0);
  expect(f.context.streamContext?.disableConditioningInteraction).not.toBe(true);
});

it("saves persona-attributed feedback and queues the target with the exact interaction event", async () => {
  const f = fixture();
  const tool = new ConditioningInteractionTool();
  const result = await tool.execute(
    { target: "Mirri", action: "feed", reason: "sharing snacks", food: "a cookie" },
    f.context,
  );
  expect(result.success).toBe(true);
  expect(result.responseDelivered).toBe(true);
  expect(result.message).toContain("Continue without repeating the gesture.");
  expect((result.data as { message_id: string }).message_id).toBe(f.delivered[0].id);
  expect(f.record).toHaveBeenCalledWith(
    expect.objectContaining({ actorPersonaId: 1, personaLineageId: 102, actionKey: "feed", actionText: "a cookie" }),
  );
  expect(f.record.mock.calls[0][0].userId).toBeUndefined();
  const payload = f.channel.send.mock.calls[0][0] as { embeds: EmbedBuilder[]; flags: number };
  expect(payload.embeds[0].data.description).toBe(
    localizedCopy("en-US", "commands.reward.feed.embed_description", {
      user: "Juno",
      bot: "Mirri",
      food_text: " `a cookie`",
    }),
  );
  expect(payload.flags).toBe(MessageFlags.SuppressNotifications);
  expect(f.queued).toHaveBeenCalledWith(
    expect.objectContaining({
      message: f.delivered[0],
      selectedPersonaId: 2,
      isManuallyTriggered: true,
      textQuotaSource: "system",
      conditioningInteraction: { actorType: "persona", type: "reward", action: "feed", textOnly: false },
    }),
  );
  const event = queuedEvent(f.queued, 0);
  expect(event).toContain(
    localizedCopy("en-US", "commands.reward.feed.embed_description_with_reason", {
      user: "Juno",
      bot: "Mirri",
      reason: "sharing snacks",
      food_text: " `a cookie`",
    }),
  );
  expect(f.queued.mock.calls[0][0].injectedContextItems?.[0].messageId).toBe(f.delivered[0].id);
  expect(event).not.toMatch(/latest embed/i);
  const receiver = f.queued.mock.calls[0][0];
  expect(receiver.manualStreamingContextOverrides?.disableConditioningInteraction).not.toBe(true);
  expect(
    tool.isAvailableForContext("google", {
      ...f.context,
      streamContext: { disableYouTubeProcessing: false, ...receiver.manualStreamingContextOverrides },
    }),
  ).toBe(true);
  expect(tool.isAvailableForContext("google", f.context)).toBe(false);
  expect((await tool.execute({ target: "Mirri", action: "bonk", reason: "being silly" }, f.context)).success).toBe(
    false,
  );
  expect(f.channel.send).toHaveBeenCalledTimes(1);
});

it.each([
  undefined,
  "",
  "   ",
])("delivers a persona gesture with reason %j without saving conditioning", async (reason) => {
  const f = fixture();
  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action: "hug", ...(reason === undefined ? {} : { reason }) },
    f.context,
  );
  expect(result.success).toBe(true);
  expect(result.responseDelivered).toBe(true);
  expect(f.record).not.toHaveBeenCalled();
  expect(f.recordNotice).not.toHaveBeenCalled();
  const payload = f.channel.send.mock.calls[0][0] as ConditioningPost;
  expect(payload.components).toBeUndefined();
  expect(payload.embeds[0].data.description).toBe(
    localizedCopy("en-US", "commands.reward.hug.embed_description", { user: "Juno", bot: "Mirri" }),
  );
  expect(payload.embeds[0].data.footer).toBeUndefined();
  expect(f.queued).toHaveBeenCalledWith(expect.objectContaining({ selectedPersonaId: 2, message: f.delivered[0] }));
  const event = queuedEvent(f.queued, 0);
  expect(event).toContain("Juno");
  expect(event).toContain("Mirri");
  expect(event).not.toContain("undefined");
});

it("offers a reason for a text-only reply to a user without writing conditioning or queueing a response", async () => {
  const f = fixture("user");
  f.actor.config.imagegen_enabled = true;
  f.context.conditioningInteraction = { actorType: "user", type: "reward", action: "hug", textOnly: true };
  const reason = "returning the hug";
  const result = await new ConditioningInteractionTool().execute({ target: "Mirri", action: "hug", reason }, f.context);
  expect(result.success).toBe(true);
  expect(f.record).not.toHaveBeenCalled();
  expect(f.queued).not.toHaveBeenCalled();
  const payload = f.channel.send.mock.calls[0][0] as ConditioningPost;
  expect(payload.embeds[0].data.description).toBe(
    localizedCopy("en-US", "commands.reward.hug.embed_description", {
      user: "Juno",
      bot: "<@223456789012345678>",
    }),
  );
  expect(payload.components?.[0].toJSON().components).toMatchObject([
    { custom_id: buildConditioningRouteId({ action: "reason", locale: f.context.locale }) },
  ]);
  expect(f.recordNotice).toHaveBeenCalledWith(f.delivered[0].id, { kind: "interaction_reason", body: reason });
});

it("keeps the invoking persona's committed sprite for main-persona and threaded alter embeds", async () => {
  const { webhook, messages } = webhookFixture();
  for (const isAlter of [false, true]) {
    for (const isIdentity of [false, true]) {
      clearAllChannelDeliveryContinuity();
      clearPersonaAppearances();
      clearPersonaSpriteCache();
      messages.length = 0;
      webhook.send.mockClear();
      const f = fixture("user");
      f.actor.is_alter = isAlter;
      f.channel.isThread = () => isAlter;
      f.channel.lastMessageId = "1400000000000009999";
      f.context.webhook = undefined;
      setPersonaSpriteCache(ACTOR_ID, [spriteRow(isIdentity)]);
      const updater = new StreamUiUpdater({
        hasStopRequest: () => false,
        requestStop: () => true,
        notifyStreamProgress: () => undefined,
      });
      await updater.sendSinglePayload(
        {
          content: "sprite text",
          identityOverride: { username: isIdentity ? "shy (Juno)" : "Juno", avatarUrl: "https://example.com/shy.png" },
          spriteRecord: { personaId: 1, spriteName: "shy", isIdentity: isIdentity },
        },
        "sprite text",
        {
          ...f.context,
          client: f.context.client,
          tomoriState: f.actor,
          webhook,
          personaUsername: "Juno",
          deliveryMode: "persona",
          contextItems: [],
          currentTurnModelParts: [],
        } as unknown as StreamContext,
        createDefaultStreamState(),
      );
      messages.length = 0;
      webhook.send.mockClear();
      f.channel.lastMessageId = "1500000000000000000";

      const result = await new ConditioningInteractionTool().execute(
        { target: "Mirri", action: "kiss", reason: "being kind" },
        f.context,
      );

      expect(result.success).toBe(true);
      expect(f.channel.send).not.toHaveBeenCalled();
      expect(webhook.send).toHaveBeenCalledTimes(1);
      const payload = messages[0] as { username?: string; avatarURL?: string; threadId?: string };
      expect(payload.username).toBe(isIdentity ? "shy (Juno)" : "Juno");
      expect(payload.avatarURL).toBe("https://example.com/shy.png");
      expect(payload.threadId).toBe(isAlter ? CHANNEL : undefined);
      expect(messages[0].withComponents).toBe(true);
      const embed = (messages[0] as { embeds: EmbedBuilder[] }).embeds[0];
      expect(embed.data.description).toBe(
        localizedCopy("en-US", "commands.reward.kiss.embed_description", {
          user: "Juno",
          bot: "<@223456789012345678>",
        }),
      );
      expect(getChannelLastDelivery(CHANNEL)).toMatchObject({
        via: "webhook",
        webhookId: webhook.id,
        speaker: { personaId: ACTOR_ID },
      });
    }
  }
});

it("uses the actor's base identity instead of another persona's last sprite", async () => {
  const f = fixture("user");
  f.context.webhook = { id: "actor-webhook", channelId: CHANNEL } as Webhook;
  f.channel.lastMessageId = "1400000000000000001";
  recordChannelDeliveredWebhookIdentity(
    f.channel.id,
    { username: "Mirri", avatarUrl: "https://example.com/mirri.png" },
    f.channel.lastMessageId,
    { personaId: 2, kind: "appearance" },
    "other-webhook",
  );

  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action: "hug", reason: "being kind" },
    f.context,
  );

  expect(result.success).toBe(true);
  expect(f.channel.send).toHaveBeenCalledTimes(1);
  const payload = f.channel.send.mock.calls[0][0] as { embeds: EmbedBuilder[] };
  expect(payload.embeds[0].data.description).toBe(
    localizedCopy("en-US", "commands.reward.hug.embed_description", {
      user: "Juno",
      bot: "<@223456789012345678>",
    }),
  );
});

it("queues two interactions with their own actors, actions, reasons, and source references", async () => {
  const f = fixture();
  const tool = new ConditioningInteractionTool();

  await tool.execute({ target: "Mirri", action: "hug", reason: "the first kind moment" }, f.context);
  f.context.streamContext = { disableYouTubeProcessing: false };
  await tool.execute({ target: "Mirri", action: "bonk", reason: "the second silly moment" }, f.context);

  expect(f.queued).toHaveBeenCalledTimes(2);
  const first = queuedEvent(f.queued, 0);
  const second = queuedEvent(f.queued, 1);
  const actors = { user: "Juno", bot: "Mirri" };
  expect(first).toContain(
    localizedCopy("en-US", "commands.reward.hug.embed_description_with_reason", {
      ...actors,
      reason: "the first kind moment",
    }),
  );
  expect(first).not.toContain("the second silly moment");
  expect(second).toContain(
    localizedCopy("en-US", "commands.punish.bonk.embed_description_with_reason", {
      ...actors,
      reason: "the second silly moment",
    }),
  );
  expect(second).not.toContain("the first kind moment");
  for (const call of [0, 1]) {
    const args = (f.queued.mock.calls[call][0] ?? {}) as unknown as Record<string, unknown>;
    expect(args.selectedPersonaId).toBe(2);
    expect(args.textQuotaSource).toBe("system");
    expect(f.queued.mock.calls[call][0].injectedContextItems?.[0].messageId).toBe(f.delivered[call].id);
  }
});

it("does not queue a reaction or claim delivery when the post fails", async () => {
  const f = fixture();
  f.channel.send.mockRejectedValueOnce(new Error("socket hang up"));

  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action: "bonk", reason: "being silly" },
    f.context,
  );

  expect(result.success).toBe(true);
  expect(result.responseDelivered).toBe(false);
  expect(result.message).toContain("could not be posted");
  expect(f.queued).not.toHaveBeenCalled();
  expect(getChannelLastDelivery(CHANNEL)).toBeNull();
});

it("reports failure without queueing when a user interaction cannot be posted", async () => {
  const f = fixture("user");
  f.channel.send.mockRejectedValueOnce(new Error("socket hang up"));

  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action: "bonk", reason: "being silly" },
    f.context,
  );

  expect(result.success).toBe(false);
  expect(f.queued).not.toHaveBeenCalled();
});

it("keeps a completed conditioning write when delivery is cancelled afterwards", async () => {
  const f = fixture();
  f.record.mockImplementation(async () => {
    f.context.isExecutionCancelled = () => true;
    return {
      server_id: f.actor.server_id,
      persona_lineage_id: 102,
      conditioning_type: "reward",
      action_key: "bonk",
      reason_text: "being silly",
      reason_normalized: "being silly",
      user_id: null,
      actor_persona_id: ACTOR_ID,
      count: 1,
    };
  });

  const result = await new ConditioningInteractionTool().execute(
    { target: "Mirri", action: "bonk", reason: "being silly" },
    f.context,
  );

  expect(result.success).toBe(true);
  expect(f.channel.send).not.toHaveBeenCalled();
  expect(f.queued).not.toHaveBeenCalled();
});

it("rejects missing feed food and oversized input before any side effects", async () => {
  const f = fixture();
  const tool = new ConditioningInteractionTool();
  for (const args of [
    { target: "Mirri", action: "feed", reason: "sharing" },
    { target: "Mirri", action: "hug", reason: "x".repeat(251) },
    { target: "Mirri", action: "feed", reason: "sharing", food: "x".repeat(251) },
  ])
    expect((await tool.execute(args, f.context)).success).toBe(false);
  expect(f.record).not.toHaveBeenCalled();
  expect(f.channel.send).not.toHaveBeenCalled();
  expect(f.queued).not.toHaveBeenCalled();
});

it("checks cancellation and failed saves before posting or queueing", async () => {
  const f = fixture();
  const tool = new ConditioningInteractionTool();
  const args = { target: "Mirri", action: "bonk", reason: "being silly" };
  f.context.isExecutionCancelled = () => true;
  expect((await tool.execute(args, f.context)).success).toBe(false);
  expect(f.record).not.toHaveBeenCalled();
  f.context.isExecutionCancelled = () => false;
  f.record.mockResolvedValue(null);
  expect((await tool.execute(args, f.context)).success).toBe(false);
  expect(f.channel.send).not.toHaveBeenCalled();
  expect(f.queued).not.toHaveBeenCalled();
});

it("refuses inaccessible and ambiguous targets before saving, posting, or queueing", async () => {
  const f = fixture();
  f.whitelistSpy.mockResolvedValue({ ...f.whitelist, isTriggerAllowed: false });
  const tool = new ConditioningInteractionTool();
  expect((await tool.execute({ target: "Mirri", action: "bonk", reason: "being silly" }, f.context)).success).toBe(
    false,
  );
  track(
    spyOn(targetResolver, "resolveIdentityTarget").mockResolvedValue({
      status: "ambiguous",
      input: "Mirri",
      candidates: [],
    }),
  );
  expect((await tool.execute({ target: "Mirri", action: "bonk", reason: "being silly" }, f.context)).success).toBe(
    false,
  );
  expect(f.record).not.toHaveBeenCalled();
  expect(f.channel.send).not.toHaveBeenCalled();
  expect(f.queued).not.toHaveBeenCalled();
});

it("omits the disabled tool and permits it autonomously when enabled, independently of stickers", () => {
  const f = fixture();
  const tool = new ConditioningInteractionTool();
  f.context.tomoriState.config.conditioning_interactions_enabled = false;
  expect(isBuiltInToolAvailable(tool, "google", f.context)).toBe(false);
  expect(getAutonomousDeliberateToolNames(f.context.tomoriState)).not.toContain(tool.name);
  f.context.tomoriState.config.conditioning_interactions_enabled = true;
  f.context.tomoriState.config.sticker_usage_enabled = false;
  expect(isBuiltInToolAvailable(tool, "google", f.context)).toBe(true);
  expect(getAutonomousDeliberateToolNames(f.context.tomoriState)).toContain(tool.name);
});

it("keeps the queued interaction source and its continuation together through successful-call replay", async () => {
  const f = fixture();
  const tool = new ConditioningInteractionTool();
  let deliveredOutcome: ToolResult | undefined;
  const execute = track(
    spyOn(ToolRegistry, "executeTool").mockImplementation(async (_name, args, context) => {
      deliveredOutcome = await tool.execute(args, context);
      return deliveredOutcome;
    }),
  );
  const context = {
    ...f.context,
    currentPersona: f.actor,
    tomoriState: f.actor,
    guild: { id: "guild" },
    message: { id: "source", channelId: CHANNEL, channel: f.context.channel },
    streamingContext: f.context.streamContext,
    expressionDelivery: createExpressionDeliveryState(),
    contextItems: [],
    emojiStrings: [],
    messageIdMap: new Map(),
    deliberateToolTriggerMatchByToolName: new Map(),
    shouldSurfaceUserErrors: false,
    isDMChannel: false,
    turn: { lockedTurn: { channelId: CHANNEL, admission: { incoming: { retryCount: 0 } } } },
  } as unknown as ChatTurnContext;
  const args = { target: "Mirri", action: "feed", reason: "sharing snacks", food: "a cookie" };
  const results: StreamResult[] = [{ status: "function_call", data: { name: tool.name, args } }, { status: "error" }];
  const histories: ToolHistoryEntry[][] = [];
  const stream: LLMProvider["streamToDiscord"] = async (...params) => {
    histories.push([...(params[7] ?? [])]);
    const result = results.shift();
    if (!result) throw new Error("Missing stream result");
    return result;
  };
  const provider = { getInfo: () => ({ name: "google" }), streamToDiscord: stream } as unknown as LLMProvider;
  const params = {
    context,
    provider,
    providerConfig: { model: "fixture", apiKey: "fixture", temperature: 0.7 },
    tomoriState: f.actor,
  };
  await runToolLoop(params);
  expect(deliveredOutcome?.success).toBe(true);
  const event = queuedEvent(f.queued, 0);
  const original = f.delivered[0];
  expect(f.queued.mock.calls[0][0].injectedContextItems?.[0].messageId).toBe(original.id);
  expect(event).toContain(f.actor.persona_nickname);
  expect(event).toContain(f.target.persona_nickname);
  expect(event).toContain(args.reason);
  await f.channel.send({ content: "later unrelated embed" });
  results.push({ status: "function_call", data: { name: tool.name, args } }, { status: "completed" });
  await runToolLoop(params);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(f.queued).toHaveBeenCalledTimes(1);
  expect(queuedEvent(f.queued, 0)).toBe(event);
  const replay = histories.at(-1)?.[0]?.functionResponse as {
    functionResponse: { response: { result: unknown; message?: string } };
  };
  expect(replay.functionResponse.response).toEqual({
    result: deliveredOutcome?.data,
    message: deliveredOutcome?.message,
  });
  expect(replay.functionResponse.response.result).toMatchObject({
    message_id: original.id,
    action: args.action,
    target: f.target.persona_nickname,
  });
});
