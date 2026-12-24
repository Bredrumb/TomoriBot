import { EventEmitter } from "node:events";
import { expect, mock } from "bun:test";
import type { ChatInputCommandInteraction } from "discord.js";
import type { GlobalDiscordState, RawDiscordComponent, RawDiscordWebSocketPacket } from "@/types/discord/rawApiTypes";
import { makeFakeInteraction } from "./fakeInteraction";
import { stubGlobalFetch } from "./fetchStub";
import { createRouteInteraction, type RouteInteraction } from "./routeInteraction";

interface Form {
  custom_id: string;
  components: RawDiscordComponent[];
}
class ButtonCollector extends EventEmitter {
  ended = false;
  stop() {
    if (this.ended) return;
    this.ended = true;
    this.emit("end");
  }
}

export function createModalPicker() {
  const state = globalThis as GlobalDiscordState;
  const previous = state.__webSocketPatched;
  delete state.__webSocketPatched;
  const client = { ws: { handlePacket: (_packet: RawDiscordWebSocketPacket) => true } };
  const collector = new ButtonCollector();
  const forms: Form[] = [];
  const requests = stubGlobalFetch((_, init) => {
    forms.push(JSON.parse(String(init?.body)).data);
    return new Response(null, { status: 204 });
  });
  const command = makeFakeInteraction({ channel: { id: "fixture-channel" } });
  let current: unknown;
  const webhook = {
    editMessage: mock(async (_id: string, payload: unknown) => {
      current = payload;
    }),
    deleteMessage: mock(async (_id: string) => {
      current = undefined;
    }),
  };
  const pending: Array<PromiseWithResolvers<RouteInteraction>> = [];
  function awaitModalSubmit(options: { time: number; filter: (submission: RouteInteraction) => boolean }) {
    const wait = Promise.withResolvers<RouteInteraction>();
    pending.push(wait);
    return wait.promise.then((submission) => {
      expect(options.time).toBe(600000);
      expect(options.filter(submission)).toBe(true);
      return submission;
    });
  }
  const message = {
    id: "fixture-picker",
    createMessageComponentCollector: ({ idle }: { idle: number }) => {
      expect(idle).toBe(300000);
      return collector;
    },
  };
  const interaction = Object.assign(command.interaction, {
    client,
    webhook,
    awaitModalSubmit,
    fetchReply: async () => message,
    reply: async (payload: unknown) => {
      current = payload;
      command.interaction.replied = true;
    },
  }) as unknown as ChatInputCommandInteraction;
  function buttons() {
    const result: { label: string; customId: string; disabled: boolean }[] = [];
    function visit(node: unknown) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || typeof node !== "object") return;
      if ("components" in node) visit(node.components);
      if ("customId" in node && typeof node.customId === "string" && "label" in node)
        result.push({
          label: String(node.label),
          customId: node.customId,
          disabled: "disabled" in node && !!node.disabled,
        });
    }
    visit(current);
    return result;
  }
  let presses = 0;
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  return {
    interaction,
    forms,
    webhook,
    buttons,
    tick,
    current: () => current,
    expire: () => collector.stop(),
    close: (index: number) => pending[index].reject("time"),
    async press(action: string) {
      const target = buttons().find((button) => button.customId.endsWith(`_${action}`));
      if (!target || target.disabled || collector.ended) throw new Error(`Unavailable button ${action}`);
      const button = createRouteInteraction({ customId: target.customId, overrides: { id: String(++presses) } });
      collector.emit(
        "collect",
        Object.assign(button, {
          client,
          webhook,
          awaitModalSubmit,
          user: interaction.user,
          update: async (payload: unknown) => {
            current = payload;
          },
        }),
      );
      await tick();
    },
    submit(index: number, value?: string, fields: Record<string, string> = {}) {
      const form = forms[index];
      const submission = createRouteInteraction({
        kind: "modal",
        customId: form.custom_id,
        overrides: { id: `submit-${index}`, user: command.interaction.user },
        fields,
        onEditReply: async (payload) => {
          current = payload;
        },
      });
      const components = form.components.map((field) => ({
        type: 18,
        component: field.component && {
          ...field.component,
          values: field.component.type === 3 && value ? [value] : [],
        },
      }));
      client.ws.handlePacket({
        op: 0,
        t: "INTERACTION_CREATE",
        d: { id: submission.id, type: 5, data: { custom_id: form.custom_id, components } },
      });
      pending[index].resolve(submission);
      return submission;
    },
    restore() {
      requests.mockRestore();
      if (previous === undefined) delete state.__webSocketPatched;
      else state.__webSocketPatched = previous;
    },
  };
}
