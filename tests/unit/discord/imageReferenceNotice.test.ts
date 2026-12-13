import { beforeAll, describe, expect, it } from "bun:test";
import { buildImageReferenceNoticeLines } from "@/utils/discord/toolProgressNotice";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createGuildTextChannel } from "../../helpers/discordChannels";
import { localizedCopy } from "../../helpers/localeCases";

beforeAll(async () => {
  await initializeLocalizer();
});

const context = { locale: "en-US", channel: createGuildTextChannel("channel-1", { guildId: "server-1" }) };

function item(roleKey: string, sourceKey: string, sourceVariables: Record<string, string>): string {
  return localizedCopy("en-US", "tools.image.notice_reference_item_line", {
    role: localizedCopy("en-US", roleKey),
    source: localizedCopy("en-US", sourceKey, sourceVariables),
  });
}

describe("image reference notice lines", () => {
  it("names what each reference is used as and where it came from", () => {
    const lines = buildImageReferenceNoticeLines(context, [
      { role: "character_style", identityName: "Mirri", usedCharacterReference: true },
      { role: "outfit", identityName: "Ju*no_", usedCharacterReference: false },
      { role: "style", messageId: "message-9", imageIndex: 2 },
      { messageId: "message-10" },
    ]);

    expect(lines).toEqual([
      localizedCopy("en-US", "tools.image.notice_references_heading"),
      item("tools.image.reference_role_character_style", "tools.image.reference_source_sheet", { name: "Mirri" }),
      item("tools.image.reference_role_outfit", "tools.image.reference_source_avatar", { name: "Ju\\*no\\_" }),
      item("tools.image.reference_role_style", "tools.image.reference_source_message", {
        index: "2",
        message_url: "https://discord.com/channels/server-1/channel-1/message-9",
      }),
      item("tools.image.reference_role_unspecified", "tools.image.reference_source_message", {
        index: "1",
        message_url: "https://discord.com/channels/server-1/channel-1/message-10",
      }),
    ]);
  });

  it("adds nothing when the image uses no references", () => {
    expect(buildImageReferenceNoticeLines(context, [])).toEqual([]);
  });
});
