import { describe, expect, it } from "bun:test";
import { buildChatPersonaPostContext } from "@/utils/chat/responseEmitter";
import type { ChatTurnContext } from "@/utils/chat/types";
import { stubAllShardOwnership } from "../../helpers/shardOwnership";
import { createPersona } from "../../helpers/fixtures";

stubAllShardOwnership();

const SPEAKER_ID = "voice-speaker";

function spokenContext(flags: { isUserImpersonation: boolean; replyAsPersona?: boolean }): ChatTurnContext {
  return {
    channel: { id: "voice-text-channel" },
    currentPersona: createPersona({ persona_id: 1, persona_nickname: "Tomori" }),
    locale: "en-US",
    streamingContext: {},
    isUserImpersonation: flags.isUserImpersonation,
    impersonatedUserId: SPEAKER_ID,
    replyAsPersona: flags.replyAsPersona,
  } as unknown as ChatTurnContext;
}

describe("spoken turn delivery identity", () => {
  it("delivers a transcript reply under the persona identity, not the speaker", () => {
    const post = buildChatPersonaPostContext(spokenContext({ isUserImpersonation: true, replyAsPersona: true }));
    expect(post.deliveryMode).toBe("persona");
  });

  it("delivers an identity impersonation reply under the impersonated user", () => {
    const post = buildChatPersonaPostContext(spokenContext({ isUserImpersonation: true }));

    expect(post.deliveryMode).toBe("user_impersonation");
  });

  it("keeps a plain persona turn on persona delivery", () => {
    const post = buildChatPersonaPostContext(spokenContext({ isUserImpersonation: false }));

    expect(post.deliveryMode).toBe("persona");
  });
});
