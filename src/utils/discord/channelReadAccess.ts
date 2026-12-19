import { PermissionFlagsBits, type Guild, type GuildMember, type GuildTextBasedChannel } from "discord.js";
import type { ToolContext } from "@/types/tool/interfaces";

export async function resolveChannelReadMembers(guild: Guild, context: ToolContext) {
  const botMember =
    guild.members.me ??
    (context.client.user ? await guild.members.fetch(context.client.user.id).catch(() => null) : null);
  const invokingMember = context.borrowsTriggerMessage
    ? null
    : context.message && context.message.member?.id === context.userId
      ? context.message.member
      : context.userId
        ? await guild.members.fetch(context.userId).catch(() => null)
        : null;
  return { botMember, invokingMember };
}

export function getChannelReadPermissions(channel: GuildTextBasedChannel, member: GuildMember) {
  const permissions = channel.permissionsFor(member);
  return {
    permissions,
    canView: permissions?.has(PermissionFlagsBits.ViewChannel) === true,
    canReadHistory: permissions?.has(PermissionFlagsBits.ReadMessageHistory) === true,
  };
}
