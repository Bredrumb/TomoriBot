---
title: "Providers & Models"
sidebar:
  order: 1
---

TomoriBot connects to external AI providers rather than hosting a built-in model. You can
connect hosted services like Google Gemini, OpenRouter, and NovelAI, or point her at local
self-hosted endpoints. You need at least one provider to start chatting.

## Subscription

On hosted TomoriBot installations with Subscription enabled, use `/subscribe` to link your Patreon
membership and view your remaining allowance. A member with Manage Server can choose
`Sponsor this server` in its overview or `+ Sponsor Current Server` under `Sponsored Servers`.
`/providers` also offers sponsorship.
If your Patreon account is connected to a Discord account, that account must be the one running
`/subscribe`. Otherwise TomoriBot refuses the link: run the command from the connected account or
change the connection on Patreon. If your Patreon account has no Discord connection, TomoriBot shows
the Discord account it will link and waits for you to confirm. Confirm only your own account: a link
someone else sent you would give them your allowance. The success page names the Discord account it
linked.
Each server has one active sponsor. `Server already sponsored` is disabled until that sponsorship
is removed. You can sponsor multiple servers; they share your allowance with your personal usage.

## API Keys
<!-- anchor: api-keys -->

Add a provider key during first-time setup with `/setup`, or later from `/providers` by choosing
`+ Add new Provider`. Keys are encrypted at rest, so no one, including server admins, can read
them back.

In `/setup`, choose a hosted provider, a custom endpoint, or User BYOK for a server where members
supply their own providers. Setup saves changes when you finish. Use `/providers` to replace a key;
saved sampler settings are preserved.

Each provider has its own key-generation steps. In `/help`, choose `Setup`, then
`Get an API Key`, and pick your provider for a step-by-step walkthrough, or use these starting points:

| Provider | Notes | Get a key |
|---|---|---|
| Google Gemini | Free tier, runs every feature. Recommended first setup. | [AI Studio](https://aistudio.google.com/apikey) |
| OpenRouter | Paid models through one key. | [OpenRouter keys](https://openrouter.ai/settings/keys) |
| NovelAI | Subscription for storytelling, roleplay, and image generation. | [NovelAI](https://novelai.net/) |
| DeepSeek | Pay-as-you-go reasoning models. | [DeepSeek](https://platform.deepseek.com/api_keys) |
| NVIDIA NIM | Hosted text, embeddings, and image. | [NVIDIA Build](https://build.nvidia.com/) |
| Anthropic | Claude models via the API (not Claude Code). | [Anthropic](https://console.anthropic.com/) |
| Z.ai | GLM family. 🟡 ToS restricts usage to coding and agent scenarios. | [Z.ai](https://z.ai/) |
| Vertex AI | Google Cloud via `gcloud` ADC (best for locally-run or dev setups). | see below |
| Vertex AI Express | Google Cloud API-key BYOK (Preview, Gemini subset). | [Express Mode](https://console.cloud.google.com/expressmode) |
| Custom | Any OpenAI-compatible endpoint (Ollama, vLLM, LiteLLM, …). | see [Custom Endpoints](#custom-endpoints) |

:::caution
Never share your API key with anyone else. Add or replace a custom endpoint's Bearer auth token
from its `Edit Endpoint` action in `/providers`.
:::

An operator can enable automatic removal of unused API keys. If a saved configuration loses its key,
use **Edit** in `/providers` or `/personal providers` to add it again. Saved model settings remain.
Removing a stored key does not revoke it at the provider or erase copies in backups.

Vertex AI authenticates with Application Default Credentials (ADC) rather than a stored secret.
For local hosting, ADC can come from `gcloud`; hosted deployments should use a workload identity
or service account. An AI Studio API key alone does not authenticate full Vertex AI. The selected
Google Cloud project must have billing and the Vertex AI API enabled, and the host identity needs
Vertex access. Whoever hosts TomoriBot can limit Vertex AI to certain servers and users; everyone else
is asked to choose a different provider. The setup guide is available from Google Vertex AI on the
`API Keys` page in `/help`.

Brave Search is separate from your AI provider. Add its key in `/providers` to let her search the web, or
see [Web search](/features/capabilities/tools-and-extensions/web-search/) for other ways to set up search.

## Copy providers between servers
<!-- anchor: copy-providers-between-servers -->

You need `Manage Server` in both servers. In the destination server, run `/copy providers`
and choose the source in `from`. If the server doesn't appear, enter its full server ID.
Select the connections, review the private summary, then confirm. The copy includes your keys,
registered models and saved sampler settings. Built-in models are already available and don't
count toward the registered model total.

If the destination already has a provider or an endpoint with the same label, the command skips
it. Your active models stay selected. To switch, open `/config` and choose **Models**.

Only the person who supplied a key can copy it. For a key saved before ownership tracking,
select the provider in the source server's `/providers` panel, choose `Verify Ownership`, and
enter the existing key or token. For an older endpoint without a token, ask the
[bot host to assign ownership](/self-hosting/maintenance/#assign-provider-ownership).

Verify each backup separately. You can copy backups only with a primary key you also own.
If Tomori can't read a backup key, she skips it and copies the remaining keys you own.

Ownership only controls copying. Managers can still edit, replace or remove connections under
the usual rules. Changing the URL of an authenticated endpoint requires entering its token again.

## Choosing Models

Use `/providers` to manage server credentials, model catalogs, and endpoint registrations.
Use `/config` > `Models` > `Switch Models` to set the server defaults. Both commands require
server management permissions.

Members can set up their own providers and models with `/personal providers` and `/personal config`.
Personal settings follow them across servers; see
[Personalization](/features/knowledge/personalization/#your-own-providers).

New OpenRouter configurations use DeepSeek Flash Latest for chat and Gemini 3.1 Flash Lite for
the vision fallback. Both use OpenRouter credits. Replacing a key preserves your vision selection,
including `- No Model`.

New NVIDIA NIM configurations use Nemotron 3.5 Lightning 30B for chat. It accepts text only;
select a Vision model to read images.

Most features use one model at a time. For [image generation](#choosing-image-models), you can
give Tomori several models to choose from.

- **Text**: the main chat model.
- **Vision**: reads images when the chat model cannot.
- **Embeddings**: powers the [document knowledge base](/features/knowledge/memory/documents/).
- **Decision**: a registered [Decision model](#decision-models). [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) uses it to decide when to join a conversation.
- **Video**: video generation.
- **TTS (Voice Design)**: speaks using a saved voice description.
- **TTS (Voice Clone)**: speaks using a reference sample or provider voice.
- **Speech to Text**: transcribes audio attachments with a hosted transcription model or a custom endpoint. Pick a provider, then its model; `- No Model` stops transcription on the server's key.


:::tip
`- No Model` in the Vision slot does not make a vision-capable chat model blind: it can still read
images directly. The Vision slot provides a separate model for image analysis when the chat model
cannot see images.
:::

Speech has separate voice design and voice clone slots. See
[Voice: TTS & STT](/features/capabilities/media-generation/tts-and-stt/) for setup and provider
support. You can also manage backup keys in `/providers`.

:::tip
Adding one backup key to an AI provider turns on rotation for that provider. Requests rotate across
the primary key and its backups, and a key that hits a rate limit is skipped for 60 seconds.
:::

### Choosing image models
<!-- anchor: choosing-image-models -->

In `/config` or `/personal config`, open `Models` > `Switch Models` > `Change Usable Image Models`.
Check the models Tomori can choose for [images in chat](/features/capabilities/media-generation/image-generation/)
and automatic generation. If the list spans several pages, saving one page leaves the others alone.

Personal choices replace the server's choices separately for [NovelAI](/features/integrations/novelai/#image-generation)
and all other image models. For example, you can use your own NovelAI key and still use the
server's Google models. Servers that require personal keys only offer your own models.

To register another model, select its provider or endpoint in `/providers` or `/personal providers`
and choose `+ Add new Image Model`. In `Purpose/Description`, explain when to choose it in up to
160 characters, such as "Use for editing photos while keeping faces unchanged." The chat model
receives this text, so leave out private details and keys. Check the new model in `Switch Models`
when you want Tomori to choose it herself.

The `model` option on `/generate image` and `/novelai generate image` lets you use a compatible
registered model once, even if it is unchecked. Manual generation prefers a checked default,
then the first checked model for that command. If none are checked, it uses the saved default.

## Decision Models
<!-- anchor: decision-models -->

Decision models answer structured questions, such as yes/no or a choice from a list. They are separate
from the chat model. [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges)
can use one to decide when a persona should join a conversation.

Add a Google key, register an OpenRouter Decision model, or add a compatible custom endpoint in
`/providers`, then select the server's model under `/config` > `Models` > `Switch Models`. Custom services must support System One or OpenAI Decisions compatibility. Register models from the
service's documentation; a successful connection does not verify their capabilities.

## Custom Endpoints
<!-- anchor: custom-endpoints -->

Custom endpoints connect self-hosted or proxy-backed services such as Ollama, LM Studio, vLLM,
ComfyUI, and local speech servers. Register a server endpoint in `/providers` or a personal endpoint
in `/personal providers`.

Give the endpoint a label you will recognize in menus and voice reports. For example, label a
WhisperX server `whisperx`, choose OpenAI-compatible transcription, and enter the model it serves,
such as `large-v3-turbo`. A connection can group models that share one endpoint URL. Custom speech and
transcription endpoints are server-only.

For an OpenAI-compatible text model, choose **Text Request Format** when adding or editing the
model. **Chat Completions** (the default) sends requests to `/chat/completions`. **Responses API**
uses `/responses`. For example, two models can share `https://gateway.example/v1` and one key
while using different formats. The model list alone cannot tell you which routes work. Check that
your service supports the selected format and the combination of tools and reasoning you need.
Tomori never switches formats to retry a request.

**Chat Completion Compatibilities** stay saved while you use Responses and take effect again if
you switch back. Set tool calling, image input and structured output separately for either format.

For setup instructions, see [Local LLM](/self-hosting/local-endpoints/setup-local-llm/),
[ComfyUI](/self-hosting/local-endpoints/setup-comfyui/), and
[ChatMock](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/).

## Supported Providers
<!-- anchor: supported-providers -->

If you do not have the hardware to host your own models, TomoriBot supports a wide range of
cloud services. Not every feature is available on every provider.

### LLM Providers

| Provider | Streaming | Tool Calling | Image Input | Embeddings | Notes |
|---|---|---|---|---|---|
| Google Gemini | ✅ | ✅ | ✅ | ✅ | Free models available |
| OpenRouter | ✅ | ✅ | ✅ | ✅ | Uses OpenRouter credits |
| Anthropic (API) | ✅ | ✅ | ✅ | - | Not Claude Code |
| NovelAI | ✅ | - | - | - | Text models cannot use tools; see [NovelAI](/features/integrations/novelai/) |
| NVIDIA NIM | ✅ | ✅ | ✅ | ✅ | Free models available |
| DeepSeek | ✅ | ✅ | - | - | - |
| Z.ai | ✅ | ✅ | ✅ | - | Free models; 🟡 ToS = coding and agent use only |
| Z.ai Coding | ✅ | ✅ | - | - | Subscription plan |
| Google Vertex AI | ✅ | ✅ | ✅ | ✅ | Includes 'free' Express version |
| Codex CLI (via ChatMock) | ✅ | ✅ | ✅ | - | [Setup](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/) |

### Image Generation

| Provider | Text-to-Image | Image-to-Image | Inpainting | Notes |
|---|---|---|---|---|
| Google | ✅ | ✅ | - | - |
| OpenRouter | ✅ | ✅ | - | - |
| NovelAI | ✅ | ✅ | ✅ | Reference and inpainting support depend on the [model version](/features/integrations/novelai/#image-generation). |
| NVIDIA | ✅ | - | - | Text-to-image only |
| Z.ai | ✅ | - | - | - |

These are default capabilities. In `Image Capabilities`, check only the modes the model and its API
support. These settings determine which options Tomori can use with that model.

For a custom OpenAI-compatible model that generates images through `/chat/completions`, edit the
image model under its endpoint in `/providers` or `/personal providers`. Set `Image Request Format`
to `Chat Completions`. The Images API format converts the selected ratio to pixel dimensions,
such as `1024x1024` for square images. The endpoint may limit which sizes it accepts.

With `Reference image` turned on, the Images API format sends reference images to `/images/edits`
as JSON, the way OpenAI does. A server that accepts reference images only as file uploads cannot
use reference images with this format.

### Video Generation

| Provider | Text-to-Video | Image-to-Video | Notes |
|---|---|---|---|
| Google | ✅ | ✅ | Async polling workflow |
| OpenRouter | ✅ | ✅ | Async polling workflow |
| Z.ai | ✅ | ✅ | Async polling workflow |

### Voice & Audio
<!-- anchor: voice-and-audio -->

| Provider | Text-to-Speech | Speech-to-Text |
|---|---|---|
| ElevenLabs | Voice Clone (`eleven_v4`, `eleven_v4_turbo`, `eleven_v3`, `eleven_multilingual_v2`) | ✅ (`scribe_v3`, `scribe_v2`) |
| Google Gemini | Voice Design | ✅ |
| Vertex AI (standard, global) | Voice Design | ✅ |
| OpenRouter Fish | Voice Clone | No |
| OpenRouter Seed Audio, Qwen-Audio-3.1-TTS Next | Voice Design | No |
| OpenRouter transcription models | No | ✅ |

OpenRouter defaults to Fish S3 Pro for Voice Clone and Seed Audio 1.0 for Voice Design.
To add another model, open OpenRouter in `/providers` or `/personal providers`, choose
`+ Add new Speech Model`, and enter its exact ID from OpenRouter's speech catalog.
Saving selects the model for the mode you choose.

- Choose `Voice Clone` for models that accept a reference recording. Use `Bracket Tags` for
  cues like `[laughs]` or `Bracket + Paired Tags` if the model also accepts
  `<whisper>just these words</whisper>`. Use `Emoji` for emoji cues or `Plain` to remove cues.
- Choose `Voice Design` for models that take a voice description, directions, and script in one
  prompt. A model that expects a preset voice may read the description aloud. Qwen Next and
  models you add share a 1,100-character limit across the whole prompt.

Built-in models use their own markup and require their listed mode.

#### ElevenLabs
<!-- anchor: elevenlabs -->

ElevenLabs provides cloud voices and transcription. Adding its key in `/providers` selects
`eleven_v4` for Voice Clone, and `scribe_v3` for Speech to Text when nothing else transcribes.

| Model | Use |
|---|---|
| `eleven_v4` | Default, acts out bracket cues such as `[whispers]` |
| `eleven_v4_turbo` | Faster and half the credits per character |
| `eleven_v3` | Acts out bracket cues |
| `eleven_multilingual_v2` | Voices tuned before v3. Removes bracket cues before speaking |

| To | Do this |
|---|---|
| Give a persona an ElevenLabs voice | Assign the voice under `/config` > `Persona` > `Voice` |
| Clone a saved voice sample | Assign the sample from the voice library and select ElevenLabs for Voice Clone |
| Import an existing Instant Voice Clone | Select an ElevenLabs Voice Clone model, then open `/config` > `Models` > `TTS Parameters & Voices` > `Import from ElevenLabs` |
| Use your own account | Add a key in `/personal providers` and choose models in `/personal config` |
| Stop requests on the server account | Remove the key in `/providers` |

Cloning a sample creates a voice in the account whose key is in use on the first request. That needs
Instant Voice Cloning and a free voice slot. Personas that share a sample reuse the clone, and the
account owner can download the clip from ElevenLabs. An import needs a clone owned by the workspace's
ElevenLabs account and joins its clips into one library sample, which other Voice Clone models can
also use.

A persona voice from another account uses the server key when server fallback is on. After you
switch to another Voice Clone model, personas keep their ElevenLabs voice if the new model cannot
speak their sample or description.

Local voice engines are covered under [Self-Hosting](/self-hosting/). For built-in web search and
URL reading, see [Tools & Extensions](/features/capabilities/tools-and-extensions/web-search/).
