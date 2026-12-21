---
title: "Cohere Transcribe Transcription"
sidebar:
  order: 4
aiGenerated: true
---

Run fast speech-to-text for TomoriBot with [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), a small open-weight model.

TomoriBot connects to it through the OpenAI-compatible audio transcription endpoint (`POST /v1/audio/transcriptions`) that Cohere's vLLM image serves.

## Requirements

- An NVIDIA GPU with Docker and the NVIDIA Container Toolkit. The vLLM image has no CPU mode.
- Speech in one of its 14 languages: Arabic, Chinese (Mandarin), Dutch, English, French, German, Greek, Italian, Japanese, Korean, Polish, Portuguese, Spanish, or Vietnamese.

## Setup

Start the server with Cohere's vLLM image:

```bash
docker run -d --name cohere-asr --gpus all --ipc host -p 8000:8000 \
  -v ~/.cache/huggingface:/root/.cache/huggingface \
  -e VLLM_USE_V2_MODEL_RUNNER=1 \
  -e VLLM_MAX_AUDIO_DECODE_DURATION_S=4000 \
  -e VLLM_MAX_AUDIO_CLIP_FILESIZE_MB=700 \
  -e VLLM_MAX_AUDIO_DECODE_BYTES=536870912 \
  vllm/vllm-openai:cohere-asr-v2 \
  CohereLabs/cohere-transcribe-2.0-nano-vllm \
  --served-model-name cohere-transcribe-2.0-nano \
  --trust-remote-code \
  --gpu-memory-utilization 0.9
```

The first start downloads the model. Run `docker logs -f cohere-asr` and wait for `Application startup complete`. The endpoint URL is the server root, such as `http://127.0.0.1:8000`.

`--gpu-memory-utilization` is the share of GPU memory vLLM reserves. Lower it, for example to `0.3`, when the same GPU also runs your chat or TTS model.

## Register in TomoriBot

Run `/providers`, choose `Add New Custom Endpoint`, and use the transcription API compatibility:

- API Compatibility: `openai-compatible-transcription`
- `endpoint_url`: your server root

After saving the connection, select it and use its model dropdown to add `cohere-transcribe-2.0-nano` as a Transcription model. Set `Language Hint` to the language you speak, such as `en` or `ja`: the model detects language poorly on clips under 4 seconds, and most voice chat turns are that short.

Then open `/config` > Models > Switch Models to select and activate the registered endpoint.

## Use transcripts

After registration, TomoriBot transcribes audio attachments in the background and adds the text to chat context. Use `/config` > Behavior > Notice Behavior only if you also want transcripts posted visibly in chat.
