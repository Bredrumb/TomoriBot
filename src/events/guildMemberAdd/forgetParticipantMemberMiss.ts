import type { Client, GuildMember } from "discord.js";
import { forgetParticipantMemberMiss } from "@/utils/text/participants/candidateSources";

const handler = async (_client: Client, member: GuildMember): Promise<void> => {
  forgetParticipantMemberMiss(member.guild.id, member.id);
};

export default handler;
