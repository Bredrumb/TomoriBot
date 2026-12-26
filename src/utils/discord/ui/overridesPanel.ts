import {
  ButtonStyle,
  ComponentType,
  escapeMarkdown,
  MessageFlags,
  type ButtonComponentData,
  type ComponentInContainerData,
  type Guild,
  type TextDisplayComponentData,
} from "discord.js";
import { CooldownType } from "@/types/db/schema";
import type { PanelReceipt } from "@/types/discord/panel";
import type { OverrideTarget, ServerOverride, ServerOverrides } from "@/utils/db/repositories/ServerOverrideRepository";
import { formatHumanizerSummary } from "@/utils/discord/humanizerOptions";
import { COOLDOWN_TYPE_KEYS } from "@/utils/discord/moderationPanelCatalog";
import {
  OVERRIDE_PAGES,
  OVERRIDE_PAGE_LABELS,
  OVERRIDES_NAMESPACE,
  OVERRIDES_VERSION,
  overrideFingerprint,
  overrideId,
  overrideSegments,
  overrideTargetKey,
  selectOverrideGroups,
  type OverrideGroup,
  type OverrideLocation,
  type OverridePage,
  type OverrideRoute,
} from "@/utils/discord/overridesPanelCatalog";
import { buildConfigModalFieldId, type RawModalPayload } from "@/utils/discord/ui/configModals";
import { safeSelectOptionText } from "@/utils/discord/ui/modals";
import { formatModelOverrideModelSummary } from "@/utils/discord/ui/modelRoutingControls";
import {
  buildCategoryButtonRow,
  buildPaginationRow,
  buildPanelContainer,
  buildPanelReceiptContainer,
} from "@/utils/discord/ui/panel";
import { escapeDiscordMarkdown } from "@/utils/text/discordMarkdown";
import { formatLocaleInteger, localizer } from "@/utils/text/localizer";
import { renderFencedPreview } from "@/utils/text/textPreview";

const LABELS = {
  model: "commands.config.panel.channels_overrides_text_model_title",
  prompt: "commands.config.panel.channels_overrides_prompt_title",
  note: "commands.config.panel.channels_overrides_context_note_title",
  auto: "commands.overrides.auto",
  cooldown: "commands.config.panel.trigger_cooldown_title",
  style: "commands.config.panel.response_style_title",
};
const MODES = {
  append: "commands.config.panel.channels_overrides_prompt_mode_append",
  replace: "commands.config.panel.channels_overrides_prompt_mode_replace",
};
const PAGE_COPY = {
  models: ["commands.overrides.models_title", "commands.overrides.models_help", "commands.overrides.models_empty"],
  prompts: ["commands.overrides.prompts_title", "commands.overrides.prompts_help", "commands.overrides.prompts_empty"],
  notes: ["commands.overrides.notes_title", "commands.overrides.notes_help", "commands.overrides.notes_empty"],
  behavior: [
    "commands.overrides.behavior_title",
    "commands.overrides.behavior_help",
    "commands.overrides.behavior_empty",
  ],
};
const COUNTS = {
  override: ["commands.overrides.override_one", "commands.overrides.override_many"],
  channel: ["commands.overrides.channel_one", "commands.overrides.channel_many"],
  persona: ["commands.overrides.persona_one", "commands.overrides.persona_many"],
};
const DEFAULT_LABEL = "commands.config.panel.server_default_label";
const DIVIDER = { type: ComponentType.Separator, divider: true, spacing: 1 } as const;

function display(content: string): TextDisplayComponentData {
  return { type: ComponentType.TextDisplay, content };
}

function button(
  label: string,
  route: OverrideRoute,
  style: ButtonStyle.Secondary | ButtonStyle.Danger = ButtonStyle.Secondary,
): ButtonComponentData {
  return { type: ComponentType.Button, label, customId: overrideId(route), style };
}

function inline(value: string): string {
  return escapeDiscordMarkdown(value.replaceAll(/\s+/gu, " "));
}

function panelModelLabel(model: NonNullable<ServerOverrides["model"]>): string {
  return safeSelectOptionText(escapeMarkdown(formatModelOverrideModelSummary(model).replaceAll(/\s+/gu, " ")));
}

function targetLabel(locale: string, target: OverrideTarget): string {
  if (target.scope === "channel") return `<#${target.id}>`;
  const name = `**${inline(target.name)}**`;
  return target.main ? localizer(locale, "commands.overrides.main", { name }) : name;
}

function optionLabel(locale: string, target: OverrideTarget, guild: Guild | null): string {
  if (target.scope === "channel") return `#${guild?.channels.cache.get(target.id)?.name ?? target.id}`;
  return target.main ? localizer(locale, "commands.overrides.main", { name: target.name }) : target.name;
}

function overview(locale: string, entries: ServerOverride[]): string {
  const count = (kind: keyof typeof COUNTS, n: number) =>
    localizer(locale, COUNTS[kind][n === 1 ? 0 : 1], { count: formatLocaleInteger(n, locale) });
  const scoped = (items: ServerOverride[], scope: OverrideTarget["scope"]) =>
    new Set(items.filter((item) => item.target.scope === scope).map((item) => item.target.id)).size;
  const channels = scoped(entries, "channel");
  const personas = scoped(entries, "persona");
  const total = count("override", entries.length);
  const summary =
    channels && personas
      ? localizer(locale, "commands.overrides.summary", {
          total,
          channels: count("channel", channels),
          personas: count("persona", personas),
        })
      : localizer(locale, "commands.overrides.single_scope", {
          total,
          targets: channels ? count("channel", channels) : count("persona", personas),
        });
  const ofKind = (kind: ServerOverride["kind"]) => entries.filter((item) => item.kind === kind);
  const heading = (page: OverridePage, n: number) =>
    `### ${localizer(locale, OVERRIDE_PAGE_LABELS[page])} (${formatLocaleInteger(n, locale)})`;
  const bullet = (label: string, value: string) => `> - ${localizer(locale, label)} · ${value}`;
  const both = (kind: "model" | "note") => {
    const items = ofKind(kind);
    return bullet(
      LABELS[kind],
      `${count("channel", scoped(items, "channel"))}, ${count("persona", scoped(items, "persona"))}`,
    );
  };
  const prompts = entries.filter((item) => item.kind === "prompt");
  const behavior = ["auto", "cooldown", "style"] as const;
  return [
    `## ${localizer(locale, "commands.overrides.title")}`,
    summary,
    heading("models", ofKind("model").length),
    both("model"),
    heading("prompts", prompts.length),
    bullet(MODES.append, count("channel", prompts.filter((item) => item.mode === "append").length)),
    bullet(MODES.replace, count("channel", prompts.filter((item) => item.mode === "replace").length)),
    heading("notes", ofKind("note").length),
    both("note"),
    heading(
      "behavior",
      behavior.reduce((n, kind) => n + ofKind(kind).length, 0),
    ),
    ...behavior.map((kind) =>
      bullet(LABELS[kind], count(kind === "style" ? "persona" : "channel", ofKind(kind).length)),
    ),
  ].join("\n");
}

function cooldown(locale: string, value: CooldownType, seconds: number): string {
  const type = localizer(locale, COOLDOWN_TYPE_KEYS[value]);
  if (value === CooldownType.OFF) return type;
  return localizer(
    locale,
    seconds === 1 ? "commands.overrides.cooldown_second" : "commands.overrides.cooldown_seconds",
    { type, seconds },
  );
}

function entryValue(locale: string, entry: ServerOverride): string {
  switch (entry.kind) {
    case "model":
      return panelModelLabel(entry.model);
    case "prompt":
      return localizer(locale, MODES[entry.mode]);
    case "note":
      return localizer(locale, "commands.overrides.depth_value", { depth: entry.depth });
    case "auto":
      return inline(entry.name);
    case "cooldown":
      return cooldown(locale, entry.type, entry.seconds);
    case "style":
      return formatHumanizerSummary(locale, entry.settings);
  }
}

function summaryLine(locale: string, entry: ServerOverride): string {
  const value = entryValue(locale, entry);
  if (entry.kind === "model") return `> - ${value}`;
  const label = localizer(locale, LABELS[entry.kind]);
  if (entry.kind === "prompt" || entry.kind === "note") return `> - ${label} (${value})`;
  return `> - ${label} · ${value}`;
}

function editorPath(locale: string, editor: "channel" | "persona" | "auto" | "cooldown" | "advanced"): string {
  const [category, page] = {
    channel: ["commands.config.panel.category_channels", "commands.config.panel.page_channels_overrides"],
    persona: ["commands.config.panel.category_persona", "commands.config.panel.page_persona_overrides"],
    auto: ["commands.config.panel.category_channels", "commands.config.panel.page_channels_auto_trigger"],
    cooldown: ["commands.config.panel.category_behavior", "commands.config.panel.page_behavior_trigger_access"],
    advanced: ["commands.config.panel.category_persona", "commands.config.panel.page_persona_advanced"],
  }[editor];
  return `\`/config\` > ${localizer(locale, category)} > ${localizer(locale, page)}`;
}

function list(
  state: ServerOverrides,
  location: OverrideLocation,
  selection: ReturnType<typeof selectOverrideGroups>,
): ComponentInContainerData[] {
  const { locale, page } = location;
  if (page === "overview") return [display(overview(locale, state.entries))];
  const [title, help, empty] = PAGE_COPY[page];
  if (!selection.totalCount) return [display(`### ${localizer(locale, title)}\n${localizer(locale, empty)}`)];
  const lines = [`## ${localizer(locale, title)}`, localizer(locale, help)];
  if (page === "models") {
    const model = state.model ? panelModelLabel(state.model) : localizer(locale, "commands.overrides.unset");
    lines.push(`> - ${localizer(locale, DEFAULT_LABEL)} · ${model}`);
  }
  const components: ComponentInContainerData[] = [display(lines.join("\n"))];
  for (const scope of ["channel", "persona"] as const) {
    const groups = selection.visibleItems.filter((group) => group.target.scope === scope);
    if (!groups.length) continue;
    const heading = `### ${localizer(locale, scope === "channel" ? "commands.config.panel.category_channels" : "commands.overrides.personas")}`;
    const rows = groups.map(({ target, entries }) =>
      [`> ${targetLabel(locale, target)}`, ...entries.map((entry) => summaryLine(locale, entry))].join("\n"),
    );
    if (page === "models") {
      components.push(display([heading, ...rows].join("\n")));
    } else {
      components.push(display(heading));
      for (const [index, group] of groups.entries()) {
        components.push({
          type: ComponentType.Section,
          components: [display(rows[index])],
          accessory: button(localizer(locale, "commands.overrides.view"), {
            ...location,
            action: "view",
            key: overrideTargetKey(group.target),
          }),
        });
      }
    }
  }
  const pagination = buildPaginationRow({
    locale,
    rangeIndex: selection.rangeIndex,
    rangeCount: selection.rangeCount,
    namespace: OVERRIDES_NAMESPACE,
    version: OVERRIDES_VERSION,
    buildSegments: { page: (range) => overrideSegments({ ...location, action: "page", range }) },
  });
  if (pagination) components.push(pagination);
  if (page === "models") {
    components.push({
      type: ComponentType.ActionRow,
      components: [
        button(
          localizer(locale, "commands.overrides.remove_models"),
          { ...location, action: "models" },
          ButtonStyle.Danger,
        ),
      ],
    });
    components.push(
      display(
        `-# ${localizer(locale, "commands.overrides.edit_models", {
          channelPath: editorPath(locale, "channel"),
          personaPath: editorPath(locale, "persona"),
        })}`,
      ),
    );
  } else if (page === "prompts") {
    components.push(
      display(`-# ${localizer(locale, "commands.overrides.edit", { path: editorPath(locale, "channel") })}`),
    );
  }
  return components;
}

type DetailEntry = Exclude<ServerOverride, { kind: "model" }>;

function detailCopy(locale: string, entry: DetailEntry) {
  switch (entry.kind) {
    case "prompt":
      return {
        editor: editorPath(locale, "channel"),
        action: localizer(locale, "commands.overrides.remove_prompt"),
        help: localizer(
          locale,
          entry.mode === "append" ? "commands.overrides.append_help" : "commands.overrides.replace_help",
        ),
        effect: localizer(locale, "commands.overrides.prompt_effect"),
      };
    case "note": {
      const channel = entry.target.scope === "channel";
      return {
        editor: editorPath(locale, channel ? "channel" : "advanced"),
        action: localizer(locale, "commands.overrides.remove_note"),
        help: localizer(
          locale,
          channel ? "commands.overrides.channel_note_help" : "commands.overrides.persona_note_help",
        ),
        effect: localizer(
          locale,
          channel ? "commands.overrides.channel_note_effect" : "commands.overrides.persona_note_effect",
        ),
      };
    }
    case "auto":
      return {
        editor: editorPath(locale, "auto"),
        action: localizer(locale, "commands.overrides.remove_auto"),
        help: localizer(locale, "commands.overrides.auto_help", { name: inline(entry.name) }),
        effect: localizer(locale, "commands.overrides.auto_effect"),
      };
    case "cooldown":
      return {
        editor: editorPath(locale, "cooldown"),
        action: localizer(locale, "commands.overrides.remove_cooldown"),
        help: localizer(locale, "commands.overrides.cooldown_help"),
        effect: localizer(locale, "commands.overrides.cooldown_effect"),
      };
    case "style":
      return {
        editor: editorPath(locale, "persona"),
        action: localizer(locale, "commands.overrides.remove_style"),
        help: localizer(locale, "commands.overrides.style_help"),
        effect: localizer(locale, "commands.overrides.style_effect"),
      };
  }
}

function detailValues(locale: string, state: ServerOverrides, entry: DetailEntry): string {
  const line = (label: string, value: string) => `> - ${localizer(locale, label)} · ${value}`;
  if (entry.kind === "prompt" || entry.kind === "note") {
    const value =
      entry.kind === "prompt"
        ? line("commands.config.panel.channels_overrides_prompt_mode_label", entryValue(locale, entry))
        : line("commands.config.panel.channels_overrides_context_note_depth_label", String(entry.depth));
    return `${value}\n${renderFencedPreview(locale, entry.text)}`;
  }
  const current = line(
    entry.target.scope === "channel"
      ? "commands.config.panel.channels_overrides_channel_override_label"
      : "commands.config.panel.persona_override_label",
    entryValue(locale, entry),
  );
  const inherited =
    entry.kind === "auto"
      ? line("commands.overrides.main_persona", inline(state.mainName))
      : line(
          DEFAULT_LABEL,
          entry.kind === "style"
            ? formatHumanizerSummary(locale, state.style)
            : cooldown(locale, state.cooldown.cooldown_type, state.cooldown.cooldown_length),
        );
  return `${current}\n${inherited}`;
}

function detail(
  state: ServerOverrides,
  location: OverrideLocation,
  group: OverrideGroup,
  visible: OverrideGroup[],
  guild: Guild | null,
): ComponentInContainerData[] {
  const { locale } = location;
  const { target } = group;
  const channel = target.scope === "channel";
  const options = visible.filter((item) => item.target.scope === target.scope);
  const components: ComponentInContainerData[] = [];
  if (options.length > 1) {
    components.push({
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.StringSelect,
          customId: overrideId({ ...location, action: "pick" }),
          placeholder: localizer(
            locale,
            channel ? "commands.overrides.choose_channel" : "commands.overrides.choose_persona",
          ),
          options: options.map((item) => ({
            label: safeSelectOptionText(optionLabel(locale, item.target, guild)),
            value: overrideTargetKey(item.target),
            default: item.target.id === target.id,
          })),
        },
      ],
    });
  }
  components.push(
    display(
      `## ${localizer(locale, channel ? "commands.overrides.channel_heading" : "commands.overrides.persona_heading", { target: targetLabel(locale, target) })}`,
    ),
  );
  for (const entry of group.entries) {
    if (entry.kind === "model") continue;
    const copy = detailCopy(locale, entry);
    components.push(
      display(`### ${localizer(locale, LABELS[entry.kind])}\n${copy.help}\n${detailValues(locale, state, entry)}`),
      {
        type: ComponentType.ActionRow,
        components: [
          button(
            copy.action,
            { ...location, action: "ask", key: overrideFingerprint(state, entry) },
            ButtonStyle.Danger,
          ),
        ],
      },
      display(`-# ${localizer(locale, "commands.overrides.edit", { path: copy.editor })}`),
    );
  }
  components.push(DIVIDER, {
    type: ComponentType.ActionRow,
    components: [button(localizer(locale, "commands.overrides.back"), { ...location, action: "page" })],
  });
  return components;
}

function confirmation(
  state: ServerOverrides,
  location: OverrideLocation,
  entry: DetailEntry,
): ComponentInContainerData[] {
  const { locale } = location;
  const { action, effect } = detailCopy(locale, entry);
  const title = localizer(locale, "commands.overrides.confirm", { action, target: targetLabel(locale, entry.target) });
  const lines = [`### ${title}`, effect, detailValues(locale, state, entry)];
  if (entry.target.scope === "channel") lines.push(`-# ${localizer(locale, "commands.overrides.export_warning")}`);
  return [
    display(lines.join("\n")),
    {
      type: ComponentType.ActionRow,
      components: [
        button(localizer(locale, "commands.config.panel.cancel_button"), {
          ...location,
          action: "view",
          key: overrideTargetKey(entry.target),
        }),
        button(action, { ...location, action: "confirm", key: overrideFingerprint(state, entry) }, ButtonStyle.Danger),
      ],
    },
  ];
}

export function buildOverridesPanelPayload(
  state: ServerOverrides | null,
  location: OverrideLocation,
  guild: Guild | null,
  options: { selected?: OverrideGroup; confirmation?: DetailEntry; receipt?: PanelReceipt } = {},
) {
  const { locale, page, range } = location;
  const body: ComponentInContainerData[] = [];
  if (!state?.entries.length) {
    const message = localizer(locale, state ? "commands.overrides.empty" : "commands.overrides.unavailable");
    body.push(display(`### ${localizer(locale, "commands.overrides.title")}\n${message}`));
    if (!state) {
      body.push({
        type: ComponentType.ActionRow,
        components: [button(localizer(locale, "commands.config.panel.retry"), { ...location, action: "page" })],
      });
    }
  } else {
    body.push(
      buildCategoryButtonRow(
        OVERRIDE_PAGES.map((id) => ({
          id,
          label: localizer(locale, OVERRIDE_PAGE_LABELS[id]),
          customId: overrideId({ locale, page: id, range: 0, action: "tab" }),
        })),
        page,
      ),
      DIVIDER,
    );
    const selection = selectOverrideGroups(state, page, range);
    const current = { locale, page, range: selection.rangeIndex };
    if (options.confirmation) body.push(...confirmation(state, current, options.confirmation));
    else if (options.selected) body.push(...detail(state, current, options.selected, selection.visibleItems, guild));
    else body.push(...list(state, current, selection));
  }
  const components = [buildPanelContainer(body, !state || options.confirmation ? "warning" : "info")];
  if (options.receipt) components.push(buildPanelReceiptContainer(options.receipt));
  return { components, flags: MessageFlags.IsComponentsV2 };
}

export function removalReceipt(locale: string, entries: ServerOverride[]): PanelReceipt {
  return {
    tone: "success",
    heading: localizer(locale, entries.length === 1 ? "commands.overrides.removed" : "commands.overrides.removed_many"),
    detail: entries
      .map((entry) => `- ${localizer(locale, LABELS[entry.kind])} · ${targetLabel(locale, entry.target)}`)
      .join("\n> "),
    metadata: entries.some((entry) => entry.target.scope === "channel")
      ? localizer(locale, "commands.overrides.export_warning")
      : undefined,
  };
}

export function overrideChecklistId(nonce: string): string {
  return buildConfigModalFieldId("overrides", nonce);
}

export function buildOverrideChecklist(
  location: OverrideLocation,
  nonce: string,
  entries: Extract<ServerOverride, { kind: "model" }>[],
  paginated: boolean,
  guild: Guild | null,
): RawModalPayload {
  const { locale } = location;
  return {
    custom_id: overrideId({ ...location, action: "submit", key: nonce }),
    title: safeSelectOptionText(localizer(locale, "commands.overrides.remove_models"), 45),
    components: [
      {
        type: 18,
        label: safeSelectOptionText(localizer(locale, "commands.overrides.checklist"), 45),
        description: safeSelectOptionText(
          localizer(locale, paginated ? "commands.overrides.checklist_page" : "commands.overrides.checklist_help"),
        ),
        component: {
          type: 22,
          custom_id: overrideChecklistId(nonce),
          min_values: 0,
          max_values: entries.length,
          required: false,
          options: entries.map(({ target, model }, index) => ({
            label: safeSelectOptionText(
              localizer(
                locale,
                target.scope === "channel" ? "commands.overrides.channel_label" : "commands.overrides.persona_label",
                { name: optionLabel(locale, target, guild) },
              ),
            ),
            description: formatModelOverrideModelSummary(model),
            value: String(index),
            default: true,
          })),
        },
      },
    ],
  };
}
