---
title: "Breeze TTS 2 (C++)"
---

[Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp) clones and designs voices in English and Mandarin. You can add sounds such as a laugh inside the script or describe the delivery separately. The [model license](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE) covers research and non-commercial self-hosting.

## Start the server

1. Download the Windows or Linux Vulkan build from the [releases page](https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases). Extract it and use the folder containing `breeze-server`.
2. Download `breeze-tts-2-q4_k.gguf` from the [GGUF files](https://huggingface.co/HoppouAI/Breeze-TTS-2.cpp/tree/main) into the same folder. The upstream guide estimates about 3 GB of VRAM for Q4_K and about 4 GB for Q8_0.
3. Start the server in that folder.

```powershell
.\breeze-server.exe breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

```sh
./breeze-server breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

The prebuilt server uses Vulkan on supported NVIDIA, AMD, and Intel GPUs. Add `--cpu` to force CPU inference. If TomoriBot runs on the same host in development, include `127.0.0.1:8137` in `ALLOW_PRIVATE_NETWORK` and register `http://127.0.0.1:8137`.

For a remote bot, put Breeze behind an authenticated reverse proxy. The server itself has no authentication or rate limiting. Forward `GET /health` and `POST /v1/audio/speech`. If you use the [Cloudflare Tunnel TTS profile](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/), change the TTS path to `^/(health|v1/audio/speech)$` for Breeze. Use the proxy's root URL and enter an auth token if the proxy requires one.

## Register Breeze

1. In `/providers` or `/personal providers`, choose `Add New Custom Endpoint`. Enter the server root URL and choose `Breeze TTS 2 (C++)` under `API Compatibility`.
2. On that connection, add a `Speech` model. Leave `Voice Source Mode` on `Auto` to use both cloning and voice design, or choose a single mode to reserve the other for another engine.

For a server registration, adding the speech model activates the modes it supports. Switch engines under `/config` > `Models` > `Switch Models`. Assign a sample or a voice description under `Persona` > `Voice` for automatic voice replies.

For a voice call, assign the sample or description to the main persona and follow the [voice call setup](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). Breeze streams speech in `Default` and `Minimal` calls.

For a personal registration, select the endpoint in the `model` option of `/generate voice-message` and provide `voice_sample` or `voice_design` in the same invocation. The server's stored persona voice materials stay with the server's configured speech target.

## Clone a voice and direct delivery

Breeze uses a clean reference clip and its exact transcript. Enter the transcript when you add a sample to the server library or when the `/generate voice-message` form opens for an uploaded clip.

If the saved sample has no transcript, TomoriBot uses the next available persona voice source. When Breeze is busy, calls retry twice and voice messages retry for up to about 16 seconds.

Use `[laugh]`, `[sigh]`, `[cough]`, or `[clears throat]` in an English script. In Mandarin, use `[笑]`, `[叹气]`, `[咳嗽]`, or `[清嗓子]`. For delivery across the whole line, use `Delivery Direction`. For example, enter `Whisper the whole sentence softly` there and put only the dialogue in the script.
