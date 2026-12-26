import type { ToolContext } from "@/types/tool/interfaces";
import { statRepository } from "@/utils/db/repositories/StatRepository";
import { recordMinimalNoticeRef } from "@/utils/discord/minimalNoticeBodies";
import { sendToolMediaPost } from "@/utils/discord/webhook/toolMediaDelivery";
import { isMinimalNotice } from "@/utils/discord/toolProgressNotice";
import { AttachmentBuilder, ComponentType, MessageFlags, type MessageCreateOptions } from "discord.js";
import { buildGeneratedMediaSourceLine, type GeneratedMediaSource } from "@/utils/discord/generatedMediaMetadata";
import { GENERATED_IMAGE_PROMPT_FILENAME } from "@/utils/image/generatedImageMetadata";
import { localizer } from "@/utils/text/localizer";

export type GeneratedImageComponentsV2Payload = Required<Pick<MessageCreateOptions, "components" | "flags">>;

export function buildGeneratedImageComponentsV2Payload(
  attachmentFilename: string,
  elapsedMs: number,
  locale: string,
  referencedIdentities: string[] = [],
  promptAttached = false,
  spoiler = false,
  source?: GeneratedMediaSource,
): GeneratedImageComponentsV2Payload {
  const seconds = Math.max(0, elapsedMs / 1000).toFixed(1);
  const timingLine = localizer(locale, "tools.image.generated_after_seconds_line", {
    seconds,
  });

  const footerLines = [timingLine];
  if (source) footerLines.push(buildGeneratedMediaSourceLine(locale, source));
  if (promptAttached) {
    footerLines.push(localizer(locale, "commands.generate.image.prompt_attached_footer"));
  }
  if (referencedIdentities.length > 0) {
    footerLines.push(
      localizer(locale, "tools.image.referenced_identities_line", {
        names: referencedIdentities.join(", "),
      }),
    );
  }

  const components = [
    {
      type: ComponentType.MediaGallery,
      items: [
        {
          ...(spoiler ? { spoiler: true } : {}),
          media: {
            url: `attachment://${attachmentFilename}`,
          },
        },
      ],
    },
    ...(promptAttached
      ? [{ type: ComponentType.File, file: { url: `attachment://${GENERATED_IMAGE_PROMPT_FILENAME}` } } as const]
      : []),
    {
      type: ComponentType.TextDisplay,
      content: footerLines.map((line) => `-# ${line}`).join("\n"),
    },
  ] satisfies NonNullable<MessageCreateOptions["components"]>;

  return {
    components,
    flags: MessageFlags.IsComponentsV2,
  };
}

export interface GeneratedToolImage {
  buffer: Buffer;
  filename: string;
  promptAttachment?: AttachmentBuilder;
  source: GeneratedMediaSource;
  prompt: string;
  referencedIdentities: string[];
  metricKey: string;
  credentialProvider?: string;
  userRemaining?: number;
}

export function generatedImageFiles(image: GeneratedToolImage): AttachmentBuilder[] {
  const files = [new AttachmentBuilder(image.buffer, { name: image.filename })];
  const prompt = image.promptAttachment;
  if (prompt)
    files.push(
      new AttachmentBuilder(prompt.attachment, {
        name: prompt.name ?? undefined,
        description: prompt.description ?? undefined,
      }),
    );
  return files;
}

export async function recordGeneratedImage(
  context: ToolContext,
  messageId: string,
  image: GeneratedToolImage,
  interactionReason?: string,
) {
  const source = interactionReason ? { ...image.source, interactionReason } : image.source;
  await recordMinimalNoticeRef(messageId, { kind: "generation", source, prompt: image.prompt });
  if (context.internalUserId) {
    statRepository.recordStat({
      serverId: context.tomoriState.server_id,
      userId: context.internalUserId,
      lineageId: context.tomoriState.persona_lineage_id ?? 0,
      metric: "image_generated",
      metricKey: image.metricKey,
      credentialProvider: image.credentialProvider,
    });
  }
}

export async function sendGeneratedImage(
  context: ToolContext,
  image: GeneratedToolImage,
  elapsedMs: number,
): Promise<import("discord.js").Message> {
  const config = context.tomoriState.config;
  const visibleSource = isMinimalNotice(config, "image_generation") ? undefined : image.source;
  const componentsPayload = buildGeneratedImageComponentsV2Payload(
    image.filename,
    elapsedMs,
    context.locale,
    image.referencedIdentities,
    Boolean(image.promptAttachment),
    image.filename.startsWith("SPOILER_"),
    visibleSource,
  );
  const message = await sendToolMediaPost(
    context,
    () => ({ files: generatedImageFiles(image), ...componentsPayload, withComponents: true }),
    () => ({
      files: generatedImageFiles(image),
      ...(visibleSource ? { content: buildGeneratedMediaSourceLine(context.locale, visibleSource) } : {}),
    }),
  );
  await recordGeneratedImage(context, message.id, image);
  return message;
}
