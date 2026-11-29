import { beforeAll, expect, it } from "bun:test";
import { ChannelType, type ChatInputCommandInteraction, type Client } from "discord.js";
import { execute } from "@/commands/comment";
import { initializeLocalizer } from "@/utils/text/localizer";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createUserRow } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";

beforeAll(() => initializeLocalizer());

it("reports missing channel access in the deferred comment reply and propagates unexpected failures", async () => {
  for (const code of [50001, 500]) {
    const sendFailure = Object.assign(new Error("Discord send failed"), { code });
    const { interaction, calls } = makeFakeInteraction({
      guild: {},
      channel: {
        type: ChannelType.PrivateThread,
        send: async () => {
          throw sendFailure;
        },
      },
      options: { getString: () => "A comment", getBoolean: () => null },
    });
    const run = execute({} as Client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
    if (code === 500) {
      await expect(run).rejects.toBe(sendFailure);
      continue;
    }
    await run;
    expect(calls[0]?.method).toBe("deferReply");
    const reply = calls.find((call) => call.method === "editReply");
    expect(JSON.stringify(reply)).toContain(localizedCopy("en-US", "commands.comment.send_unavailable_description"));
  }
});
