import { beforeAll, describe, expect, it } from "bun:test";
import { type ApplicationCommandData, InteractionContextType, PermissionFlagsBits } from "discord.js";
import {
  isCommandModuleEnabledForRegistration,
  loadCommandData,
  type LoadCommandDataResult,
} from "@/utils/discord/commandLoader";
import { initializeLocalizer } from "@/utils/text/localizer";

type CommandOption = {
  name?: string;
  type?: number;
  required?: boolean;
  autocomplete?: boolean;
  choices?: Array<{ name?: string; value?: string }>;
  options?: CommandOption[];
};

type RegistrationRestrictions = {
  contexts?: number[];
  default_member_permissions?: string;
};

type Leaf = { path: string; option: CommandOption };

const SUBCOMMAND_TYPE = 1;
const SUBCOMMAND_GROUP_TYPE = 2;
const STRING_TYPE = 3;
const ATTACHMENT_TYPE = 11;

const EXPECTED_PATHS = [
  "export config",
  "export memories",
  "import config",
  "import memories",
  "personal export config",
  "personal export memories",
  "personal import config",
  "personal import memories",
];

function findRoot(name: string): ApplicationCommandData {
  const root = commandData.registrationData.find((command) => command.name === name);
  if (!root) throw new Error(`/${name} is not registered`);
  return root;
}

function collectLeaves(root: ApplicationCommandData): Leaf[] {
  const leaves: Leaf[] = [];
  // The loader hands back the builders' raw JSON, whose option tree nests one level deeper than
  // the builder-facing union admits.
  const rootOptions = ("options" in root ? root.options : undefined) as unknown as CommandOption[] | undefined;
  for (const option of rootOptions ?? []) {
    if (option.type === SUBCOMMAND_TYPE && option.name) {
      leaves.push({ path: `${root.name} ${option.name}`, option });
      continue;
    }
    if (option.type !== SUBCOMMAND_GROUP_TYPE || !option.name) continue;
    for (const subcommand of option.options ?? []) {
      if (subcommand.type !== SUBCOMMAND_TYPE || !subcommand.name) continue;
      leaves.push({ path: `${root.name} ${option.name} ${subcommand.name}`, option: subcommand });
    }
  }
  return leaves;
}

function findLeaf(leaves: Leaf[], path: string): Leaf {
  const leaf = leaves.find((candidate) => candidate.path === path);
  if (!leaf) throw new Error(`Leaf ${path} is not registered`);
  return leaf;
}

let commandData: LoadCommandDataResult;
let exportLeaves: Leaf[];
let importLeaves: Leaf[];

beforeAll(async () => {
  await initializeLocalizer();
  commandData = await loadCommandData();
  const personal = collectLeaves(findRoot("personal"));
  exportLeaves = [
    ...collectLeaves(findRoot("export")),
    ...personal.filter(({ path }) => path.startsWith("personal export ")),
  ];
  importLeaves = [
    ...collectLeaves(findRoot("import")),
    ...personal.filter(({ path }) => path.startsWith("personal import ")),
  ];
});

describe("export and import command registration", () => {
  it("registers account transfers under /personal and only workspace transfers under /export and /import", () => {
    expect([...exportLeaves, ...importLeaves].map((leaf) => leaf.path).sort()).toEqual(EXPECTED_PATHS);
  });

  it("defaults workspace transfers to Manage Server and keeps them available in DMs", () => {
    for (const rootName of ["export", "import"]) {
      const restrictions = findRoot(rootName) as unknown as RegistrationRestrictions;
      expect({ rootName, permissions: restrictions.default_member_permissions }).toEqual({
        rootName,
        permissions: String(PermissionFlagsBits.ManageGuild),
      });
      const contexts = restrictions.contexts;
      expect({ rootName, allowsDm: contexts === undefined || contexts.includes(InteractionContextType.BotDM) }).toEqual(
        {
          rootName,
          allowsDm: true,
        },
      );
    }
  });

  it("requires the attachment on every import leaf and on neither export config leaf", () => {
    for (const leaf of importLeaves) {
      expect({ path: leaf.path, options: leaf.option.options }).toEqual({
        path: leaf.path,
        options: [expect.objectContaining({ name: "file", type: ATTACHMENT_TYPE, required: true })],
      });
    }
    for (const path of ["export config", "personal export config"]) {
      expect({ path, options: findLeaf(exportLeaves, path).option.options }).toEqual({ path, options: [] });
    }
  });

  it("declares a required scope choice and an optional autocomplete persona on both memory export leaves", () => {
    const expectedChoiceValues: Record<string, string[]> = {
      "export memories": ["main", "persona", "all"],
      "personal export memories": ["global", "persona", "all"],
    };

    for (const [path, choiceValues] of Object.entries(expectedChoiceValues)) {
      const options = findLeaf(exportLeaves, path).option.options ?? [];
      expect({ path, options: options.map((option) => option.name) }).toEqual({ path, options: ["scope", "persona"] });

      const [scopeOption, personaOption] = options;
      expect({ path, type: scopeOption?.type, required: scopeOption?.required }).toEqual({
        path,
        type: STRING_TYPE,
        required: true,
      });
      expect({ path, choices: (scopeOption?.choices ?? []).map((choice) => choice.value) }).toEqual({
        path,
        choices: choiceValues,
      });
      // A missing choice label would register the locale key itself as the option's name.
      for (const choice of scopeOption?.choices ?? []) {
        expect({ path, value: choice.value, unresolved: choice.name?.startsWith("commands.") ?? false }).toEqual({
          path,
          value: choice.value,
          unresolved: false,
        });
      }
      expect({ path, type: personaOption?.type, required: personaOption?.required ?? false }).toEqual({
        path,
        type: STRING_TYPE,
        required: false,
      });
      expect({ path, autocomplete: personaOption?.autocomplete }).toEqual({ path, autocomplete: true });
    }
  });

  it("routes only workspace operations through /export and /import", () => {
    for (const root of ["export", "import"]) {
      expect([...(commandData.executionMap.get(root)?.keys() ?? [])].sort()).toEqual(["config", "memories"]);
    }
  });

  it("registers the persona autocomplete handler under both memory export leaves", () => {
    const exportHandlers = commandData.autocompleteMap.get("export");
    const personalHandlers = commandData.autocompleteMap.get("personal");
    expect(typeof exportHandlers?.get("memories")).toBe("function");
    expect(typeof personalHandlers?.get("export.memories")).toBe("function");
    // The config leaves declare no autocomplete option, so a handler there would be unreachable wiring.
    expect(exportHandlers?.get("config")).toBeUndefined();
    expect(personalHandlers?.get("export.config")).toBeUndefined();
  });

  it("excludes every shared operation helper from registration", async () => {
    const helperFiles = [
      { commandFile: "src/commands/export/configExportOperation.ts", categoryName: "export" },
      { commandFile: "src/commands/export/memoriesExportOperation.ts", categoryName: "export" },
      { commandFile: "src/commands/import/configImportOperation.ts", categoryName: "import" },
      { commandFile: "src/commands/import/memoriesImportOperation.ts", categoryName: "import" },
    ];

    for (const helper of helperFiles) {
      const loadedModule = await import(`@/${helper.commandFile.replace("src/", "")}`);
      // Asserted through the loader's own gate rather than by re-reading the module: without this flag the loader
      // logs "missing required exports" for a helper that is intentionally not a leaf.
      const enabled = await isCommandModuleEnabledForRegistration(loadedModule, {
        commandFile: helper.commandFile,
        commandKind: "flat",
        categoryName: helper.categoryName,
      });
      expect({ helper: helper.commandFile, enabled }).toEqual({ helper: helper.commandFile, enabled: false });
    }
  });
});
