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
    forgetParticipantMemberGuild(packet.d.id);
  }
}
