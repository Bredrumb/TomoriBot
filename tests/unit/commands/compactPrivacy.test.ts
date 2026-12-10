import { expect, it, spyOn } from "bun:test";
import { generateCompactSummary } from "@/utils/compaction/compact/summaryGeneration";
import { log } from "@/utils/misc/logger";
import { STUB_PUBLIC_HOST, stubGlobalFetch } from "../../helpers/fetchStub";

it("sends compact context to the selected provider without copying it into info logs", async () => {
  const conversationText = "private-conversation-marker";
  const supplementaryContext = "private-memory-marker";
  const systemPrompt = "private-instruction-marker";
  using fetch = stubGlobalFetch(() => Response.json({ choices: [{ message: { content: "ok" } }] }));
  using info = spyOn(log, "info").mockImplementation(() => {});

  for (const summaryType of ["conversation", "roleplay"] as const) {
    const result = await generateCompactSummary({
      summaryType,
      providerName: "custom",
      apiKey: "test-key",
      model: "test-model",
      endpointUrl: `https://${STUB_PUBLIC_HOST}/v1`,
      context: { conversationText, imageReferences: [], userIds: [] },
      supplementaryContext,
      systemPrompt,
      analyzeImages: false,
    });
    expect(result.summary).toBe("ok");
    const body = fetch.mock.lastCall?.[1]?.body;
    for (const value of [conversationText, supplementaryContext, systemPrompt]) expect(body).toContain(value);
  }
  const logged = JSON.stringify(info.mock.calls);
  for (const value of [conversationText, supplementaryContext, systemPrompt]) expect(logged).not.toContain(value);
});
