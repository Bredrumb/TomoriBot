import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { synthesizeSpeechWithElevenLabs } from "@/utils/audio/elevenLabsTts";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { initializeLocalizer } from "@/utils/text/localizer";
import { stubGlobalFetch } from "../../helpers/fetchStub";
import { localizedCopy } from "../../helpers/localeCases";

describe("ElevenLabs speech markup", () => {
  let fetchSpy: ReturnType<typeof stubGlobalFetch> | undefined;

  beforeAll(async () => {
    await initializeLocalizer();
  });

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

  it("tells the model a free plan cannot use the voice instead of reporting a quota limit", async () => {
    fetchSpy = stubGlobalFetch(() =>
      Response.json(
        {
          detail: {
            type: "payment_required",
            code: "paid_plan_required",
            message: "Free users cannot use library voices via the API.",
            status: "payment_required",
          },
        },
        { status: 402 },
      ),
    );

    const result = await synthesizeSpeechWithElevenLabs({
      apiKey: "synthetic-elevenlabs-key",
      voiceId: "library-voice",
      script: "Hello",
      modelId: "eleven_v4",
    });
    const failure = createProviderToolFailure(
      { message: result.details },
      { locale: "en-US", provider: "elevenlabs", kind: result.errorKind },
    );

    expect(result.errorKind).toBe("elevenlabs_voice_plan_required");
    expect(failure.error).toBe(
      localizedCopy("en-US", "commands.generate.voice-message.elevenlabs_voice_plan_required"),
    );
  });
});
