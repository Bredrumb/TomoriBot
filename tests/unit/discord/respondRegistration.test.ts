import { beforeAll, describe, expect, it } from "bun:test";
import { ApplicationCommandOptionType, InteractionContextType, PermissionFlagsBits } from "discord.js";
import { SERVER_SKILL_LENGTHS } from "@/types/serverSkill";
import { getCommandCatalogEntries, loadCommandData, ROOT_COMMAND_EXECUTION_KEY } from "@/utils/discord/commandLoader";
import { initializeLocalizer, localizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";

beforeAll(async () => {
  await initializeLocalizer();
}, 30000);

type RegistrationPayload = {
  name: string;
  description?: string;
  contexts?: number[];
  default_member_permissions?: string;
  options?: Array<{
    name: string;
    type: number;
    description: string;
    required?: boolean;
    autocomplete?: boolean;
    max_length?: number;
  }>;
};

describe("/respond registration", () => {
  it("registers as an unrestricted bare root", async () => {
    const { registrationData, executionMap } = await loadCommandData();

    const respondCommand = registrationData.find((cmd) => cmd.name === "respond") as unknown as
      | RegistrationPayload
      | undefined;

    expect(respondCommand).toBeDefined();
    if (!respondCommand) return;

    expect(respondCommand.contexts).toBeUndefined();
    expect(respondCommand.default_member_permissions).toBeUndefined();
    expect(executionMap.get("respond")?.has(ROOT_COMMAND_EXECUTION_KEY)).toBe(true);
  }, 30000);

  it("registers direct optional parameters with persona autocomplete and bounded text", async () => {
    const { registrationData, autocompleteMap } = await loadCommandData();
    const command = registrationData.find((cmd) => cmd.name === "respond") as RegistrationPayload | undefined;
    expect(command?.options?.some((option) => option.name === "extra_options")).toBe(false);
    for (const [name, type] of [
      ["persona", ApplicationCommandOptionType.String],
      ["reasoning", ApplicationCommandOptionType.Boolean],
      ["prompt", ApplicationCommandOptionType.String],
      ["prefill", ApplicationCommandOptionType.String],
    ] as const) {
      const option = command?.options?.find((option) => option.name === name);
      expect(option).toBeDefined();
      expect(option?.type).toBe(type);
      expect(option?.required ?? false).toBe(false);
      expect(option?.description).toBe(localizedCopy("en-US", `commands.respond.${name}_description`));
      if (name === "persona") expect(option?.autocomplete).toBe(true);
      if (name === "prompt" || name === "prefill") expect(option?.max_length).toBe(2000);
    }
    expect(autocompleteMap.get("respond")?.has(ROOT_COMMAND_EXECUTION_KEY)).toBe(true);
  });

  it("resolves the relocated namespaces", () => {
    for (const key of [
      "general.errors.channel_missing_permissions_title",
      "commands.shared.persona_select.main_persona_description",
    ]) {
      const text = localizer("en-US", key);
      expect(text).not.toBe(key);
      expect(text.length).toBeGreaterThan(0);
    }
  });
});

describe("server skill registration", () => {
  it("lets members run skills and restricts management to members with Manage Server by default", async () => {
    const { registrationData, executionMap } = await loadCommandData();
    const skill = registrationData.find((cmd) => cmd.name === "skill") as RegistrationPayload | undefined;
    const skills = registrationData.find((cmd) => cmd.name === "skills") as RegistrationPayload | undefined;
    expect(skill?.contexts).toEqual([InteractionContextType.Guild]);
    expect(skill?.default_member_permissions).toBeUndefined();
    expect(skills?.contexts).toEqual([InteractionContextType.Guild]);
    expect(skills?.default_member_permissions).toBe(String(PermissionFlagsBits.ManageGuild));
    const paths = getCommandCatalogEntries(executionMap).map((entry) => entry.commandName);
    expect(paths).toContain("skill");
    expect(paths.filter((path) => path.startsWith("skills "))).toEqual(["skills manage"]);
  });

  it("requires a skill and offers a persona picker and bounded input", async () => {
    const { registrationData } = await loadCommandData();
    const command = registrationData.find((cmd) => cmd.name === "skill") as RegistrationPayload | undefined;
    for (const name of ["skill", "persona", "input"]) {
      const option = command?.options?.find((option) => option.name === name);
      expect(option?.type).toBe(ApplicationCommandOptionType.String);
      expect(option?.description).toBe(localizedCopy("en-US", `commands.skill.${name}_description`));
      expect(option?.required ?? false).toBe(name === "skill");
      if (name === "input") expect(option?.max_length).toBe(SERVER_SKILL_LENGTHS.input);
      else expect(option?.autocomplete).toBe(true);
    }
  });
});
