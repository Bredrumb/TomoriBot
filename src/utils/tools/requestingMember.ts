import type { GuildMember } from "discord.js";
import type { ToolContext } from "@/types/tool/interfaces";

export async function resolveRequestingMember(context: ToolContext): Promise<GuildMember | null> {
  // A borrowed turn has no human requester, so its anchor author (often a manager or the bot) grants nothing.
  if (context.borrowsTriggerMessage || !context.userId || !context.guildId) return null;
  if (context.message?.member?.id === context.userId) return context.message.member;
  const guild = await context.client.guilds.fetch(context.guildId).catch(() => null);
  return guild ? await guild.members.fetch(context.userId).catch(() => null) : null;
}
