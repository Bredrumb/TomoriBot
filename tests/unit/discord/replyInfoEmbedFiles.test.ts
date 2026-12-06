import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { AttachmentBuilder, RESTJSONErrorCodes, type ModalSubmitInteraction } from "discord.js";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { log } from "@/utils/misc/logger";
import { initializeLocalizer } from "@/utils/text/localizer";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";

describe("replyInfoEmbed attachments", () => {
  beforeAll(async () => {
    await initializeLocalizer();
  });

  it("uploads a recovery file with a deferred modal error reply", async () => {
    const file = new AttachmentBuilder(Buffer.from("prompt"), { name: "image_generation_input.txt" });
    let payload: unknown;
    const interaction = {
      id: "1",
      deferred: true,
      replied: false,
      guild: { id: "2" },
      user: { id: "3" },
      editReply: async (options: unknown) => {
        payload = options;
        return {};
      },
    } as unknown as ModalSubmitInteraction;

    await replyInfoEmbed(interaction, "en-US", {
      titleKey: "commands.generate.image.error_generation_failed_title",
      descriptionKey: "commands.generate.image.error_generation_failed_description",
      descriptionVars: { error: "test" },
      footerKey: "commands.generate.image.recovery_file_footer",
      files: [file],
    });

    expect(payload).toMatchObject({ files: [file] });
  });
});

it("stops error embed delivery when Discord rejects the interaction token", async () => {
  const expired = Object.assign(new Error(), { code: RESTJSONErrorCodes.UnknownInteraction });
  const { interaction, calls } = makeFakeInteraction({
    reply: async () => {
      throw expired;
    },
  });
  const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
  try {
    await replyInfoEmbed(interaction as unknown as ModalSubmitInteraction, "en-US", {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
    });
    expect(calls.map(({ method }) => method)).not.toContain("webhook.send");
    expect(errorSpy).not.toHaveBeenCalled();
  } finally {
    errorSpy.mockRestore();
  }
});
