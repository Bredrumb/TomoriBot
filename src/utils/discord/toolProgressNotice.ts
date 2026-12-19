import { escapeMarkdown, type BaseGuildTextChannel, type Channel } from "discord.js";
import type { StandardEmbedOptions } from "@/types/discord/embed";
import type { ToolContext } from "@/types/tool/interfaces";
import type { AssembledServerConfig } from "@/types/db/schema";
import type { NaiImageReference } from "@/utils/image/naiImageGeneration";
import { type ToolNoticeKey, TOOL_NOTICE_DEFINITIONS, VERBOSITY_EXEMPT_NOTICE_KEYS } from "@/constants/toolNotices";
import { sendStandardEmbed, type WebhookEmbedContext } from "@/utils/discord/embedHelper";
import { buildToolPersonaPostContext } from "@/utils/discord/webhook/toolPersonaDelivery";
import { canMirrorToThoughtLog } from "@/utils/discord/thoughtLogAudience";
import { truncateDiscordText } from "@/utils/text/discordTextLimits";
import { localizer } from "@/utils/text/localizer";
import { ColorCode, log, redactCredentialString } from "@/utils/misc/logger";

// Keyed on text instead of locale in case copy fell back to English, excluding Hangul because Korean ends
// sentences with ASCII periods.
const FULL_WIDTH_SENTENCE_SCRIPT_END = /[぀-ヿ㐀-鿿豈-﫿＀-￯]$/;

const KILL_HINT_FOOTER_KEY = "tools.tool_notice.kill_hint";
const IMAGE_NOTICE_PROMPT_PREVIEW_LENGTH = 700;
const TOOL_TITLE_PARAMETER_LIMIT = 160;

export function toolNoticeParameter(value: string): string {
  const preview = redactCredentialString(value).replaceAll("`", "ˋ").replace(/\s+/g, " ").trim();
  const bounded = truncateDiscordText(preview, TOOL_TITLE_PARAMETER_LIMIT, "…", (text) => text.length);
  return bounded.replaceAll("$", () => "$$");
}

function resolveDescription(locale: string, options: StandardEmbedOptions): string {
  const baseDescription = options.description
    ? options.description
    : options.descriptionKey
      ? localizer(locale, options.descriptionKey, options.descriptionVars)
      : "";
  const existingFooter = options.footerKey ? localizer(locale, options.footerKey, options.footerVars) : "";

  return [baseDescription.trim(), existingFooter.trim()].filter((part) => part.length > 0).join(" ");
}

function buildToolNoticeOptions(
  locale: string,
  options: StandardEmbedOptions,
  sourceLine?: string,
  showKillHint?: boolean,
): StandardEmbedOptions {
  const description = resolveDescription(locale, options);
  const sourceDescription = sourceLine
    ? localizer(locale, "genai.thought_log.description", {
        source_line: sourceLine,
      })
    : "";

  return {
    ...options,
    minimal: undefined,
    description: [sourceDescription, description].filter((part) => part.length > 0).join("\n\n"),
    footerKey: showKillHint ? KILL_HINT_FOOTER_KEY : undefined,
    footerVars: undefined,
    configHint: options.configHint ?? true,
  };
}

export function withThoughtLogSource(context: ToolContext, options: StandardEmbedOptions): StandardEmbedOptions {
  const sourceDescription = localizer(context.locale, "genai.thought_log.description", {
    source_line: getSourceLine(context),
  });
  const body = options.description
    ? options.description
    : options.descriptionKey
      ? localizer(context.locale, options.descriptionKey, options.descriptionVars)
      : "";

  return {
    ...options,
    description: [sourceDescription, body.trim()].filter((part) => part.length > 0).join("\n\n"),
  };
}

function getWebhookContext(context: ToolContext): WebhookEmbedContext {
  return buildToolPersonaPostContext(context, context.tomoriState);
}

function getSourceLine(context: ToolContext): string {
  return context.message?.url ?? context.channel.toString();
}

function truncateNoticeText(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function joinNoticeLines(lines: string[]): string {
  const paragraphs: string[] = [];
  let currentParagraph: string[] = [];

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0) {
      if (currentParagraph.length > 0) {
        paragraphs.push(currentParagraph.join("\n"));
        currentParagraph = [];
      }
      continue;
    }
    currentParagraph.push(trimmedLine);
  }

  if (currentParagraph.length > 0) {
    paragraphs.push(currentParagraph.join("\n"));
  }

  return paragraphs.join("\n\n");
}

function buildLabeledGenerationNoticeDescription(
  locale: string,
  baseDescription: string,
  modelLineKey: string,
  promptLineKey: string,
  model: string,
  prompt: string,
  timingLine: string,
  extraLines: string[] = [],
  metadataExtraLines: string[] = [],
): string {
  const safeModel = `\`${escapeMarkdown(model.trim())}\``;
  const safePrompt = `\`${escapeMarkdown(truncateNoticeText(prompt, IMAGE_NOTICE_PROMPT_PREVIEW_LENGTH))}\``;
  const trimmedBaseDescription = baseDescription.trim();
  const trimmedTimingLine = timingLine.trim();
  const baseWithTiming =
    trimmedTimingLine.length === 0
      ? trimmedBaseDescription
      : /[.!?。！？…]$/.test(trimmedBaseDescription)
        ? `${trimmedBaseDescription} ${trimmedTimingLine}`
        : FULL_WIDTH_SENTENCE_SCRIPT_END.test(trimmedBaseDescription)
          ? `${trimmedBaseDescription}。${trimmedTimingLine}`
          : `${trimmedBaseDescription}. ${trimmedTimingLine}`;
  const metadataLines = [
    localizer(locale, modelLineKey, { model: safeModel }),
    localizer(locale, promptLineKey, { prompt: safePrompt }),
    ...metadataExtraLines.map((line) => line.trim()).filter((line) => line.length > 0),
  ].filter((line) => line.length > 0);
  const trailingLines = joinNoticeLines(extraLines);

  return [baseWithTiming, metadataLines.join("\n"), trailingLines].filter((part) => part.length > 0).join("\n\n");
}

export function buildImageToolNoticeDescription(
  locale: string,
  baseDescription: string,
  model: string,
  prompt: string,
  timingLine: string,
  extraLines: string[] = [],
  metadataExtraLines: string[] = [],
): string {
  return buildLabeledGenerationNoticeDescription(
    locale,
    baseDescription,
    "tools.image.notice_model_line",
    "tools.image.notice_prompt_line",
    model,
    prompt,
    timingLine,
    extraLines,
    metadataExtraLines,
  );
}

export interface ImageReferenceNoticeEntry {
  role?: NaiImageReference["role"] | "edit_source";
  identityName?: string;
  usedCharacterReference?: boolean;
  messageId?: string;
  imageIndex?: number;
}

const IMAGE_REFERENCE_ROLE_KEYS = {
  character: "tools.image.reference_role_character",
  style: "tools.image.reference_role_style",
  character_style: "tools.image.reference_role_character_style",
  outfit: "tools.image.reference_role_outfit",
  edit_source: "tools.image.reference_role_edit_source",
} as const satisfies Record<NonNullable<ImageReferenceNoticeEntry["role"]>, string>;

function describeImageReferenceSource(
  context: Pick<ToolContext, "locale" | "channel">,
  { identityName, usedCharacterReference, messageId, imageIndex = 1 }: ImageReferenceNoticeEntry,
): string {
  if (identityName) {
    return localizer(
      context.locale,
      usedCharacterReference ? "tools.image.reference_source_sheet" : "tools.image.reference_source_avatar",
      { name: escapeMarkdown(identityName) },
    );
  }
  const messageUrl = messageId ? buildReferencedMessageUrl(context, messageId) : null;
  return messageUrl
    ? localizer(context.locale, "tools.image.reference_source_message", {
        index: String(imageIndex),
        message_url: messageUrl,
      })
    : localizer(context.locale, "tools.image.reference_source_message_unlinked", { index: String(imageIndex) });
}

export function buildImageReferenceNoticeLines(
  context: Pick<ToolContext, "locale" | "channel">,
  references: readonly ImageReferenceNoticeEntry[],
): string[] {
  if (!references.length) return [];
  return [
    localizer(context.locale, "tools.image.notice_references_heading"),
    ...references.map((reference) =>
      localizer(context.locale, "tools.image.notice_reference_item_line", {
        role: localizer(
          context.locale,
          reference.role ? IMAGE_REFERENCE_ROLE_KEYS[reference.role] : "tools.image.reference_role_unspecified",
        ),
        source: describeImageReferenceSource(context, reference),
      }),
    ),
  ];
}

export function buildReferencedMessageUrl(context: Pick<ToolContext, "channel">, messageId: string): string | null {
  const trimmedMessageId = messageId.trim();
  if (!trimmedMessageId) {
    return null;
  }

  if (
    "guildId" in context.channel &&
    typeof context.channel.guildId === "string" &&
    context.channel.guildId.length > 0
  ) {
    return `https://discord.com/channels/${context.channel.guildId}/${context.channel.id}/${trimmedMessageId}`;
  }

  if (
    "isDMBased" in context.channel &&
    typeof context.channel.isDMBased === "function" &&
    context.channel.isDMBased()
  ) {
    return `https://discord.com/channels/@me/${context.channel.id}/${trimmedMessageId}`;
  }

  return null;
}

export function buildVideoToolNoticeDescription(
  locale: string,
  baseDescription: string,
  model: string,
  prompt: string,
  timingLine: string,
  extraLines: string[] = [],
): string {
  return buildLabeledGenerationNoticeDescription(
    locale,
    baseDescription,
    "tools.video.notice_model_line",
    "tools.video.notice_prompt_line",
    model,
    prompt,
    timingLine,
    extraLines,
  );
}

export function isNoticeEmbedVisible(config: AssembledServerConfig, key: ToolNoticeKey): boolean {
  return !(config.tool_notice_hidden_keys ?? []).includes(key);
}

export function isToolNoticeVisible(config: AssembledServerConfig, key: ToolNoticeKey): boolean {
  return isNoticeEmbedVisible(config, key);
}

export function isMinimalNotice(config: AssembledServerConfig, key: ToolNoticeKey): boolean {
  return !VERBOSITY_EXEMPT_NOTICE_KEYS.has(key) && config.tool_notice_verbosity !== "verbose";
}

export interface ThoughtLogTarget {
  channel: BaseGuildTextChannel;
  webhookContext: WebhookEmbedContext;
}

async function resolveThoughtLogTarget(context: ToolContext, logLabel: string): Promise<ThoughtLogTarget | null> {
  const thoughtLogChannelId = context.tomoriState.config.thought_log_channel_disc_id;
  if (!thoughtLogChannelId || (context.streamContext?.spokenTurn && thoughtLogChannelId === context.channel.id)) {
    return null;
  }

  const thoughtLogChannel = await context.client.channels.fetch(thoughtLogChannelId).catch(() => null);
  if (
    !thoughtLogChannel ||
    !("send" in thoughtLogChannel) ||
    typeof thoughtLogChannel.send !== "function" ||
    ("isDMBased" in thoughtLogChannel &&
      typeof thoughtLogChannel.isDMBased === "function" &&
      thoughtLogChannel.isDMBased())
  ) {
    log.warn(`${logLabel}: Thought log channel ${thoughtLogChannelId} is missing or unavailable. Skipping reroute.`);
    return null;
  }
  if (
    !canMirrorToThoughtLog(
      context.channel as Channel,
      thoughtLogChannel,
      context.tomoriState.config.private_channel_ids ?? [],
    )
  ) {
    return null;
  }

  return {
    channel: thoughtLogChannel as BaseGuildTextChannel,
    webhookContext: buildToolPersonaPostContext(
      context,
      context.tomoriState,
      thoughtLogChannel as BaseGuildTextChannel,
    ),
  };
}

export async function resolveHiddenNoticeTarget(
  context: ToolContext,
  logLabel: string,
): Promise<ThoughtLogTarget | null> {
  return resolveThoughtLogTarget(context, logLabel);
}

export async function routeToolNoticeToThoughtLog(
  context: ToolContext,
  options: StandardEmbedOptions,
  logLabel: string,
): Promise<boolean> {
  const target = await resolveThoughtLogTarget(context, logLabel);
  if (!target || (context.streamContext?.spokenTurn && context.abortSignal?.aborted)) {
    return false;
  }

  await sendStandardEmbed(
    target.channel,
    context.locale,
    buildToolNoticeOptions(context.locale, options, getSourceLine(context), context.showKillHint),
    target.webhookContext,
  );

  return true;
}

interface ToolNoticeOptions extends StandardEmbedOptions {
  minimalTitle?: Pick<StandardEmbedOptions, "titleKey" | "titleVars">;
}

export async function sendToolNotice(
  context: ToolContext,
  noticeKey: ToolNoticeKey,
  { color = null, minimalTitle, ...notice }: ToolNoticeOptions,
  logLabel: string,
): Promise<void> {
  if (context.progressNoticeState?.attempted) return;
  if (context.progressNoticeState) context.progressNoticeState.attempted = true;
  const options = { ...notice, color: color === ColorCode.INFO ? null : color };
  try {
    const spokenTurn = context.streamContext?.spokenTurn;
    if (spokenTurn) {
      const publish = await spokenTurn.canPublishText();
      if (context.abortSignal?.aborted) return;
      if (!publish) {
        await routeToolNoticeToThoughtLog(context, options, logLabel);
        return;
      }
    } else if (context.suppressProgressNotices) {
      if (context.mirrorSuppressedNotices) await routeToolNoticeToThoughtLog(context, options, logLabel);
      return;
    }
    const { config } = context.tomoriState;
    const isVisible = isToolNoticeVisible(config, noticeKey);
    const isMinimal = isVisible && isMinimalNotice(config, noticeKey);
    if (isVisible) {
      const visibleOptions = isMinimal
        ? { ...options, ...minimalTitle, minimal: true }
        : buildToolNoticeOptions(context.locale, options, undefined, context.showKillHint);
      await sendStandardEmbed(context.channel, context.locale, visibleOptions, getWebhookContext(context));
      if (!isMinimal) {
        return;
      }
    }

    await routeToolNoticeToThoughtLog(context, options, logLabel);
  } catch (error) {
    log.warn(`${logLabel}: Failed to send tool notice embed`, error as Error);
  }
}

export async function routeHiddenToolNotice(
  context: ToolContext,
  options: StandardEmbedOptions,
  logLabel: string,
): Promise<boolean> {
  try {
    return await routeToolNoticeToThoughtLog(context, options, logLabel);
  } catch (error) {
    log.warn(`${logLabel}: Failed to route hidden tool notice`, error as Error);
    return false;
  }
}

export async function sendToolProgressNotice(
  context: ToolContext,
  noticeKey: ToolNoticeKey,
  options: ToolNoticeOptions,
  logLabel: string,
): Promise<void> {
  await sendToolNotice(context, noticeKey, options, logLabel);
}

export { TOOL_NOTICE_DEFINITIONS };
