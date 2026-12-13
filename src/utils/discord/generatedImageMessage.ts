import type { ToolContext } from "@/types/tool/interfaces";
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

export async function sendGeneratedImage(
  context: ToolContext,
  attachment: AttachmentBuilder,
  attachmentFilename: string,
  elapsedMs: number,
  source: GeneratedMediaSource,
  prompt: string,
  referencedIdentities: string[] = [],
  promptAttachment?: AttachmentBuilder,
): Promise<import("discord.js").Message> {
  const config = context.tomoriState.config;
  const visibleSource = isMinimalNotice(config, "image_generation") ? undefined : source;
  const componentsPayload = buildGeneratedImageComponentsV2Payload(
    attachmentFilename,
    elapsedMs,
    context.locale,
    referencedIdentities,
    Boolean(promptAttachment),
    attachment.spoiler,
    visibleSource,
  );
  const files = () =>
    [attachment, ...(promptAttachment ? [promptAttachment] : [])].map(
      (file) =>
        new AttachmentBuilder(file.attachment, {
          name: file.name ?? undefined,
          description: file.description ?? undefined,
        }),
    );
  const message = await sendToolMediaPost(
    context,
    () => ({ files: files(), ...componentsPayload, withComponents: true }),
    () => ({
      files: files(),
      ...(visibleSource ? { content: buildGeneratedMediaSourceLine(context.locale, visibleSource) } : {}),
    }),
  );
  await recordMinimalNoticeRef(message.id, { kind: "generation", source, prompt });
  return message;
}
