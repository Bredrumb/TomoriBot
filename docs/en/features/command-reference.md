---
title: "Command Reference"
sidebar:
  order: 6
---

<!--
  GENERATED FILE: do not edit by hand.
  Run `bun run generate-command-reference` from the repository root.
-->

Every slash command currently registered by TomoriBot, generated from the same command builders and English locale descriptions used for Discord registration.

Top-level command groups: **48**. Runnable slash commands: **101**.

## `/booru`

Find existing anime art

| Command | Summary |
|---|---|
| `/booru search` | Post random well-rated Danbooru images for one or two tags |

## `/comment`

Send a comment embed visible in chat but invisible in context.

| Command | Summary |
|---|---|
| `/comment` | Send a comment embed visible in chat but invisible in context. |

## `/compact`

Summarize the recent conversation into a compact system memory.

| Command | Summary |
|---|---|
| `/compact` | Summarize the recent conversation into a compact system memory. |

## `/conditioning`

Manage persistent reward and punishment conditioning memories.

| Command | Summary |
|---|---|
| `/conditioning manage` | Manage injected conditioning history across all personas in this server. |
| `/conditioning remove` | Remove conditioning entries across every persona in this server. |

## `/config`

Configure persona, behavior, channel, permission, and model settings.

| Command | Summary |
|---|---|
| `/config` | Configure persona, behavior, channel, permission, and model settings. |

## `/context`

See how much of the model's context window a persona's prompt fills in this channel.

| Command | Summary |
|---|---|
| `/context` | See how much of the model's context window a persona's prompt fills in this channel. |

## `/contribute`

Find the source code and ways to help build TomoriBot.

| Command | Summary |
|---|---|
| `/contribute github` | Get the GitHub repository link and learn how to contribute to TomoriBot. |

## `/copy`

Copy your connections between servers you manage.

| Command | Summary |
|---|---|
| `/copy providers` | Copy selected providers and endpoints you own into this server. |

## `/donate`

Support TomoriBot's development and hosting costs.

| Command | Summary |
|---|---|
| `/donate kofi` | Support TomoriBot development through Ko-fi donations. |

## `/export`

Export server settings or memories to a file.

| Command | Summary |
|---|---|
| `/export config` | Export this server's settings to a file. |
| `/export memories` | Export server memories and lorebooks to a file. |

## `/expressions`

Teach TomoriBot when to use this server's custom emojis and stickers.

| Command | Summary |
|---|---|
| `/expressions initialize` | Analyze and classify all custom emojis and stickers using AI vision |
| `/expressions manage` | Manage emojis, stickers, custom expressions, and persona access. |

## `/generate`

Generate AI images, videos, and voice messages.

| Command | Summary |
|---|---|
| `/generate image` | Generate an AI image from your own prompt or the current channel scene |
| `/generate scene` | Generate a short scripted text scene between selected personas. |
| `/generate video` | Generate an AI video using Google Gemini Omni, OpenRouter, or Z.ai |
| `/generate voice-message` | Speak a message with a voice you pick |

## `/help`

Browse setup, features, providers, memory, behavior, tools, media, and integration guides.

| Command | Summary |
|---|---|
| `/help` | Browse setup, features, providers, memory, behavior, tools, media, and integration guides. |

## `/impersonate`

Impersonate personas, users, or inject system prompts.

| Command | Summary |
|---|---|
| `/impersonate persona` | Send a message as one of this server's personas. |
| `/impersonate system` | Inject a system message into the conversation context. |
| `/impersonate user` | Have the bot write and send a message as if it were that member. |

## `/import`

Import server settings or memories from a file.

| Command | Summary |
|---|---|
| `/import config` | Import a server configuration file. |
| `/import memories` | Import a server memory file. |

## `/kill`

Immediately stop the current stream and clear queued responses in this channel.

| Command | Summary |
|---|---|
| `/kill` | Immediately stop the current stream and clear queued responses in this channel. |

## `/learn`

Learn, extract, and ingest conversation history into memory.

| Command | Summary |
|---|---|
| `/learn history` | Extract knowledge from this channel's message history using AI. |

## `/legal`

View TomoriBot's terms of service, privacy policy, and license.

| Command | Summary |
|---|---|
| `/legal license` | View TomoriBot's open-source license |
| `/legal privacy-policy` | View TomoriBot's Privacy Policy |
| `/legal terms-of-service` | View TomoriBot's Terms of Service |

## `/matrix`

Link Discord channels to Matrix rooms for bidirectional relay.

| Command | Summary |
|---|---|
| `/matrix link` | Link a Discord channel to a Matrix room for bidirectional relay |
| `/matrix unlink` | Remove the Matrix bridge link from a Discord channel |

## `/memories`

Inspect and manage server memories, documents, lorebooks, and short-term memory.

| Command | Summary |
|---|---|
| `/memories` | Inspect and manage server memories, documents, lorebooks, and short-term memory. |

## `/moderation`

Manage member permissions, the user blacklist, and generation quotas.

| Command | Summary |
|---|---|
| `/moderation` | Manage member permissions, the user blacklist, and generation quotas. |

## `/novelai`

Configure NovelAI text and image generation for this server.

| Command | Summary |
|---|---|
| `/novelai generate image` | Generate a NovelAI image using imageboard-style tags and an optional character reference. |
| `/novelai usage` | Show this server's NovelAI Opus generation usage meter (Manage Server required). |

## `/nsfw`

Age-restricted commands and settings.

| Command | Summary |
|---|---|
| `/nsfw jailbreaks` | Manage optional jailbreak behaviors for my prompts on this server. |
| `/nsfw persona default` | Apply an NSFW preset personality configuration |
| `/nsfw persona import` | Import a persona from a PNG, JSON, or CHARX file, including NSFW personas |

## `/nudge-studio`

Choose which idle nudges I use in this server, and write your own.

| Command | Summary |
|---|---|
| `/nudge-studio` | Choose which idle nudges I use in this server, and write your own. |

## `/nuke`

Completely wipe all server data. Requires re-running /setup afterwards.

| Command | Summary |
|---|---|
| `/nuke` | Completely wipe all server data. Requires re-running /setup afterwards. |

## `/overrides`

Find and remove channel and persona overrides for this server.

| Command | Summary |
|---|---|
| `/overrides` | Find and remove channel and persona overrides for this server. |

## `/persona`

Manage personality presets

| Command | Summary |
|---|---|
| `/persona create` | Create a simple personality preset manually |
| `/persona default` | Apply a preset personality configuration |
| `/persona export` | Export a persona as a PNG card, raw JSON, or ZIP bundle with media |
| `/persona generate` | AI-powered personality generation (requires a compatible provider) |
| `/persona import` | Import a persona from a PNG, JSON, CHARX, or TomoriBot ZIP bundle |
| `/persona remove` | Remove an alter persona from the server |
| `/persona replace` | Replace a persona's character while preserving its identity and memories |

## `/personal`

Manage your personal settings

| Command | Summary |
|---|---|
| `/personal config` | Manage your personal preferences, privacy, models, and profile. |
| `/personal export config` | Export personal settings to a file. |
| `/personal export memories` | Export personal memories for one persona, all personas or just your global memories. |
| `/personal import config` | Import personal settings from a file. |
| `/personal import memories` | Import personal memories from a file. |
| `/personal language` | Choose the language TomoriBot speaks to you in. |
| `/personal memories` | Manage your personal long-term memories and short-term conversational context. |
| `/personal message-proxy` | Choose a supported message proxy service for your account. |
| `/personal nuke` | Erase your data in every server and your DM setup (personas, memories, documents, prompts, keys). |
| `/personal providers` | Manage your personal provider credentials, endpoints, and model catalogs. |
| `/personal reset config` | Reset personal settings and clear channel spotlights. Keep memories and providers. |

## `/ping`

Check the bot's latency.

| Command | Summary |
|---|---|
| `/ping` | Check the bot's latency. |

## `/providers`

Add, view, edit, and remove provider credentials, endpoints, and model catalogs.

| Command | Summary |
|---|---|
| `/providers` | Add, view, edit, and remove provider credentials, endpoints, and model catalogs. |

## `/punish`

Punish me with playful interactions.

| Command | Summary |
|---|---|
| `/punish bite` | Give me a playful bite! |
| `/punish bonk` | Give me a bonk on the head! |
| `/punish jail` | Make a playful arrest. Server managers can add hours to silence a persona. |
| `/punish pinch` | Give me a pinch! |
| `/punish spank` | Give me a playful spank! |
| `/punish squeeze` | Give me a squeeze! |

## `/quota`

Manage generation quota resets.

| Command | Summary |
|---|---|
| `/quota reset global` | Reset the server-wide generation quota pool. |
| `/quota reset user` | Reset daily quota usage for a user. |

## `/refresh`

Clear conversation history (this channel only).

| Command | Summary |
|---|---|
| `/refresh` | Clear conversation history (this channel only). |

## `/reset`

Reset server configuration to defaults.

| Command | Summary |
|---|---|
| `/reset config` | Reset this server's configuration to database defaults. |

## `/respond`

Manually trigger response to the latest message in this channel.

| Command | Summary |
|---|---|
| `/respond` | Manually trigger response to the latest message in this channel. |

## `/reward`

Reward me with fun interactions.

| Command | Summary |
|---|---|
| `/reward feed` | Feed me a delicious snack! |
| `/reward headpat` | Give me a headpat! |
| `/reward hug` | Give me a hug! |
| `/reward kiss` | Give me a kiss! |
| `/reward pardon` | Pardon a member for fun. Server managers can release a jailed persona early. |
| `/reward tickle` | Tickle me! |

## `/roll`

Roll dice for tabletop games and roleplay.

| Command | Summary |
|---|---|
| `/roll` | Roll dice for tabletop games and roleplay. |

## `/scheduled-task`

Manage scheduled tasks and reminders.

| Command | Summary |
|---|---|
| `/scheduled-task edit` | Edit a scheduled task or reminder. |
| `/scheduled-task remove` | Remove a scheduled task or reminder. |

## `/setup`

Start the initial setup process. Configure AI provider and personality.

| Command | Summary |
|---|---|
| `/setup` | Start the initial setup process. Configure AI provider and personality. |

## `/skill`

Run a saved server skill on the recent conversation.

| Command | Summary |
|---|---|
| `/skill` | Run a saved server skill on the recent conversation. |

## `/skills`

Manage saved prompts for this server. Requires Manage Server.

| Command | Summary |
|---|---|
| `/skills manage` | View, add, edit, or remove skills for this server. |

## `/stats`

View usage statistics

| Command | Summary |
|---|---|
| `/stats generate persona` | Generate your Persona Affinity card with one persona. |
| `/stats generate personal` | Generate your Personal Wrapped card. |
| `/stats generate server` | Generate this server's Server Leaderboard card. |
| `/stats persona` | View a persona's usage statistics on this server. |
| `/stats personal` | View your own usage statistics. |
| `/stats server` | View server-wide usage statistics. |

## `/status`

Show current personal, server, or persona status.

| Command | Summary |
|---|---|
| `/status` | Show current personal, server, or persona status. |

## `/support`

Get help, report bugs, and join the TomoriBot community.

| Command | Summary |
|---|---|
| `/support discord` | Get the official Discord server link for bug reports, feedback, and community chat. |

## `/tool`

Utility actions for conversation context, prompts, and diagnostics.

| Command | Summary |
|---|---|
| `/tool delete turn` | Delete the last persona's turn from the channel. |
| `/tool estimate cost` | Estimate API costs for paid AI providers |
| `/tool prompt snapshot` | Reconstruct a persona's current prompt and export it to a file for debugging. |

## `/troubleshoot`

Get help with something TomoriBot did.

| Command | Summary |
|---|---|
| `/troubleshoot chat` | Make a private file about a recent chat problem. |

## `/update`

View the latest TomoriBot release notes

| Command | Summary |
|---|---|
| `/update` | View the latest TomoriBot release notes |

## `/voice`

Join a voice channel and talk with me by voice (experimental).

| Command | Summary |
|---|---|
| `/voice join` | Start a voice call or move the active call |
| `/voice leave` | End the active call as a participant or moderator |
| `/voice refresh` | Clear the conversation history for your active voice call |
| `/voice say` | Type a voice chat turn without using your microphone |
