---
title: "Cohere Transcribe 轉錄"
sidebar:
  order: 4
aiGenerated: true
---

使用小型開放權重模型[Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano)，為TomoriBot執行快速的語音轉文字。

TomoriBot透過Cohere vLLM映像檔提供的OpenAI相容音訊轉錄端點（`POST /v1/audio/transcriptions`）連線。

## 需求

- 配備Docker與NVIDIA Container Toolkit的NVIDIA GPU。vLLM映像檔沒有CPU模式。
- 使用它支援的14種語言之一說話：阿拉伯語、中文（普通話）、荷蘭語、英語、法語、德語、希臘語、義大利語、日語、韓語、波蘭語、葡萄牙語、西班牙語或越南語。

## 設定

使用Cohere的vLLM映像檔啟動伺服器：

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

首次啟動時會下載模型。執行`docker logs -f cohere-asr`，等待出現`Application startup complete`。端點URL是伺服器的根路徑，例如`http://127.0.0.1:8000`。

`--gpu-memory-utilization`是vLLM保留的GPU記憶體比例。如果同一張GPU也在執行你的聊天或TTS模型，請把它調低，例如`0.3`。

## 在TomoriBot中註冊

執行`/providers`，選擇`新增自訂端點`，並使用轉錄API相容性：

- API 相容性：`openai-compatible-transcription`
- `endpoint_url`：你的伺服器根路徑

儲存連線之後，選取它並用它的模型下拉選單把`cohere-transcribe-2.0-nano`加入為轉錄模型。把`語言提示`設為你說的語言，例如`zh`或`en`：這個模型在短於4秒的片段上不太能判斷語言，而多數語音聊天的發言都這麼短。

接著開啟`/config` > 模型 > `切換模型`，選取並啟用註冊好的端點。

## 使用轉錄文字

註冊後，TomoriBot會在背景轉錄音訊附件，並將文字加入聊天脈絡。只有當你也希望在聊天中顯示轉錄文字時，才使用`/config` > 行為 > 通知行為。
