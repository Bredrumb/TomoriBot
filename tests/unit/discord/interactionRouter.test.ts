import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { MessageFlags, type Client, type Interaction } from "discord.js";
import { dispatchGlobalInteraction, isGlobalRoutableInteraction } from "@/utils/discord/interactions/router";
import type { GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { InteractionRouteRegistry } from "@/utils/discord/interactions/routeRegistry";
import { log } from "@/utils/misc/logger";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as interactionLocale from "@/utils/discord/interactionLocale";
import * as panel from "@/utils/discord/ui/panel";
import { buildConfigRouteId, computeImageStyleFingerprint } from "@/utils/discord/configPanelCatalog";
import { buildPersonalConfigRouteId } from "@/utils/discord/personalConfigPanelCatalog";
import {
  buildProvidersRouteId,
  PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
  PROVIDERS_ROUTE_NAMESPACE,
} from "@/utils/discord/providersPanelCatalog";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";
import { createRouteInteraction } from "../../helpers/routeInteraction";

function makeInteraction(
  kind: "button" | "string" | "channel" | "role" | "user" | "mentionable" | "modal" | "other",
): Interaction {
  return {
    isMessageComponent: () => ["button", "string", "channel", "role", "user", "mentionable"].includes(kind),
    isModalSubmit: () => kind === "modal",
  } as unknown as Interaction;
}

describe("global interaction router predicate", () => {
  it("admits every message component and modal without enumerating select types", () => {
    expect(isGlobalRoutableInteraction(makeInteraction("button"))).toBe(true);
    expect(isGlobalRoutableInteraction(makeInteraction("string"))).toBe(true);
    expect(isGlobalRoutableInteraction(makeInteraction("channel"))).toBe(true);
    expect(isGlobalRoutableInteraction(makeInteraction("role"))).toBe(true);
    expect(isGlobalRoutableInteraction(makeInteraction("user"))).toBe(true);
    expect(isGlobalRoutableInteraction(makeInteraction("mentionable"))).toBe(true);
    expect(isGlobalRoutableInteraction(makeInteraction("modal"))).toBe(true);
    expect(isGlobalRoutableInteraction(makeInteraction("other"))).toBe(false);
  });
});

describe("global panel response timing", () => {
  beforeAll(initializeLocalizer);

  const imageRoute = { action: "image-models-open", locale: "en-US", start: 0 } as const;
  it.each([
    buildConfigRouteId(imageRoute),
    buildPersonalConfigRouteId(imageRoute),
    buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, imageRoute),
    buildProvidersRouteId(PERSONAL_PROVIDERS_ROUTE_NAMESPACE, imageRoute),
    buildConfigRouteId({
      action: "image-style-default-open",
      locale: "en-US",
      fp: computeImageStyleFingerprint(1, []),
    }),
  ])("answers an overdue %s click privately without deferring or opening a modal", async (customId) => {
    const interaction = Object.assign(createRouteInteraction({ customId }), { createdTimestamp: Date.now() - 2_100 });
    const warning = spyOn(log, "warn").mockImplementation(() => {});
    try {
      await dispatchGlobalInteraction({} as Client, interaction as unknown as GlobalRoutableInteraction);
      expect(interaction.calls.map(({ method }) => method)).toEqual(["reply"]);
      expect(interaction.replies[0]).toMatchObject({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
      expect(JSON.stringify(interaction.replies[0])).toContain(
        localizedCopy("en-US", "general.panel_notice.modal_timeout_detail"),
      );
    } finally {
      warning.mockRestore();
    }
  });

  it("replies once if an outstanding config scope read finishes after the modal deadline", async () => {
    const interaction = Object.assign(createRouteInteraction({ customId: buildConfigRouteId(imageRoute) }), {
      createdTimestamp: 10_000,
    });
    const clock = spyOn(Date, "now").mockReturnValue(11_990);
    const warning = spyOn(log, "warn").mockImplementation(() => {});
    const pending = Promise.withResolvers<[]>();
    const load = spyOn(stateCache, "getCachedAllPersonas").mockReturnValue(pending.promise);
    try {
      await dispatchGlobalInteraction({} as Client, interaction as unknown as GlobalRoutableInteraction);
      expect(load).toHaveBeenCalledTimes(1);
      pending.resolve([]);
      await pending.promise;
      expect(interaction.calls.map(({ method }) => method)).toEqual(["reply"]);
      expect(JSON.stringify(interaction.replies[0])).toContain(
        localizedCopy("en-US", "general.panel_notice.modal_timeout_detail"),
      );
    } finally {
      pending.resolve([]);
      load.mockRestore();
      warning.mockRestore();
      clock.mockRestore();
    }
  });

  it("defers a private context snapshot before looking up the locale", async () => {
    const interaction = createRouteInteraction({ customId: "context:v1:snapshot:1:text" });
    const load = spyOn(stateCache, "getCachedTomoriState").mockResolvedValue(null);
    let deferredAtRead = false;
    const locale = spyOn(interactionLocale, "resolveUserLocale").mockImplementation(async () => {
      deferredAtRead = interaction.deferred;
      return "en-US";
    });
    try {
      await dispatchGlobalInteraction({} as Client, interaction as unknown as GlobalRoutableInteraction);
      expect(deferredAtRead).toBe(true);
      expect(interaction.calls.map(({ method }) => method)).toEqual(["deferReply", "editReply"]);
      expect(interaction.calls[0].payload).toMatchObject({ flags: MessageFlags.Ephemeral });
    } finally {
      load.mockRestore();
      locale.mockRestore();
    }
  });

  it.each([10062, 40060])("warns once and skips the reply on Discord error %i", async (code) => {
    let now = 11_000;
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    const errors = spyOn(log, "error").mockResolvedValue(undefined);
    const warnings = spyOn(log, "warn").mockImplementation(() => {});
    const dispatch = spyOn(InteractionRouteRegistry.prototype, "dispatchDetailed").mockImplementation(async () => {
      now += 2_000;
      throw Object.assign(new Error(), {
        code,
        interactionAgeAtRequestMs: 2_500,
        requestDurationMs: 500,
        url: "PRIVATE_CALLBACK",
      });
    });
    const locale = spyOn(interactionLocale, "resolveUserLocale").mockResolvedValue("en-US");
    const reply = spyOn(panel, "replyPanelReceipt").mockResolvedValue(undefined);
    const interaction = Object.assign(createRouteInteraction(), { createdTimestamp: 10_000 });
    try {
      expect(await dispatchGlobalInteraction({} as Client, interaction as unknown as GlobalRoutableInteraction)).toBe(
        true,
      );
      expect(warnings).toHaveBeenCalledTimes(1);
      expect(warnings.mock.calls[0]?.[1]).toMatchObject({
        code,
        interactionAgeAtRequestMs: 2_500,
        requestDurationMs: 500,
      });
      expect(JSON.stringify(warnings.mock.calls)).not.toContain("PRIVATE_CALLBACK");
      expect(warnings.mock.calls[0]?.[2]).toMatchObject({
        metadata: { interactionAgeAtDispatchMs: 1_000, dispatchDurationMs: 2_000, deferred: false, replied: false },
      });
      expect(errors).not.toHaveBeenCalled();
      expect(reply).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      errors.mockRestore();
      warnings.mockRestore();
      dispatch.mockRestore();
      locale.mockRestore();
      reply.mockRestore();
    }
  });
});

describe("retired panel namespaces", () => {
  it("leaves legacy MCP and ST preset controls unmatched without replying", async () => {
    for (const customId of ["mcps:v1:retry:en-US:none", "st-presets:v1:retry:en-US"]) {
      const interaction = {
        id: `retired-${customId}`,
        customId,
        locale: "en-US",
        guildLocale: "en-US",
        user: { id: "user-1" },
        replied: false,
        deferred: false,
        reply: async () => {},
      } as unknown as GlobalRoutableInteraction;
      const replySpy = spyOn(interaction, "reply");

      await expect(dispatchGlobalInteraction({} as Client, interaction)).resolves.toBe(false);
      expect(replySpy).not.toHaveBeenCalled();

      replySpy.mockRestore();
    }
  });
});
