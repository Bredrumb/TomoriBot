---
title: "Cohere Transcribe 语音识别"
sidebar:
  order: 4
aiGenerated: true
---

使用小型开放权重模型[Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano)，为TomoriBot运行快速的语音转文本。

TomoriBot通过Cohere vLLM镜像提供的OpenAI兼容音频转写端点（`POST /v1/audio/transcriptions`）连接。

## 要求

- 装有Docker和NVIDIA Container Toolkit的NVIDIA GPU。vLLM镜像没有CPU模式。
- 用它支持的14种语言之一说话：阿拉伯语、中文（普通话）、荷兰语、英语、法语、德语、希腊语、意大利语、日语、韩语、波兰语、葡萄牙语、西班牙语或越南语。

## 设置

用Cohere的vLLM镜像启动服务器：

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

首次启动会下载模型。运行`docker logs -f cohere-asr`，等待出现`Application startup complete`。端点URL是服务器根地址，例如`http://127.0.0.1:8000`。

`--gpu-memory-utilization`是vLLM预留的显存比例。如果同一块GPU还在运行你的聊天或TTS模型，请把它调低，例如`0.3`。

## 在TomoriBot中注册

运行`/providers`，选择`添加新自定义端点`，并使用语音识别专用的API兼容性：

- API兼容性：`openai-compatible-transcription`
- `endpoint_url`：你的服务器根地址

保存连接后，选中它，并用它的模型下拉菜单把`cohere-transcribe-2.0-nano`添加为语音识别模型。把`语言提示`设为你说的语言，例如`zh`或`en`：这个模型在短于4秒的片段上很难判断语言，而大多数语音聊天的发言都这么短。

之后打开`/config` > 模型 > `切换模型`，选中并激活已注册的端点。

## 使用转写文本

注册后，TomoriBot会在后台转写音频附件，并把文本加入聊天上下文。只有当你还希望在聊天中显示转写文本时，才使用`/config` > 行为 > 提示行为。
