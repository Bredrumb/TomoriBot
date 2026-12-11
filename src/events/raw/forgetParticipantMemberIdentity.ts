import type { Client, GatewayDispatchPayload } from "discord.js";
import {
  forgetParticipantMemberGuild,
  forgetParticipantMemberIdentity,
} from "@/utils/text/participants/candidateSources";

export default async function forgetChangedParticipantMember(
  _client: Client,
  packet: GatewayDispatchPayload,
): Promise<void> {
  if (packet.t === "GUILD_MEMBER_REMOVE" || packet.t === "GUILD_MEMBER_UPDATE") {
    forgetParticipantMemberIdentity(packet.d.guild_id, packet.d.user.id);
  } else if (packet.t === "GUILD_DELETE") {
    // Member packets stop while the bot is out of the guild or the guild is unavailable, so nothing remembered holds.
    forgetParticipantMemberGuild(packet.d.id);
  }
}
