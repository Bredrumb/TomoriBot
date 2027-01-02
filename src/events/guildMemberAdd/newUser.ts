import { withStoredCredentialUsage } from "@/utils/security/apiKeyRetention";
import { ChannelType, type Client, type GuildMember, type Message, type TextChannel } from "discord.js";
import { GoogleGenAI } from "@google/genai";
import type { Part } from "@google/genai";
import type { StructuredContextItem } from "@/types/misc/context";
import type { EnhancedImageContent } from "@/types/tool/enhancedContextTypes";
import { PrivacyLevel, type TomoriState } from "@/types/db/schema";
import { ContextItemTag } from "@/types/misc/context";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { getCachedAllPersonas, getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { getCachedPrivacyLevel } from "@/utils/cache/userCache";
import { userRepository } from "@/utils/db/repositories";
import {
  buildForcedMentionsForUser,
  ensureDiscordUserMention,
  sendPersonaMention,
} from "@/utils/discord/mentionHelper";
import { resolvePreferredDiscordDisplayName } from "@/utils/discord/displayName";
import { getMemberRoleNames } from "@/utils/discord/memberRoles";
import { downloadImage } from "@/utils/image/avatarHelper";
import { log } from "@/utils/misc/logger";
import { decryptApiKey } from "@/utils/security/crypto";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { isCustomProvider } from "@/utils/provider/customProviderUtils";
import { analyzeImagesWithVisionModel, resolveVisionApiModelName } from "@/utils/provider/visionCaption";
import { buildOpenRouterAttributionHeaders } from "@/utils/provider/openrouterAttribution";
import { ZAI_CODING_CHAT_COMPLETIONS_URL, ZAI_GENERAL_CHAT_COMPLETIONS_URL } from "@/providers/zai/zaiShared";
import { waitForWelcomeGate } from "@/events/guildMemberAdd/helpers/welcomeGate";
import { type WelcomeMembershipCheck, checkWelcomeMembership } from "@/events/guildMemberAdd/helpers/welcomeMembership";
import { type WelcomeHandoff, openWelcomeHandoff } from "@/utils/chat/welcomeHandoff";
import { trackWelcomeReply } from "@/utils/chat/welcomeReply";
import type { ChatAdmissionDisposition } from "@/utils/chat/types";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";

const VISION_PROVIDER_URLS: Record<string, string> = {
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  zai: ZAI_GENERAL_CHAT_COMPLETIONS_URL,
  zaicoding: ZAI_CODING_CHAT_COMPLETIONS_URL,
  deepseek: "https://api.deepseek.com/chat/completions",
};

const WELCOME_AVATAR_VISION_PROMPT =
  "Describe this user's profile picture in detail for a welcome greeting context. Include their appearance, style, and any notable elements visible in the avatar.";

async function callGoogleVisionForAvatar(
  apiKey: string,
  model: string,
  base64Image: string,
  prompt: string,
): Promise<string> {
  const genAI = new GoogleGenAI({ apiKey });
  const parts: Part[] = [{ text: prompt }, { inlineData: { data: base64Image, mimeType: "image/png" } }];
  const result = await genAI.models.generateContent({
    model,
    contents: [{ role: "user", parts }],
  });
  const text = result.text;
  if (!text) throw new Error("Google Vision API returned an empty response.");
  return text;
}

async function callOpenAICompatibleVisionForAvatar(
  apiKey: string,
  model: string,
  endpointUrl: string,
  base64Image: string,
  prompt: string,
): Promise<string> {
  const requestBody = {
    model,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: prompt },
          {
            type: "image_url",
            image_url: { url: `data:image/png;base64,${base64Image}` },
          },
        ],
      },
    ],
    max_tokens: 1024,
  };
  const response = await fetchUserRemoteUrl(
    endpointUrl,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...(endpointUrl === VISION_PROVIDER_URLS.openrouter && buildOpenRouterAttributionHeaders()),
      },
      body: JSON.stringify(requestBody),
    },
    getEndpointRemotePolicy(),
  );
  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error");
    throw new Error(`Vision API returned ${response.status}: ${errorText}`);
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("Vision API returned an empty response.");
  return content;
}

async function getAvatarVisionDescription(member: GuildMember, persona: TomoriState): Promise<string | null> {
  const visionLlm = persona.vision_llm;
  if (!visionLlm || !persona.config.api_key) return null;

  const avatarUrl = member.displayAvatarURL({
    extension: "png",
    forceStatic: true,
    size: 1024,
  });
  const avatarBuffer = await downloadImage(avatarUrl);
  const base64Image = avatarBuffer.toString("base64");

  if (isCustomProvider(visionLlm.llm_provider)) {
    const result = await analyzeImagesWithVisionModel({
      serverId: persona.server_id,
      cachedVisionLlm: visionLlm,
      images: [{ data: base64Image, mimeType: "image/png" }],
      prompt: WELCOME_AVATAR_VISION_PROMPT,
    });
    return result.text ?? null;
  }

  const keyVersion = persona.config.key_version || 1;
  const apiKey = await decryptApiKey(persona.config.api_key, keyVersion);
  if (!apiKey) return null;

  const provider = visionLlm.llm_provider.toLowerCase();
  const apiModelName = resolveVisionApiModelName(provider, visionLlm.llm_codename);

  log.info(`newUser: Delegating avatar analysis to vision model ${provider}/${apiModelName} for member ${member.id}`);

  if (provider === "google") {
    return await withStoredCredentialUsage(persona.config.api_key, apiKey, () =>
      callGoogleVisionForAvatar(apiKey, apiModelName, base64Image, WELCOME_AVATAR_VISION_PROMPT),
    );
  }

  const knownUrl = VISION_PROVIDER_URLS[provider];
  const customUrl = persona.config.custom_endpoint_url;
  const endpointUrl =
    knownUrl ??
    (customUrl
      ? customUrl.endsWith("/chat/completions")
        ? customUrl
        : `${customUrl}/chat/completions`
      : "https://api.openai.com/v1/chat/completions");

  return await withStoredCredentialUsage(persona.config.api_key, apiKey, () =>
    callOpenAICompatibleVisionForAvatar(apiKey, apiModelName, endpointUrl, base64Image, WELCOME_AVATAR_VISION_PROMPT),
  );
}

async function buildWelcomeContextItem(params: {
  member: GuildMember;
  additionalPrompt: string;
  includeAvatarContext: boolean;
  avatarDescription?: string;
}): Promise<StructuredContextItem> {
  const { member, additionalPrompt, includeAvatarContext, avatarDescription } = params;
  const displayName = resolvePreferredDiscordDisplayName({
    memberDisplayName: member.displayName,
    user: member.user,
  });
  const sentences = [
    `${displayName} just joined the server ${member.guild.name}, greet them by mentioning them with @{${displayName}}!`,
  ];
  if ((await getCachedPrivacyLevel(member.id)) === PrivacyLevel.MINIMAL) {
    sentences.push(`Their current server roles are: ${JSON.stringify(getMemberRoleNames(member, member.guild.id))}.`);
  }
  const parts: StructuredContextItem["parts"] = [];

  if (includeAvatarContext) {
    const avatarUrl = member.displayAvatarURL({
      extension: "png",
      forceStatic: true,
      size: 1024,
    });

    try {
      const avatarBuffer = await downloadImage(avatarUrl);
      const base64Avatar = avatarBuffer.toString("base64");
      sentences.push("What their avatar looks like has been attached as an image for your information.");
      parts.push({
        type: "image",
        uri: `data:image/png;base64,${base64Avatar}`,
        mimeType: "image/png",
        inlineData: {
          mimeType: "image/png",
          data: base64Avatar,
        },
      } as EnhancedImageContent);
    } catch (error) {
      log.warn(`Failed to load avatar context for welcome message (${member.id}):`, error);
    }
  } else if (avatarDescription) {
    sentences.push(`Their profile picture has been analyzed by a vision model: ${avatarDescription}`);
  }

  sentences.push(additionalPrompt);
  parts.unshift({
    type: "text",
    text: `[System: ${sentences.join(" ")}]`,
  });

  return {
    role: "user",
    metadataTag: ContextItemTag.DIALOGUE_HISTORY,
    parts,
  };
}

// Unverified membership uses log.error because it is an operational fault rather than a departure, and
// RUN_ENV=production drops log.info.
function logSkippedWelcome(member: GuildMember, check: WelcomeMembershipCheck, stage: string): void {
  if (check.status === "unverified") {
    log.error(`Skipping welcome for ${member.user.tag}: could not verify membership ${stage}`, check.error);
    return;
  }

  log.info(`Skipping welcome for ${member.user.tag}: original membership ended ${stage}`);
}

async function triggerWelcomeMessage(client: Client, member: GuildMember): Promise<void> {
  const initialTomoriState = await getCachedTomoriState(member.guild.id);
  if (!initialTomoriState) return;

  const welcomeChannelId = initialTomoriState.config.welcome_channel_disc_id;
  const additionalPrompt = initialTomoriState.config.welcome_prompt?.trim();
  if (!welcomeChannelId || !additionalPrompt) return;

  const gate = await waitForWelcomeGate(member);
  if (gate.outcome !== "open") {
    log.info(
      `Skipping welcome for ${member.user.tag}: ${gate.outcome === "ended" ? "left before finishing onboarding" : "onboarding not finished in time"}`,
    );
    return;
  }
  const graceMembership = await checkWelcomeMembership(member);
  if (graceMembership.status !== "active") {
    logSkippedWelcome(member, graceMembership, "after onboarding finished");
    return;
  }
  const greetedMember = graceMembership.member;

  const tomoriState = await getCachedTomoriState(member.guild.id);
  if (!tomoriState) return;

  const currentWelcomeChannelId = tomoriState.config.welcome_channel_disc_id;
  const currentAdditionalPrompt = tomoriState.config.welcome_prompt?.trim();
  if (!currentWelcomeChannelId || !currentAdditionalPrompt) return;

  const rawChannel = await member.guild.channels.fetch(currentWelcomeChannelId).catch(() => null);
  if (!rawChannel || rawChannel.type !== ChannelType.GuildText) {
    log.warn(
      `Skipping welcome for ${member.user.tag}: configured welcome channel ${currentWelcomeChannelId} is unavailable`,
    );
    return;
  }

  const welcomeChannel = rawChannel as TextChannel;
  const handoff = openWelcomeHandoff(
    welcomeChannel.id,
    member.id,
    await buildWelcomeContextItem({
      member: greetedMember,
      additionalPrompt: currentAdditionalPrompt,
      includeAvatarContext: false,
    }),
  );
  try {
    await sendWelcome({
      client,
      member,
      greetedMember,
      welcomeChannel,
      tomoriState,
      additionalPrompt: currentAdditionalPrompt,
      handoff,
    });
  } finally {
    handoff.release();
  }
}

async function sendWelcome(params: {
  client: Client;
  member: GuildMember;
  greetedMember: GuildMember;
  welcomeChannel: TextChannel;
  tomoriState: TomoriState;
  additionalPrompt: string;
  handoff: WelcomeHandoff;
}): Promise<void> {
  const { client, member, greetedMember, welcomeChannel, tomoriState, additionalPrompt, handoff } = params;
  const allPersonas = await getCachedAllPersonas(member.guild.id);
  const availablePersonas = allPersonas.length > 0 ? allPersonas : [tomoriState];
  const selectedWelcomePersonaId = tomoriState.config.welcome_persona_id;
  const chosenPersona =
    selectedWelcomePersonaId === null
      ? availablePersonas[Math.floor(Math.random() * availablePersonas.length)]
      : (availablePersonas.find((persona) => persona.persona_id === selectedWelcomePersonaId) ??
        availablePersonas.find((persona) => !persona.is_alter) ??
        availablePersonas[0]);

  if (!chosenPersona?.persona_id) {
    log.warn(`Skipping welcome for ${member.user.tag}: no persona could be resolved`);
    return;
  }

  let lastMessage: Message | undefined;
  try {
    const messages = await welcomeChannel.messages.fetch({ limit: 1 });
    lastMessage = messages.first();
  } catch (error) {
    log.warn(`Failed to fetch welcome anchor message from channel ${welcomeChannel.id}:`, error);
  }

  if (!lastMessage) {
    try {
      lastMessage = await welcomeChannel.send({ content: "\u2800" });
      log.info(`Seeded placeholder message in welcome channel ${welcomeChannel.id}`);
    } catch (error) {
      log.warn(`Failed to seed placeholder message in welcome channel ${welcomeChannel.id}:`, error);
    }
  }

  if (!lastMessage || handoff.isTakenByMember()) return;

  const includeAvatarContext = chosenPersona.llm.sees_images;
  let avatarDescription: string | undefined;

  if (!includeAvatarContext && chosenPersona.vision_llm) {
    try {
      avatarDescription = (await getAvatarVisionDescription(greetedMember, chosenPersona)) ?? undefined;
      log.success(`Obtained vision description for welcome avatar of member ${member.id}`);
    } catch (error) {
      log.warn(`Failed to get vision description for welcome (${member.id}):`, error);
    }
  }

  const welcomeContextItem = await buildWelcomeContextItem({
    member: greetedMember,
    additionalPrompt,
    includeAvatarContext,
    avatarDescription,
  });
  const forcedMentions = await buildForcedMentionsForUser(member.id, client, member.guild);

  const generationMembership = await checkWelcomeMembership(member);
  if (generationMembership.status !== "active") {
    logSkippedWelcome(member, generationMembership, "before welcome generation");
    return;
  }

  if (!handoff.claimForWelcome(lastMessage.id)) {
    log.info(`Skipping welcome for ${member.user.tag}: their own message turn is carrying the greeting`);
    return;
  }

  const welcomeStartTime = Date.now();

  log.info(
    `Triggering welcome message for ${member.user.tag} in channel ${welcomeChannel.id} using persona ${chosenPersona.persona_nickname}`,
  );

  const personaId = chosenPersona.persona_id;
  const anchorMessageId = lastMessage.id;
  const welcomeReply = trackWelcomeReply(welcomeChannel, member.id, personaId, availablePersonas);
  let disposition: ChatAdmissionDisposition | undefined;
  try {
    disposition = await tomoriChat({
      client,
      message: lastMessage,
      isFromQueue: false,
      isManuallyTriggered: true,
      forceReason: false,
      selectedPersonaId: personaId,
      isPersonaJob: false,
      isUserImpersonation: false,
      textQuotaSource: "system",
      textQuotaTriggerKey: `welcome:${member.guild.id}:${member.id}:${anchorMessageId}`,
      borrowsTriggerMessage: true,
      suppressSelfReply: true,
      shouldSurfaceUserErrors: false,
      injectedContextItems: [welcomeContextItem],
      forcedMentions: forcedMentions.length > 0 ? forcedMentions : undefined,
      onGenerationResult: async (result, receipts) => {
        const greeting = receipts?.find(
          (receipt) => receipt.channelId === welcomeChannel.id && receipt.messageId === result.firstDeliveredMessageId,
        );
        if (
          result.status === "completed" &&
          greeting?.speaker?.personaId === personaId &&
          greeting.speaker.kind !== "copied"
        ) {
          await welcomeReply.confirm(greeting.messageId);
        } else {
          welcomeReply.cancel();
        }

        if (result.personaResponses.length === 0 && !result.toolResponseDelivered) return;
        await ensureDiscordUserMention({
          client,
          channel: welcomeChannel,
          targetUserId: member.id,
          afterMessageId: anchorMessageId,
          triggerStartTime: welcomeStartTime,
          contextLabel: `welcome for member ${member.id} in server ${member.guild.id}`,
          fallbackSender: (content) => sendPersonaMention(welcomeChannel, chosenPersona, member.id, content),
        });
      },
      onQueueDiscard: welcomeReply.cancel,
    });
  } finally {
    if (disposition !== "queued") welcomeReply.cancel();
  }
}

const handler = async (_client: Client, member: GuildMember): Promise<void> => {
  try {
    const userLanguage = member.guild.preferredLocale;
    log.info(`New user ${member.user.tag} joined server, registering with language: ${userLanguage}`);

    const userData = await userRepository.register(
      member.id,
      resolvePreferredDiscordDisplayName({
        memberDisplayName: member.displayName,
        user: member.user,
      }),
      userLanguage,
    );

    if (userData) {
      log.success(`User ${member.user.tag} registered successfully`);
    } else {
      log.error(`Failed to register user ${member.user.tag}`);
    }
  } catch (error) {
    log.error(`Error registering joined member ${member.user.tag}:`, error);
  }

  if (member.user.bot) return;

  try {
    await triggerWelcomeMessage(_client, member);
  } catch (error) {
    log.error(`Error sending welcome message for ${member.user.tag}:`, error);
  }
};

export default handler;
