import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import type {
  AutocompleteInteraction,
  Client,
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
  EmbedBuilder,
} from "discord.js";
import { autocomplete, execute as copyProviders } from "@/commands/copy/providers";
import * as copies from "@/utils/db/repositories/ProviderCopyRepository";
import * as modals from "@/utils/discord/ui/modals";
import { createUserRow } from "../../helpers/fixtures";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createRouteInteraction } from "../../helpers/routeInteraction";
import { localizedCopy } from "../../helpers/localeCases";
import { PermissionsBitField } from "discord.js";
import { ROOT_COMMAND_EXECUTION_KEY, loadCommandData } from "@/utils/discord/commandLoader";
import { initializeLocalizer } from "@/utils/text/localizer";

beforeAll(async () => initializeLocalizer());

type RegistrationPayload = {
  name: string;
  contexts?: number[];
  default_member_permissions?: string;
  options?: RegistrationOption[];
};

type RegistrationOption = {
  name?: string;
  type?: number;
  options?: RegistrationOption[];
};

function findRegistration(
  registrationData: Awaited<ReturnType<typeof loadCommandData>>["registrationData"],
  name: string,
): RegistrationPayload | undefined {
  return registrationData.find((command) => command.name === name) as unknown as RegistrationPayload | undefined;
}

function hasCommandPath(registration: RegistrationPayload | undefined, ...segments: string[]): boolean {
  let options = registration?.options;
  for (const segment of segments) {
    const option = options?.find((candidate) => candidate.name === segment);
    if (!option) return false;
    options = option.options;
  }
  return true;
}

describe("/providers registration", () => {
  it("registers /providers as one DM-capable manager-only bare root", async () => {
    const { executionMap, registrationData } = await loadCommandData();
    const providers = findRegistration(registrationData, "providers");

    expect(providers).toBeDefined();
    if (!providers) return;

    expect([...(executionMap.get("providers")?.keys() ?? [])]).toEqual([ROOT_COMMAND_EXECUTION_KEY]);
    expect(providers.options ?? []).toEqual([]);
    expect(providers.contexts).toBeUndefined();
    expect(providers.default_member_permissions).toBe(String(PermissionsBitField.Flags.ManageGuild));

    const moduleUrl = pathToFileURL(`${process.cwd()}/src/commands/providers.ts`).href;
    const providersModule = (await import(moduleUrl)) as Record<string, unknown>;
    expect(providersModule.managerOnly).toBe(true);
  }, 30000);

  it("hides /copy providers outside managed guilds and requires the source server", async () => {
    const { registrationData } = await loadCommandData();
    const copy = findRegistration(registrationData, "copy");
    expect(copy?.contexts).toEqual([0]);
    expect(copy?.default_member_permissions).toBe(String(PermissionsBitField.Flags.ManageGuild));
    expect(copy?.options?.[0]).toMatchObject({
      name: "providers",
      options: [{ name: "from", type: 3, required: true, autocomplete: true }],
    });
  }, 30000);

  it("keeps the personal root free of a Manage Guild default", async () => {
    const { registrationData } = await loadCommandData();
    const personal = findRegistration(registrationData, "personal");

    expect(personal).toBeDefined();
    if (!personal) return;

    expect(personal.default_member_permissions).toBeUndefined();
    expect(personal.contexts).toBeUndefined();
    expect(personal.options?.some((option) => option.name === "providers" && option.type === 1)).toBe(true);
  }, 30000);

  it("dissolves the absorbed provider leaves and permission-weaker ElevenLabs path", async () => {
    const { registrationData } = await loadCommandData();
    expect(findRegistration(registrationData, "provider")).toBeUndefined();
    expect(findRegistration(registrationData, "openrouter")).toBeUndefined();
    expect(findRegistration(registrationData, "optional-key")).toBeUndefined();
    expect(hasCommandPath(findRegistration(registrationData, "speech"), "elevenlabs")).toBe(false);

    const personal = findRegistration(registrationData, "personal");
    for (const path of [
      ["provider", "add"],
      ["provider", "remove"],
      ["provider", "toggle-models"],
      ["custom-endpoint", "add"],
      ["custom-endpoint", "edit"],
      ["custom-endpoint", "remove"],
      ["openrouter-model", "add"],
      ["openrouter-model", "remove"],
      ["provider", "model-text"],
      ["provider", "model-vision"],
      ["provider", "model-image"],
      ["provider", "model-video"],
      ["provider", "model-embedding"],
    ]) {
      expect(hasCommandPath(personal, ...path)).toBe(false);
    }
  }, 30000);
});

describe("/copy providers review", () => {
  it("suggests managed source guilds and checks typed IDs before including them", async () => {
    const target = "100000000000000001";
    const source = "100000000000000002";
    const other = "100000000000000003";
    const { interaction } = makeFakeInteraction({ guildId: target, memberPermissions: { has: () => true } });
    const managed = { id: source, name: "Garden Club", ownerId: interaction.user.id, available: true };
    const remote = Array.from({ length: 11 }, (_, index) => ({
      id: `2000000000000000${10 + index}`,
      name: index === 10 ? "Willow Hall" : `Room ${index}`,
      ownerId: interaction.user.id,
    }));
    const member = {
      id: other,
      name: "Reading Club",
      available: true,
      ownerId: "100000000000000004",
      members: {
        cache: new Map(),
        fetch: async () => ({ guild: { ownerId: "100000000000000004" }, permissions: { has: () => false } }),
      },
    };
    const client = {
      guilds: {
        cache: new Map<string, unknown>([
          [source, managed],
          [target, { ...managed, id: target }],
          [other, member],
        ]),
        fetch: async ({ guild }: { guild: string }) => remote.find(({ id }) => id === guild) ?? member,
      },
    } as unknown as Client;
    const ids = spyOn(copies, "providerSourceIds").mockResolvedValue([]);
    const options = async (query: string) => {
      let results: { value: string }[] = [];
      await autocomplete(client, {
        ...interaction,
        options: { getFocused: () => query },
        respond: async (items: { value: string }[]) => {
          results = items;
        },
      } as unknown as AutocompleteInteraction);
      return results.map((r) => r.value);
    };
    try {
      expect(await options("club")).toEqual([source]);
      expect(await options(other)).toEqual([]);
      ids.mockResolvedValue(remote.map(({ id }) => ({ server_disc_id: id })));
      expect(await options("willow hall")).toEqual([remote[10].id]);
      expect(await options(remote[10].id)).toEqual([remote[10].id]);
      interaction.memberPermissions = null;
      expect(await options("club")).toEqual([]);
    } finally {
      ids.mockRestore();
    }
  });
  for (const outcome of [
    "confirm",
    "cancel",
    "lost-source",
    "former-owner",
    "lost-target",
    "no-manager",
    "empty",
  ] as const) {
    it(`checks permissions and writes only a confirmed selection (${outcome})`, async () => {
      const from = "100000000000000001";
      const to = "100000000000000002";
      const { interaction, calls } = makeFakeInteraction({
        guildId: to,
        guild: { name: "Book Club" },
        memberPermissions: { has: () => outcome !== "no-manager" },
      });
      interaction.options.getString = () => from;
      const owner = createUserRow({ user_disc_id: interaction.user.id });
      let reads = 0;
      const client = {
        guilds: {
          fetch: async () => {
            reads++;
            return {
              name: "Garden Club",
              ownerId: "100000000000000003",
              members: {
                fetch: async () => ({
                  guild: {
                    ownerId: outcome === "former-owner" && reads === 3 ? interaction.user.id : "100000000000000003",
                  },
                  permissions: { has: () => outcome !== "lost-source" || reads < 3 },
                }),
              },
            };
          },
        },
      } as unknown as Client;
      const item: copies.CopyCandidate = {
        id: "provider:openrouter",
        name: "openrouter",
        kind: "provider",
        reason: null,
        models: 12,
        backups: 1,
        otherBackups: 1,
        unverifiedBackups: 0,
        unavailableBackups: 1,
        requiresAuth: false,
        revision: "revision",
      };
      const many: copies.CopyCandidate[] = Array.from({ length: 10 }, (_, i) => ({
        ...item,
        id: `endpoint:${i + 1}`,
        kind: "endpoint",
        name: `willow${i + 1}`,
        backups: 0,
        otherBackups: 0,
        unavailableBackups: 0,
      }));
      const read = spyOn(copies, "previewProviderCopy").mockResolvedValue([
        item,
        ...(outcome === "empty" ? many : []),
        { ...item, id: "provider:deepseek", name: "deepseek", reason: "unverified" },
      ]);
      const apply = spyOn(copies, "applyProviderCopy").mockResolvedValue(true);
      const button = createRouteInteraction({
        customId: outcome === "cancel" ? "cancel_review" : "copy_review",
        guildId: to,
        isManager: outcome !== "lost-target",
      });
      const modal = createRouteInteraction({
        kind: "modal",
        guildId: to,
        overrides: { id: "review" },
        onEditReply: async () => ({ awaitMessageComponent: async () => (outcome === "empty" ? null : button) }),
      });
      const prompt = spyOn(modals, "promptWithPaginatedModal").mockResolvedValue({
        outcome: "submit",
        interaction: modal as unknown as ModalSubmitInteraction,
        multiValues: outcome === "empty" ? { connections_0: [], connections_10: [] } : { connections_0: [item.id] },
      });
      try {
        await copyProviders(client, interaction as unknown as ChatInputCommandInteraction, owner, "en-US");
        if (outcome === "no-manager") {
          expect(reads).toBe(0);
          expect(prompt).not.toHaveBeenCalled();
          expect(calls[0].method).toBe("reply");
        } else {
          const form = prompt.mock.calls[0][2];
          if ("pages" in form) throw new Error("Unexpected pagination");
          if (outcome === "empty") {
            expect(form.components).toMatchObject([
              { kind: "checkboxGroup", minValues: 0 },
              { kind: "checkboxGroup", minValues: 0 },
            ]);
            const response = modal.edits[0] as {
              components: { toJSON: () => { components: { custom_id?: string }[] } }[];
            };
            expect(response.components[0].toJSON().components.map((b) => b.custom_id)).toEqual(["edit_review"]);
          } else {
            expect(form.components).toMatchObject([
              { kind: "checkboxGroup", options: [{ value: item.id, default: false }] },
            ]);
          }
          expect(form.footer).toContain(
            localizedCopy("en-US", "commands.copy.providers.unverified", { source: "Garden Club" }),
          );
          expect(form.footer).toContain(
            localizedCopy("en-US", "commands.copy.providers.unavailable_backup", { name: "OpenRouter" }),
          );
          expect(form.footer).toContain("\n- DeepSeek");
          const review = (modal.edits[0] as { embeds: EmbedBuilder[] }).embeds[0].data;
          if (outcome === "empty")
            expect(review.description).toBe(localizedCopy("en-US", "commands.copy.providers.choose_one"));
          else expect(review.description).toContain("> - **OpenRouter**\n> -# ");
          expect(review.description).not.toContain("DeepSeek");
        }
        if (outcome === "confirm") {
          expect(apply).toHaveBeenCalledWith(from, to, interaction.user.id, [item]);
          expect((button.edits[0] as { embeds: EmbedBuilder[] }).embeds[0].data.description).toContain(
            "> - OpenRouter",
          );
        } else expect(apply).not.toHaveBeenCalled();
      } finally {
        prompt.mockRestore();
        apply.mockRestore();
        read.mockRestore();
      }
    });
  }
});
