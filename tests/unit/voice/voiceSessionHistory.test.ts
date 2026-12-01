import { describe, expect, it } from "bun:test";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { appendVoiceSessionHistory, type VoiceSession } from "@/utils/voice/voiceSession";

function entry(index: number): SimplifiedMessageForContext {
  return {
    id: String(index),
    authorId: "fixture-speaker",
    authorName: "Juno",
    authorType: "user",
    content: `Utterance ${index}`,
    imageAttachments: [],
    videoAttachments: [],
  };
}

function session(): Pick<VoiceSession, "history" | "destroyed"> {
  return { history: [], destroyed: false };
}

describe("voice session history", () => {
  it("retains the latest 48 messages without changing an in-flight snapshot", () => {
    const active = session();
    for (let index = 0; index < 48; index++) appendVoiceSessionHistory(active, entry(index));
    const snapshot = active.history.slice();
    appendVoiceSessionHistory(active, entry(48));
    expect(active.history).toHaveLength(48);
    expect(active.history[0].id).toBe("1");
    expect(active.history.at(-1)?.id).toBe("48");
    expect(snapshot[0].id).toBe("0");
    expect(snapshot.at(-1)?.id).toBe("47");
  });

  it("isolates sessions and ignores late replies after destruction", () => {
    const first = session();
    const second = session();
    appendVoiceSessionHistory(first, entry(1));
    expect(second.history).toEqual([]);
    first.destroyed = true;
    first.history = [];
    appendVoiceSessionHistory(first, entry(2));
    expect(first.history).toEqual([]);
  });
});
