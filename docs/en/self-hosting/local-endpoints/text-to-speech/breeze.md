---
title: "Breeze TTS 2 (C++)"
---

[Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp) clones and designs voices in English and Mandarin, and streams speech in voice calls. The [model license](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE) covers research and non-commercial self-hosting.

## Start the server

1. Download the Windows or Linux Vulkan build from the [releases page](https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases) and extract it.
2. Download `breeze-tts-2-q4_k.gguf` from the [GGUF files](https://huggingface.co/HoppouAI/Breeze-TTS-2.cpp/tree/main) into the folder containing `breeze-server`. Q4_K needs about 3 GB of VRAM and Q8_0 about 4 GB.
3. Start the server in that folder:

```powershell
.\breeze-server.exe breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

```sh
./breeze-server breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

The server uses Vulkan on NVIDIA, AMD, and Intel GPUs. Add `--cpu` to force CPU inference. For a development bot on the same host, add `127.0.0.1:8137` to `ALLOW_PRIVATE_NETWORK`.

The server has no authentication or rate limiting, so put it behind an authenticated reverse proxy for a remote bot. Forward only `GET /health` and `POST /v1/audio/speech`. With the [Cloudflare Tunnel TTS profile](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/), set the TTS path to `^/(health|v1/audio/speech)$`.

## Register Breeze

1. In `/providers` or `/personal providers`, choose `Add New Custom Endpoint`. Enter the server root URL (or the proxy's, with its auth token) and choose `Breeze TTS 2 (C++)` under `API Compatibility`.
2. Add a `Speech` model. Leave `Voice Source Mode` on `Auto` for both cloning and voice design, or choose one mode to leave the other for another engine.
3. Assign a sample or voice description under `/config` > `Persona` > `Voice`. For calls, follow [Set Up Voice Chat](/features/capabilities/voice-chat/setup/).

With a personal registration, choose the endpoint in the `model` option of `/generate voice-message` and attach `voice_sample` or `voice_design` in the same command.

## Clone a voice and direct delivery

Breeze needs a clean reference clip and its exact transcript. Enter the transcript when you add the sample to the library or when `/generate voice-message` asks for it. Without a transcript, TomoriBot uses the persona's next voice source.

Add sounds with `[laugh]`, `[sigh]`, `[cough]`, or `[clears throat]` in English, or `[笑]`, `[叹气]`, `[咳嗽]`, or `[清嗓子]` in Mandarin. To direct a whole line, write it in `Delivery Direction`, such as `Whisper the whole sentence softly`, and keep only the dialogue in the script.

When Breeze is busy, calls retry twice and voice messages retry for about 16 seconds.
