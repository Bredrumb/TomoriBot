import { z } from "zod";
import type { TomoriState } from "@/types/db/schema";
import type { SupportsStructuredOutput } from "@/types/provider/featureInterfaces";
import type { WarmedVoiceTextRoute } from "@/utils/chat/generationTurn";
import { getCachedEnabledGuildMcpConfigs } from "@/utils/cache/guildMcpConfigCache";
import { log } from "@/utils/misc/logger";
import { reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import {
  findProviderRequestDeniedError,
  createProviderUsageRecorder,
  withProviderUsageContext,
} from "@/utils/provider/providerUsage";
import { QuotaUnavailableError } from "@/utils/quota/quotaErrors";
import { releaseTextQuota, reserveTextQuota } from "@/utils/quota/textQuotaManager";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import {
  decodeAudioToVoicePcm,
  encodeVoicePcmToOpusFrames,
  voicePcmAudibleRange,
  VOICE_FRAME_BYTES,
} from "@/utils/voice/audio";
import { DISCORD_FRAME_MS } from "@/utils/voice/turnEndpointer";
import type { RecordVoiceModel } from "@/utils/voice/voiceDiagnostics";
import type { checkVoiceJoin } from "@/utils/voice/voiceJoinReadiness";

const CLIP_REQUEST_TIMEOUT_MS = 30_000;
const CONVERSATION_CLIP_OUTPUT_TOKENS = 400;
const CLIP_OUTPUT_TOKENS_PER_EXTRA_SLOT = 160;
const CLIP_PERSONA_MAX_CHARS = 2_000;

export const BACKCHANNEL_LATEST_START_MS = 1_000;
export const BACKCHANNEL_TIMING = {
  en: { delayMs: 300, speechMs: 4_000, spacingMs: 8_000 },
  ja: { delayMs: 200, speechMs: 3_000, spacingMs: 5_000 },
} as const;

const WAIT_TOOL_PROMPTS = {
  web_search: "You're about to search the web for information.",
  fetch_url: "You're opening a specific page someone asked you to read.",
  channel_read: "You're peeking at recent messages in another Discord channel. React to taking a look.",
  channel_send: "You're about to post a message in another Discord channel. Leave confirmation until it is sent.",
  manage_task: "Mention that you're setting the reminder. Leave confirmation until it is saved.",
} as const;
type WaitToolName = keyof typeof WAIT_TOOL_PROMPTS;
type WaitCue = WaitToolName | "generic_wait";

const ENGLISH_CLIP_TEXT = /^[a-z]+(?:[-'’][a-z]+)*(?: +[a-z]+(?:[-'’][a-z]+)*)*[.!?,…]?$/iu;
const JAPANESE_CLIP_TEXT = /^[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー]+[。！？、…]?$/u;

const SPOKEN_LINE_LIMITS = {
  en: { maxUnits: 8, unit: "words", plainText: ENGLISH_CLIP_TEXT },
  ja: { maxUnits: 16, unit: "characters", plainText: JAPANESE_CLIP_TEXT },
} as const;

const CLIP_KINDS = {
  backchannel: {
    maxEntries: 3,
    maxMs: 400,
    languages: {
      en: { maxUnits: 2, unit: "words", plainText: ENGLISH_CLIP_TEXT },
      ja: {
        maxUnits: 6,
        unit: "characters",
        plainText: JAPANESE_CLIP_TEXT,
      },
    },
    instruction:
      "Write very short listening sounds or words you would say while someone else is speaking. Match your persona's register in each language (for example, casual うん or へえ, polite はい or ええ). Use an empty list if you would stay silent.",
  },
  interruption: {
    maxEntries: 3,
    maxMs: 1_500,
    languages: SPOKEN_LINE_LIMITS,
    instruction:
      "Someone keeps cutting you off. From your traits and sample dialogue, write short reactions you would actually say before your answer. You might yield ('go on'), tease, object ('stop interrupting me'), or snap ('shut up'). Use your own wording and usual register in each language. Use an empty list if you would stay silent.",
  },
  farewell: {
    maxEntries: 1,
    maxMs: 1_500,
    languages: SPOKEN_LINE_LIMITS,
    instruction:
      "Write one short goodbye you would say as you leave a voice call. Use your own wording and usual register in each language.",
  },
  wait: {
    maxEntries: 2,
    maxMs: 1_500,
    languages: SPOKEN_LINE_LIMITS,
    instruction:
      "For each tool, write short lines that refer to the action while the listener waits. Match your persona's register in English and Japanese. Use an empty list if you would stay silent.",
  },
  generic_wait: {
    maxEntries: 3,
    maxMs: 1_500,
    languages: SPOKEN_LINE_LIMITS,
    instruction:
      "Ask for a moment in a few words, like 'Gimme a sec.' Use your own wording and usual register in English and Japanese. Keep the lines suitable for any action, with no mention of specific tools, tasks, or results. Use an empty list if you would stay silent.",
  },
} as const;

type ClipKind = keyof typeof CLIP_KINDS;
type ClipLanguage = keyof typeof BACKCHANNEL_TIMING;
type ClipLine = { kind: ClipKind; language: ClipLanguage; text: string; wording: string; toolName?: WaitToolName };
type PreparedClip = { frames: Buffer[]; wording: string };

export interface VoiceClipWarmup {
  persona: TomoriState;
  text: WarmedVoiceTextRoute;
  speech: NonNullable<Awaited<ReturnType<typeof checkVoiceJoin>>["ready"]>["speech"];
  userId: number | null;
  callerDiscId: string;
}

function clipList(kind: ClipKind, language: ClipLanguage, toolName?: WaitToolName) {
  const { maxEntries, languages } = CLIP_KINDS[kind];
  const { plainText, maxUnits, unit } = languages[language];
  return z.array(z.unknown()).transform((entries): ClipLine[] => {
    const accepted: ClipLine[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (typeof entry !== "string") continue;
      const text = entry.trim();
      const length = unit === "words" ? text.split(/ +/u).length : [...text].length;
      if (!plainText.test(text) || length > maxUnits) continue;
      const wording = text
        .replace(/[.!?,…。！？、]$/u, "")
        .replace(/ +/gu, " ")
        .toLowerCase();
      if (seen.has(wording)) continue;
      seen.add(wording);
      accepted.push({ kind, language, text, wording, toolName });
      if (accepted.length === maxEntries) break;
    }
    return accepted;
  });
}

export function buildVoiceClipResponseSchema(
  waitTools: readonly WaitToolName[],
  includeFarewell: boolean,
  includeGenericWait = waitTools.length > 0,
) {
  const wait = z
    .object(
      Object.fromEntries(
        waitTools.map((tool) => [
          tool,
          z.object({ en: clipList("wait", "en", tool), ja: clipList("wait", "ja", tool) }).optional(),
        ]),
      ),
    )
    .optional();
  return z
    .object({
      aliases: z
        .array(
          z
            .string()
            .trim()
            .min(2)
            .max(32)
            .regex(/^[\p{L}\p{M}\p{N} '-]+$/u),
        )
        .max(6)
        .catch([]),
      en: clipList("backchannel", "en"),
      ja: clipList("backchannel", "ja"),
      interruption: z.object({ en: clipList("interruption", "en"), ja: clipList("interruption", "ja") }).optional(),
      farewell: includeFarewell
        ? z.object({ en: clipList("farewell", "en"), ja: clipList("farewell", "ja") }).optional()
        : z.undefined().catch(undefined).optional(),
      wait,
      generic_wait: includeGenericWait
        ? z.object({ en: clipList("generic_wait", "en"), ja: clipList("generic_wait", "ja") }).optional()
        : z.undefined().catch(undefined).optional(),
    })
    .transform(({ en, ja, interruption, farewell, wait, generic_wait, aliases }) => {
      const catalogs = [
        en,
        ja,
        ...[farewell, generic_wait, interruption, ...Object.values(wait ?? {})].flatMap((lines) =>
          lines ? [lines.en, lines.ja] : [],
        ),
      ];
      const variants: ClipLine[][] = [];
      for (const lines of catalogs) {
        for (const [index, line] of lines.entries()) {
          variants[index] ??= [];
          variants[index].push(line);
        }
      }
      return { clips: variants.flat(), aliases };
    });
}

function clipJsonSchema(waitTools: readonly WaitToolName[], includeFarewell: boolean, includeGenericWait: boolean) {
  const languages = (kind: ClipKind) => {
    const list = { type: "array", items: { type: "string" }, maxItems: CLIP_KINDS[kind].maxEntries };
    return { type: "object", properties: { en: list, ja: list }, required: ["en", "ja"], additionalProperties: false };
  };
  const backchannel = languages("backchannel");
  const schema = {
    ...backchannel,
    properties: {
      ...backchannel.properties,
      aliases: { type: "array", items: { type: "string" }, maxItems: 6 },
      interruption: languages("interruption"),
      ...(includeFarewell && { farewell: languages("farewell") }),
      ...(includeGenericWait && { generic_wait: languages("generic_wait") }),
    },
    required: [
      ...backchannel.required,
      "aliases",
      "interruption",
      ...(includeFarewell ? ["farewell"] : []),
      ...(includeGenericWait ? ["generic_wait"] : []),
    ],
  };
  if (!waitTools.length) return schema;
  return {
    ...schema,
    properties: {
      ...schema.properties,
      wait: {
        type: "object",
        properties: Object.fromEntries(waitTools.map((name) => [name, languages("wait")])),
        required: waitTools,
        additionalProperties: false,
      },
    },
    required: [...schema.required, "wait"],
  };
}

export async function encodeVoiceClip(kind: ClipKind, pcm: Int16Array): Promise<Buffer[]> {
  const audible = voicePcmAudibleRange(pcm);
  if (!audible || (audible.end - audible.start) * DISCORD_FRAME_MS > CLIP_KINDS[kind].maxMs) return [];
  const samplesPerFrame = VOICE_FRAME_BYTES / Int16Array.BYTES_PER_ELEMENT;
  return encodeVoicePcmToOpusFrames(pcm.subarray(audible.start * samplesPerFrame, audible.end * samplesPerFrame));
}

export function resolveVoiceWaitCue(toolName: string, mode: unknown, mcpType?: string): WaitCue | undefined {
  if (mcpType === "web_search") return "web_search";
  if (mcpType === "url_fetcher") return "fetch_url";
  if (mcpType) return "generic_wait";
  if (toolName === "interact_with_channel") {
    if (mode === undefined || mode === "read") return "channel_read";
    if (mode === "send") return "channel_send";
  }
  if (toolName === "manage_task" || toolName === "web_search" || toolName === "fetch_url") return toolName;
}

function resolveWaitTools({ config }: TomoriState): WaitToolName[] {
  const tools: WaitToolName[] = config.cross_channel_messaging_enabled ? ["channel_read", "channel_send"] : [];
  if (config.task_management_enabled) tools.push("manage_task");
  if (config.web_search_enabled) tools.push("web_search", "fetch_url");
  return tools;
}

async function hasCallableMcp(serverId: number): Promise<boolean> {
  return (await getCachedEnabledGuildMcpConfigs(serverId)).some(({ server_type }) => server_type !== "prose_linter");
}

export class VoiceClipSet {
  private readonly controller = new AbortController();
  private readonly clips = new Map<ClipKind | WaitToolName, Map<ClipLanguage, PreparedClip[]>>();
  private readonly heardWaitLines: Record<ClipLanguage, Set<string>> = { en: new Set(), ja: new Set() };
  aliasSource?: { name: string; spellings: string[] };
  readonly preparation = { requests: 0, kept: 0 };

  private async write({ text, persona, userId, callerDiscId }: VoiceClipWarmup, minimal: boolean): Promise<ClipLine[]> {
    const { provider, usageContext, apiKey, model, source, activity, endpointUrl } = text;
    const capability = provider as Partial<SupportsStructuredOutput>;
    if (typeof capability.callStructuredJSON !== "function" || this.controller.signal.aborted) return [];
    const callStructuredJSON = (capability.callStructuredJSON<{ clips: ClipLine[]; aliases: string[] }>).bind(
      capability,
    );

    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(CLIP_REQUEST_TIMEOUT_MS)]);
    const quota = source === "server" ? await reserveTextQuota(persona.server_id, callerDiscId) : undefined;
    if (quota && !quota.allowed) return [];
    let answered = false;
    try {
      if (signal.aborted) return [];
      const canUseTools = !minimal && text.hasTools;
      const waitTools = canUseTools ? resolveWaitTools(persona) : [];
      const includeGenericWait = waitTools.length > 0 || (canUseTools && (await hasCallableMcp(persona.server_id)));
      if (signal.aborted) return [];
      const kinds: ClipKind[] = ["backchannel", "interruption"];
      if (canUseTools) kinds.push("farewell");
      if (includeGenericWait) kinds.push("generic_wait");
      if (waitTools.length) kinds.push("wait");
      const systemPrompt =
        "For aliases, list up to six likely English and Japanese transcriptions of your own name, including homophones, katakana and kanji variants. Omit titles, common words and unrelated names.\n" +
        kinds
          .map((kind) => {
            const { instruction, maxEntries, maxMs, languages } = CLIP_KINDS[kind];
            const prefix = kind === "backchannel" ? "" : kind === "wait" ? "wait.<tool>." : `${kind}.`;
            return [
              instruction,
              ...(kind === "wait" ? waitTools.map((tool) => `${tool}: ${WAIT_TOOL_PROMPTS[tool]}`) : []),
              `Each entry is plain spoken text that can be said in ${maxMs} ms.`,
              ...Object.entries(languages).map(
                ([key, { maxUnits, unit }]) =>
                  `For "${prefix}${key}", aim for ${maxEntries} distinct entries when you would speak. Use at most ${maxUnits} ${unit} per entry.`,
              ),
            ].join("\n");
          })
          .join("\n");
      const userPrompt = JSON.stringify({
        name: persona.persona_nickname,
        attributes: persona.attribute_list.join("\n").slice(0, CLIP_PERSONA_MAX_CHARS),
        speechExamples: persona.sample_dialogues_out.join("\n").slice(0, CLIP_PERSONA_MAX_CHARS),
      });
      this.preparation.requests++;
      const reportUsage = createProviderUsageRecorder(usageContext, model, "voice_call");
      const result = await withProviderUsageContext(
        usageContext,
        () =>
          callStructuredJSON(
            {
              apiKey,
              model,
              endpointUrl,
              systemPrompt,
              userPrompt,
              maxOutputTokens:
                CONVERSATION_CLIP_OUTPUT_TOKENS +
                (waitTools.length + Number(includeGenericWait) + Number(canUseTools)) *
                  CLIP_OUTPUT_TOKENS_PER_EXTRA_SLOT,
              thinkingLevel: "none",
              schemaName: "voice_clips",
              privateOutput: true,
              abortSignal: signal,
              onUsage: (usage) => {
                answered = true;
                reportUsage?.(usage);
              },
            },
            clipJsonSchema(waitTools, canUseTools, includeGenericWait),
            buildVoiceClipResponseSchema(waitTools, canUseTools, includeGenericWait),
          ),
        activity,
      );
      answered ||= result.success || result.failure === "malformed";
      if (result.success) {
        if (!signal.aborted) this.aliasSource = { name: persona.persona_nickname, spellings: result.data.aliases };
        return result.data.clips;
      }
      if (!signal.aborted) {
        await reportProviderFailure({
          summary: "Voice clip request failed",
          errorType: "VoiceClipRequestFailed",
          error: result.cause ?? result.error,
          expected:
            result.failure === "refusal" ||
            result.failure === "cancelled" ||
            result.httpStatus === 401 ||
            result.httpStatus === 403 ||
            result.httpStatus === 429 ||
            findProviderRequestDeniedError(result.cause, usageContext) !== null,
          serverId: persona.server_id,
          userId,
          dimensions: { provider: provider.getInfo().name, owner: source },
          metadata: { httpStatus: result.httpStatus, failure: result.failure },
          redactValues: [apiKey],
        });
      }
      return [];
    } finally {
      if (quota?.reservation && !answered) await releaseTextQuota(persona.server_id, callerDiscId, quota.reservation);
    }
  }

  async prepare(input: VoiceClipWarmup, minimal: boolean, recordModel?: RecordVoiceModel): Promise<void> {
    const signal = this.controller.signal;
    const { speech, persona, userId, text } = input;
    try {
      for (const line of await this.write(input, minimal)) {
        if (signal.aborted) break;
        try {
          const result = await synthesizeVoiceMessage({
            ...speech,
            endpoint: speech.target?.endpoint ?? null,
            endpointApiKey: speech.target?.apiKey ?? "",
            script: line.text,
            spokenReply: true,
            abortSignal: signal,
            onModelAttempt: recordModel && ((provider, model) => recordModel("tts", provider, model)),
          });
          if (signal.aborted) break;
          if (!result.success) {
            if (speech.target?.endpoint && !result.providerFailureReported)
              await reportProviderFailure({
                summary: "Custom voice clip synthesis failed",
                errorType: "VoiceClipSynthesisFailed",
                error: result.errorKind,
                detail: result.providerDetail ?? result.details,
                expected: result.errorKind !== "invalid_response",
                serverId: persona.server_id,
                userId,
                dimensions: { provider: result.backendKey },
                redactValues: [speech.target.apiKey],
              });
            continue;
          }
          if (!result.audioBuffer) continue;
          const frames = await encodeVoiceClip(line.kind, await decodeAudioToVoicePcm(result.audioBuffer, signal));
          if (!frames.length || signal.aborted) continue;
          const slot = line.toolName ?? line.kind;
          const languages = this.clips.get(slot) ?? new Map<ClipLanguage, PreparedClip[]>();
          const clips = languages.get(line.language) ?? [];
          clips.push({ frames, wording: line.wording });
          languages.set(line.language, clips);
          this.clips.set(slot, languages);
          this.preparation.kept++;
        } catch (error) {
          if (!signal.aborted)
            log.warn(
              "Voice clip audio failed",
              error,
              { serverId: persona.server_id, userId: userId ?? undefined },
              {
                redactValues: [speech.target?.apiKey ?? ""],
              },
            );
        }
      }
    } catch (error) {
      if (!signal.aborted)
        await reportProviderFailure({
          summary: "Voice clip preparation failed",
          errorType: "VoiceClipPreparationFailed",
          error,
          expected:
            error instanceof QuotaUnavailableError || findProviderRequestDeniedError(error, text.usageContext) !== null,
          serverId: persona.server_id,
          userId,
          dimensions: { provider: text.provider.getInfo().name, owner: text.source },
          redactValues: [text.apiKey],
        });
    }
  }

  next(kind: "backchannel" | "interruption" | "farewell", language: ClipLanguage): Buffer[] | undefined {
    const clips = this.clips.get(kind)?.get(language);
    const clip = clips?.shift();
    if (clip) clips?.push(clip);
    return clip?.frames;
  }

  nextWait(cue: WaitCue, language: ClipLanguage) {
    const clips = [
      ...(this.clips.get(cue)?.get(language) ?? []),
      ...(this.clips.get("generic_wait")?.get(language) ?? []),
    ];
    const heard = this.heardWaitLines[language];
    const history = [...heard];
    const eligible = clips.filter(({ wording }) => wording !== history.at(-1));
    if (!eligible.length) return;
    const oldest = Math.min(...eligible.map(({ wording }) => history.indexOf(wording)));
    const choices = eligible.filter(({ wording }) => history.indexOf(wording) === oldest);
    const selected = choices[Math.floor(Math.random() * choices.length)];
    return {
      frames: selected.frames,
      onStart: () => {
        heard.delete(selected.wording);
        heard.add(selected.wording);
      },
    };
  }

  clear(): void {
    this.controller.abort();
    this.aliasSource = undefined;
    this.clips.clear();
    for (const heard of Object.values(this.heardWaitLines)) heard.clear();
  }
}
