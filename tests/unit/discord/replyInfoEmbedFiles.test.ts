import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import {
  AttachmentBuilder,
  MessageFlags,
  RESTJSONErrorCodes,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import {
  markComponentsV2Reply,
  promptWithUnacknowledgedConfirmation,
  replyInfoEmbed,
  replySummaryEmbed,
  replyWithCommandError,
} from "@/utils/discord/ui/interactionCore";
import { ColorCode, log } from "@/utils/misc/logger";
import { initializeLocalizer } from "@/utils/text/localizer";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";

beforeAll(initializeLocalizer);

describe("replyInfoEmbed attachments", () => {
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

it("logs a private command error without replacing an existing reply", async () => {
  const { interaction, calls } = makeFakeInteraction({ replied: true });
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  try {
    await replyWithCommandError(interaction as unknown as ChatInputCommandInteraction, "en-US");
    expect(calls.map(({ method }) => method)).toEqual(["followUp"]);
    expect(calls[0].args[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
    expect(warnings.mock.calls.filter((call) => call[2]?.errorType === "DiscordErrorNotice")).toHaveLength(1);
  } finally {
    warnings.mockRestore();
  }
});

it("ends an expired modal confirmation without retrying or logging an incident", async () => {
  const expired = Object.assign(new Error(), { code: RESTJSONErrorCodes.UnknownInteraction });
  const errors = spyOn(log, "error").mockResolvedValue(undefined);
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  const { interaction } = makeFakeInteraction({
    reply: async () => {
      throw expired;
    },
  });
  const send = spyOn(interaction, "reply");
  try {
    const result = await promptWithUnacknowledgedConfirmation(
      interaction as unknown as ModalSubmitInteraction,
      "en-US",
      {
        embedTitleKey: "commands.scheduled-task.edit.confirm_title",
        embedDescriptionKey: "commands.scheduled-task.edit.confirm_details",
        continueLabelKey: "general.confirm",
        cancelLabelKey: "general.pagination.cancel",
        continueCustomId: "confirm",
        cancelCustomId: "cancel",
        useComponentsV2: true,
      },
    );
    expect(result.outcome).toBe("timeout");
    expect(send).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
    expect(warnings.mock.calls.some((call) => call[1] === expired && call[3]?.retain)).toBe(true);
  } finally {
    send.mockRestore();
    warnings.mockRestore();
    errors.mockRestore();
  }
});

it.each([
  RESTJSONErrorCodes.UnknownInteraction,
  RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged,
])("stops info and summary embed delivery on Discord error %i", async (code) => {
  const expired = Object.assign(new Error(), { code });
  const { interaction, calls } = makeFakeInteraction({
    reply: async () => {
      throw expired;
    },
  });
  const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  try {
    const options = {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
    };
    const modal = interaction as unknown as ModalSubmitInteraction;
    await replyInfoEmbed(modal, "en-US", options);
    await replySummaryEmbed(modal, "en-US", { ...options, fields: [] });
    markComponentsV2Reply(modal);
    await replyInfoEmbed(modal, "en-US", options);
    expect(calls).toEqual([]);
    expect(warnings).toHaveBeenCalledTimes(3);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnings.mock.calls.some((call) => call[2]?.errorType === "DiscordErrorNotice")).toBe(false);
  } finally {
    warnings.mockRestore();
    errorSpy.mockRestore();
  }
});

it("retains one diagnostic after a fallback send without recording private embed content", async () => {
  const { interaction, calls } = makeFakeInteraction({
    deferred: true,
    editReply: async () => {
      throw new Error();
    },
  });
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  try {
    const titleKey = "commands.generate.image.error_generation_failed_title";
    const descriptionKey = "commands.generate.image.error_generation_failed_description";
    await replyInfoEmbed(interaction as unknown as ModalSubmitInteraction, "en-US", {
      titleKey,
      descriptionKey,
      descriptionVars: { error: "private-provider-response" },
      files: [new AttachmentBuilder(Buffer.from("prompt"), { name: "private-prompt.txt" })],
      color: ColorCode.ERROR,
    });
    expect(calls.map(({ method }) => method)).toContain("webhook.send");
    const notices = warnings.mock.calls.filter((call) => call[2]?.errorType === "DiscordErrorNotice");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.[2]?.metadata).toMatchObject({ titleKey, descriptionKey, interactionId: interaction.id });
    expect(notices[0]?.[3]?.retain).toBe(true);
    expect(JSON.stringify(notices)).not.toContain("private-");
  } finally {
    warnings.mockRestore();
  }
});

it("keeps one delivered error when fetching its tip buttons fails", async () => {
  const { interaction, calls } = makeFakeInteraction({
    fetchReply: async () => {
      throw new Error();
    },
  });
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  try {
    await replyInfoEmbed(interaction as unknown as ModalSubmitInteraction, "en-US", {
      titleKey: "genai.generic_error_title",
      descriptionKey: "genai.stream.streaming_failed_description",
      tipKeys: ["genai.tips.refresh_context"],
      color: ColorCode.ERROR,
    });
    expect(calls.map(({ method }) => method)).toEqual(["reply"]);
    expect(warnings.mock.calls.filter((call) => call[2]?.errorType === "DiscordErrorNotice")).toHaveLength(1);
  } finally {
    warnings.mockRestore();
  }
});
