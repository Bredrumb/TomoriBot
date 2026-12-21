import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { ChatInputCommandInteraction, Client } from "discord.js";
import { VoiceConnectionStatus } from "@discordjs/voice";
import { execute } from "@/commands/voice/say";
import * as voiceSessions from "@/utils/voice/voiceSession";
import type { VoiceSession } from "@/utils/voice/voiceSession";
import { makeFakeInteraction } from "../../../helpers/fakeInteraction";
import { createUserRow } from "../../../helpers/fixtures";

const client = {} as Client;

function invocation(text: string, voiceChannelId: string | null = "voice-channel") {
  return makeFakeInteraction({
    guildId: "guild",
    guild: {
      id: "guild",
      members: { fetch: async () => ({ voice: { channelId: voiceChannelId } }) },
    },
    options: { getString: () => text, getBoolean: () => null },
  });
}

afterEach(() => mock.restore());

describe("/voice say", () => {
  test("submits trimmed text with the invoker's identity in the bot's current channel after a move", async () => {
    const onTurn = mock(() => {});
    spyOn(voiceSessions, "getVoiceSession").mockReturnValue({
      channelId: "voice-channel",
      room: { activated: true },
      connection: { state: { status: VoiceConnectionStatus.Ready } },
      destroyed: false,
      onTurn,
    } as unknown as VoiceSession);
    const { interaction, calls } = invocation("  Hello from the keyboard  ");

    await execute(client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");

    expect(calls[0]?.method).toBe("deferReply");
    expect(onTurn).toHaveBeenCalledWith({
      userId: interaction.user.id,
      transcript: "Hello from the keyboard",
      durationMs: 0,
      onCooldown: expect.any(Function),
    });
  });

  test("rejects missing or destroyed sessions, other channels, and blank text", async () => {
    const onTurn = mock(() => {});
    const lookup = spyOn(voiceSessions, "getVoiceSession");
    for (const scenario of [
      { missing: true, destroyed: false, channel: "voice-channel", text: "Hello" },
      { missing: false, destroyed: true, channel: "voice-channel", text: "Hello" },
      { missing: false, destroyed: false, channel: "another-channel", text: "Hello" },
      { missing: false, destroyed: false, channel: "original-channel", text: "Hello" },
      { missing: false, destroyed: false, channel: null, text: "Hello" },
      { missing: false, destroyed: false, channel: "voice-channel", text: "   " },
    ]) {
      lookup.mockReturnValue(
        scenario.missing
          ? undefined
          : ({
              channelId: "voice-channel",
              room: { activated: true },
              connection: { state: { status: VoiceConnectionStatus.Ready } },
              destroyed: scenario.destroyed,
              onTurn,
            } as unknown as VoiceSession),
      );
      const { interaction, calls } = invocation(scenario.text, scenario.channel);
      await execute(client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
      expect(calls.map((call) => call.method)).toEqual(["deferReply", "editReply"]);
    }
    expect(onTurn).not.toHaveBeenCalled();
  });
});
