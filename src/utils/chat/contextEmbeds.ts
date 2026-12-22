import type { Embed } from "discord.js";
import type { SimplifiedMessageForContext } from "@/utils/text/contextBuilder";
import {
  checkTargetEmbedTitle,
  checkTargetEmbed,
  formatSystemProducedEmbedHint,
  processLinkEmbed,
} from "@/utils/discord/embedClassifier";
import { extractNoticeTextFromComponents, hasMediaGallery } from "@/utils/discord/componentNoticeReader";
import { ColorCode, redactCredentialString } from "@/utils/misc/logger";
import { classifyProtocolEmbed, isMinimalTitleKind, matchesProtocolTemplateKey } from "@/utils/discord/embedProtocol";
import { escapeRegExp } from "@/utils/text/processors/regexUtils";
import { compactWhitespace, truncateForSystemContext } from "@/utils/chat/contextDirectives";
import { stripLeadingEmoji } from "@/utils/discord/ui/statusTitle";

const SELF_DEBUG_ERROR_EMBED_MAX_DESCRIPTION_LENGTH = 1200;
const SELF_DEBUG_ERROR_EMBED_MAX_FIELD_COUNT = 6;
const SELF_DEBUG_ERROR_EMBED_MAX_FIELD_VALUE_LENGTH = 280;
const ERROR_EMBED_COLOR_DECIMAL = Number.parseInt(ColorCode.ERROR.replace("#", ""), 16);

/** @public Used by promptInspection/assemble.ts on release. */
export function webNoticeForContext(embed: Embed): string | null {
  const kind = classifyProtocolEmbed(embed);
  if (!embed.title || (kind !== "web_search" && kind !== "web_fetch")) return null;
  const title = redactCredentialString(stripLeadingEmoji(embed.title));
  if (kind === "web_fetch" && embed.description) {
    const address = embed.description.match(/https?:\/\/[^\s?#]+/gi)?.at(-1);
    const url = address && URL.parse(address);
    if (url) return `[System: ${title} ${redactCredentialString(url.origin + url.pathname)}]`;
  }
  return `[System: ${title}]`;
}

export function processEmbedsFromMessage(args: {
  embeds: readonly Embed[];
  // Components V2 system notices have an empty embeds array, so omitting components hides them from the LLM and
  // causes duplicate tool runs.
  components?: readonly unknown[];
  minimalNoticeBody?: string;
  generationPrompt?: string;
  content: string;
  completionContent?: string;
  imageAttachments: SimplifiedMessageForContext["imageAttachments"];
  isTomoriAuthoredMessage: boolean;
  selfDebugEnabled: boolean;
  tomoriNickname: string | null | undefined;
}): { content: string; completionContent: string; processedSystemEmbed: boolean; mediaDetails?: string } {
  let content = args.content;
  let mediaDetails: string | undefined;
  const completionSegments = [args.completionContent ?? args.content];
  let processedSystemEmbed = false;

  for (const embed of args.embeds) {
    const webNotice = args.isTomoriAuthoredMessage && webNoticeForContext(embed);
    if (webNotice) {
      content = content ? `${content}\n${webNotice}` : webNotice;
      processedSystemEmbed = true;
      continue;
    }
    if (classifyProtocolEmbed(embed) === "unshared_dice_roll") continue;
    const embedCheck = checkTargetEmbed(embed);
    if (embedCheck.isTarget && embed.description) {
      const embedContent = formatTargetEmbedForContext(
        { title: embed.title, description: embed.description },
        embedCheck.type,
        args.tomoriNickname,
      );
      content = content ? `${content}\n${embedContent}` : embedContent;
      completionSegments.push(formatTargetEmbedForCompletion(embed.description, embedCheck.type));
      processedSystemEmbed = true;
      continue;
    }

    if (args.selfDebugEnabled && args.isTomoriAuthoredMessage) {
      const diagnosticEmbedContent = formatTomoriSelfDebugEmbedAsSystemMessage(embed);
      if (diagnosticEmbedContent) {
        content = content ? `${content}\n${diagnosticEmbedContent}` : diagnosticEmbedContent;
        processedSystemEmbed = true;
      }
      continue;
    }

    if (!args.isTomoriAuthoredMessage) {
      const linkEmbedData = processLinkEmbed(embed);
      if (!linkEmbedData.isLinkPreview) {
        continue;
      }
      if (linkEmbedData.textContent) {
        content = content ? `${content}\n${linkEmbedData.textContent}` : linkEmbedData.textContent;
      }
      if (linkEmbedData.imageInfo) {
        args.imageAttachments.push(linkEmbedData.imageInfo);
      }
      if (linkEmbedData.thumbnailInfo) {
        args.imageAttachments.push(linkEmbedData.thumbnailInfo);
      }
    }
  }

  // Components V2 notices carry no embeds because Discord forbids mixing them, so reconstruct their text from
  // components separately.
  const notice = extractNoticeTextFromComponents(args.components);
  if (args.isTomoriAuthoredMessage && !notice?.title && (hasMediaGallery(args.components) || args.minimalNoticeBody)) {
    const isSourceLine = (line: string) =>
      matchesProtocolTemplateKey("tools.media.generation_source_line", line.trim());
    const withoutSourceLine = (text: string) =>
      text
        .split("\n")
        .filter((line) => !isSourceLine(line))
        .join("\n");
    const footerLines = notice?.footer?.split("\n") ?? [];
    // Kept out of the persona's own text because models repeat the wording of their past turns.
    content = withoutSourceLine(content);
    completionSegments[0] = withoutSourceLine(completionSegments[0]);
    mediaDetails = compactWhitespace(
      [
        ...footerLines,
        ...(footerLines.some(isSourceLine) ? [] : [args.minimalNoticeBody]),
        args.generationPrompt && `Generation prompt: ${args.generationPrompt}`,
      ]
        .filter(Boolean)
        .join(" · "),
    );
  }
  if (notice?.title) {
    const noticeCheck = checkTargetEmbedTitle(notice.title);
    if (noticeCheck.isTarget && (notice.description || isMinimalTitleKind(noticeCheck.type))) {
      const noticeContent = formatTargetEmbedForContext(
        { title: notice.title, description: notice.description ?? args.minimalNoticeBody ?? "" },
        noticeCheck.type,
        args.tomoriNickname,
      );
      content = content ? `${content}\n${noticeContent}` : noticeContent;
      completionSegments.push(formatTargetEmbedForCompletion(notice.description ?? "", noticeCheck.type));
      processedSystemEmbed = true;
    }
  }

  return {
    content,
    completionContent: completionSegments.filter(Boolean).join("\n"),
    processedSystemEmbed,
    mediaDetails,
  };
}

/** @public Used by promptInspection/assemble.ts on release. */
export function formatTargetEmbedForCompletion(
  description: string,
  embedType: ReturnType<typeof checkTargetEmbedTitle>["type"],
): string {
  switch (embedType) {
    case "reward":
    case "punish":
      return description ? `_${description}_` : "";
    case "system_injection":
    case "scene_directive":
    case "compact_summary":
    case "compact_refresh":
    case "dice_roll":
      return description;
    default:
      return "";
  }
}

// Input uses {title, description} rather than a Discord Embed so embeds and Components V2 notices produce
// byte-identical context.
export function formatTargetEmbedForContext(
  source: { title: string | null; description: string },
  embedType: ReturnType<typeof checkTargetEmbedTitle>["type"],
  tomoriNickname: string | null | undefined,
): string {
  if (
    embedType === "system_injection" ||
    embedType === "scene_directive" ||
    embedType === "compact_summary" ||
    embedType === "compact_refresh"
  ) {
    const titleLine =
      (embedType === "compact_summary" || embedType === "compact_refresh") && source.title
        ? `## ${source.title}\n`
        : "";
    return `[System: ${titleLine}${source.description}]`;
  }

  let cleanedDescription = source.description ?? "";
  if (tomoriNickname) {
    const botNamePattern = new RegExp(`^${escapeRegExp(tomoriNickname)}:\\s*`, "i");
    if (botNamePattern.test(cleanedDescription)) {
      cleanedDescription = cleanedDescription.replace(botNamePattern, "").trim();
    }
  }

  // Titles of action-record notices carry the target and the action itself, so
  // the body alone would not say who was changed; a tag lookup's title names where its tags came from.
  const titledTypes = ["memory_learning", "reminder_set", "user_info_update", "user_moderation", "danbooru_tags"];
  const titleLine = titledTypes.includes(embedType ?? "") && source.title ? source.title : "";
  const embedBody = [titleLine, cleanedDescription].filter((part) => part.length > 0).join("\n");
  const inlineSystemTypes = [
    "memory_learning",
    "reward",
    "punish",
    "user_info_update",
    "user_moderation",
    "danbooru_tags",
    "dice_roll",
  ];
  return inlineSystemTypes.includes(embedType ?? "")
    ? `[System: ${embedBody}]`
    : formatSystemProducedEmbedHint(embedBody);
}

function shouldIncludeSelfDebugEmbed(embed: Embed): boolean {
  return embed.color === ERROR_EMBED_COLOR_DECIMAL || classifyProtocolEmbed(embed) === "diagnostic";
}

function formatTomoriSelfDebugEmbedAsSystemMessage(embed: Embed): string | null {
  if (!shouldIncludeSelfDebugEmbed(embed)) {
    return null;
  }

  const isErrorEmbed = embed.color === ERROR_EMBED_COLOR_DECIMAL;
  const lines: string[] = [
    isErrorEmbed ? "The system emitted an error embed." : "The system emitted a diagnostic embed.",
  ];

  if (embed.title?.trim()) {
    lines.push(`Title: ${truncateForSystemContext(embed.title, 160)}`);
  }
  if (embed.description?.trim()) {
    lines.push(
      `Description: ${truncateForSystemContext(embed.description, SELF_DEBUG_ERROR_EMBED_MAX_DESCRIPTION_LENGTH)}`,
    );
  }
  if (embed.author?.name?.trim()) {
    lines.push(`Embed Author: ${truncateForSystemContext(embed.author.name, 120)}`);
  }

  if (embed.fields.length > 0) {
    const fieldSummary = embed.fields
      .slice(0, SELF_DEBUG_ERROR_EMBED_MAX_FIELD_COUNT)
      .map((field) => {
        const fieldName = field.name?.trim() ? field.name : "Field";
        return `${truncateForSystemContext(fieldName, 90)}: ${truncateForSystemContext(field.value, SELF_DEBUG_ERROR_EMBED_MAX_FIELD_VALUE_LENGTH)}`;
      })
      .join(" | ");
    if (fieldSummary) {
      lines.push(`Fields: ${fieldSummary}`);
    }
    if (embed.fields.length > SELF_DEBUG_ERROR_EMBED_MAX_FIELD_COUNT) {
      lines.push(`Additional fields omitted: ${embed.fields.length - SELF_DEBUG_ERROR_EMBED_MAX_FIELD_COUNT}.`);
    }
  }

  if (embed.footer?.text?.trim()) {
    lines.push(`Footer: ${truncateForSystemContext(embed.footer.text, 220)}`);
  }

  return `[System: ${lines.join("\n")}]`;
}
