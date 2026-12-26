---
title: "Behavior Tweaking"
sidebar:
  order: 3
---

What TomoriBot is allowed to do and how she generates replies is set in `/config` under
Behavior, Plugins, Channels, and Models.

Her personality
([Multiple Personas](/features/chatting-personality/multiple-personas/)) and knowledge
([Memory](/features/knowledge/memory/long-term-memory/)) are covered on their own pages, and admin and cost controls (quotas, whitelists, BYOK)
live under [Server Moderation](/features/setup-administration/server-moderation/). 

With **Manage Server**, run `/overrides` to see which channels and personas have their own settings.
Open **Models** and uncheck the overrides you want to remove. For **Prompts**, **Notes**, or
**Behavior**, choose **View** to check the saved value and see where to edit it in `/config`.
Removing a prompt or note deletes its saved text. Copy anything you want to keep before confirming.

## System Prompt
<!-- anchor: system-prompt -->

The system prompt sits above the persona and shapes overall behavior. Everything below is on
`/config` > Behavior > General Behavior:

- **System Prompt**: instructions every persona follows. Set a custom system instruction (up to
  16,000 characters), choose from preset system prompts, or reset to the default. The reset
  confirmation shows the previous prompt so you can restore it if cleared accidentally.
- **Context Note**: a system instruction placed close to the last message, at a depth you choose.
  Use it for reminders the model tends to forget in long chats.
- **Response Prefill**: text she starts every reply with and continues from. It never shows in
  Discord. Prefill only applies when the model can continue it: the panel shows whether it is
  active, and tells you if the model, its Thinking level (use None or Minimal), or Tool Use stops
  it from being used.

Use [prompt macros](/features/prompt-macros/) to insert names or
available tools in the system prompt or response prefill.

:::tip
A note on a persona (under `/config` > `Persona` > `Advanced`) or on a channel (under
`/config` > `Channels` > `Channel Overrides`) replaces the global `Context Note`. If both a persona
note and a channel note are set, both are sent.
:::

When a [SillyTavern preset](/features/integrations/sillytavern-support/) is active, it controls the
system prompt. Turn the preset off to edit the saved server prompt again.

## Generation Tuning
<!-- anchor: generation-tuning -->

- `/config` > Models > Text Samplers & Parameters: sampling parameters such as temperature
  and top-p. Higher temperature yields more variety.
- `/config` > Behavior > General Behavior: response humanizer. Paced messages adds delays and pauses between streamed messages. Pacing and both split options
  require live streaming; force lowercase also works without streaming. These settings apply
  server-wide by default, or to an individual persona.
  `/setup` offers the same habits as four ready-made presets.
- `/config` > Behavior > General Behavior: message history limit. Raise it for deeper
  conversational context, or lower it to save tokens. This is a maximum: recent history grows, then
  drops older messages in batches. See [Inside The Prompt](/features/knowledge/inside-the-prompt/)
  for the window and placement rules.

## Capabilities
<!-- anchor: capabilities-what-shes-allowed-to-do -->

Two pages under `/config` > Plugins control what she can do:

- `/config` > Plugins > Available Tools: image generation, sticker usage, thread creation, message
  management, user blocking, self-teaching, voice messages, and more. Each toggle gates the
  matching tool (see [Tools & Extensions](/features/capabilities/tools-and-extensions/built-in-tools/)), so
  turning off Tool Use disables all of them at once.
- `/config` > Plugins > Context Additions: personalization, emojis in replies, and time awareness.
  These add information to her prompt, so they continue working when Tool Use is disabled.

Automatic short-term memory summarization is toggled in `/config` > Behavior > Advanced Memory.
When a capability is turned off, she cannot perform that action regardless of user requests.


## Response drafting
<!-- anchor: response-drafting -->

Turn on `Response Drafting` during `/setup` or in `/config` > `Plugins`. It starts off. Server
managers set it for all personas, including queued replies and generated scenes. Your DMs have
their own settings. A reviewer checks each draft for voice and fit with the scene before Tomori
sends it. Each review takes extra time and tokens. The reviewer can request one rewrite and
then checks the revised reply.

In `/config`, choose the reviewer model, instructions and what the reviewer sees. Under
`Rule Checks`, the built-in checker looks for repetition locally. With `Recent conversation`
enabled, it can compare the draft with the same persona's recent replies. A report can add
tokens to the review. Only the reviewer decides whether a pattern hurts the reply. Choose
`None` to skip checks during review or select a workspace prose linter to send drafts to it.

## Expressions
<!-- anchor: expressions -->

Expressions let your personas react with more than words. She can use your server's emojis and
stickers, and you can give her reactions of your own: a favorite GIF, an inside-joke image, or a link
to anything on the web. Describe when each one fits, and she sends it when the moment comes.

Members with Manage Server open `/expressions manage` to browse everything in three tabs: `Emojis`,
`Stickers`, and `Customs`.

She does not use server emojis, stickers, or custom expressions in roleplay channels. To allow them
in a channel, remove it from `Roleplay Channels` in `/config` > `Channels` > `Channel Rules`.

### Your server's emojis and stickers

Run `/expressions initialize` and she looks at each emoji and sticker to learn when it fits. Ones
added later show as uninitialized in `/expressions manage` until you run it again. To correct her,
select one and choose `Edit` to change its description and emotion, or `Clear Info` to erase them.

### Custom Expressions

In `Customs`, open the menu and choose `+ Add a custom expression`. Give it a name, a description of
when to use it, an emotion, and either a link or a file. She reads the description to decide when to
send it, so be specific: "when chat gets unhinged" works better than "funny".

A link can point to anything. She posts it exactly as saved, and Discord shows it the way it shows
any link: a GIF link from a site like Tenor plays as a GIF, an image link shows the image, and a
website shows its preview card. That makes links good for jokes, like a hospital's website for the
moment chat gets unhinged. Links must start with `https://`.

Files can be PNG, JPEG, WebP, GIF, or MP4, up to 10 MB.

A server can hold 20 files and 40 links by default. A Discord attachment link counts as a file,
because she keeps a copy before Discord's link expires.

Every persona can use a new custom expression. To keep one for specific personas, select it and use
`Add Persona`. Removing the last persona from that list opens it to everyone again.

## Uncensored Output
<!-- anchor: uncensored-output -->

TomoriBot has no content filter of its own: she adds no moderation layer on top of the model,
and replies with whatever the provider generates. `/nsfw jailbreaks` does not enable hidden
bot features; it works around provider-side filters that are stricter than desired.

It toggles three independent techniques (all off by default):

- **Prompt injection**: adds an instruction block to the context to steer the model away
  from unnecessary refusals.
- **Unicode spaces**: swaps normal spaces for look-alike Unicode spaces so keyword filters
  do not trigger on phrases, applied to both the prompt and her reply.
- **Sanitize**: obfuscates sensitive words for the same reason, on both requests and replies.

---


