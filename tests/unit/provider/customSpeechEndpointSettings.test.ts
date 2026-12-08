import { describe, expect, it } from "bun:test";
import {
  getDefaultSpeechEndpointSettings,
  readSpeechEndpointSettings,
  speechEndpointSettingsFromSubmittedValues,
} from "@/utils/provider/customSpeechEndpointSettings";

describe("custom speech endpoint settings", () => {
  it("reads stored values and falls back to the plain clone defaults when a key is absent or invalid", () => {
    expect(readSpeechEndpointSettings({ extra_config: { voice_mode: "auto", script_markup: "emoji" } })).toEqual({
      voiceMode: "auto",
      scriptMarkup: "emoji",
      supportsInstruct: true,
    });

    for (const extra_config of [{}, { voice_mode: "nonsense", script_markup: 7 }]) {
      expect(readSpeechEndpointSettings({ extra_config })).toEqual(getDefaultSpeechEndpointSettings());
    }
  });

  it("implies instruct support from VoiceDesign and Auto without the explicit tick", () => {
    expect(speechEndpointSettingsFromSubmittedValues("voice-design", "plain", undefined).supportsInstruct).toBe(true);
    expect(speechEndpointSettingsFromSubmittedValues("auto", "plain", []).supportsInstruct).toBe(true);
    expect(speechEndpointSettingsFromSubmittedValues("clone", "plain", []).supportsInstruct).toBe(false);
    expect(speechEndpointSettingsFromSubmittedValues("clone", "plain", ["supports-instruct"]).supportsInstruct).toBe(
      true,
    );
  });
});
