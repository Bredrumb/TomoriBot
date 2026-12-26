import { describe, expect, it, spyOn } from "bun:test";
import {
  beginPanelInteraction,
  loadForPanelModal,
  PanelModalLoadTimeout,
  performPanelAction,
  resolveRangeSelection,
} from "@/utils/discord/interactions/panelController";
import { DISCORD_SELECT_OPTIONS_MAX } from "@/utils/discord/ui/componentsV2Limits";

describe("panel controller lifecycle", () => {
  it("reserves select slots for action options without overflowing or losing records between pages", () => {
    for (const reservedOptions of [0, 1, 2, 7]) {
      const capacity = DISCORD_SELECT_OPTIONS_MAX - reservedOptions;
      for (const count of [0, capacity - 1, capacity, capacity + 1, capacity * 3 + 1]) {
        const records = Array.from({ length: count }, (_, index) => index);
        const first = resolveRangeSelection(records, 0, { reservedOptions });
        const seen: number[] = [];
        for (let page = 0; page < first.rangeCount; page++) {
          const selection = resolveRangeSelection(records, page, { reservedOptions });
          expect(selection.visibleItems.length + reservedOptions).toBeLessThanOrEqual(DISCORD_SELECT_OPTIONS_MAX);
          seen.push(...selection.visibleItems);
        }
        expect(seen).toEqual(records);
      }
    }
    expect(() => resolveRangeSelection([1], 0, { reservedOptions: DISCORD_SELECT_OPTIONS_MAX })).toThrow(RangeError);
  });
  it("shares one deadline across modal reads even when a delayed callback beats the timer", async () => {
    let now = 10_000;
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    const interaction = { createdTimestamp: now };
    try {
      expect(
        await loadForPanelModal(interaction, async () => {
          now += 1_500;
          return true;
        }),
      ).toBe(true);
      await expect(
        loadForPanelModal(interaction, async () => {
          now += 600;
          return true;
        }),
      ).rejects.toBeInstanceOf(PanelModalLoadTimeout);
    } finally {
      clock.mockRestore();
    }
  });

  it("acknowledges before authorization and state loading", async () => {
    const calls: string[] = [];
    const interaction = {
      deferUpdate: async () => {
        calls.push("acknowledge");
      },
    };
    const state = await beginPanelInteraction(interaction, {
      authorize: () => {
        calls.push("authorize");
        return true;
      },
      onDenied: async () => {
        calls.push("denied");
      },
      load: async () => {
        calls.push("load");
        return { id: 1 };
      },
      onMissing: async () => {
        calls.push("missing");
      },
    });
    expect(state).toEqual({ id: 1 });
    expect(calls).toEqual(["acknowledge", "authorize", "load"]);
  });

  it("stops after denial and preserves an explicit reload failure", async () => {
    const denied: string[] = [];
    const interaction = {
      deferUpdate: async () => {
        denied.push("acknowledge");
      },
    };
    expect(
      await beginPanelInteraction(interaction, {
        authorize: () => false,
        onDenied: async () => {
          denied.push("denied");
        },
        load: async () => {
          denied.push("load");
          return { id: 1 };
        },
        onMissing: async () => {},
      }),
    ).toBeNull();
    expect(denied).toEqual(["acknowledge", "denied"]);

    const actionCalls: string[] = [];
    const action = await performPanelAction(
      async () => {
        actionCalls.push("write");
        return "saved";
      },
      async () => {
        actionCalls.push("reload");
        return null;
      },
    );
    expect(action).toEqual({ result: "saved", state: null });
    expect(actionCalls).toEqual(["write", "reload"]);
  });
});

describe("panelController guarded delivery exports", () => {
  it("re-exports deliverGuardedPanel and buildPanelFallbackPayload", async () => {
    const { deliverGuardedPanel, buildPanelFallbackPayload } = await import(
      "@/utils/discord/interactions/panelController"
    );
    expect(typeof deliverGuardedPanel).toBe("function");
    expect(typeof buildPanelFallbackPayload).toBe("function");

    const fallback = buildPanelFallbackPayload("en-US");
    expect(fallback.flags).toBeDefined();

    let delivered: unknown;
    const target = {
      editReply: async (payload: unknown) => {
        delivered = payload;
        return { id: "ok" };
      },
    };

    await deliverGuardedPanel(target, fallback, { method: "editReply" });
    expect(delivered).toEqual(fallback);
  });
});
