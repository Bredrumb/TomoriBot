---
title: "Short-Term Memory"
sidebar:
  order: 5
aiGenerated: false
---

TomoriBot reads recent messages in the active channel. Short-term memory (STM) extends this by keeping
temporary working context:

- **Channel context:** Reinforces the ongoing topic or situation in the current channel.
- **Cross-channel context:** Recalls recent conversations from other channels, and across servers when
  cross-server recall is enabled.

TomoriBot keeps short-term memory for conversations she takes part in. Server setup enables automatic
summaries by default, with a summary every 10 replies. The summary runs in the background as a
separate request to the same model, so your reply arrives without waiting for it. The extra request
is billed to the same API key as the reply, including your personal key if you used one.

Spoken replies use recent call history. They contribute to the voice channel's short-term memory
for later text chats and refresh its summary half as often as typed replies.

Automatic summaries work with Tool Use off and with models that cannot call tools. The provider
must support conversation summaries. NovelAI can still recall short-term memory and use summaries
you edit manually.

Short-term memory expires after a period of inactivity. If you opt out under
`/personal config`, your messages are excluded from short-term memory.

Fresh short-term memory and memory carrying other channels' content sit just above the latest four
speaker turns. Older memory from this channel stays above the conversation at the default setting.
A configured shallower depth can keep the content closer to the latest message. See
[Inside The Prompt](/features/knowledge/inside-the-prompt/) for the full layout.

## Cross-channel example

- **Public channels:** You discuss an album recommendation with TomoriBot in `#music`. A few minutes
  later in `#general`, you ask what album she suggested. Because she replied in `#music`, she recalls
  that context in `#general`.
- **Private channels:** By default, STM from a private channel stays there. This applies to
  summaries, memory fields, and recent raw messages, including recall in another private channel.
  Private channels still recall STM from public channels.

Channels that restrict viewing through Discord permissions are private automatically. Private threads
and threads under private channels are also private. Administrators can mark public text channels
private under `/config` > `Channels` > `Channel Rules`.

`Private-Channel STM Sharing` in that panel is `Blocked` by default. Choosing `Allowed` lets STM
leave private channels and can expose private conversations elsewhere. This setting never
enables thought logs or cross-channel tools targeting private channels. Your cross-server recall
opt-in is still required for recall across servers, and the source server controls whether its
private-channel STM may leave.

## Managing short-term memory
<!-- anchor: managing-short-term-memory -->

Open `/memories` > `Short-Term` in the channel you want to edit. Select a persona and choose
`Edit Short-Term Memory` to add or correct its summary or individual memory fields. You can also
open the same editor from `/config` > `Persona` > `Memories`. Editing requires Manage Server
permission in a server. You can edit your own DM conversation.

The list below the editor lets server managers review or clear active entries across channels.
Server managers can change how often summaries refresh, set their own instructions for the
summarizer, or turn automatic summaries off under `/config` > `Behavior` > `Advanced Memory`.
`/refresh` clears the current channel's memory.

Use `{@userId}` in a summary or category to insert the person's current persona-specific nickname
when TomoriBot recalls it. See [Prompt Macros](/features/prompt-macros/#refer-to-a-specific-discord-user).

## Posting a conversation summary

Use `/compact` to post a summary in Discord. TomoriBot looks back up to 100 messages in the current
channel, stopping at the latest `/refresh`. The new summary builds on the most recent one in that
range and covers later events. This also works when you chose to refresh the conversation as part
of the previous `/compact`.

The new messages can include forwarded text, saved image and video prompts, and available voice
transcripts. TomoriBot skips messages from people with Full privacy or on the server blacklist,
including messages they sent through a linked proxy. Review the earlier summary before reusing it
because these filters cannot remove facts already included in it.
