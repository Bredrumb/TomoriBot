import { describe, expect, test } from "bun:test";
import type { StructuredContextItem } from "@/types/misc/context";
import { buildJsonSnapshot, buildRequestConfig, buildTextSnapshot } from "@/utils/text/promptInspection/serialize";
import { createLlmRow, createPersona } from "../../helpers/fixtures";

const items: StructuredContextItem[] = [
  { role: "system", parts: [{ type: "text", text: "You are Mirri." }] },
  { role: "user", parts: [{ type: "text", text: "hello" }] },
];

describe("prompt snapshot request config placement", () => {
  test("NVIDIA snapshots include both thinking switches and reasoning effort only for explicit levels", () => {
    const llm = createLlmRow({ llm_provider: "nvidia", llm_codename: "moonshotai/kimi-k2-thinking" });
    for (const level of ["auto", "none", "high"] as const) {
      const persona = createPersona({ llm, config: { thinking_level: level } });
      const config = buildRequestConfig(persona, llm.llm_provider, llm.llm_codename, 1024);
      if (level === "auto") {
        expect(config).not.toHaveProperty("chat_template_kwargs");
        expect(config).not.toHaveProperty("reasoning_effort");
      } else {
        const enabled = level === "high";
        expect(config.chat_template_kwargs).toEqual({ enable_thinking: enabled, thinking: enabled });
        expect(config.reasoning_effort).toBe(enabled ? "high" : "low");
      }
    }
  });

  test("text snapshot opens with the info and config annotations before any prompt text", () => {
    const text = buildTextSnapshot(items, { temperature: 0.5 }, ["persona: Mirri"]);
    const infoAt = text.indexOf("persona: Mirri");
    const configAt = text.indexOf('"temperature": 0.5');
    const promptAt = text.indexOf("You are Mirri.");
    expect(infoAt).toBeGreaterThan(-1);
    expect(infoAt).toBeLessThan(configAt);
    expect(configAt).toBeLessThan(promptAt);
  });

  test("json snapshot lists model and config keys before the message list, with tools last", async () => {
    const persona = createPersona({ llm: createLlmRow({ llm_provider: "openrouter" }) });
    const config = buildRequestConfig(persona, "openrouter", "some/model", 1024);
    const snapshot = await buildJsonSnapshot(items, persona, "openrouter", "some/model", [{ name: "tool" }], config);

    const keys = Object.keys(snapshot);
    expect(keys[0]).toBe("model");
    expect(keys.indexOf("max_tokens")).toBeLessThan(keys.indexOf("messages"));
    expect(keys.at(-1)).toBe("tools");
  });
});
