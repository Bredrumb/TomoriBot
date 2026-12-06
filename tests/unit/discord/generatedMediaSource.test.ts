import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Collection, type Message } from "discord.js";
import { processEmbedsFromMessage } from "@/utils/chat/contextEmbeds";
import { appendDirectMediaFromMessage, formatVoiceMessageTranscript } from "@/utils/chat/contextMedia";
import type { ResolvedMinimalNoticeRefRow } from "@/types/db/schema";
import { clearVoiceTranscriptCache, setCachedVoiceTranscript } from "@/utils/audio/voiceTranscriptCache";
import { minimalNoticeRefRepository } from "@/utils/db/repositories/MinimalNoticeRefRepository";
import { buildGeneratedImageComponentsV2Payload } from "@/utils/discord/generatedImageMessage";
import { buildGeneratedVideoComponentsV2Payload } from "@/utils/discord/generatedVideoMessage";
import { resolveMinimalNoticeBodies } from "@/utils/discord/minimalNoticeBodies";
import { hasLocaleKey, initializeLocalizer } from "@/utils/text/localizer";
import { expectForEveryLocale, localizedCopy } from "../../helpers/localeCases";

beforeAll(initializeLocalizer);
afterEach(() => mock.restore());

describe("generated media source captions", () => {
  test("keeps detailed captions localized and readable in later model and completion history", () => {
    expectForEveryLocale((locale) => {
      const source = { provider: "openrouter", model: "fixture/model" };
      const payloads = [
        buildGeneratedImageComponentsV2Payload("image.png", 1000, locale, ["Mirri", "Juno"], true, false, source),
        buildGeneratedVideoComponentsV2Payload("video.mp4", 1000, locale, false, source),
      ];
      for (const payload of payloads) {
        const components = payload.components.map((component) => ({ toJSON: () => component }));
        const result = processEmbedsFromMessage({
          embeds: [],
          components,
          content: "",
          imageAttachments: [],
          isTomoriAuthoredMessage: true,
          selfDebugEnabled: false,
          tomoriNickname: "Mirri",
        });
        const sourceLocale = hasLocaleKey(locale, "tools.media.generation_source_line") ? locale : "en-US";
        const sourceLine = localizedCopy(sourceLocale, "tools.media.generation_source_line", {
          provider: "OpenRouter",
          model: "`fixture/model`",
        });
        expect(result.content).toContain(sourceLine);
        expect(result.completionContent).toContain(sourceLine);
        expect(result.processedSystemEmbed).toBe(false);
        const restored = processEmbedsFromMessage({
          embeds: [],
          components,
          minimalNoticeBody: localizedCopy("en-US", "tools.media.generation_source_line", {
            provider: "OpenRouter",
            model: "`fixture/model`",
          }),
          content: "",
          imageAttachments: [],
          isTomoriAuthoredMessage: true,
          selfDebugEnabled: false,
          tomoriNickname: "Mirri",
        });
        expect(restored.content.match(/fixture\/model/g)).toHaveLength(1);
        expect(restored.completionContent.match(/fixture\/model/g)).toHaveLength(1);
        expect(restored.content).toBe(result.content);
        expect(restored.completionContent).toBe(result.completionContent);
        const footerLines = [
          localizedCopy(locale, "tools.image.generated_after_seconds_line", { seconds: "1.0" }),
          localizedCopy(locale, "commands.generate.image.prompt_attached_footer"),
          localizedCopy(locale, "tools.image.referenced_identities_line", { names: "Mirri, Juno" }),
        ];
        if (payload === payloads[0]) {
          for (const line of footerLines) {
            expect(restored.content).toContain(line);
            expect(restored.completionContent).toContain(line);
          }
        } else {
          const timingLine = localizedCopy(locale, "tools.video.generated_after_seconds_line", { seconds: "1.0" });
          expect(restored.content).toContain(timingLine);
          expect(restored.completionContent).toContain(timingLine);
        }
      }
    });
  });

  test("does not duplicate localized source content on detailed attachment-only fallback", () => {
    expectForEveryLocale((locale) => {
      const sourceLine = localizedCopy(locale, "tools.media.generation_source_line", {
        provider: "OpenRouter",
        model: "`fixture/model`",
      });
      const result = processEmbedsFromMessage({
        embeds: [],
        components: [],
        minimalNoticeBody: localizedCopy("en-US", "tools.media.generation_source_line", {
          provider: "OpenRouter",
          model: "`fixture/model`",
        }),
        content: sourceLine,
        completionContent: sourceLine,
        imageAttachments: [],
        isTomoriAuthoredMessage: true,
        selfDebugEnabled: false,
        tomoriNickname: "Mirri",
      });
      expect(result.content).toBe(sourceLine);
      expect(result.completionContent).toBe(sourceLine);
      expect(result.processedSystemEmbed).toBe(false);
    });
  });

  test("restores hidden source details for minimal media and attachment-only delivery", async () => {
    const source = { provider: "openrouter", model: "fixture/model" };
    const sourceLine = localizedCopy("en-US", "tools.media.generation_source_line", {
      provider: "OpenRouter",
      model: "`fixture/model`",
    });
    const payloads = [
      buildGeneratedImageComponentsV2Payload("image.png", 1000, "en-US"),
      buildGeneratedVideoComponentsV2Payload("video.mp4", 1000, "en-US"),
      { components: [] },
    ];
    spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockResolvedValue(
      new Map([
        [
          "generated",
          {
            message_disc_id: "generated",
            ref_kind: "generation",
            ref_id: null,
            generation_source: source,
            generation_prompt: null,
            memory_content: null,
            memory_tags: null,
            reminder_purpose: null,
          },
        ],
      ]),
    );
    for (const payload of payloads) {
      expect(JSON.stringify(payload)).not.toContain(source.model);
      const bodies = await resolveMinimalNoticeBodies([
        { id: "generated", components: payload.components, attachments: { size: 1 } },
      ]);
      const result = processEmbedsFromMessage({
        embeds: [],
        components: payload.components,
        minimalNoticeBody: bodies.get("generated")?.text,
        content: "",
        imageAttachments: [],
        isTomoriAuthoredMessage: true,
        selfDebugEnabled: false,
        tomoriNickname: "Mirri",
      });
      expect(result.content).toContain(sourceLine);
      expect(result.completionContent).toContain(sourceLine);
      expect(result.processedSystemEmbed).toBe(false);
    }
  });

  test("does not admit unrelated notice footers or another author's media footer", () => {
    const payload = buildGeneratedImageComponentsV2Payload("image.png", 1000, "en-US", [], false, false, {
      provider: "openrouter",
      model: "fixture/model",
    });
    for (const [components, isTomoriAuthoredMessage] of [
      [payload.components, false],
      [payload.components.slice(1), true],
    ] as const) {
      const result = processEmbedsFromMessage({
        embeds: [],
        components,
        content: "",
        imageAttachments: [],
        isTomoriAuthoredMessage,
        selfDebugEnabled: true,
        tomoriNickname: "Mirri",
      });
      expect(result.content).toBe("");
      expect(result.completionContent).toBe("");
    }
  });
});

describe("generated media prompts", () => {
  const source = { provider: "openrouter", model: "fixture/model" };
  const unusedColumns = { ref_id: null, memory_content: null, memory_tags: null, reminder_purpose: null } as const;

  function stubStoredRow(row: ResolvedMinimalNoticeRefRow): void {
    spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockResolvedValue(new Map([[row.message_disc_id, row]]));
  }

  test("restores the full prompt whether or not the source line is visible, outside completion text", async () => {
    const prompt = `1girl, lighthouse, dusk, ${"detailed background, ".repeat(60)}`;
    stubStoredRow({
      ...unusedColumns,
      message_disc_id: "generated",
      ref_kind: "generation",
      generation_source: source,
      generation_prompt: prompt,
    });
    for (const payload of [
      buildGeneratedImageComponentsV2Payload("image.png", 1000, "en-US"),
      buildGeneratedImageComponentsV2Payload("image.png", 1000, "en-US", [], false, false, source),
    ]) {
      const bodies = await resolveMinimalNoticeBodies([
        { id: "generated", components: payload.components, attachments: { size: 1 } },
      ]);
      const body = bodies.get("generated");
      const result = processEmbedsFromMessage({
        embeds: [],
        components: payload.components,
        minimalNoticeBody: body?.text,
        generationPrompt: body?.generationPrompt,
        content: "",
        imageAttachments: [],
        isTomoriAuthoredMessage: true,
        selfDebugEnabled: false,
        tomoriNickname: "Mirri",
      });

      expect(result.content).toContain(prompt);
      expect(result.completionContent).not.toContain("lighthouse");
    }
  });

  describe("persona voice messages", () => {
    const spokenText = "See you at the lighthouse tonight.";
    const message = {
      id: "voice",
      content: "",
      components: [],
      attachments: new Collection([["audio", { contentType: "audio/ogg", name: "voice-message.ogg" }]]),
    };

    function readVoiceMessage(voiceTranscriptChatMode: boolean, storedSpokenText?: string) {
      const hints: string[] = [];
      const completions: string[] = [];
      appendDirectMediaFromMessage({
        message: message as unknown as Message,
        imageAttachments: [],
        videoAttachments: [],
        documentAttachments: [],
        voiceTranscriptChatMode,
        spokenText: storedSpokenText,
        appendTextHint: (hint) => hints.push(hint),
        appendCompletionText: (text) => completions.push(text),
      });
      return { hints, completions };
    }

    afterEach(clearVoiceTranscriptCache);

    test("reads stored speech once in either chat mode, with no source line", async () => {
      stubStoredRow({
        ...unusedColumns,
        message_disc_id: "voice",
        ref_kind: "voice",
        generation_source: null,
        generation_prompt: spokenText,
      });
      const body = (await resolveMinimalNoticeBodies([message])).get("voice");
      const embedResult = processEmbedsFromMessage({
        embeds: [],
        components: [],
        minimalNoticeBody: body?.text,
        generationPrompt: body?.generationPrompt,
        content: "",
        imageAttachments: [],
        isTomoriAuthoredMessage: true,
        selfDebugEnabled: false,
        tomoriNickname: "Mirri",
      });

      expect(embedResult.content).toBe("");
      expect(embedResult.completionContent).toBe("");
      for (const chatMode of [false, true]) {
        const { hints, completions } = readVoiceMessage(chatMode, body?.spokenText);
        expect(hints).toHaveLength(1);
        expect(hints[0]).toContain(spokenText);
        expect(completions).toEqual([spokenText]);
      }
    });

    test("ignores the in-memory TTS transcript, which cannot tell whether a caption was posted", () => {
      setCachedVoiceTranscript("voice", spokenText, "tts");

      const { hints, completions } = readVoiceMessage(false);

      expect(hints).toHaveLength(1);
      expect(hints[0]).not.toContain(spokenText);
      expect(completions).toEqual([]);
    });
  });

  describe("user voice messages", () => {
    const transcript = "Meet me by the pier.";

    afterEach(clearVoiceTranscriptCache);

    test("adds a cached transcript once, even when admission already wrote it into a reused message", () => {
      setCachedVoiceTranscript("user-voice", transcript, "user_stt");
      for (const content of ["", formatVoiceMessageTranscript(transcript)]) {
        const hints: string[] = [];
        const completions: string[] = [];
        appendDirectMediaFromMessage({
          message: {
            id: "user-voice",
            content,
            components: [],
            attachments: new Collection([["audio", { contentType: "audio/ogg", name: "voice-message.ogg" }]]),
          } as unknown as Message,
          imageAttachments: [],
          videoAttachments: [],
          documentAttachments: [],
          voiceTranscriptChatMode: false,
          appendTextHint: (hint) => hints.push(hint),
          appendCompletionText: (text) => completions.push(text),
        });

        const occurrences = (parts: string[]) => parts.join("\n").split(transcript).length - 1;
        expect(occurrences([content, ...hints])).toBe(1);
        expect(occurrences([content, ...completions])).toBe(1);
      }
    });
  });
});
