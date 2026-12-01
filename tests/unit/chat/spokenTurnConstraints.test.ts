import { describe, expect, it } from "bun:test";
import { applyTurnConstraints } from "@/utils/chat/generationTurn";
import { createLlmRow, createPersona } from "../../helpers/fixtures";

const SPOKEN = { disableAllTools: false, replyWillBeSpoken: true };
const UNSPOKEN = { disableAllTools: false, replyWillBeSpoken: false };

function makeVisionTurn(maxOutputTokens: number | null) {
  return createPersona({
    llm: createLlmRow({ has_tools: true, sees_images: true, sees_videos: true }),
    config: { llm_max_output_tokens: maxOutputTokens },
  });
}

describe("applyTurnConstraints", () => {
  it("drops media capability and caps output for a spoken reply", () => {
    const state = makeVisionTurn(null);

    const constrained = applyTurnConstraints(state, SPOKEN);

    expect(constrained.llm.sees_images).toBeFalse();
    expect(constrained.llm.sees_videos).toBeFalse();
    expect(constrained.config.llm_max_output_tokens).toBe(400);
    expect(constrained.llm.has_tools).toBeTrue();
  });

  it("keeps a configured output cap tighter than the spoken ceiling", () => {
    const constrained = applyTurnConstraints(makeVisionTurn(128), SPOKEN);

    expect(constrained.config.llm_max_output_tokens).toBe(128);
  });

  it("leaves the state of an unspoken turn untouched", () => {
    const state = makeVisionTurn(null);

    expect(applyTurnConstraints(state, UNSPOKEN)).toBe(state);
  });

  it("still clears tools when only the tool constraint applies", () => {
    const constrained = applyTurnConstraints(makeVisionTurn(null), {
      disableAllTools: true,
      replyWillBeSpoken: false,
    });

    expect(constrained.llm.has_tools).toBeFalse();
    expect(constrained.llm.sees_images).toBeTrue();
    expect(constrained.config.llm_max_output_tokens).toBeNull();
  });

  it("does not mutate the state shared with the other attempts", () => {
    const state = makeVisionTurn(null);

    applyTurnConstraints(state, SPOKEN);

    expect(state.llm.sees_images).toBeTrue();
    expect(state.config.llm_max_output_tokens).toBeNull();
  });
});
