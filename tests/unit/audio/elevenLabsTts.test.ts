import { afterEach, describe, expect, it } from "bun:test";
import { synthesizeSpeechWithElevenLabs } from "@/utils/audio/elevenLabsTts";
import { stubGlobalFetch } from "../../helpers/fetchStub";

describe("ElevenLabs speech markup", () => {
  let fetchSpy: ReturnType<typeof stubGlobalFetch> | undefined;

  afterEach(() => fetchSpy?.mockRestore());

  it("keeps bracket cues for expressive models and strips them for Multilingual v2", async () => {
    const sent: Array<{ text: string; model_id: string }> = [];
    fetchSpy = stubGlobalFetch((_input, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
    });

    for (const modelId of ["eleven_v4", "eleven_multilingual_v2"]) {
      const result = await synthesizeSpeechWithElevenLabs({
        apiKey: "synthetic-elevenlabs-key",
        voiceId: "voice-abc",
        script: "[whispers] Good morning",
        modelId,
      });
      expect(result.success).toBe(true);
      expect(result.cleanedCaptionText).toBe("Good morning");
    }

    expect(sent).toEqual([
      { text: "[whispers] Good morning", model_id: "eleven_v4" },
      { text: "Good morning", model_id: "eleven_multilingual_v2" },
    ]);
  });
});
