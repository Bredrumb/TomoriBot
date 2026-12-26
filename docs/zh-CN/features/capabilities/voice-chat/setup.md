---
title: "设置语音聊天"
sidebar:
  label: "设置"
  order: 1
aiGenerated: true
---

TomoriBot可以加入服务器的语音频道，听大家说话，再以主人格或副人格的身份开口回答。默认和精简模式的通话需要三个模型，分别负责转写语音、撰写回复和念出回复。每个模型都可以用托管服务，也可以在你自己的电脑上运行。

## 实际通话演示
<!-- anchor: live-demo -->

<iframe
  src="https://www.youtube-nocookie.com/embed/aT7w9wrhPQ8"
  title="TomoriBot Voice Chat live demo"
  style="display: block; width: 100%; aspect-ratio: 16/9; border: 0; border-radius: 12px;"
  loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin"
  allow="encrypted-media; picture-in-picture; fullscreen"
  allowfullscreen
></iframe>

[在YouTube上观看通话演示](https://youtu.be/aT7w9wrhPQ8)

## 设置服务器
<!-- anchor: set-up-the-server -->

1. 在`/providers`中添加你要使用的密钥或端点。
2. 在`/config` > `模型` > `切换模型`中选择回复模型、支持你的语言的`语音识别`模型，以及`TTS（语音设计）`或`TTS（声音克隆）`模型。
3. 在`/config` > `人格` > `语音`中，给每个要通话的人格保存一种声音。根据语音模型的支持情况，你可以用文字描述、提供参考样本或按名称指定声音。
4. 在`/config` > `插件` > `可用工具`中勾选`语音消息和语音聊天`。
5. 在语音频道中授予bot`查看频道`、`连接`、`讲话`和`发送消息`权限。要在频道里显示转写文本，请再授予`管理 webhook`权限。

默认和精简模式下，服务器管理员可以在`/config` > `频道` > `频道覆盖`中为每个语音频道单独设置回复模型、提示词或上下文提醒。如果发言者用自己的密钥生成文本回复，TomoriBot会优先使用这位成员选择的模型。为人格单独指定的模型也优先于频道模型。

[Gemini Live](/features/capabilities/voice-chat/gemini-live/)在一对一通话中使用自己的模型。

## 配置个人模型
<!-- anchor: set-up-for-your-own-use -->

服务器设置好后，每位成员都可以在通话中使用自己的密钥。TomoriBot转写你的发言和回答你时会使用你选的模型，其他人仍使用各自的设置。如果服务器要求成员自备密钥，请在加入通话前完成以下设置。

1. 在`/personal providers`中添加你的密钥或端点。
2. 在`/personal config` > `模型` > `切换模型`中选择回复模型、`语音识别`模型，以及`TTS（语音设计）`或`TTS（声音克隆）`模型。如果服务器允许使用服务器密钥，留空的模型选项会沿用服务器设置。
3. 在`/personal config` > `模型` > `备用模型`中，找到`服务器模型备用`，选择你的提供方出错时是否改用服务器模型。

## 选择语音模型
<!-- anchor: choose-speech-models -->

Google、OpenRouter、ElevenLabs和Vertex AI提供托管语音模型。想了解各家提供哪些模型，请参阅[语音：TTS与STT](/features/capabilities/media-generation/tts-and-stt/#text-to-speech)。

| 语音识别模型 | 通话中 |
|---|---|
| ElevenLabs Scribe v3和v2、Google Gemini 3.5 Transcribe | 边说边转写，按实时费率向所用密钥的所有者计费 |
| 支持手动实时转写的OpenAI兼容自定义端点 | 边说边转写 |
| Vertex AI、OpenRouter、其他自定义端点 | 在你停顿后逐段转写 |

如果流式请求失败，TomoriBot会改为用一次请求转写保存的片段。

本地引擎在你自己的电脑上运行，不按次收费。支持流式输出的引擎可以边合成边播放，你就能更早听到回复。

### 本地文本转语音
<!-- anchor: local-text-to-speech -->

| 引擎 | 声音克隆 | 语音设计 | 语言 | 通话中流式输出 |
|---|---|---|---|---|
| [Breeze TTS 2](/self-hosting/local-endpoints/text-to-speech/breeze/) | 是 | 是 | 英语、普通话 | 是 |
| [ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/) | 是 | 否 | [参阅上游说明](https://github.com/Zyphra/ZONOS3-Mini#readme) | 是 |
| [Qwen3-TTS](/self-hosting/local-endpoints/text-to-speech/qwen3tts/) | 是 | 是 | 多语言 | 仅限NVIDIA |
| [VoxCPM2](/self-hosting/local-endpoints/text-to-speech/voxcpm2/) | 是 | 是 | 30种语言 | 是 |
| [Fish Audio S2 Pro](/self-hosting/local-endpoints/text-to-speech/fishs2/) | 是 | 否 | 多语言 | 是 |
| [CosyVoice 3](/self-hosting/local-endpoints/text-to-speech/cosyvoice3/) | 是 | 否 | 9种语言 | 需手动开启 |
| [MOSS-TTS](/self-hosting/local-endpoints/text-to-speech/moss/) | 是 | 英语、中文 | 多语言 | 否 |
| [Chatterbox](/self-hosting/local-endpoints/text-to-speech/chatterbox/) | 是 | 否 | 英语 | 否 |
| [IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/)（v5 Small、v4.1） | 是 | 是 | 日语 | 否 |

你可以在[TTS引擎对比](/self-hosting/local-endpoints/text-to-speech/comparison/)中试听样本并比较速度。

### 本地语音识别
<!-- anchor: local-speech-to-text -->

| 引擎 | 语言 | 边说边转写 |
|---|---|---|
| [WhisperX](/self-hosting/local-endpoints/speech-to-text/whisperx/) | 多语言 | 是 |
| [whisper.cpp](/self-hosting/local-endpoints/speech-to-text/whispercpp/) | 多语言 | 否，在你停顿后转写 |
| [KoboldCPP](/self-hosting/local-endpoints/speech-to-text/koboldcpp/) | 多语言 | 否，在你停顿后转写 |
| [Cohere Transcribe](/self-hosting/local-endpoints/speech-to-text/cohere-transcribe/) | 14种语言 | 否，在你停顿后转写 |

如果你自部署bot，[本地轮次检测器](/self-hosting/local-endpoints/turn-detection/)可以帮助她判断你什么时候说完。

要让托管bot使用你自己的引擎，请注册一个她能通过公共HTTPS访问的地址，例如[Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/)。

## 开始第一次通话
<!-- anchor: start-your-first-call -->

加入语音频道并运行`/voice join`。想和副人格通话，请从`persona`列表中选择她。TomoriBot会预热三个模型。她准备好以后，你会收到一条只有你能看到的回复。接下来请参阅[在通话中聊天](/features/capabilities/voice-chat/talking-in-a-call/)。如果她没有回答，请参阅[故障排查](/features/capabilities/voice-chat/troubleshooting/)。
