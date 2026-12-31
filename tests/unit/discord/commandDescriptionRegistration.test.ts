import { describe, expect, it } from "bun:test";
import { ApplicationCommandOptionType, type ApplicationCommandData } from "discord.js";
import { CONDITIONING_ACTION_TYPES } from "@/utils/conditioning/conditioning";
import { loadCommandData } from "@/utils/discord/commandLoader";
import { getRegisterableLocales, resolveSupportedLocale } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";

const UNRESOLVED_LOCALE_KEY_PATTERN = /^commands\.[a-zA-Z0-9_.-]+$/;

const DISSOLUTION_ALLOWLIST = new Set<string>();

type OffendingDescription = {
  path: string;
  description: string;
};

type CommandOption = {
  name?: string;
  description?: string;
  description_localizations?: Record<string, string>;
  choices?: { value: string; name_localizations?: Record<string, string> }[];
  type?: number;
  options?: CommandOption[];
};

function collectUnresolvedDescriptions(
  commands: ApplicationCommandData[],
  allowlist: Set<string> = DISSOLUTION_ALLOWLIST,
): OffendingDescription[] {
  const offending: OffendingDescription[] = [];

  for (const command of commands) {
    const rootPath = command.name;
    const rootDescription = "description" in command ? command.description : undefined;
    if (rootDescription && UNRESOLVED_LOCALE_KEY_PATTERN.test(rootDescription) && !allowlist.has(rootPath)) {
      offending.push({ path: rootPath, description: rootDescription });
    }

    // The loader hands back the builders' raw JSON, so the option tree carries the fields the
    // registration payload really has rather than the narrower builder-facing union.
    const rootOptions = "options" in command ? command.options : undefined;
    const options = Array.isArray(rootOptions) ? (rootOptions as unknown as CommandOption[]) : [];
    for (const option of options) {
      if (!option.name) continue;

      if (option.type === ApplicationCommandOptionType.SubcommandGroup) {
        const groupPath = `${rootPath} ${option.name}`;
        if (option.description && UNRESOLVED_LOCALE_KEY_PATTERN.test(option.description) && !allowlist.has(groupPath)) {
          offending.push({ path: groupPath, description: option.description });
        }

        for (const subOption of option.options ?? []) {
          if (!subOption.name) continue;
          if (subOption.type === ApplicationCommandOptionType.Subcommand) {
            const subPath = `${groupPath} ${subOption.name}`;
            if (
              subOption.description &&
              UNRESOLVED_LOCALE_KEY_PATTERN.test(subOption.description) &&
              !allowlist.has(subPath)
            ) {
              offending.push({ path: subPath, description: subOption.description });
            }
          }
        }
      } else if (option.type === ApplicationCommandOptionType.Subcommand) {
        const subPath = `${rootPath} ${option.name}`;
        if (option.description && UNRESOLVED_LOCALE_KEY_PATTERN.test(option.description) && !allowlist.has(subPath)) {
          offending.push({ path: subPath, description: option.description });
        }
      }
    }
  }

  return offending;
}

describe("Command description resolution gate", () => {
  it("registers translated descriptions and choices whose keys live outside the command path", async () => {
    const { registrationData } = await loadCommandData();
    const roots = registrationData as CommandOption[];
    const impersonate = roots.find((root) => root.name === "impersonate");
    const compact = roots.find((root) => root.name === "compact");
    const choices = compact?.options?.find((option) => option.name === "type")?.choices;
    expect(impersonate?.options?.length).toBeGreaterThan(0);
    expect(choices?.length).toBeGreaterThan(0);
    const failures: string[] = [];
    for (const [action, type] of Object.entries(CONDITIONING_ACTION_TYPES)) {
      const group = roots.find((root) => root.name === type);
      if (!group?.options?.some((option) => option.name === action)) failures.push(`/${type} ${action}`);
    }
    for (const locale of getRegisterableLocales()) {
      if (locale === "en-US") continue;
      const check = (value: string | undefined, key: string) => {
        if (value !== localizedCopy(resolveSupportedLocale(locale), key)) failures.push(`${locale} ${key}`);
      };
      for (const command of impersonate?.options ?? []) {
        for (const option of command.options ?? []) {
          check(option.description_localizations?.[locale], `commands.impersonate.${option.name}_description`);
        }
      }
      for (const choice of choices ?? []) {
        check(choice.name_localizations?.[locale], `commands.compact.modal.type_choice_${choice.value}`);
      }
    }
    expect(failures).toEqual([]);
  }, 20_000);

  it("registers no unresolved locale keys as command descriptions across roots, groups, and subcommands", async () => {
    const { registrationData } = await loadCommandData();
    const offending = collectUnresolvedDescriptions(registrationData);

    expect(offending).toEqual([]);
  }, 20_000);
});
