---
title: "Built-in tools"
sidebar:
  order: 0
---

Tools depend on the active provider and model supporting tool calling. Many are gated behind
a feature flag (`/config` > Plugins > Available Tools), a Discord permission, a model capability, or an
optional API key.

:::tip
If a capability seems unavailable, ask her why. She can report the server's feature flags and
whether the active model supports tool calling, which usually names the setting to fix.
:::

| Tool | Prompt macro | Requires | What it does |
|---|---|---|---|
| Review capabilities | `{capabilities_tool}` | - | Check current chat abilities, commands, or settings before answering. |
| Use a server skill | - | A skill with **When to Use** filled in | Choose one saved prompt to guide the current reply. You can also pick a skill yourself with `/skill`. |
| Manage long-term memory | `{memory_tool}` / `{memory_update_tool}` | `self_teaching_enabled` | Save, correct, or remove a server fact or personal memory. |
| Manage task | `{task_tool}` / `{task_update_tool}` | `task_management_enabled` | Schedule, edit, or cancel reminders and self-tasks (see [Scheduled Tasks](/features/capabilities/scheduled-tasks/)). |
| Cross-channel message | `{cross_channel_tool}` | `cross_channel_messaging_enabled` + requester can post there | Act in another channel or thread, with an optional report-back. |
| Create thread | `{create_thread_tool}` | `thread_creation_enabled` + thread perms (the requester's too, for another channel) | Open a public thread and post its starter message. |
| Roll dice | - | `dice_rolling_enabled` | Roll dice publicly and use the returned result in roleplay. |
| Select sticker | `{sticker_tool}` | `sticker_usage_enabled` | Add a matching server sticker or custom expression to a reply. |
| Manage message | `{manage_message_tool}` / `{message_interaction_tool}` | Varies by action | Reply to recent messages. React when emoji usage is enabled. Pin, edit, or delete when message management is enabled. Pinning needs `Manage Messages`. |
| Block / unblock user | `{block_user_tool}` / `{unblock_user_tool}` | `user_blocking_enabled` | Persona-scoped mute/block of a user (does not touch memories). |
| Peek profile picture | `{profile_picture_tool}` | vision model or `vision_llm` | Inspect a user's or the persona's avatar. |
| Read document | `{document_tool}` | - | Extract text from a PDF or any UTF-8 text file: source code (`.py`/`.ts`/`.rs`/…), `.json`, `.yaml`, `.md`, `.txt`, and any non-binary attachment. |
| Reveal message metadata | `{message_metadata_tool}` | - | Annotate recent turns with handles and timestamps for precise targeting. |
| Process YouTube video | `{youtube_tool}` | model with video support | Analyze a specific YouTube link on demand. |
| Motion Viewer | `{motion_viewer_tool}` | `motion_viewer_enabled` + image support in the chat model or a separate vision model | Inspect an animated GIF or sample a video attachment as timestamped images. |
| Analyze image | `{image_analysis_tool}` | configured `vision_llm` | Delegate image understanding to a separate vision model. |
| Generate image / anime image | `{image_generation_tool}` / `{anime_image_generation_tool}` | `imagegen_enabled` + capable provider | Generate or edit images (see [Media Generation](/features/capabilities/media-generation/image-generation/)). |
| Danbooru tag lookup | `{tag_search_tool}` | `danbooru_enabled` | Turn character names, nicknames, and tag guesses into exact Danbooru tags (see [Danbooru Tag Lookup](/features/capabilities/tools-and-extensions/danbooru/)). |
| Danbooru art search | `{booru_post_search_tool}` | `danbooru_enabled` | Post up to 4 existing Danbooru images for 1 or 2 tags (see [Art Search and Post Reading](/features/capabilities/tools-and-extensions/danbooru/#art-search-and-post-reading)). |
| Danbooru post read | - | `danbooru_enabled` | Read the grouped tags of one Danbooru post from its ID or link. |
| Generate voice message | `{voice_message_tool}` | Speech model + persona voice + `voice_message_enabled` | Send a spoken Discord voice reply. |

### Motion Viewer
<!-- anchor: motion-viewer -->

Attach a GIF or video and ask Tomori about the movement. Models with native video support keep their
usual video input. Otherwise, Motion Viewer samples the video into contact sheets. Each tile has a
timestamp. The samples omit audio and can miss brief actions between frames.

If your chat model accepts images, it receives the samples directly. For a text-only model, choose
a vision model under `/config` > `Models` > `Switch Models`. Tomori sends the samples and timestamps in one
request to that model and gives the chat model its description. This extra request can incur a charge
from your vision provider. Without either image input or a vision model, Motion Viewer is unavailable.

With `Manage Server`, open `/config` > `Plugins` > `Motion Viewer` to adjust the sampling settings.
Turn the tool on or off under `/config` > `Plugins` > `Available Tools`.

| Setting | Default | Effect |
|---|---|---|
| Input file limit | Host default (normally 25 MB) | Largest GIF or video the viewer will open. Leave blank to follow the host default, or enter a size within the displayed host limit. |
| GIF output | Individual frames | Sends up to 10 stills with their start and end times. Choose the grid to use the same image budget as videos. |
| Grid resolution | 1280 px | Maximum length of the longest edge of a whole contact sheet. |
| Frames per grid | 9 | Maximum number of tiles sharing one sheet. Fewer tiles leave more room for each picture. |
| Grids per upload | 2 | Caps the number of sheets sent to the model for one attachment. |

The default budget fits up to 18 video frames. At 6 Mbps, 25 MB holds about
35 seconds, with a sample about every 1.9 seconds. A recording at the same resolution can have a
different bitrate and duration. If a clip exceeds the limit, upload a shorter excerpt or a
smaller copy. Very large frame dimensions or a slow decode can also stop processing.

### Conditional prompt blocks
<!-- anchor: conditional-prompt-blocks -->

Use [tool macros](/features/prompt-macros/#tool-macros) to insert function names into
saved instructions. Use [conditional blocks](/features/prompt-macros/#conditional-prompt-blocks)
to include those instructions only when a tool or capability is available.
