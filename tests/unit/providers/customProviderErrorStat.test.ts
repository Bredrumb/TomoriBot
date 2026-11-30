import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from "bun:test";
import { CustomStreamAdapter } from "@/providers/custom/customStreamAdapter";
import type { RawStreamChunk, StreamContext } from "@/types/stream/interfaces";
import { statRepository } from "@/utils/db/repositories/StatRepository";
import { createLlmRow, createPersona } from "../../helpers/fixtures";

type ErrorChunkFactory = { createProviderErrorChunk(error: unknown, context?: StreamContext): RawStreamChunk };

function contextFor(llmProvider: string): StreamContext {
  return {
    tomoriState: createPersona({ server_id: 7, llm: createLlmRow({ llm_provider: llmProvider }) }),
    triggererUserId: 9,
  } as unknown as StreamContext;
}

describe("custom endpoint provider_error keys", () => {
  let recordStat: Mock<typeof statRepository.recordStat>;
  beforeEach(() => {
    recordStat = spyOn(statRepository, "recordStat").mockImplementation(() => {});
  });
  afterEach(() => recordStat.mockRestore());

  it("keys failures by the endpoint connection so one endpoint's errors can be told apart", () => {
    const adapter = new CustomStreamAdapter() as unknown as ErrorChunkFactory;
    adapter.createProviderErrorChunk(new Error("upstream failed"), contextFor("custom:354"));

    expect(recordStat).toHaveBeenCalledTimes(1);
    expect(recordStat.mock.calls[0]?.[0]).toMatchObject({ metric: "provider_error" });
    expect(String(recordStat.mock.calls[0]?.[0].metricKey)).toStartWith("custom:354:");
  });

  it("falls back to the adapter name when the active model is not a custom endpoint", () => {
    const adapter = new CustomStreamAdapter() as unknown as ErrorChunkFactory;
    adapter.createProviderErrorChunk(new Error("upstream failed"), contextFor("google"));

    expect(String(recordStat.mock.calls[0]?.[0].metricKey)).toMatch(/^custom:[^:]+$/);
  });
});
