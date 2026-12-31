---
title: "Chatting & Triggers"
sidebar:
  order: 1
---

TomoriBot responds when summoned.

## How to trigger her
<!-- anchor: how-to-trigger-her -->

By default, she replies when you:

- **Mention her**: `@TomoriBot`
- **Reply** with `@ ON` to a message from the bot account, or reply to a persona's webhook message
- **Use a trigger word**: any registered trigger word anywhere in a message
- **Use `/respond`**: manually request a response
- **Use `/skill`** to run a saved server prompt

`/respond` accepts optional `persona`, `reasoning`, `prompt`, and `prefill` parameters. Leaving `persona`
empty uses the last speaker if allowed, then the channel's auto-trigger persona or an available default.
`reasoning` uses the current provider's reasoning model for this response. `prompt` adds system
instructions for this response, and `prefill` supplies text for the assistant to continue. Models that
cannot continue a prefill receive it as an instruction instead.

Replying with `@ OFF` keeps her quiet only on messages from the bot account. Alter personas and
sprite posts are sent through a webhook, and Discord does not report the `@ ON`/`@ OFF` setting
for webhook messages, so any reply to them triggers that persona. Start the reply with `!` to
reply without triggering anyone.

In a DM, send a message directly without any trigger word or mention.

To make the main persona reply to every eligible message in the server without needing a mention or trigger word, enable `Always Reply` in `/config` > `Behavior` > `Trigger Behavior`.

### Reply controls

Server managers can enable Retry and Continue in `/config` > `Behavior` > `Trigger Behavior` >
`Reply Controls`. The member who prompted the reply can use either action. New channel messages
hide the row below the reply. Deleting those messages brings it back if the same reply is last
again. An accepted Retry or Continue, a newer persona reply, or `/refresh` retires the row.

- `↻` retries the whole reply by deleting it and asking the same persona to answer again. The bot
  needs `Manage Messages` to delete replies sent under its own account.
- `→` asks the same persona to continue in a new message.
- `Fallback Used` shows which model answered and why earlier attempts failed. Anyone who can see
  the row can open the details and the row stays visible. Members with `Manage Server` also see the
  full error from each server model that failed, and only you see the full error from your personal
  provider. The button can appear even when Retry and Continue are off.

### Stopping a reply

While she is answering you, send a message that is only a stop phrase, such as `stop`, `wait`,
`that's enough`, or `もういいよ`. You can add her name or mention her, as in `Tomori, stop`. She
stops without replying and drops the replies waiting in the channel, the same as `/kill`. If she was
making an image, video, or voice clip, she posts the same billing notice that `/kill` shows. Only the
member she is answering can stop her this way.

A longer message, such as `wait, I meant tomorrow`, does not stop her. She treats it as part of the
conversation and answers with it in mind. Messages relayed through Matrix or a proxy bot such as
PluralKit cannot stop a reply, so use `/kill` instead.

### Managing trigger words
<!-- anchor: managing-trigger-words -->

Server managers use `/config` > `Persona` > `Triggers` to add or remove trigger words for a persona. The Access Restrictions section shows which channels and roles can trigger the selected persona.
Change those limits under `/config` > `Behavior` > [Trigger Access](/features/setup-administration/server-moderation/#trigger-access).

Each trigger word belongs to one persona in the server. An alter can use a default trigger like `tomori` when no other persona uses it.

If a persona follows a preset, changing only her trigger words keeps her linked.
She still receives updates to her character. The server keeps the full list you saved, even if you removed
every word. Later changes to the preset's trigger words leave your list alone.

:::tip
Trigger words ignore case and allow repeated letters, so `Mirri` also catches `Mirrriii`. Short or
common words can fire by accident; choose distinctive triggers, or use Deliberate Trigger Mode when
a name comes up in normal chat.
:::

## Server skills
<!-- anchor: server-skills -->

Anyone in a server can use `/skill`. Choose a skill, optionally choose a persona, and enter
`input` if you want to give the skill a topic or some text. For example, try
`/skill skill:Hot Take input:pineapple on pizza` with two different personas.
The skill guides one public reply in the current channel. The same channel rules, persona
restrictions, cooldowns, and quotas apply as for `/respond`.

By default, everyone in the channel sees a notice when someone runs `/respond` or `/skill`.
In `/config`, open **Behavior** > **Notice Behavior** > **Edit Notice Visibility** and
uncheck **/respond and /skill notices** to show the notice only to the person who ran the
command. The persona's reply stays public. When a persona chooses a skill on its own,
there's no separate start notice.

New servers start with **Catch Me Up**, **Explain Like I'm Five**, **Devil's Advocate**, and
**Fact Check**.
You can edit or remove any of them.

With `Manage Server`, open `/skills manage` to preview saved prompts and manage up to 50 skills,
including the starters.

- Choose `+ Add Skill` in the menu and give the skill a unique name and a prompt. For example, name it
  **Translator** and enter `Translate {input} into English. Keep the original tone.`
  Running `/skill skill:Translator input:bonjour` puts `bonjour` where you wrote `{input}`.
  If you skip the input, the placeholder becomes empty. If the prompt has no placeholder,
  the input goes after the prompt.
- Leave `When to Use` blank to keep a skill manual. Fill it in to let the persona choose
  it during a reply, for example, `When someone asks for an English translation.`
  This requires a model with tools enabled. [Deliberate Tool Mode](/features/capabilities/tools-and-extensions/deliberate-tool-mode/)
  can further restrict when the tool is available. A reply can use one skill.
- `Remove Skill` asks for confirmation before removing the selected skill for everyone.
  To restore it later, you need a configuration export that includes it.

Prompts and inputs can each be up to 2,000 characters. If you repeat `{input}`, the filled
prompt must fit in 4,000 characters. Keep secrets out of skills and inputs. The model receives
the instructions and may include them in its reply.

## Hands-Free Chatting

You can let TomoriBot join or start conversations without being directly mentioned:

- **Auto-Trigger Channels**: in `/config` > `Channels` > `Auto-Trigger`, choose which channels trigger automatic responses, assign a persona per channel, and set the activity threshold (how many messages must pass before she replies, or a random range).
- **Random Timer Triggers**: in `/config` > `Behavior` > `Trigger Behavior`, configure timer-based schedules that can start a response after channel inactivity.
- **Natural Nudges**: for personas that start or join conversations on their own based on server activity, see [Natural Nudges](/features/chatting-personality/natural-nudges/).

## Deliberate Trigger Mode
<!-- anchor: deliberate-trigger-mode -->

If a persona's name comes up often in normal conversation, plain trigger words can activate her by accident. Deliberate Trigger Mode prevents accidental activation by ignoring plain trigger words unless prefixed with `@`:

- `@{trigger}` (the trigger word prefixed with `@`), `@TomoriBot` mentions, [replies that trigger her](#how-to-trigger-her), and `/respond` still work.
- Plain trigger words without `@` are ignored.
- A newly welcomed member can answer in the welcome channel without tagging the persona when the welcoming persona sent the previous message.

Server managers toggle the server default in `/config` > `Behavior` > `Trigger Behavior`, and individual members can override it for their own messages in `/personal config` (`off`, `follow`, or `on`).
