---
title: "语音：TTS与STT"
sidebar:
  order: 3
---

TomoriBot可以发送语音消息，也可以转写音频附件。文本转语音（TTS）让人格开口说话，语音识别（STT）把你的音频转成人格可以回答的文字。要在语音频道里实时对话，请参阅[设置语音聊天](/features/capabilities/voice-chat/setup/)。

## 文本转语音
<!-- anchor: text-to-speech -->

请人格发送语音消息，或使用`/generate voice-message`。她每次回复最多发送一条语音消息。

| 目标 | 位置 |
|---|---|
| 允许发送语音消息 | `/config` > `插件` > `可用工具` > `语音消息和语音聊天` |
| 设置人格的声音 | `/config` > `人格` > `语音` |
| 选择服务器的TTS模型 | `/config` > `模型` > `切换模型` > `TTS（语音设计）`或`TTS（声音克隆）` |
| 选择你自己的TTS模型 | `/personal config` > `模型` > `切换模型` |
| 管理语音样本 | `/config` > `模型` > `TTS 参数与语音` |

:::tip
在`/generate voice-message`中使用`voice_design`或`voice_sample`，可以为单条消息试用声音，不会改动人格已保存的声音。
:::

### 声音类型
<!-- anchor: voice-types -->

| 类型 | 来源 | 示例 |
|---|---|---|
| 语音设计 | 文字描述 | 「温暖、轻声细语的声音」 |
| 声音克隆 | 参考录音 | 一段干净的单人录音 |

每种类型都需要兼容的模型。人格两者都有时，TomoriBot会先用录音。要优先使用描述，请在`/config` > `人格` > `语音`中把`优先声音来源`设为`语音设计`。如果录音无法读取，或声音克隆提供方生成失败，TomoriBot会改用描述再试一次，提供方可能会对两次尝试分别收费。明确指定声音来源或模型时，不会进行这次重试。

从预设集同步、自带声音的人格，在你选好兼容的模型后就能开口说话。分配了你自己的录音后，可以在语音列表中选回该角色的预设参考声音。导出的人格卡会保留声音描述和优先级，但不包含录音。

### 提供方
<!-- anchor: tts-providers -->

| 提供方 | 语音设计 | 声音克隆 | 详情 |
|---|---|---|---|
| Google Gemini、Vertex AI | 是 | 否 | [语音与音频](/features/setup-administration/providers-and-models/#voice-and-audio) |
| OpenRouter | 是 | 是 | [语音与音频](/features/setup-administration/providers-and-models/#voice-and-audio) |
| ElevenLabs | 否 | 是 | [ElevenLabs](/features/setup-administration/providers-and-models/#elevenlabs) |
| 本地引擎 | 部分支持 | 是 | [文本转语音指南](/self-hosting/local-endpoints/text-to-speech/) |

如果你的个人模型生成失败，开启服务器备用时，TomoriBot会改用服务器的模型。为单条消息指定的模型不会回退到其他模型。

## 语音转文字
<!-- anchor: speech-to-text -->

转写模型把音频附件和语音消息转成人格可以使用的文字。

| 目标 | 位置 |
|---|---|
| 选择服务器的模型 | `/config` > `模型` > `切换模型` > `语音识别` |
| 停止使用服务器密钥转写 | 在该槽位选择`- 无模型` |
| 选择你自己的模型 | `/personal config` > `模型` > `切换模型` > `语音识别` |
| 在聊天中显示转写文本 | `/config` > `行为` > `提示行为` > `语音转写` |

| 提供方 | 模型 |
|---|---|
| Google Gemini、Vertex AI | Gemini转写模型 |
| OpenRouter | 任意转写模型，在`/providers`中按模型ID添加 |
| ElevenLabs | `scribe_v3`（默认）、`scribe_v2` |
| 本地引擎（仅限服务器） | [语音识别指南](/self-hosting/local-endpoints/speech-to-text/) |

还没有其他转写模型时，添加托管提供方的密钥会自动选择它的默认模型。提供方会对转写的每条语音消息计费。你自己的模型会优先使用你的密钥，开启服务器备用时再改用服务器的模型。通话中的转写请参阅[设置语音聊天](/features/capabilities/voice-chat/setup/#choose-speech-models)。

`语音转写`默认关闭，TomoriBot仍会在对话中使用转写成功的文本。关闭期间，转写文本会缓存两小时。如果两小时后或重启后该消息仍在近期聊天记录中，转写可能会再次计费。
