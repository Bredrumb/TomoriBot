---
title: "Server Moderation"
sidebar:
  order: 2
---

TomoriBot provides server managers with fine-grained control over usage, costs, permissions,
and channels through `/moderation` and `/config`. Most of these controls require the
`Manage Server` permission. For a complete list of commands, see the
[Command Reference](/features/command-reference/).

## Cost control: Quotas
<!-- anchor: cost-control-quotas -->

Generation costs money, whether paid from your provider account or by your members. Quotas cap
usage per user and server-wide:

- **Configure limits**: in `/moderation` > Quotas, configure daily per-user limits and
  server-wide reset pools for text, image, and video generation. Set a per-user limit to `0`
  for unlimited.
- **Manual resets**: run `/quota reset user` to clear a member's daily usage, or
  `/quota reset global` to reset the entire server's pool.

Server-wide pools reset automatically on a configurable interval in days.

What counts:

- **Text** counts replies, not cost. Each message the bot answers uses one unit, however many tool steps the
  answer takes, even if it sends no text or someone stops it with `/kill` once the model has started answering.
  A message whose model request fails outright, or that is stopped before the model answers, is refunded. Each run of a member's scheduled task uses one of that member's units.
- **Images and videos** use a unit once the provider accepts the request, even if the result is killed or too
  large to post, because the provider still bills it.

## User BYOK (bring your own key)
<!-- anchor: user-byok-bring-your-own-key -->

In `/moderation` > Member Access, you can control whether members may use server-funded AI:

- **Server Models Allowed** (default): members use server-configured providers.
- **Personal Providers Required**: members must configure their own API keys via
  `/personal providers`. The server pays nothing for member-initiated messages or members' scheduled
  tasks. Server-initiated actions (such as automated greetings) still use the server provider.

Members configure their personal providers under
[Personalization](/features/knowledge/personalization/#your-own-providers).

You can also bootstrap a server without a server-side text provider by choosing `User BYOK`
during `/setup`.

## Trigger access

Open `/config` > `Behavior` > `Trigger Access` to choose who can trigger TomoriBot and where.

- **Channels** limits replies to the channels you choose. You can also override the server cooldown for each channel.
- **Personas** limits a persona to selected text or voice channels. If you restrict the main persona,
  include each regular voice channel where members can start a call. The server must also allow those channels.
- **Roles** lets members with any one of the selected roles trigger replies.

An empty list adds no restriction. If you allow only `#chat` and the `Readers` role, members need
that role and must be in `#chat`. A persona limited to `#games` cannot reply until the two lists share a channel.

Check a persona's effective limits under `/config` > `Persona` > `Triggers`. For a server summary
and the default cooldown, open `/config` > `Behavior` > `Trigger Behavior`.

## Learning & privacy controls

- **Member permissions**: in `/moderation` > Member Access, click `Edit Permissions` to control
  whether members without `Manage Server` can manage server memories, inspect prompt snapshots,
  or export personas. Server memory teaching is disabled by default and
  lets members view their own memories, add new ones, and edit or remove their own. When disabled,
  only members with `Manage Server` can view or manage server memories. Viewing and managing documents and
  lorebooks requires `Manage Server`.
- **Persona exports**: disabled by default for members without `Manage Server`. Enable `Persona Exports`
  in `/moderation` > `Member Access` > `Edit Permissions` to let members use every `/persona export`
  format. This includes bundles with sprites, character references, and optionally the assigned voice
  audio and transcript. Successful exports are always public in the channel. Members denied access
  receive a private reply directing them to a server manager. Managers can export regardless of this setting.
- **User Blacklist**: in `/moderation` > User Blacklist, choose members for TomoriBot to ignore
  completely. Blacklisted members cannot trigger her or run commands, and their messages never
  reach prompt context. You can also set persona-specific member blocks.
- **Channel Rules**: in `/config` > `Channels` > `Channel Rules`, mark public text channels private
  or add cross-channel tool blocklists. Restricted Discord channels are private automatically.
  Private channels have no thought logs or incoming cross-channel tools, including peeks, thread
  creation, and scheduled tasks from other channels. Their STM cannot leave unless
  `Private-Channel STM Sharing` is `Allowed`, but they still recall STM from public channels. You
  can still ask the bot to work within a private channel or dispatch work outward; an outward task
  can include information from your conversation.

`/config` requires `Manage Server` in servers, including viewing persona attributes, sample dialogues,
sprites, and short-term memory. Persona attributes and sample dialogues can only be edited by server
managers. DM owners retain access to their own workspace. The export permission grants access to
`/persona export`; it does not grant access to `/config` or its `Export Sprites` button. Full prompt
downloads use the separate `Prompt Snapshots` permission.

Automatic privacy checks role permissions: `@everyone` must be able to view the channel,
and no role may have an explicit `View Channel` deny. Individual member overwrites do not affect
this classification. Servers with verification roles or view-denying restriction roles can therefore
have channels marked private even when ordinary
members can read them. The panel distinguishes automatic privacy from manual selections. Removing
a manual selection cannot override Discord restrictions.

## Transparency: Thought logs

In `/config` > Channels > Logs & Welcome, click `Set Log Channel` to designate a channel where
TomoriBot posts her internal reasoning, fallback notices, and successful tool calls. When an
automatic reply (a welcome, reminder, nudge, timer, or auto-trigger channel reply) fails on every model, she posts
the failed models here instead of an error in the chat, at most once every 10 minutes. The notice offers the same
`What You Can Do` and `Show Full Error` buttons that error would have shown in the chat. This is
useful for auditing what she is doing, including which trigger exposed a tool in
[Deliberate Tool Mode](/features/capabilities/tools-and-extensions/deliberate-tool-mode/).

The log uses the same role-based privacy check as STM. Activity in private channels and their
threads stays out of the log. The log channel must be in the same server.

:::tip
The log channel can be restricted to your moderation team while receiving activity from channels
open to every role.
:::

## Welcome Greetings

In `/config` > Channels > Logs & Welcome, configure automated greetings for new members in a
chosen channel. TomoriBot waits until the new member completes Discord's rules screening and
onboarding before sending the greeting. If a member leaves before finishing screening, no greeting
is sent. Click `Clear Welcome` on that same page to disable greetings.

The welcome prompt receives the member's roles after onboarding, so you can ask TomoriBot to greet
them in the language named by a role. Partial and Full privacy hide those roles from TomoriBot.

:::tip
Use the `Welcome prompt` to introduce new members to your server's rules. Include the rules or
point to your rules channel, for example: "Welcome them and remind them to read #rules."
:::
