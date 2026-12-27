import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type ModalSubmitInteraction,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import type { UserRow } from "@/types/db/schema";
import type { ModalCheckboxGroupField } from "@/types/discord/modal";
import { mapWithConcurrency } from "@/utils/async/bounded";
import {
  applyProviderCopy,
  previewProviderCopy,
  providerSourceIds,
  type CopyCandidate,
} from "@/utils/db/repositories/ProviderCopyRepository";
import { loadForPanelModal } from "@/utils/discord/interactions/panelController";
import { hasRawModalAcknowledgement } from "@/utils/discord/ui/interactionCore";
import { promptWithPaginatedModal, safeSelectOptionText } from "@/utils/discord/ui/modals";
import { withStatusCircle } from "@/utils/discord/ui/statusTitle";
import { ColorCode, log } from "@/utils/misc/logger";
import { getProviderDisplayName } from "@/utils/provider/providerInfoRegistry";
import { escapeDiscordMarkdown } from "@/utils/text/discordMarkdown";
import { localizer } from "@/utils/text/localizer";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("providers")
    .setDescription(localizer("en-US", "commands.copy.providers.description"))
    .addStringOption((option) =>
      option
        .setName("from")
        .setDescription(localizer("en-US", "commands.copy.providers.from_description"))
        .setRequired(true)
        .setAutocomplete(true),
    );

const SERVER_ID = /^[1-9]\d{16,19}$/;
const SOURCE_FETCH_CONCURRENCY = 4;
const MAX_AUTOCOMPLETE_CHOICES = 25;
const PAGE_SIZE = 20;
const GROUP_SIZE = 10;
const REVIEW_MS = 120_000;

async function managedSource(
  client: Client,
  id: string,
  user: string,
  matchesQuery?: (guild: Guild) => boolean,
): Promise<Guild | null> {
  if (!SERVER_ID.test(id)) return null;
  try {
    const guild = await client.guilds.fetch({ guild: id, force: true, cache: false, withCounts: false });
    if (matchesQuery && !matchesQuery(guild)) return null;
    if (guild.ownerId === user) return guild;
    const member = await guild.members.fetch({ user, force: true, cache: false });
    if (member.guild.ownerId !== guild.ownerId) return null;
    return member.permissions.has("ManageGuild") ? guild : null;
  } catch {
    return null;
  }
}

export async function autocomplete(client: Client, interaction: AutocompleteInteraction) {
  const target = interaction.guildId;
  if (!target || !interaction.memberPermissions?.has("ManageGuild")) return interaction.respond([]);
  const query = interaction.options.getFocused().trim().toLowerCase();
  const user = interaction.user.id;
  const matches = new Map<string, string>();
  const matchesQuery = (guild: Guild) => guild.name.toLowerCase().includes(query) || guild.id.includes(query);
  for (const guild of client.guilds.cache.values()) {
    if (matches.size >= MAX_AUTOCOMPLETE_CHOICES) break;
    if (guild.id === target || !guild.available || !matchesQuery(guild)) continue;
    if (guild.ownerId === user || guild.members.cache.get(user)?.permissions.has("ManageGuild"))
      matches.set(guild.id, guild.name);
  }
  let stopped = false;
  const needsMore = () => !stopped && matches.size < MAX_AUTOCOMPLETE_CHOICES;
  try {
    await loadForPanelModal(interaction, async () => {
      if (!needsMore()) return;
      const ids = SERVER_ID.test(query)
        ? [query]
        : (await providerSourceIds(user, target)).map((row) => row.server_disc_id);
      await mapWithConcurrency(ids, SOURCE_FETCH_CONCURRENCY, async (id) => {
        if (!needsMore() || id === target || matches.has(id)) return;
        const cached = client.guilds.cache.get(id);
        if (cached?.available && !matchesQuery(cached)) return;
        const guild = await managedSource(client, id, user, (source) => needsMore() && matchesQuery(source));
        if (guild && needsMore()) matches.set(guild.id, guild.name);
      });
    });
  } catch {
    stopped = true;
    log.warn("Provider source autocomplete incomplete", { metadata: { target } });
  }
  await interaction.respond(
    [...matches].map(([value, name]) => ({ value, name: safeSelectOptionText(`${name} (${value})`, 100) })),
  );
}

function displayName(locale: string, item: CopyCandidate) {
  return item.kind === "brave"
    ? localizer(locale, "commands.copy.providers.brave")
    : item.kind === "endpoint"
      ? item.name
      : getProviderDisplayName(item.name, locale);
}

function choiceName(locale: string, item: CopyCandidate) {
  return item.kind === "endpoint"
    ? localizer(locale, "commands.copy.providers.endpoint", { name: item.name })
    : displayName(locale, item);
}

function details(locale: string, item: CopyCandidate) {
  if (item.kind === "brave") return localizer(locale, "commands.copy.providers.search_key");
  const parts = [
    item.kind === "endpoint"
      ? localizer(locale, item.requiresAuth ? "commands.copy.providers.token" : "commands.copy.providers.tokenless")
      : localizer(locale, item.backups ? "commands.copy.providers.primary" : "commands.copy.providers.key"),
  ];
  if (item.backups)
    parts.push(
      localizer(locale, item.backups === 1 ? "commands.copy.providers.backup" : "commands.copy.providers.backups", {
        count: item.backups,
      }),
    );
  if (item.models)
    parts.push(
      localizer(locale, item.models === 1 ? "commands.copy.providers.model" : "commands.copy.providers.models", {
        count: item.models,
      }),
    );
  return parts.join(", ");
}

function findings(locale: string, items: CopyCandidate[], source: string, target: string, empty: boolean) {
  const omitted: string[] = [];
  const verify: string[] = [];
  for (const item of items) {
    const name = escapeDiscordMarkdown(displayName(locale, item));
    if (item.reason === "existing")
      omitted.push(localizer(locale, "commands.copy.providers.existing", { target, name }));
    else if (item.reason === "other") omitted.push(localizer(locale, "commands.copy.providers.other", { name }));
    else if (item.reason === "host") omitted.push(localizer(locale, "commands.copy.providers.host", { name }));
    else if (item.reason === "missing") omitted.push(localizer(locale, "commands.copy.providers.missing", { name }));
    else if (item.reason === "unverified") verify.push(name);
    if (item.reason) continue;
    if (item.otherBackups) {
      const total = item.backups + item.otherBackups + item.unverifiedBackups + item.unavailableBackups;
      omitted.push(
        localizer(
          locale,
          total === 1
            ? "commands.copy.providers.other_backup"
            : item.otherBackups === 1
              ? "commands.copy.providers.one_of_backups"
              : "commands.copy.providers.some_backups",
          { name, total, count: item.otherBackups },
        ),
      );
    }
    if (item.unavailableBackups)
      omitted.push(
        localizer(
          locale,
          item.unavailableBackups === 1
            ? "commands.copy.providers.unavailable_backup"
            : "commands.copy.providers.unavailable_backups",
          { name, count: item.unavailableBackups },
        ),
      );
    if (item.unverifiedBackups)
      verify.push(
        localizer(
          locale,
          item.unverifiedBackups === 1
            ? "commands.copy.providers.unverified_one"
            : "commands.copy.providers.unverified_backup",
          { name, count: item.unverifiedBackups },
        ),
      );
  }
  const bullets = (rows: string[]) => {
    const prefix = empty ? "> - " : "- ";
    let text = "";
    for (const [i, row] of rows.entries()) {
      if (text.length + row.length > 1350)
        return text + prefix + localizer(locale, "commands.copy.providers.extra", { count: rows.length - i });
      text += `${prefix}${row}\n`;
    }
    return text.trimEnd();
  };
  const sections: string[] = [];
  if (omitted.length) {
    const heading = empty ? "" : `**${localizer(locale, "commands.copy.providers.omitted")}**\n`;
    sections.push(heading + bullets(omitted));
  }
  if (verify.length) {
    const heading = localizer(
      locale,
      items.some((item) => !item.reason && item.unverifiedBackups > 0)
        ? "commands.copy.providers.unverified_keys"
        : "commands.copy.providers.unverified",
      { source },
    );
    sections.push(`${heading}\n${bullets(verify)}`);
  }
  return sections.join("\n\n");
}

function embed(title: string, description: string, color: ColorCode) {
  return new EmbedBuilder().setColor(color).setTitle(withStatusCircle(title, color)).setDescription(description);
}

type CopyInteraction = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;

async function notice(
  interaction: CopyInteraction,
  locale: string,
  description: string,
  title = "commands.copy.providers.denied",
) {
  const payload = { embeds: [embed(localizer(locale, title), description, ColorCode.WARN)], components: [] };
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

export async function execute(
  client: Client,
  interaction: ChatInputCommandInteraction,
  _user: UserRow,
  locale: string,
) {
  const from = interaction.options.getString("from", true);
  const to = interaction.guildId;
  const user = interaction.user.id;
  const denied = localizer(locale, "commands.copy.providers.permissions");
  if (!to || from === to || !interaction.memberPermissions?.has("ManageGuild"))
    return notice(interaction, locale, denied);
  let current: CopyInteraction = interaction;
  try {
    const result = await loadForPanelModal(interaction, async () => {
      const guild = await managedSource(client, from, user);
      if (!guild) return null;
      return { guild, items: await previewProviderCopy(from, to, user) };
    });
    if (!result) return notice(interaction, locale, denied);
    const { guild, items } = result;
    if (!items) return notice(interaction, locale, localizer(locale, "commands.copy.providers.setup"));
    const source = escapeDiscordMarkdown(guild.name);
    const target = escapeDiscordMarkdown(interaction.guild?.name ?? to);
    const choices = items.filter((item) => !item.reason);
    const footer = findings(locale, items, source, target, choices.length === 0);
    if (!choices.length)
      return notice(
        interaction,
        locale,
        footer || localizer(locale, "commands.copy.providers.no_connections", { source }),
        "commands.copy.providers.none",
      );
    let open: ButtonInteraction | ChatInputCommandInteraction = interaction;
    let selected: CopyCandidate[] = [];
    for (;;) {
      const pages = [];
      for (let start = 0; start < choices.length; start += PAGE_SIZE) {
        const page = choices.slice(start, start + PAGE_SIZE);
        const components: ModalCheckboxGroupField[] = [];
        for (let index = 0; index < page.length; index += GROUP_SIZE) {
          components.push({
            kind: "checkboxGroup",
            customId: `connections_${start + index}`,
            labelKey: index ? "commands.copy.providers.more" : "commands.copy.providers.choose",
            minValues: page.length > GROUP_SIZE ? 0 : 1,
            required: page.length <= GROUP_SIZE,
            options: page.slice(index, index + GROUP_SIZE).map((item) => ({
              label: choiceName(locale, item),
              value: item.id,
              description: details(locale, item),
              default: selected.includes(item),
            })),
          });
        }
        pages.push({
          label: `${start + 1} - ${start + page.length}`,
          components,
          intro: localizer(locale, "commands.copy.providers.intro", { source, target }),
          footer: footer || (page.length > GROUP_SIZE ? localizer(locale, "commands.copy.providers.choose_one") : ""),
        });
      }
      current = open;
      const options = { modalTitleKey: "commands.copy.providers.title", modalCustomId: `copy_providers_${open.id}` };
      const form = await promptWithPaginatedModal(
        open,
        locale,
        pages.length === 1
          ? { ...options, ...pages[0] }
          : { ...options, pages, questionKey: "commands.copy.providers.page", submission: "reply" },
      );
      if (form.outcome === "error" && !open.replied && !hasRawModalAcknowledgement(open))
        return notice(open, locale, localizer(locale, "commands.copy.providers.failed"));
      if (form.outcome !== "submit" || !form.interaction) return;
      const modal: ModalSubmitInteraction = form.interaction;
      current = modal;
      await modal.deferReply({ flags: MessageFlags.Ephemeral });
      if (
        modal.guildId !== to ||
        !modal.memberPermissions?.has("ManageGuild") ||
        !(await managedSource(client, from, user))
      )
        return notice(modal, locale, denied);
      const ids = Object.values(form.multiValues ?? {}).flat();
      selected = choices.filter((item) => ids.includes(item.id));
      if (selected.length !== ids.length || selected.length > PAGE_SIZE)
        return notice(
          modal,
          locale,
          localizer(locale, "commands.copy.providers.choose_one"),
          "commands.copy.providers.no_selection",
        );
      const count = selected.length;
      const hasModels = selected.some((item) => item.kind !== "brave" && item.name !== "elevenlabs");
      const names = selected.map((item) => escapeDiscordMarkdown(displayName(locale, item)));
      const rows = selected.map(
        (item) => `> - **${escapeDiscordMarkdown(choiceName(locale, item))}**\n> -# ${details(locale, item)}`,
      );
      const summary = [
        localizer(locale, "commands.copy.providers.from", { source }),
        rows.join("\n"),
        [
          hasModels ? localizer(locale, "commands.copy.providers.samplers") : "",
          localizer(locale, "commands.copy.providers.unchanged"),
        ]
          .filter(Boolean)
          .join(" "),
      ].join("\n\n");
      const confirm = `copy_${modal.id}`;
      const edit = `edit_${modal.id}`;
      const cancel = `cancel_${modal.id}`;
      const buttons = new ActionRowBuilder<ButtonBuilder>();
      if (count)
        buttons.addComponents(
          new ButtonBuilder()
            .setCustomId(confirm)
            .setStyle(ButtonStyle.Secondary)
            .setLabel(
              localizer(
                locale,
                count === 1 ? "commands.copy.providers.copy_one" : "commands.copy.providers.copy_many",
                {
                  count,
                },
              ),
            ),
        );
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(edit)
          .setStyle(ButtonStyle.Secondary)
          .setLabel(localizer(locale, count ? "commands.copy.providers.edit" : "commands.copy.providers.reopen")),
      );
      if (count)
        buttons.addComponents(
          new ButtonBuilder()
            .setCustomId(cancel)
            .setStyle(ButtonStyle.Secondary)
            .setLabel(localizer(locale, "commands.copy.providers.cancel")),
        );
      const message = await modal.editReply({
        embeds: [
          count
            ? embed(localizer(locale, "commands.copy.providers.confirm", { target }), summary, ColorCode.WARN)
            : embed(
                localizer(locale, "commands.copy.providers.no_selection"),
                localizer(locale, "commands.copy.providers.choose_one"),
                ColorCode.WARN,
              ),
        ],
        components: [buttons],
      });
      const button = await message
        .awaitMessageComponent({
          componentType: ComponentType.Button,
          time: REVIEW_MS,
          filter: (b) =>
            b.user.id === user && (b.customId === edit || (count > 0 && [confirm, cancel].includes(b.customId))),
        })
        .catch(() => null);
      if (!button) {
        await modal.editReply({ components: [] });
        return;
      }
      current = button;
      if (button.guildId !== to || !button.memberPermissions?.has("ManageGuild")) return notice(button, locale, denied);
      if (button.customId === edit) {
        void modal.deleteReply().catch(() => log.warn("Could not remove the previous copy preview"));
        open = button;
        continue;
      }
      await button.deferUpdate();
      if (button.customId === cancel) {
        await button.editReply({
          embeds: [
            embed(
              localizer(locale, "commands.copy.providers.cancelled"),
              localizer(locale, "commands.copy.providers.no_changes"),
              ColorCode.INFO,
            ),
          ],
          components: [],
        });
        return;
      }
      if (!(await managedSource(client, from, user))) return notice(button, locale, denied);
      if (!(await applyProviderCopy(from, to, user, selected)))
        return notice(
          button,
          locale,
          localizer(locale, "commands.copy.providers.changed"),
          "commands.copy.providers.stale",
        );
      const complete = [
        localizer(locale, count === 1 ? "commands.copy.providers.added_one" : "commands.copy.providers.added_many", {
          target,
          count,
        }),
        names.map((name) => `> - ${name}`).join("\n"),
        [
          localizer(locale, "commands.copy.providers.manage"),
          hasModels ? localizer(locale, "commands.copy.providers.switch_models") : "",
        ]
          .filter(Boolean)
          .join(" "),
      ].join("\n\n");
      await button.editReply({
        embeds: [embed(localizer(locale, "commands.copy.providers.complete"), complete, ColorCode.SUCCESS)],
        components: [],
      });
      return;
    }
  } catch {
    log.warn("Provider copy could not be completed", { metadata: { source: from, target: to } });
    await notice(current, locale, localizer(locale, "commands.copy.providers.failed"));
  }
}
