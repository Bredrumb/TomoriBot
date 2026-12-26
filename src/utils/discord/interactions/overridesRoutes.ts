import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import type { PanelReceipt } from "@/types/discord/panel";
import {
  loadServerOverrides,
  removeServerOverrides,
  type ServerOverride,
  type ServerOverrides,
} from "@/utils/db/repositories/ServerOverrideRepository";
import {
  panelPageNotFoundReceipt,
  resolvePanelPage,
  type PanelPageDestination,
} from "@/utils/discord/autocomplete/panelPageAutocomplete";
import { storeChecklistSnapshot, takeChecklistSnapshot } from "@/utils/discord/interactions/checklistSnapshotStore";
import {
  acknowledgePanelInteraction,
  deliverGuardedPanel,
  loadForPanelModal,
} from "@/utils/discord/interactions/panelController";
import type { GlobalInteractionRoute, GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import {
  OVERRIDE_PAGES,
  OVERRIDE_PAGE_LABELS,
  OVERRIDES_NAMESPACE,
  OVERRIDES_VERSION,
  overrideFingerprint,
  overrideTargetKey,
  parseOverrideRoute,
  selectOverrideGroups,
  type OverrideLocation,
  type OverridePage,
} from "@/utils/discord/overridesPanelCatalog";
import { createNonce } from "@/utils/discord/panelRouteTokens";
import { showRoutedRawModal, takeRawModalCheckboxGroupValues } from "@/utils/discord/ui/modals";
import {
  buildOverrideChecklist,
  buildOverridesPanelPayload,
  overrideChecklistId,
  removalReceipt,
} from "@/utils/discord/ui/overridesPanel";
import { editPanelReceipt, replyPanelReceipt } from "@/utils/discord/ui/panel";
import { log } from "@/utils/misc/logger";
import { recordPanelActionStat } from "@/utils/stats/panelActionMetrics";
import { localizer } from "@/utils/text/localizer";

export function listOverridesPageDestinations(locale: string): PanelPageDestination<OverridePage, null>[] {
  return OVERRIDE_PAGES.map((category) => ({
    category,
    categoryLabel: localizer(locale, OVERRIDE_PAGE_LABELS[category]),
    page: null,
    pageLabel: null,
  }));
}

type Interaction = ChatInputCommandInteraction | GlobalRoutableInteraction;
const dependencies = {
  load: loadServerOverrides,
  remove: removeServerOverrides,
  show: showRoutedRawModal,
  takeValues: takeRawModalCheckboxGroupValues,
  record: recordPanelActionStat,
};

function stale(locale: string): PanelReceipt {
  return {
    tone: "warning",
    heading: localizer(locale, "commands.overrides.stale_title"),
    detail: localizer(locale, "commands.overrides.stale"),
  };
}

async function repaint(
  interaction: Interaction,
  state: ServerOverrides | null,
  location: OverrideLocation,
  options: Parameters<typeof buildOverridesPanelPayload>[3] = {},
): Promise<void> {
  const payload = buildOverridesPanelPayload(state, location, interaction.guild, options);
  await deliverGuardedPanel(interaction, payload, {
    method: "editReply",
    locale: location.locale,
    receipt: options.receipt,
    panel: OVERRIDES_NAMESPACE,
  });
}

async function resolveState(
  interaction: Interaction,
  location: OverrideLocation,
  load: typeof loadServerOverrides,
  opensModal = false,
  receipt?: PanelReceipt,
): Promise<ServerOverrides | null> {
  const { locale } = location;
  const refuse = opensModal ? replyPanelReceipt : editPanelReceipt;
  const guildId = interaction.guildId;
  if (!guildId || !interaction.memberPermissions?.has("ManageGuild")) {
    await refuse(interaction, {
      tone: "error",
      heading: localizer(locale, "general.errors.permission_denied_title"),
      detail: localizer(locale, "general.errors.permission_denied_description"),
    });
    return null;
  }
  let state: ServerOverrides | null;
  try {
    state = opensModal ? await loadForPanelModal(interaction, () => load(guildId)) : await load(guildId);
  } catch (error) {
    void log.error("Could not load server overrides", error, { metadata: { guildId } });
    if (opensModal) {
      await replyPanelReceipt(interaction, {
        tone: "error",
        heading: localizer(locale, "commands.overrides.title"),
        detail: localizer(locale, "commands.overrides.unavailable"),
      });
    } else {
      await repaint(interaction, null, location, { receipt });
    }
    return null;
  }
  if (!state) {
    await refuse(interaction, {
      tone: "error",
      heading: localizer(locale, "general.errors.tomori_not_setup_title"),
      detail: localizer(locale, "general.errors.tomori_not_setup_description"),
    });
  }
  return state;
}

export async function executeOverridesCommand(
  interaction: ChatInputCommandInteraction,
  locale: string,
  requestedPage: string | null,
  load = loadServerOverrides,
): Promise<void> {
  if (!interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const destination = requestedPage ? resolvePanelPage(listOverridesPageDestinations(locale), requestedPage) : null;
  const location = { locale, page: destination?.category ?? "overview", range: 0 };
  const state = await resolveState(interaction, location, load);
  if (state) {
    await repaint(interaction, state, location, {
      receipt: requestedPage && !destination ? panelPageNotFoundReceipt(locale) : undefined,
    });
  }
}

function uncheckedModels(state: ServerOverrides, nonce: string, kept: string[] | undefined): ServerOverride[] | null {
  const presented = takeChecklistSnapshot(nonce);
  if (!presented || !kept) return null;
  const checked = new Set(kept);
  const indices = presented.map((_, index) => String(index));
  if (checked.size !== kept.length || kept.some((value) => !indices.includes(value))) return null;
  const current = new Map(
    state.entries.filter((entry) => entry.kind === "model").map((entry) => [overrideFingerprint(state, entry), entry]),
  );
  const removals: ServerOverride[] = [];
  for (const [index, key] of presented.entries()) {
    if (checked.has(String(index))) continue;
    const entry = current.get(key);
    if (!entry) return null;
    removals.push(entry);
  }
  return removals;
}

export function createOverridesInteractionRoute(overrides: Partial<typeof dependencies> = {}): GlobalInteractionRoute {
  const deps = { ...dependencies, ...overrides };
  return {
    namespace: OVERRIDES_NAMESPACE,
    version: OVERRIDES_VERSION,
    async execute(_client, interaction, parsed) {
      const route = parseOverrideRoute(parsed);
      if (!route) throw new Error("Malformed overrides route");
      const { locale, page, range, action } = route;
      const location = { locale, page, range };
      if (
        action === "submit"
          ? !interaction.isModalSubmit()
          : action === "pick"
            ? !interaction.isStringSelectMenu()
            : !interaction.isButton()
      ) {
        throw new Error(`Unexpected interaction for overrides ${action}`);
      }
      if (action !== "models") await acknowledgePanelInteraction(interaction, action);
      const state = await resolveState(interaction, location, deps.load, action === "models");
      if (!state) return;
      if (action === "tab" || action === "page") return repaint(interaction, state, location);

      const selection = selectOverrideGroups(state, page, range);
      const groups = selection.visibleItems;
      if (action === "models" && interaction.isButton()) {
        const entries = groups.flatMap((group) => group.entries).filter((entry) => entry.kind === "model");
        if (!entries.length || selection.rangeIndex !== range) return replyPanelReceipt(interaction, stale(locale));
        const nonce = createNonce();
        storeChecklistSnapshot(
          nonce,
          entries.map((entry) => overrideFingerprint(state, entry)),
        );
        await deps.show(
          interaction,
          buildOverrideChecklist(location, nonce, entries, selection.rangeCount > 1, interaction.guild),
        );
        return;
      }

      const changed = () => repaint(interaction, state, location, { receipt: stale(locale) });
      if (action === "view" || action === "pick") {
        const key = action === "view" ? route.key : interaction.isStringSelectMenu() ? interaction.values[0] : null;
        const selected = groups.find((group) => overrideTargetKey(group.target) === key);
        return selected ? repaint(interaction, state, location, { selected }) : changed();
      }

      let entries: ServerOverride[];
      if (action === "submit") {
        const kept = deps.takeValues(interaction.id, overrideChecklistId(route.key));
        const removals = uncheckedModels(state, route.key, kept);
        if (!removals) return changed();
        if (!removals.length) {
          return repaint(interaction, state, location, {
            receipt: {
              tone: "info",
              heading: localizer(locale, "commands.overrides.unchanged_title"),
              detail: localizer(locale, "commands.overrides.unchanged"),
            },
          });
        }
        entries = removals;
      } else if (action === "ask" || action === "confirm") {
        const entry = groups
          .flatMap((group) => group.entries)
          .find((item) => overrideFingerprint(state, item) === route.key);
        if (!entry || entry.kind === "model") return changed();
        if (action === "ask") return repaint(interaction, state, location, { confirmation: entry });
        entries = [entry];
      } else {
        throw new Error("Unexpected overrides action");
      }

      let receipt: PanelReceipt;
      try {
        if (await deps.remove(state, entries)) {
          void deps.record({
            action: `overrides.workspace.${entries[0].kind}.remove`,
            serverId: state.serverId,
            userDiscId: interaction.user.id,
          });
          receipt = removalReceipt(locale, entries);
        } else {
          receipt = stale(locale);
        }
      } catch (error) {
        void log.error("Could not remove server overrides", error, { serverId: state.serverId });
        receipt = {
          tone: "error",
          heading: localizer(locale, "commands.overrides.unchanged_title"),
          detail: localizer(locale, "commands.overrides.failed"),
        };
      }
      const updated = await resolveState(interaction, location, deps.load, false, receipt);
      if (!updated) return;
      if (receipt.tone === "success" && !selectOverrideGroups(updated, page, range).totalCount) {
        location.page = "overview";
        location.range = 0;
      }
      await repaint(interaction, updated, location, { receipt });
    },
  };
}

export const overridesInteractionRoute = createOverridesInteractionRoute();
