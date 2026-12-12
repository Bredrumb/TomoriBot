import { afterEach, beforeAll, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { ComponentType, type ButtonInteraction, type ChatInputCommandInteraction, type Client } from "discord.js";
import type { GlobalDiscordState, RawDiscordComponent, RawDiscordWebSocketPacket } from "@/types/discord/rawApiTypes";
import { SERVER_SKILL_LIMIT } from "@/types/serverSkill";
import * as personaCache from "@/utils/cache/tomoriStateCache";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import * as confirmation from "@/utils/discord/ui/confirmation";
import { executeSkillManagement } from "@/utils/skills/management";
import { initializeLocalizer } from "@/utils/text/localizer";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { stubGlobalFetch } from "../../helpers/fetchStub";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";
import { createRouteInteraction } from "../../helpers/routeInteraction";

const state = createPersona();
const skills = Array.from({ length: SERVER_SKILL_LIMIT }, (_, i) => ({
  skill_id: i + 1,
  name: `Skill ${i + 1}`,
  purpose: "",
  prompt: "Discuss {input}",
}));
const gateway = globalThis as GlobalDiscordState;
let patched: boolean | undefined;
beforeAll(initializeLocalizer);
beforeEach(() => {
  patched = gateway.__webSocketPatched;
  delete gateway.__webSocketPatched;
  spyOn(personaCache, "getCachedTomoriState").mockResolvedValue(state);
  spyOn(skillRepository, "list").mockResolvedValue(skills);
  spyOn(skillRepository, "add").mockResolvedValue("success");
  spyOn(skillRepository, "edit").mockResolvedValue("success");
  spyOn(skillRepository, "remove").mockResolvedValue("success");
});
afterEach(() => {
  mock.restore();
  if (patched === undefined) delete gateway.__webSocketPatched;
  else gateway.__webSocketPatched = patched;
});

const fields = { name: "Translator", purpose: "", prompt: "Translate {input}" };

async function run(
  action: "add" | "edit" | "remove",
  options: { manager?: boolean; submitManager?: boolean; missingGroup?: boolean } = {},
) {
  const client = { ws: { handlePacket: (_packet: RawDiscordWebSocketPacket) => {} } };
  const { interaction } = makeFakeInteraction({
    guildId: "guild-1",
    memberPermissions: { has: () => options.manager ?? true },
  });
  Object.assign(interaction.options, { getSubcommand: () => action, getString: () => "skill:1" });
  let components: RawDiscordComponent[] = [];
  stubGlobalFetch((_url, init) => {
    components = JSON.parse(String(init?.body)).data.components;
    return new Response(null, { status: 204 });
  });
  const submitted = createRouteInteraction({ kind: "modal", fields, isManager: options.submitManager });
  Object.assign(interaction, {
    client,
    awaitModalSubmit: async () => {
      const groups = components.flatMap(({ component }) =>
        component?.type === 22
          ? [
              {
                type: 18,
                component: {
                  type: 22,
                  custom_id: component.custom_id,
                  values: component.options?.map(({ value }) => value).filter((id) => id !== "1" && id !== "50"),
                },
              },
            ]
          : [],
      );
      if (options.missingGroup) groups.pop();
      client.ws.handlePacket({
        op: 0,
        t: "INTERACTION_CREATE",
        d: { id: submitted.id, type: 5, data: { components: groups } },
      });
      return submitted;
    },
  });
  await executeSkillManagement(
    client as unknown as Client,
    interaction as unknown as ChatInputCommandInteraction,
    createUserRow(),
    "en-US",
  );
  return components;
}

it("shows the input example as read-only text and saves the literal template for manual use", async () => {
  const components = await run("add");
  expect(components).toContainEqual({
    type: ComponentType.TextDisplay,
    content: localizedCopy("en-US", "commands.skills.hint"),
  });
  expect(components.find(({ component }) => component?.custom_id === "purpose")?.component?.required).toBe(false);
  expect(skillRepository.add).toHaveBeenCalledWith(state.server_id, fields);
});

it("withholds the editor from members and rechecks Manage Server before saving an edit", async () => {
  expect(await run("add", { manager: false })).toEqual([]);
  expect(personaCache.getCachedTomoriState).not.toHaveBeenCalled();
  const components = await run("edit", { submitManager: false });
  expect(components.find(({ component }) => component?.custom_id === "prompt")?.component?.value).toBe(
    skills[0].prompt,
  );
  expect(skillRepository.edit).not.toHaveBeenCalled();
});

it("rejects a missing checkbox group before asking to delete skills", async () => {
  const confirm = spyOn(confirmation, "promptWithUnacknowledgedConfirmation").mockResolvedValue({ outcome: "cancel" });
  await run("remove", { missingGroup: true });
  expect(confirm).not.toHaveBeenCalled();
  expect(skillRepository.remove).not.toHaveBeenCalled();
});

it("rechecks Manage Server at deletion confirmation", async () => {
  const confirm = spyOn(confirmation, "promptWithUnacknowledgedConfirmation").mockResolvedValue({
    outcome: "continue",
    interaction: createRouteInteraction({ isManager: false }) as unknown as ButtonInteraction,
  });
  await run("remove");
  expect(confirm).toHaveBeenCalled();
  expect(skillRepository.remove).not.toHaveBeenCalled();
});

it("deletes only unchecked skills across all five groups after a manager confirms", async () => {
  spyOn(confirmation, "promptWithUnacknowledgedConfirmation").mockResolvedValue({
    outcome: "continue",
    interaction: createRouteInteraction() as unknown as ButtonInteraction,
  });
  const components = await run("remove");
  expect(components).toHaveLength(5);
  for (const { component } of components) {
    expect(component?.options).toHaveLength(10);
    expect(component?.options?.every((option) => option.default)).toBe(true);
  }
  expect(skillRepository.remove).toHaveBeenCalledWith(state.server_id, [skills[0], skills[49]]);
});
