import type { ChatInputCommandInteraction, ModalSubmitInteraction } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import type { PanelReceipt } from "@/types/discord/panel";
import {
  getShortTermMemoryForServerChannel,
  getShortTermMemoryForUserChannel,
  preWarmStmEntry,
} from "@/utils/cache/shortTermMemoryCache";
import { shortTermMemoryRepository } from "@/utils/db/repositories/ShortTermMemoryRepository";
import type { ConfigPersonaOperations } from "@/utils/discord/interactions/configPersonaOperations";
import type { GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { readPersonaStmEdit, type PersonaStmView } from "@/utils/discord/ui/personaStm";
import { localizer } from "@/utils/text/localizer";

export async function loadPersonaStmView(
  interaction: GlobalRoutableInteraction | ChatInputCommandInteraction,
  persona: TomoriState,
  source: "channel" | "warmed-server" = "channel",
): Promise<PersonaStmView> {
  const { guildId, channelId, user } = interaction;
  const personaId = persona.persona_id;
  const [stmCategories] = await Promise.all([
    shortTermMemoryRepository.getStmCategories(persona.server_id),
    source === "channel" &&
      channelId &&
      personaId &&
      preWarmStmEntry(guildId ? "server" : "user", guildId ?? user.id, channelId, personaId),
  ]);
  const stmEntry =
    channelId && personaId
      ? guildId
        ? getShortTermMemoryForServerChannel(guildId, channelId, personaId)
        : getShortTermMemoryForUserChannel(user.id, channelId, personaId)
      : undefined;
  return { channelId, stmCategories, stmEntry };
}

export async function submitPersonaStmEdit(
  modal: ModalSubmitInteraction,
  route: { locale: string; nonce: string },
  persona: TomoriState,
  view: PersonaStmView,
  editStm: ConfigPersonaOperations["editStm"],
): Promise<PanelReceipt | null> {
  if (!view.channelId || !persona.persona_id) return null;
  const edit = readPersonaStmEdit(modal, route.nonce, view);
  if (!edit) return null;
  const channel = modal.channel;
  const result = await editStm({
    userDiscId: modal.user.id,
    channelId: view.channelId,
    serverDiscId: modal.guildId ?? "DM",
    serverName: modal.guild?.name,
    channelName: channel && "name" in channel && typeof channel.name === "string" ? channel.name : undefined,
    personaId: persona.persona_id,
    personaLineageId: persona.persona_lineage_id,
    ...edit,
  });
  const { locale } = route;
  return result.status === "success"
    ? {
        tone: "success",
        heading: localizer(locale, "commands.config.panel.stm_success_heading"),
        detail: localizer(locale, "commands.config.panel.stm_success_detail"),
      }
    : {
        tone: "error",
        heading: localizer(locale, "commands.config.panel.write_failed_heading"),
        detail: localizer(locale, "commands.config.panel.write_failed_detail"),
      };
}
