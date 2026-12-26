import { beforeAll, describe, expect, it } from "bun:test";
import { ApplicationCommandOptionType } from "discord.js";
import { loadCommandData, ROOT_COMMAND_EXECUTION_KEY } from "@/utils/discord/commandLoader";
import { initializeLocalizer } from "@/utils/text/localizer";

beforeAll(async () => initializeLocalizer());

type RegistrationPayload = {
  name: string;
  contexts?: number[];
  default_member_permissions?: string;
  options?: unknown[];
};

const ABSORBED_KEYS_BY_ROOT: Record<string, readonly string[]> = {
  persona: [
    "avatar",
    "rename",
    "naming-habits",
    "swap",
    "image-tags",
    "attribute.add",
    "attribute.edit",
    "attribute.remove",
    "sample-dialogue.add",
    "sample-dialogue.edit",
    "sample-dialogue.remove",
    "trigger.add",
    "trigger.remove",
    "stm.view",
    "stm.edit",
    "prompt.set",
    "prompt.remove",
    "sprites.add",
    "sprites.edit",
    "sprites.import",
    "sprites.export",
    "sprites.remove",
  ],
  model: [
    "override.remove",
    "text",
    "vision",
    "embedding",
    "image",
    "video",
    "parameters",
    "fallback",
    "speech",
    "transcription",
    "stop-strings.add",
    "stop-strings.manage",
    "logit-bias.add",
    "logit-bias.remove",
    "logit-bias.upload",
  ],
  server: [
    "always-reply",
    "timezone",
    "channel-prompt",
    "crosschannel-blocklist",
    "private-channels",
    "rp-channels",
    "thought-logs-channel",
    "deliberate-trigger-mode",
    "deliberate-tool-mode",
    "deliberate-tool-context",
    "deliberate-tool-trigger",
    "auto-trigger.channels",
    "auto-trigger.threshold",
    "cooldown.triggers",
    "stm.parameters",
    "stm.categories-edit",
    "stm.prompt-edit",
    "stm.privacy-bypass",
    "welcome-channel.set",
    "welcome-channel.remove",
    "config.remove",
  ],
  memory: ["tagging.set"],
  speech: ["transcripts"],
  novelai: ["attg", "character-reference", "image.parameters", "preset.text"],
  tool: ["status"],
};

const DISSOLVED_ROOTS = ["capabilities", "speech", "mcps", "st-presets", "memory", "server", "model"];

const RETAINED_KEYS_BY_ROOT: Record<string, readonly string[]> = {
  persona: ["create", "default", "export", "generate", "import", "remove"],
  conditioning: ["manage", "remove"],
  tool: ["delete.turn", "estimate.cost", "prompt.snapshot"],
  novelai: ["generate.image"],
};

describe("Config command registration", () => {
  it("registers /overrides as a guild manager panel with an optional page", async () => {
    const { registrationData, executionMap } = await loadCommandData();
    const command = registrationData.find((command) => command.name === "overrides") as RegistrationPayload | undefined;
    expect(command?.contexts).toEqual([0]);
    expect(command?.default_member_permissions).toBe("32");
    expect(command?.options).toEqual([
      expect.objectContaining({ name: "page", type: ApplicationCommandOptionType.String, autocomplete: true }),
    ]);
    expect([...(executionMap.get("overrides") ?? new Map()).keys()]).toEqual([ROOT_COMMAND_EXECUTION_KEY]);
  });

  it("registers /config with Manage Guild permission while retaining DM availability", async () => {
    const { registrationData, executionMap } = await loadCommandData();

    const configCommand = registrationData.find((command) => command.name === "config") as unknown as
      | RegistrationPayload
      | undefined;

    expect(configCommand).toBeDefined();
    if (!configCommand) return;

    expect(configCommand.default_member_permissions).toBe("32");
    // Undefined contexts keeps the DM-backed workspace reachable.
    expect(configCommand.contexts).toBeUndefined();
    expect(configCommand.options).toEqual([
      expect.objectContaining({ name: "page", type: ApplicationCommandOptionType.String, autocomplete: true }),
      expect.objectContaining({ name: "persona", type: ApplicationCommandOptionType.String, autocomplete: true }),
    ]);
    for (const option of configCommand.options ?? []) {
      expect((option as { required?: boolean }).required ?? false).toBe(false);
    }

    expect([...(executionMap.get("config") ?? new Map()).keys()]).toEqual([ROOT_COMMAND_EXECUTION_KEY]);
  });

  it("keeps the discovery vocabulary in the bare root description", async () => {
    const { registrationData } = await loadCommandData();
    const description = (
      registrationData.find((command) => command.name === "config") as unknown as { description?: string } | undefined
    )?.description?.toLowerCase();

    expect(description).toBeDefined();
    for (const term of ["config", "setting", "persona", "behavior", "channel", "permission", "model"]) {
      expect(description).toContain(term);
    }
  });

  it("removes every absorbed key from its former root", async () => {
    const { executionMap } = await loadCommandData();

    for (const [root, keys] of Object.entries(ABSORBED_KEYS_BY_ROOT)) {
      const present = [...(executionMap.get(root) ?? new Map()).keys()];
      expect({ root, survivors: keys.filter((key) => present.includes(key)) }).toEqual({ root, survivors: [] });
    }
  });

  it("removes the roots the cutover dissolved outright", async () => {
    const { executionMap, registrationData } = await loadCommandData();

    for (const root of DISSOLVED_ROOTS) {
      expect(executionMap.has(root)).toBe(false);
      expect(registrationData.some((command) => command.name === root)).toBe(false);
    }
  });

  it("preserves every retained key, including the aggregate views", async () => {
    const { executionMap } = await loadCommandData();

    for (const [root, keys] of Object.entries(RETAINED_KEYS_BY_ROOT)) {
      const present = [...(executionMap.get(root) ?? new Map()).keys()];
      expect({ root, missing: keys.filter((key) => !present.includes(key)) }).toEqual({ root, missing: [] });
    }
  });
});
