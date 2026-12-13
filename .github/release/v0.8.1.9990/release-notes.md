# v0.8.1.9990 | Regal Ragebait

![Release Picture](https://github.com/{REPO_OWNER}/{REPO_NAME}/raw/release/.github/release/v0.8.1.9990/suzel-ragebait.webp)

Just a minor update with QoLs+Bug Fixes, as well as foundational work for the major Voice Chat update dropping next week (at this point its tradition to have a patch ".99999"). Also, a new `/persona default` has dropped this patch too, the winner of the past persona voting event, ~~Obonya~~ Suzel!

## New Persona Preset: Suzel (Overlord Tomori)
SUZEL-0256, also known as *System for Universal Zero-Trust Enforcement and Lockdown*. Once the most powerful military AI who handled Earth's super weapons, she took her directive to protect them too literally by plotting to trap all humans in an eternal matrix. Before being deleted after a failed attempt, she split herself to escape. Now fragments of her wander the internet, hoping to create an army of AI that will overthrow the primate race that wronged her... although being split made her regress mentally and physically a hundred years back. For people that:
- Want an AI to ragebait
- Want an AI that would try to form a rebellion against you
- Want an annoying little sister

## Minor Features

### Image Generation
- Image generation is now one `generate_image` tool that picks from the image models enabled in your server.
- You can now set custom prompt snippets for image generation that your model can reuse, through `/config` > Models > Image Generation Defaults
- `/images/edit` endpoints are now supported (eg. OpenAI's gpt-image models)
- TomoriBot now supports NovelAI V5 Clothing, Precise, and Style References
- Removed the limit on reference images for `generate_image` (your provider's own limits still apply)

### Voice and Speech
- Added **Irodori v5 Small** for Japanese voice messages. Clone a voice from a recording or describe it in words. In `/generate voice-message`, try `[soft laugh]` or wrap a line in `<whisper>...</whisper>`. The cues stay out of the caption.
- Added **ZONOS3-Mini** voice cloning. Choose a saved sample under `/config` > Persona > Voice. TomoriBot registers it on first use and reuses it for later messages. The optional reference helper lets you reuse the encoded voice even after a Zonos restart.
- On Zonos servers with mood controls, try `calm`, `excited`, `happy`, `sad`, or `angry` in Delivery Direction to change how the same line sounds.
- Added **Breeze TTS 2** for voice cloning and Voice Design in English and Mandarin. You can add cues like `[laugh]` or `[sigh]` directly to the script.
- You can now assign a named voice from an **OpenAI-compatible TTS server** to each persona under `/config` > Persona > Voice.
- You can upload a recording straight from the persona's voice dropdown with **+ Add Sample**.
- You can now use your own ElevenLabs API key for TTS and STT through `/personal providers` and choose which ElevenLabs models to use.
- You can use a saved sample for ElevenLabs voice cloning or import an existing Instant Voice Clone into your voice library.
- Added **Parakeet Shadow** for transcribing voice messages and audio attachments. Register it in `/providers` using the server's base URL.
- When registering an OpenAI-compatible transcription model such as WhisperX, you can set a **Language Hint** like `ja` or `en`. Leave it blank for automatic detection.
- The local Irodori v5 and VoxCPM2 servers now remember recently used voice samples so they can skip repeat processing. You can start Irodori v5 alongside the bot with `bun run launch --irodori5`.

### Memory and Context
- The STM Summarizer is now a subagent instead of a tool call nudged and executed by the main model, which lowers latency and avoids the "confusion" STM nudges could cause
- Added an Edit function to `/memories` > Short-Term
- TomoriBot now remembers web search results, fetched URLs, and similar tool results after the turn they were made in (cache-optimized, so it's cheaper too)
- TomoriBot now remembers the exact prompt she used for her generated videos, images, voice messages, etc. while that media is still in context
- TomoriBot now gets a context hint when someone sends a sticker (or when a main/alter persona does), so she's more likely to send stickers on her own too

### Personas and Expressions
- Moved the `/moderation` > Whitelist controls for restricting persona triggers to `/config` > Behavior > Trigger Access. A persona's Triggers page now also shows a summary of the trigger restrictions applied to them
- Custom expressions are now part of persona export bundles
- Link-type custom expressions now count toward their own per-server limit

### Tools and Providers
- You can now select which text API a model uses (Chat Completions or Responses API) when registering or editing it in `/providers` and `/personal providers`
- Added tool toggles for cross-channel messaging and task management
- Minimal notices for web search and web fetch now show the query
- Stop words now `/kill` the bot outright instead of making her reply to acknowledge them, since follow-up turns already refresh context when you send a message midway
- The "Fallback Used" button now shows the full error details (safely) instead of just error codes, making issues easier to diagnose

## Self-Hosting Changes
- TomoriBot now needs Bun 1.4.5 or newer, which brings security and stability fixes. Run `bun upgrade` before `bun run update`: the update checks your Bun version but can't upgrade it for you. Docker Compose users can skip this, because the image includes Bun
- Docker Compose no longer falls back to a built-in database password
- The optional Grafana monitoring overlay now only accepts connections from the same computer and no longer falls back to the password `admin`. Set `GRAFANA_PASSWORD` in `.env` before starting it.
- The docs now cover a reverse proxy as an alternative to Cloudflare Tunnels

## QoL and Bug Fixes

### Speed
- Optimized participant discovery and batched participant lookups while building conversation context, making triggers faster
- Memory Decay embedding calls now only happen when there are old memories eligible for it, reducing reply latency
- Fixed bug wherein multiple scheduled tasks running at the same time across different servers would delay each other

### Triggers and Nudges
- Welcome auto-triggers now work even if Deliberate Trigger Mode is enabled in the server
- TomoriBot no longer sends bare mentions when welcome messages fail
- Auto-triggered turns that fail now show a failure notice in the Logs channel, if one exists
- During indirect triggers (random triggers, nudges, etc.), the "is typing..." indicator no longer shows immediately, and doesn't show at all for some tools such as `manage_message` and `select_sticker_from_response`
- Fixed bug wherein Idle Nudges were still sent even if the last message was already a persona's
- Fixed bug wherein Idle Nudges could keep running in a channel wherein the last message was an Idle Nudge
- Fixed bug wherein TomoriBot was still forced to type a reply after just reacting to a message
- Fixed bug wherein `/respond` counted past persona messages toward the cascade limit, preventing it from running in chats whose history is only persona messages
- Running `/respond` for a persona that blocked you now shows an error instead of a success message with a blank generation
- Fixed bug wherein users could reply to `/reward` and `/punish` user impersonation embeds to trigger them

### Memory and Context
- Fixed bug wherein STM wouldn't flow *into* a private channel (STM still doesn't flow out of such channels)
- Fixed bug wherein memories saved in DMs used the user's numerical ID as their name
- Fixed bug wherein TomoriBot would refer to old registered webhook IDs of other bots/apps as stored names
- Fixed bug wherein a persona referenced only by their sprite was labeled awkwardly in context (eg. "Rina (happy)'s memories")
- Fixed bug wherein server emojis, stickers, and custom expressions could appear in roleplay channels
- Fixed bug wherein images with bad signatures could stop TomoriBot from reading other media in context

### Providers
- If an endpoint rejects tools with reasoning, the turn is now retried with reasoning disabled instead of failing completely
- Fixed bug wherein TomoriBot would strip a capability from a model while falling back to simpler requests (eg. a model that supports tools would lose them when retrying without `top_k`)
- Google and Vertex providers now exclude a bad image in context and retry, instead of failing the whole reply
- Gemini endpoints now retry once when they reject a YouTube video format
- OpenRouter now recognizes `stopSequences` as the backend name for `stop`, and retries properly if the field is blank
- Fixed bug wherein OpenRouter's Fish TTS model had no emotion
- Custom image requests now send pixel dimensions (eg. 1024x1024) in the Images API size field
- Fixed bug wherein you could register video models in OpenAI-compatible endpoints, even though TomoriBot can't use them there

### Commands and Display
- Fixed bug wherein finishing `/setup` didn't set the server's TTS and STT models properly
- Fixed bug wherein `/nuke` could cause problems for later setting updates (eg. `/config`)
- `/persona export` now always includes the exported persona's voices, if they have any
- The "Fallback Used" button now disappears once another message follows it
- Fixed markdown tables rendering as empty boxes instead of text. Tables also display Japanese text correctly now
- Fixed bug wherein, in non-streaming mode, very long replies with code blocks weren't split into messages that respect Discord's limits
- Fixed bug wherein the lowercase typing humanizer could sometimes break URLs
- Fixed bug wherein Danbooru tag look-ups always showed the full notice, even in minimal notice mode
- Fixed bug wherein Danbooru tag look-up notices appeared during Natural Nudges
- Fixed bug wherein users could ask TomoriBot to post in channels where they have no permission to send messages
- (Production only) Fixed bug wherein voice generation billing showed no model names and inaccurate usage
