import { stubAllShardOwnership } from "../../helpers/shardOwnership";
stubAllShardOwnership();
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { ChannelType, Client, ClientUser, type Guild, PermissionsBitField, TextChannel } from "discord.js";
import { sendChannelMessageOnce } from "@/utils/discord/webhook/singleAttemptMessage";

const BOT = "1400000000000000001";
let serial = 1400000000000000010n;
const clients: Client[] = [];

afterEach(() => {
  mock.restore();
  for (const client of clients.splice(0)) client.destroy();
});

function rateLimited(): Response {
  return Response.json(
    { message: "You are being rate limited.", retry_after: 0.05, global: false },
    { status: 429, headers: { "Retry-After": "0.05", "X-RateLimit-Scope": "user" } },
  );
}

function fixture(responses: Array<() => Response>) {
  const client = new Client({ intents: [] });
  clients.push(client);
  client.token = "synthetic-token";
  client.user = Reflect.construct(ClientUser, [
    client,
    { id: BOT, username: "DeliveryBot", discriminator: "0", avatar: null },
  ]);
  const guild = { id: String(++serial), client, members: { me: null, resolve: () => null } } as unknown as Guild;
  const channel = Reflect.construct(TextChannel, [
    guild,
    { id: String(++serial), type: ChannelType.GuildText, name: "chat" },
    client,
  ]) as TextChannel;
  const transport = mock(async () => {
    const response =
      responses.shift()?.() ??
      Response.json({
        id: String(++serial),
        channel_id: channel.id,
        type: 0,
        content: "reply",
        author: { id: BOT, username: "DeliveryBot", discriminator: "0", avatar: null, bot: true },
        attachments: [],
      });
    return {
      body: null,
      bodyUsed: response.bodyUsed,
      headers: response.headers,
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      arrayBuffer: () => response.arrayBuffer(),
      json: () => response.json(),
      text: () => response.text(),
    };
  });
  // The single-attempt bot client copies these options when first built for this client.
  spyOn(client.rest.options, "makeRequest").mockImplementation(transport);
  return { channel, transport };
}

describe("sendChannelMessageOnce", () => {
  it.each([
    { canRead: false, required: false, referenced: false },
    { canRead: true, required: false, referenced: true },
    { canRead: false, required: true, referenced: true },
  ])("handles reply references with canRead=$canRead and required=$required", async ({
    canRead,
    required,
    referenced,
  }) => {
    const { channel, transport } = fixture([]);
    const permissions = new PermissionsBitField(["ViewChannel", "SendMessages"]);
    if (canRead) permissions.add("ReadMessageHistory");
    spyOn(channel, "permissionsFor").mockReturnValue(permissions);
    const send = spyOn(channel, "send");
    const reply = { messageReference: String(++serial), failIfNotExists: required };
    await sendChannelMessageOnce(channel, { content: "reply", reply }, () => undefined);

    expect(transport).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0][0];
    expect(payload).toMatchObject({ content: "reply" });
    if (referenced) expect(payload).toMatchObject({ reply });
    else expect(payload).not.toHaveProperty("reply");
  });

  it("waits out a rate limit and posts the message exactly once", async () => {
    const { channel, transport } = fixture([rateLimited]);

    const message = await sendChannelMessageOnce(channel, { content: "reply" }, () => undefined);

    expect(message.channelId).toBe(channel.id);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("a stop observed during the rate-limit wait cancels the retry with nothing posted", async () => {
    const { channel, transport } = fixture([rateLimited]);
    const stopped = new Error("stopped");

    const send = sendChannelMessageOnce(channel, { content: "reply" }, () => {
      if (transport.mock.calls.length > 0) throw stopped;
    });

    await expect(send).rejects.toBe(stopped);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
