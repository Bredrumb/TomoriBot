import { MessageFlags, type ChatInputCommandInteraction, type ModalSubmitInteraction } from "discord.js";
import type { PanelAction } from "@/constants/panelActions";
import type { PanelReceipt } from "@/types/discord/panel";
import {
  SERVER_SKILL_LIMIT,
  type ServerSkill,
  type ServerSkillInput,
  serverSkillInputSchema,
} from "@/types/serverSkill";
import { getCachedTomoriState, getRecordedDbError } from "@/utils/cache/tomoriStateCache";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import type { CommandExecuteFunction } from "@/utils/discord/commandLoader";
import {
  beginPanelInteraction,
  deliverGuardedPanel,
  loadForPanelModal,
} from "@/utils/discord/interactions/panelController";
import type { GlobalInteractionRoute, GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { createNonce } from "@/utils/discord/panelRouteTokens";
import {
  SKILLS_ROUTE_NAMESPACE,
  SKILLS_ROUTE_VERSION,
  parseSkillsPanelRoute,
  skillFieldId,
  skillFingerprint,
} from "@/utils/discord/skillsPanelCatalog";
import { showRoutedRawModal } from "@/utils/discord/ui/modals";
import { editPanelReceipt, replyPanelReceipt } from "@/utils/discord/ui/panel";
import {
  buildSkillEditor,
  buildSkillsPanelPayload,
  buildSkillsUnavailablePayload,
  skillNameForReceipt,
  skillsRange,
} from "@/utils/discord/ui/skillsPanel";
import { log } from "@/utils/misc/logger";
import { recordPanelActionStat } from "@/utils/stats/panelActionMetrics";
import { localizer } from "@/utils/text/localizer";

type SkillInteraction = ChatInputCommandInteraction | GlobalRoutableInteraction;
const defaults = {
  getState: getCachedTomoriState,
  repository: skillRepository,
  showModal: showRoutedRawModal,
  recordAction: recordPanelActionStat,
};
type Dependencies = typeof defaults;

const notices = {
  denied: ["error", "general.errors.permission_denied_title", "general.errors.permission_denied_description"],
  missing: ["error", "general.errors.tomori_not_setup_title", "general.errors.tomori_not_setup_description"],
  unavailable: ["warning", "general.panel_notice.unavailable_heading", "commands.skills.manage.unavailable"],
  failed: ["error", "general.errors.unknown_error_title", "general.errors.unknown_error_description"],
  stale: ["warning", "commands.skills.stale_title", "commands.skills.manage.stale"],
  unchanged: ["info", "general.panel_notice.no_changes_heading", "commands.skills.manage.unchanged"],
  invalid: ["warning", "commands.skills.invalid_title", "commands.skills.invalid_description"],
  limit: ["warning", "commands.skills.limit_title", "commands.skills.limit_description"],
  duplicate: ["warning", "commands.skills.duplicate_title", "commands.skills.duplicate_description"],
  saved: ["success", "commands.skills.saved_title", "commands.skills.saved_description"],
  removed: ["success", "commands.skills.remove.success_title", "commands.skills.remove.success_description"],
} as const;

function receipt(locale: string, status: keyof typeof notices, name?: string): PanelReceipt {
  const [tone, heading, detail] = notices[status];
  return {
    tone,
    heading: localizer(locale, heading),
    detail: localizer(locale, detail, { limit: SERVER_SKILL_LIMIT, name: name ? skillNameForReceipt(name) : "" }),
    reason: detail,
  };
}

function authorized(interaction: SkillInteraction): boolean {
  return Boolean(interaction.guildId && interaction.memberPermissions?.has("ManageGuild"));
}

async function load(interaction: SkillInteraction, deps: Dependencies) {
  if (!interaction.guildId) return null;
  const state = await deps.getState(interaction.guildId);
  if (getRecordedDbError(interaction.guildId)) throw new Error("Server state unavailable");
  if (!state) return null;
  return { serverId: state.server_id, skills: await deps.repository.list(state.server_id) };
}

type Scope = NonNullable<Awaited<ReturnType<typeof load>>>;

function unavailable(interaction: SkillInteraction, locale: string, error: unknown, feedback?: PanelReceipt) {
  log.warn("Failed to load the skills panel", error, { metadata: { guildId: interaction.guildId } });
  return deliverGuardedPanel<void>(interaction, buildSkillsUnavailablePayload(locale, feedback), {
    locale,
    receipt: receipt(locale, "unavailable"),
  });
}

function repaint(
  interaction: SkillInteraction,
  locale: string,
  scope: Scope,
  view: {
    selectedId?: number;
    page?: number;
    confirm?: boolean;
    receipt?: PanelReceipt;
  } = {},
) {
  const payload = buildSkillsPanelPayload({ locale, actorId: interaction.user.id, ...scope, ...view });
  return deliverGuardedPanel<void>(interaction, payload, { locale, receipt: view.receipt });
}

function readSkill(modal: ModalSubmitInteraction, nonce: string): ServerSkillInput | undefined {
  const field = (name: keyof ServerSkillInput) => {
    const id = skillFieldId(nonce, name);
    return modal.fields.fields.has(id) ? modal.fields.getTextInputValue(id) : undefined;
  };
  return serverSkillInputSchema.safeParse({ name: field("name"), purpose: field("purpose"), prompt: field("prompt") })
    .data;
}

async function writeSkill(
  interaction: GlobalRoutableInteraction,
  locale: string,
  scope: Scope,
  deps: Dependencies,
  change:
    | { action: "save"; original?: ServerSkill; skill: ServerSkillInput }
    | { action: "remove"; original: ServerSkill },
) {
  const { serverId, skills } = scope;
  const { original } = change;
  const report = (status: keyof typeof notices) =>
    repaint(interaction, locale, scope, {
      selectedId: original?.skill_id,
      receipt: receipt(locale, status),
    });
  if (change.action === "save" && original) {
    const { name, purpose, prompt } = change.skill;
    if (name === original.name && purpose === original.purpose && prompt === original.prompt)
      return report("unchanged");
  }
  let outcome: "success" | "stale" | "duplicate" | "limit";
  try {
    outcome =
      change.action === "remove"
        ? await deps.repository.remove(serverId, [change.original])
        : original
          ? await deps.repository.edit(serverId, original, change.skill)
          : await deps.repository.add(serverId, change.skill);
  } catch (error) {
    log.error("Failed to update server skills", error, { serverId });
    return report("failed");
  }
  let selectedId = original?.skill_id;
  let feedback: PanelReceipt;
  if (outcome === "success") {
    let action: PanelAction;
    if (change.action === "remove") {
      action = "skills.workspace.skill.remove";
      feedback = receipt(locale, "removed", change.original.name);
      const index = skills.indexOf(change.original);
      selectedId = (skills[index + 1] ?? skills[index - 1])?.skill_id;
    } else {
      action = original ? "skills.workspace.skill.edit" : "skills.workspace.skill.add";
      feedback = receipt(locale, "saved", change.skill.name);
    }
    void deps.recordAction({ action, serverId, userDiscId: interaction.user.id });
  } else {
    feedback = receipt(locale, outcome);
  }
  let refreshed: ServerSkill[];
  try {
    refreshed = await deps.repository.list(serverId);
  } catch (error) {
    return unavailable(interaction, locale, error, feedback);
  }
  if (outcome === "success" && change.action === "save" && !original)
    selectedId = refreshed.find((row) => row.name === change.skill.name)?.skill_id;
  return repaint(interaction, locale, { serverId, skills: refreshed }, { selectedId, receipt: feedback });
}

export function createSkillsInteractionRoute(overrides: Partial<Dependencies> = {}): GlobalInteractionRoute {
  const deps = { ...defaults, ...overrides };
  return {
    namespace: SKILLS_ROUTE_NAMESPACE,
    version: SKILLS_ROUTE_VERSION,
    async execute(_client, interaction, parsed) {
      const route = parseSkillsPanelRoute(parsed);
      if (!route) throw new Error("Malformed skills route");
      const { locale, action } = route;
      if (
        action === "select"
          ? !interaction.isStringSelectMenu()
          : action === "save"
            ? !interaction.isModalSubmit()
            : !interaction.isButton()
      ) {
        throw new Error("Skills route interaction type mismatch");
      }

      const value = interaction.isStringSelectMenu() ? interaction.values[0] : undefined;
      const actorId = interaction.user.id;
      if (!interaction.isModalSubmit() && (action === "edit" || value === "add")) {
        const refuse = (status: keyof typeof notices) => replyPanelReceipt(interaction, receipt(locale, status));
        if (!authorized(interaction)) return refuse("denied");
        let scope: Scope | null;
        try {
          scope = await loadForPanelModal(interaction, () => load(interaction, deps));
        } catch (error) {
          log.warn("Failed to load the skill editor", error, { metadata: { guildId: interaction.guildId } });
          return refuse("unavailable");
        }
        if (!scope) return refuse("missing");
        const { skills, serverId } = scope;
        const original = action === "edit" ? skills.find((skill) => skill.skill_id === route.skillId) : undefined;
        const fp = skillFingerprint(serverId, actorId, original);
        if (action === "edit" && (!original || route.fp !== fp)) return refuse("stale");
        if (!original && skills.length >= SERVER_SKILL_LIMIT) return refuse("limit");
        return deps.showModal(interaction, buildSkillEditor(locale, fp, createNonce(), original));
      }

      let scope: Scope | null;
      try {
        scope = await beginPanelInteraction(interaction, {
          authorize: () => authorized(interaction),
          onDenied: () => editPanelReceipt(interaction, receipt(locale, "denied")),
          load: () => load(interaction, deps),
          onMissing: () => editPanelReceipt(interaction, receipt(locale, "missing")),
        });
      } catch (error) {
        return unavailable(interaction, locale, error);
      }
      if (!scope) return;
      const { serverId, skills } = scope;
      const stale = () => repaint(interaction, locale, scope, { receipt: receipt(locale, "stale") });
      if (route.action === "select") {
        const selected = skillsRange(skills, route.page).visibleItems.find((skill) => String(skill.skill_id) === value);
        if (!selected) return stale();
        return repaint(interaction, locale, scope, { selectedId: selected.skill_id, page: route.page });
      }
      const selectedId = route.skillId;
      const original = skills.find((skill) => skill.skill_id === selectedId);
      if (selectedId && !original) return stale();
      if (route.action === "view") return repaint(interaction, locale, scope, { selectedId, page: route.page });
      if (route.fp !== skillFingerprint(serverId, actorId, original)) return stale();
      if (route.action === "remove") return repaint(interaction, locale, scope, { selectedId, confirm: true });
      if (route.action === "confirm" && original)
        return writeSkill(interaction, locale, scope, deps, { action: "remove", original });
      if (route.action === "save" && interaction.isModalSubmit()) {
        const skill = readSkill(interaction, route.nonce);
        if (!skill) return repaint(interaction, locale, scope, { selectedId, receipt: receipt(locale, "invalid") });
        return writeSkill(interaction, locale, scope, deps, { action: "save", original, skill });
      }
      throw new Error("Unexpected skills action");
    },
  };
}

export const skillsInteractionRoute = createSkillsInteractionRoute();

export const executeSkillsManageCommand: CommandExecuteFunction = async (_client, interaction, _userData, locale) => {
  if (!interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!authorized(interaction)) return editPanelReceipt(interaction, receipt(locale, "denied"));
  let scope: Scope | null;
  try {
    scope = await load(interaction, defaults);
  } catch (error) {
    return unavailable(interaction, locale, error);
  }
  if (!scope) return editPanelReceipt(interaction, receipt(locale, "missing"));
  return repaint(interaction, locale, scope);
};
