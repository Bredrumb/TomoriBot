import { beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import {
  ComponentType,
  MessageFlags,
  type Client,
  type Interaction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { dispatchGlobalInteraction, isGlobalRoutableInteraction } from "@/utils/discord/interactions/router";
import type { GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { InteractionRouteRegistry } from "@/utils/discord/interactions/routeRegistry";
import { log } from "@/utils/misc/logger";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as interactionLocale from "@/utils/discord/interactionLocale";
import * as panel from "@/utils/discord/ui/panel";
import { buildHelpDashboardPayload } from "@/utils/discord/ui/helpDashboard";
import { hasRawModalAcknowledgement } from "@/utils/discord/ui/interactionCore";
import { buildProvidersPanelPayload, PROVIDERS_ADD_PROVIDER_VALUE } from "@/utils/discord/ui/providersPanel";
import { buildConfigRouteId, computeImageStyleFingerprint } from "@/utils/discord/configPanelCatalog";
import { buildPersonalConfigRouteId } from "@/utils/discord/personalConfigPanelCatalog";
import {
  buildProvidersRouteId,
  PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
  PROVIDERS_ROUTE_NAMESPACE,
} from "@/utils/discord/providersPanelCatalog";
import { initializeLocalizer } from "@/utils/text/localizer";
import { stubGlobalFetch } from "../../helpers/fetchStub";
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

describe("panel dropdown retries", () => {
  beforeAll(initializeLocalizer);

  const providerSelect = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, { action: "select", locale: "en-US" });

  function select(customId = providerSelect, value = PROVIDERS_ADD_PROVIDER_VALUE) {
    const interaction = createRouteInteraction({ customId, kind: "string-select", values: [value] });
    const { components } =
      customId === providerSelect
        ? buildProvidersPanelPayload({
            locale: "en-US",
            entries: [{ kind: "brave", id: "brave", displayName: "Brave Search", savedAt: null }],
            initialEntryId: "brave",
            readStatus: "fresh",
            page: { kind: "entry" },
          })
        : buildHelpDashboardPayload("en-US", "setup", "getting-started", "get-api-key");
    const editMessage = mock(async (_id: string, _payload: unknown) => {});
    Object.assign(interaction, { componentType: ComponentType.StringSelect });
    Object.assign(interaction.message, { id: "panel-1", components: structuredClone(components) });
    Object.assign(interaction.webhook, { editMessage });
    const opener = interaction as unknown as StringSelectMenuInteraction;
    return {
      interaction,
      opener,
      components,
      editMessage,
      dispatch: () => dispatchGlobalInteraction({} as Client, opener),
    };
  }

  it("restores the saved provider as soon as Discord accepts Add Provider, without waiting for a submission", async () => {
    const { interaction, opener, components, editMessage, dispatch } = select();
    let acknowledgedAtEdit = false;
    editMessage.mockImplementation(async () => {
      acknowledgedAtEdit = hasRawModalAcknowledgement(opener);
    });
    const callback = stubGlobalFetch(() => new Response(null, { status: 204 }));
    try {
      await dispatch();
      expect(callback).toHaveBeenCalledTimes(1);
      expect(interaction.calls).toEqual([]);
      expect(editMessage).toHaveBeenCalledTimes(1);
      expect(acknowledgedAtEdit).toBe(true);
      expect(editMessage).toHaveBeenCalledWith("panel-1", { components, allowedMentions: { parse: [] } });
    } finally {
      callback.mockRestore();
    }
  });

  it("resets the help provider picker after its native modal, even if the user closes it", async () => {
    const { interaction, editMessage, dispatch } = select("help:v2:provider:en-US:text", "openrouter");
    await dispatch();
    expect(interaction.calls.map(({ method }) => method)).toEqual(["showModal"]);
    expect(editMessage).toHaveBeenCalledTimes(1);
  });

  it("resets the source panel after a modal fails to open without replacing the private error", async () => {
    const { interaction, editMessage, dispatch } = select();
    const callback = stubGlobalFetch(() => Response.json({ code: 50035 }, { status: 400 }));
    const errors = spyOn(log, "error").mockResolvedValue(undefined);
    const locale = spyOn(interactionLocale, "resolveUserLocale").mockResolvedValue("en-US");
    try {
      await dispatch();
      expect(interaction.calls.map(({ method }) => method)).toEqual(["reply"]);
      expect(editMessage).toHaveBeenCalledWith("panel-1", expect.anything());
    } finally {
      locale.mockRestore();
      errors.mockRestore();
      callback.mockRestore();
    }
  });

  it("keeps the modal acknowledgement if the panel refresh fails", async () => {
    const { interaction, opener, editMessage, dispatch } = select();
    const callback = stubGlobalFetch(() => new Response(null, { status: 204 }));
    const warning = spyOn(log, "warn").mockImplementation(() => {});
    editMessage.mockRejectedValueOnce(new Error("PRIVATE_WEBHOOK_URL"));
    try {
      await dispatch();
      expect(editMessage).toHaveBeenCalledTimes(1);
      expect(hasRawModalAcknowledgement(opener)).toBe(true);
      expect(interaction.calls).toEqual([]);
      expect(warning).toHaveBeenCalledWith(expect.any(String), undefined, {
        metadata: expect.objectContaining({ interactionId: interaction.id, messageId: "panel-1" }),
      });
      expect(JSON.stringify(warning.mock.calls)).not.toContain("PRIVATE_WEBHOOK_URL");
    } finally {
      warning.mockRestore();
      callback.mockRestore();
    }
  });

  it("leaves a navigation update in place", async () => {
    const { interaction, editMessage, dispatch } = select(
      "help:v2:variant:en-US:setup:getting-started",
      "create-first-persona",
    );
    await dispatch();
    expect(interaction.calls.map(({ method }) => method)).toEqual(["update"]);
    expect(editMessage).not.toHaveBeenCalled();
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
