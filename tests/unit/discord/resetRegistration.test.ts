import { beforeAll, describe, expect, it } from "bun:test";
import { ApplicationCommandOptionType, PermissionFlagsBits } from "discord.js";
import enCommands from "@/locales/en-US/commands";
import jaCommands from "@/locales/ja/commands";
import { loadCommandData } from "@/utils/discord/commandLoader";
import { initializeLocalizer } from "@/utils/text/localizer";

beforeAll(async () => initializeLocalizer());

type OptionPayload = {
  type: ApplicationCommandOptionType;
  name: string;
  description?: string;
  options?: OptionPayload[];
};

type RegistrationPayload = {
  name: string;
  contexts?: number[];
  default_member_permissions?: string;
  options?: OptionPayload[];
};

function collectKeyPaths(obj: Record<string, unknown>, prefix = ""): string[] {
  const paths: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const fullPath = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      paths.push(...collectKeyPaths(value as Record<string, unknown>, fullPath));
    } else {
      paths.push(fullPath);
    }
  }
  return paths;
}

describe("/reset command registration", () => {
  it("defaults /reset config to Manage Server in guilds and registers personal resets under /personal", async () => {
    const { registrationData, executionMap } = await loadCommandData();

    const resetCommand = registrationData.find((command) => command.name === "reset") as unknown as
      | RegistrationPayload
      | undefined;

    expect(resetCommand).toBeDefined();
    if (!resetCommand) return;

    expect(resetCommand.contexts).toBeUndefined();
    expect(resetCommand.default_member_permissions).toBe(String(PermissionFlagsBits.ManageGuild));

    expect(resetCommand.options?.map((option) => option.name)).toEqual(["config"]);
    const configSubcommand = resetCommand.options?.[0];
    expect(configSubcommand).toBeDefined();
    expect(configSubcommand?.type).toBe(ApplicationCommandOptionType.Subcommand);
    expect(configSubcommand?.options ?? []).toHaveLength(0);

    const personal = registrationData.find((command) => command.name === "personal") as RegistrationPayload | undefined;
    const resetGroup = personal?.options?.find((opt) => opt.name === "reset");
    expect(resetGroup?.type).toBe(ApplicationCommandOptionType.SubcommandGroup);

    const personalConfigSubcommand = resetGroup?.options?.find((opt) => opt.name === "config");
    expect(personalConfigSubcommand).toBeDefined();
    expect(personalConfigSubcommand?.type).toBe(ApplicationCommandOptionType.Subcommand);
    expect(personalConfigSubcommand?.options ?? []).toHaveLength(0);

    expect([...(executionMap.get("reset")?.keys() ?? [])]).toEqual(["config"]);
  });

  it("proves /server config remove is completely dissolved and absent from registration and locales", async () => {
    const { executionMap } = await loadCommandData();

    // `executionMap.get("server")` is undefined because /server is dissolved, so `?? false` keeps the assertion valid.
    const serverExecutions = executionMap.get("server");
    expect(serverExecutions?.has("config.remove") ?? false).toBe(false);

    const enPaths = collectKeyPaths(enCommands as Record<string, unknown>);
    const jaPaths = collectKeyPaths(jaCommands as Record<string, unknown>);

    const enOrphaned = enPaths.filter((path) => path.includes("server.config.remove"));
    const jaOrphaned = jaPaths.filter((path) => path.includes("server.config.remove"));

    expect(enOrphaned).toHaveLength(0);
    expect(jaOrphaned).toHaveLength(0);
  });
});
