import { beforeAll, describe, expect, it } from "bun:test";
import { ButtonStyle, ComponentType, type InteractionButtonComponentData } from "discord.js";
import { MAX_MCP_SERVERS_PER_WORKSPACE } from "@/utils/mcp/mcpConfigOperations";
import type { GuildMcpServerRow } from "@/types/db/schema";
import type { PanelReceipt } from "@/types/discord/panel";
import { buildAddMcpModal } from "@/utils/discord/ui/mcpsPanel";
import { CONFIG_MCP_PANEL_ROUTE_ADAPTER } from "@/utils/discord/configPanelCatalog";
import {
  DISCORD_MESSAGE_TOTAL_COMPONENTS_MAX,
  validateComponentsV2MessageLimits,
} from "@/utils/discord/ui/componentsV2Limits";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy, localizedPage, localizedProse } from "../../helpers/localeCases";
import { buildConfigMcpPagePayload } from "../../helpers/configMcpPage";

beforeAll(async () => initializeLocalizer());

function row(id: number, overrides: Partial<GuildMcpServerRow> = {}): GuildMcpServerRow {
  return {
    guild_mcp_id: id,
    server_id: 1,
    name: `server-${id}`,
    url: `https://user:secret@example.com:${id}/private/path?token=secret#fragment`,
    auth_token: Buffer.from("ciphertext"),
    key_version: 9,
    is_enabled: true,
    server_type: null,
    created_at: new Date(id),
    ...overrides,
  };
}

function receipt(tone: PanelReceipt["tone"]): PanelReceipt {
  return { tone, heading: `${tone} heading`, detail: `${tone} detail` };
}

function mcpButtons(payload: ReturnType<typeof buildConfigMcpPagePayload>) {
  const buttons: InteractionButtonComponentData[] = [];
  for (const container of payload.components) {
    if (!("components" in container)) continue;
    for (const row of container.components) {
      if (!("components" in row) || row.type !== ComponentType.ActionRow) continue;
      for (const control of row.components) {
        if (
          "customId" in control &&
          control.type === ComponentType.Button &&
          control.customId.startsWith("config:v2:mcp-")
        ) {
          buttons.push(control);
        }
      }
    }
  }
  return buttons;
}

function rowStatus(locale: string, status: "enabled" | "disabled", type: "general" | "url_fetcher" | "web_search") {
  return localizedCopy(locale, "commands.mcps.row_status", {
    status: localizedCopy(locale, `commands.mcps.${status}`),
    type: localizedCopy(locale, `commands.mcps.type_${type}`),
  });
}

describe("MCP collection panel", () => {
  it("renders the compact healthy empty hierarchy and exact count", () => {
    const payload = buildConfigMcpPagePayload({
      locale: "en-US",
      scope: "guild",
      configs: [],
      readStatus: "fresh",
      page: { kind: "collection" },
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain(
      localizedCopy("en-US", "commands.mcps.count", { count: 0, max: MAX_MCP_SERVERS_PER_WORKSPACE }),
    );
    expect(serialized).toContain(localizedCopy("en-US", "commands.mcps.empty_guild"));
    const addId = "config:v2:mcp-add-open:en-US";
    expect(mcpButtons(payload)).toMatchObject([
      {
        style: ButtonStyle.Secondary,
        customId: addId,
        label: localizedCopy("en-US", "commands.mcps.add"),
        disabled: false,
      },
    ]);
    const separator = serialized.indexOf(`"type":${ComponentType.Separator}`);
    expect(separator).toBeGreaterThanOrEqual(0);
    expect(separator).toBeLessThan(serialized.indexOf(addId));
    expect(serialized.search(localizedProse("en-US", "commands.mcps.trust_warning"))).toBeGreaterThan(
      serialized.indexOf(addId),
    );
  });

  it("explains a failing streak and an automatic disable", () => {
    const failingSince = new Date(1_700_000_000_000);
    const serialized = JSON.stringify(
      buildConfigMcpPagePayload({
        locale: "en-US",
        scope: "guild",
        configs: [
          row(1, { failing_since: failingSince, failure_reason: "unauthorized" }),
          row(2, { is_enabled: false, failing_since: failingSince, failure_reason: "unreachable" }),
        ],
        readStatus: "fresh",
        page: { kind: "collection" },
      }),
    );
    expect(serialized).toMatch(
      localizedProse("en-US", "commands.mcps.connection_failing_unauthorized", { since: "<t:1700000000:R>" }),
    );
    expect(serialized).toMatch(localizedProse("en-US", "commands.mcps.auto_disabled_unreachable"));
    expect(serialized).not.toMatch(localizedProse("en-US", "commands.mcps.auto_disabled_unauthorized"));
    expect(serialized).not.toMatch(localizedProse("en-US", "commands.mcps.connection_failing_unreachable"));
  });

  it("renders every supported row in deterministic order with per-entity actions", () => {
    const configs = [
      row(3, { name: "third", created_at: new Date(10), is_enabled: false, server_type: "url_fetcher" }),
      row(2, { name: "second", created_at: new Date(10), server_type: "web_search", auth_token: null }),
      row(1, { name: "first", created_at: new Date(5) }),
      row(4),
    ];
    const payload = buildConfigMcpPagePayload({
      locale: "en-US",
      scope: "dm",
      configs,
      readStatus: "fresh",
      page: { kind: "collection", selectedId: 3, rangeIndex: 8 },
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain(
      localizedCopy("en-US", "commands.mcps.count", { count: 4, max: MAX_MCP_SERVERS_PER_WORKSPACE }),
    );
    expect(serialized.indexOf("first")).toBeLessThan(serialized.indexOf("second"));
    expect(serialized.indexOf("second")).toBeLessThan(serialized.indexOf("third"));
    for (const id of [1, 2, 3, 4]) {
      expect(serialized).toContain(`config:v2:mcp-remove-prompt:en-US:${id}`);
      expect(serialized).toContain(`config:v2:mcp-set-enabled:en-US:${id}:`);
    }
    expect(serialized).toContain(
      `- third (\`https://example.com:3\`)\\n> ${rowStatus("en-US", "disabled", "url_fetcher")}`,
    );
    expect(serialized).toContain(
      `- second (\`https://example.com:2\`)\\n> ${rowStatus("en-US", "enabled", "web_search")}`,
    );
    const japanese = JSON.stringify(
      buildConfigMcpPagePayload({
        locale: "ja",
        scope: "dm",
        configs: [configs[0] as GuildMcpServerRow],
        readStatus: "fresh",
        page: { kind: "collection" },
      }),
    );
    expect(japanese).toContain(`> ${rowStatus("ja", "disabled", "url_fetcher")}`);
    expect(serialized).not.toContain("config:v2:mcp-select");
    expect(serialized).not.toContain("config:v2:mcp-range");
    // The only select on the page is the /config page picker, not an MCP row selector.
    expect(serialized).not.toMatch(new RegExp(`"type":${ComponentType.StringSelect},"customId":"config:v2:(?!page:)`));
    const result = validateComponentsV2MessageLimits(payload);
    expect(
      result.valid,
      `Components V2 limit ${DISCORD_MESSAGE_TOTAL_COMPONENTS_MAX} violations: ${JSON.stringify(result.violations)}`,
    ).toBe(true);
  });

  it("renders the compact row with a safe endpoint and no secret or auth metadata", () => {
    const serialized = JSON.stringify(
      buildConfigMcpPagePayload({
        locale: "en-US",
        scope: "guild",
        configs: [row(8443)],
        readStatus: "fresh",
        page: { kind: "collection" },
      }),
    );
    expect(serialized).toContain(
      `- server\\\\-8443 (\`https://example.com:8443\`)\\n> ${rowStatus("en-US", "enabled", "general")}`,
    );
    expect(serialized).not.toContain("Authentication");
    expect(serialized).not.toContain("Configured");
    expect(serialized).not.toContain("user:secret");
    expect(serialized).not.toContain("private/path");
    expect(serialized).not.toContain("token=secret");
    expect(serialized).not.toContain("ciphertext");
    expect(serialized).not.toContain("Online");
    expect(serialized).not.toContain("Offline");
  });

  it("distinguishes unknown, known-zero, and sanitized persisted tool snapshots without connecting", () => {
    const serialized = JSON.stringify(
      buildConfigMcpPagePayload({
        locale: "en-US",
        scope: "guild",
        configs: [
          row(1, { name: "legacy", last_discovered_tool_names: null }),
          row(2, { name: "zero", last_discovered_tool_names: [] }),
          row(3, { name: "known", last_discovered_tool_names: ["read_wiki", "`open`\nrepo\u0000"] }),
        ],
        readStatus: "fresh",
        page: { kind: "collection" },
      }),
    );
    expect(serialized).toContain(localizedCopy("en-US", "commands.mcps.tools_unknown"));
    expect(serialized).toContain(localizedCopy("en-US", "commands.mcps.tools_empty"));
    expect(serialized).toContain(
      localizedCopy("en-US", "commands.mcps.tools_known", { tools: "`read_wiki`, `'open' repo`" }),
    );
    expect(serialized).not.toContain("`open`");
  });

  it("disables all writes for stale rows while exposing only read-only Retry recovery", () => {
    const payload = buildConfigMcpPagePayload({
      locale: "en-US",
      scope: "guild",
      configs: [row(1)],
      readStatus: "stale",
      page: { kind: "collection" },
    });
    expect(JSON.stringify(payload)).toMatch(localizedProse("en-US", "commands.mcps.stale_warning"));
    const controls = mcpButtons(payload);
    for (const action of ["set-enabled:en-US:1:0", "remove-prompt:en-US:1", "add-open:en-US"]) {
      expect(controls.find(({ customId }) => customId === `config:v2:mcp-${action}`)?.disabled, action).toBe(true);
    }
    expect(controls.filter((button) => !button.disabled).map(({ customId }) => customId)).toEqual([
      "config:v2:mcp-retry:en-US:1",
    ]);
  });

  it("paginates defensive overflow within the 40-component budget", () => {
    const payload = buildConfigMcpPagePayload({
      locale: "en-US",
      scope: "guild",
      configs: Array.from({ length: 8 }, (_, index) => row(index + 1)),
      readStatus: "stale",
      page: { kind: "collection", rangeIndex: 99 },
      receipt: receipt("warning"),
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain(
      localizedCopy("en-US", "commands.mcps.count", { count: 8, max: MAX_MCP_SERVERS_PER_WORKSPACE }),
    );
    expect(serialized).toContain(localizedPage(2, 2));
    expect(serialized).toContain("config:v2:mcp-remove-prompt:en-US:7");
    expect(serialized).not.toContain("config:v2:mcp-remove-prompt:en-US:4");
    expect(mcpButtons(payload).find(({ customId }) => customId === "config:v2:mcp-add-open:en-US")?.disabled).toBe(
      true,
    );
    const result = validateComponentsV2MessageLimits(payload);
    expect(
      result.valid,
      `Components V2 limit ${DISCORD_MESSAGE_TOTAL_COMPONENTS_MAX} violations: ${JSON.stringify(result.violations)}`,
    ).toBe(true);
  });

  it("renders receipts as non-interactive top-level containers with semantic accents", () => {
    const accents = { success: 0x57f287, warning: 0xfee75c, error: 0xed4245, info: 0x65c6c5 } as const;
    for (const [tone, accent] of Object.entries(accents) as Array<[PanelReceipt["tone"], number]>) {
      const payload = buildConfigMcpPagePayload({
        locale: "en-US",
        scope: "dm",
        configs: [row(1)],
        readStatus: "fresh",
        page: { kind: "collection" },
        receipt: receipt(tone),
      });
      expect(payload.components).toHaveLength(2);
      const serializedPanel = JSON.stringify(payload.components[0]);
      const serializedReceipt = JSON.stringify(payload.components[1]);
      expect(serializedReceipt).toContain(`"accentColor":${accent}`);
      expect(serializedReceipt).toContain(`${tone} heading`);
      expect(serializedReceipt).not.toContain('"type":2');
      expect(serializedPanel).toContain('"accentColor":6670021');
      expect(serializedPanel).toContain("config:v2:mcp-set-enabled:en-US:1:0");
    }
  });

  it("shows invalid legacy endpoints as unavailable without leaking raw text", () => {
    const serialized = JSON.stringify(
      buildConfigMcpPagePayload({
        locale: "en-US",
        scope: "dm",
        configs: [row(1, { url: "not a URL", auth_token: null })],
        readStatus: "fresh",
        page: { kind: "collection" },
      }),
    );
    expect(serialized).toContain(localizedCopy("en-US", "commands.mcps.endpoint_unavailable"));
    expect(serialized).not.toContain("not a URL");
  });

  it("disables Add at the configured limit without disabling entity actions", () => {
    const payload = buildConfigMcpPagePayload({
      locale: "en-US",
      scope: "guild",
      configs: Array.from({ length: MAX_MCP_SERVERS_PER_WORKSPACE }, (_, index) => row(index + 1)),
      readStatus: "fresh",
      page: { kind: "collection" },
    });
    const buttons = mcpButtons(payload);
    expect(buttons.find(({ customId }) => customId === "config:v2:mcp-add-open:en-US")?.disabled).toBe(true);
    expect(buttons.find(({ customId }) => customId === "config:v2:mcp-set-enabled:en-US:1:0")?.disabled).toBe(false);
  });

  it("never converts an absent Remove target into confirmation for a current row", () => {
    const serialized = JSON.stringify(
      buildConfigMcpPagePayload({
        locale: "en-US",
        scope: "guild",
        configs: [row(1)],
        readStatus: "fresh",
        page: { kind: "remove", entityId: 999 },
      }),
    );
    expect(serialized).toContain("config:v2:mcp-remove-prompt:en-US:1");
    expect(serialized).not.toContain("config:v2:mcp-remove-confirm:en-US:1");
  });

  it("distinguishes unavailable reads from an authoritative empty collection", () => {
    const unavailable = JSON.stringify(
      buildConfigMcpPagePayload({
        locale: "en-US",
        scope: "dm",
        configs: [],
        readStatus: "unavailable",
        page: { kind: "collection" },
      }),
    );
    const empty = JSON.stringify(
      buildConfigMcpPagePayload({
        locale: "en-US",
        scope: "dm",
        configs: [],
        readStatus: "fresh",
        page: { kind: "collection" },
      }),
    );
    expect(unavailable).toContain(localizedCopy("en-US", "commands.mcps.unavailable"));
    expect(unavailable).toContain("config:v2:mcp-retry:");
    expect(unavailable).not.toContain("config:v2:mcp-add-open:");
    expect(empty).toContain(localizedCopy("en-US", "commands.mcps.empty_dm"));
    expect(empty).toContain("config:v2:mcp-add-open:");
    expect(empty).not.toContain("config:v2:mcp-retry:");
  });

  it("builds a nonce-bounded Add modal with required, defaulted server type semantics", () => {
    const modal = buildAddMcpModal("en-US", "12345678", CONFIG_MCP_PANEL_ROUTE_ADAPTER);
    expect(modal.custom_id).toBe("config:v2:mcp-add-submit:en-US:12345678");
    expect(modal.components.map(({ component }) => component?.custom_id)).toEqual([
      "name_12345678",
      "url_12345678",
      "auth-token_12345678",
      "server-type_12345678",
    ]);
    const serverType = modal.components[3];
    expect(serverType.description).toBe(localizedCopy("en-US", "commands.mcps.server_type_description"));
    expect(serverType.component).toMatchObject({ type: 21, required: true });
    const options = serverType.component?.options;
    expect(options?.filter((option) => option.default).map(({ value }) => value)).toEqual(["none"]);
    for (const value of ["none", "web_search", "url_fetcher", "prose_linter"]) {
      const key = `commands.mcps.type_${value === "none" ? "general" : value}`;
      expect(options?.find((option) => option.value === value)).toMatchObject({
        label: localizedCopy("en-US", key),
        description: localizedCopy("en-US", `${key}_description`),
      });
    }
    for (const locale of ["en-US", "ja"]) {
      expect(buildAddMcpModal(locale, "12345678", CONFIG_MCP_PANEL_ROUTE_ADAPTER).components[3].label).toBe(
        localizedCopy(locale, "commands.mcps.server_type_label"),
      );
    }
  });
});
