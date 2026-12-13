const PRESET_GEMINI_LIVE_VOICE_DEFAULTS: Partial<Record<number, Record<string, string>>> = {
  4: {
    "en-US": "zephyr",
    ja: "ja-jp-assistant-7",
    "pt-BR": "pt-br-concierge-4",
    "es-419": "es-419-csagent-7",
    "zh-TW": "zephyr",
    "zh-CN": "zh-cn-techagent-1",
    vi: "vi-vn-assistant-8",
  },
  716: {
    "en-US": "leda",
    ja: "ja-jp-assistant-4",
    "pt-BR": "pt-br-training-7",
    "es-419": "es-419-commercial-8",
    "zh-TW": "leda",
    "zh-CN": "leda",
    vi: "vi-vn-tutor-1",
  },
  1770: {
    "en-US": "aoede",
    ja: "ja-jp-assistant-8",
    "pt-BR": "pt-br-commercial-7",
    "es-419": "es-419-podcaster-13",
    "zh-TW": "aoede",
    "zh-CN": "aoede",
    vi: "vi-vn-assistant-2",
  },
  3585: {
    "en-US": "achernar",
    ja: "ja-jp-commercial-3",
    "pt-BR": "pt-br-techagent-3",
    "es-419": "es-419-commercial-2",
    "zh-TW": "achernar",
    "zh-CN": "achernar",
    vi: "vi-vn-csagent-4",
  },
  50: {
    "en-US": "sulafat",
    ja: "ja-jp-storyteller-7",
    "pt-BR": "pt-br-tutor-4",
    "es-419": "es-419-assistant-13",
    "zh-TW": "sulafat",
    "zh-CN": "sulafat",
    vi: "vi-vn-csagent-3",
  },
  666: {
    "en-US": "fr-fr-assistant-12",
    ja: "ja-jp-advisor-2",
    "pt-BR": "pt-br-advisor-3",
    "es-419": "es-419-advisor-12",
    "zh-TW": "kore",
    "zh-CN": "kore",
    vi: "vi-vn-advisor-1",
  },
};

export function presetLiveVoiceName(lineageId: number, language: string): string | null {
  return PRESET_GEMINI_LIVE_VOICE_DEFAULTS[lineageId]?.[language] ?? null;
}
