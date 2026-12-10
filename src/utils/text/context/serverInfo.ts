import type { Client } from "discord.js";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import type { AssembledServerConfig } from "@/types/db/schema";
import type { MentionConverter } from "./templates";
import type { SpokenTurn } from "@/types/tool/interfaces";
import { getChannelPrivacyReason } from "@/utils/discord/channelPrivacy";
import { getVoiceSession, isVoiceCallParticipant, isVoiceRoomReady } from "@/utils/voice/voiceSession";

export async function buildServerInfoContextItem(params: {
  client: Client;
  guildId: string;
  serverName: string;
  serverDescription: string | null;
  isDMChannel: boolean;
  isUserImpersonation: boolean;
  impersonatedIdentityName: string | null;
  botName: string;
  tomoriConfig: AssembledServerConfig;
  spokenTurn?: SpokenTurn;
  triggererName?: string;
  channelId?: string;
  snapshot?: import("@/types/misc/context").RequestSnapshot;
  convertMentions: MentionConverter;
}): Promise<StructuredContextItem> {
  let serverInfoContent = "";
  if (params.isDMChannel) {
    serverInfoContent = params.isUserImpersonation
      ? `# Knowledge Base\nYou are ${params.impersonatedIdentityName}, currently in a Direct Message with User.\n`
      : `# Knowledge Base\n${params.botName} is currently in a Direct Message with User.\n`;
  } else {
    serverInfoContent = params.isUserImpersonation
      ? `# Knowledge Base\nYou are ${params.impersonatedIdentityName}, currently in the Discord server named "${params.serverName}".\n`
      : `# Knowledge Base\n${params.botName} is currently in the Discord server named "${params.serverName}"${voicePresenceSuffix(params)}.\n`;
    if (params.serverDescription) {
      serverInfoContent += `## ${params.serverName}'s Description\n${params.serverDescription}`;
    }
  }

  return {
    role: "system",
    parts: [
      {
        type: "text",
        text: await params.convertMentions(
          serverInfoContent,
          params.client,
          params.guildId,
          "User",
          params.botName,
          params.tomoriConfig.personal_memories_enabled,
          params.snapshot,
        ),
      },
    ],
    metadataTag: ContextItemTag.KNOWLEDGE_SERVER_INFO,
  };
}

function voicePresenceSuffix(params: Parameters<typeof buildServerInfoContextItem>[0]): string {
  const source = params.spokenTurn?.textSource;
  if (source) {
    return `, and this message was typed in #${source.channelName} by ${params.triggererName ?? source.message.author.displayName} during the call`;
  }
  const persona = params.snapshot?.tomoriState;
  if (params.spokenTurn || !persona || persona.is_alter) return "";
  const session = getVoiceSession(params.guildId);
  if (!session || !isVoiceRoomReady(session) || session.room.channelId === params.channelId) return "";
  const guild = params.client.guilds.cache.get(params.guildId);
  const room = guild?.channels.cache.get(session.room.channelId);
  if (
    getChannelPrivacyReason(room, params.tomoriConfig.private_channel_ids ?? [], { includeMemberDenials: true }) ||
    !room ||
    !guild
  ) {
    return ", in a voice call and replying by text here";
  }
  const names = Array.from(session.room.members.keys()).flatMap((id) => {
    const member = guild.members.cache.get(id);
    return member && isVoiceCallParticipant(session, id) ? [member.displayName] : [];
  });
  const participants = names.length ? ` with ${names.join(", ")}` : "";
  return `, in a voice call in #${room.name}${participants} and replying by text here`;
}
