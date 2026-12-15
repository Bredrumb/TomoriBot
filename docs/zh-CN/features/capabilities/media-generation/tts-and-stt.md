---
title: "语音：TTS与STT"
sidebar:
  order: 3
---

TomoriBot可以在Discord中说和听：通过文本转语音 (TTS) 发送语音回复，并通过语音转文本 (STT) 将音频消息转录到对话上下文中。

在 `/providers` 中选择语音提供方，或用 `/personal providers` 使用你自己的 Google、OpenRouter 或 ElevenLabs 语音模型。你也可以在自己的硬件上运行本地语音模型。

## 文本转语音
<!-- anchor: text-to-speech -->

每个人格每次回复最多发送一条语音消息。

### Google 与 OpenRouter 语音

添加 Google 会将 Gemini Flash TTS 选为 `TTS（语音设计）`。添加 OpenRouter 会将付费的 Fish S2.1 Pro 选为 `TTS（声音克隆）`，并在该槽位为空时将 Seed Audio 1.0 填入 `TTS（语音设计）`。OpenRouter 绝不会替换你已经选好的 Gemini 或 Vertex 语音设计，因此两家提供方可以同时保持启用。如果你在 Seed 上线前添加过 OpenRouter，你的语音设计槽位会保持为空，直到你手动选中 Seed。再次添加 OpenRouter 密钥也会将 Seed 填入空的语音设计槽位，包括你特意清空的槽位。Flash-Lite 和免费版 Fish 需要明确手动选择模型；可用性与提供方配额仍然适用。用 `/config` > 模型 > 切换模型 更改或清空任意槽位。
个人选择及其开关位于 `/personal config` > 模型 > 切换模型。关闭某项个人模式后，该模式会转而使用服务器设置，而另一项仍保持启用。

在所选范围相同的范围内使用对应提供方的 API 密钥。仅有网页聊天订阅并不能获得 API 访问权限。Gemini 的[免费 API 级别](https://ai.google.dev/gemini-api/docs/pricing)有项目配额和资格要求；请在 AI Studio 中确认访问权限。免费版 Fish 是独立的模型代码 `fish-audio/s2.1-pro-free:free`，必须显式选择。开启服务器模型备用后，个人免费模型调用失败时仍可回退到服务器配置的付费模型。

在 `/config` > 人格 > 语音 中，选择`描述声音`可以保存最多 1,000 个字符的描述。你可以在挑选模型之前先写好描述。若要使用 Fish 或本地克隆模型，请在 `/config` > 模型 > TTS 参数与语音 中添加参考音频，并在对应人格的语音页面中进行分配。更换提供方后，两项输入内容都会保留。

声音克隆和语音设计都需要兼容的模型。两种方式都可用时，TomoriBot默认先用参考录音。要优先使用声音描述，请打开`/config` > `人格` > `语音` > `优先声音来源`，选择`语音设计`。页面会显示当前服务器设置下实际使用的声音来源。

如果无法读取参考录音，或声音克隆提供方生成语音失败，TomoriBot可以改用已保存的声音描述再试一次。提供方可能会对两次尝试分别收费。如果你明确指定了声音来源或模型，TomoriBot就不会自动切换。

运行 `/generate voice-message` 输入一段简短台词，或者让人格发送语音消息。该指令也接受单次生效的声音描述或参考音频上传。

可选的 `model` 参数可为当前消息选择兼容的语音模型或服务器端点。个人条目会显示 `（通过个人提供方）`。它会保留你已保存的默认设置，并且明确选择的模型若生成失败不会回退到其他模型。留空则使用正常路由。

保存的描述会复用 Gemini 语音身份；修改描述会停用旧身份。单次生效的描述会创建临时身份，bot 会在生成后将其删除。清理失败会在再次使用该凭据时重试；崩溃或出现不确定的超时后，管理员可能需要在提供方控制台中手动移除这些声音。
导出的PNG和JSON格式人格卡会包含声音描述和优先级设置，不包含参考录音、录音分配信息或远程语音身份。Google 会将设计好的语音身份保存在其 API 项目中。Gemini 基于参考音频克隆语音的功能已暂缓，直到 bot 能收集到授权录音。

Seed Audio 的工作方式与 Gemini 不同。它每次发声都会根据描述重新构建声音，因此同一段描述在不同消息之间听起来可能会略有差异。如果你需要保持稳定不变的声音，请使用 Gemini 或参考样本。Seed 在英语和中文上的表现最佳，单条消息最多生成两分钟音频，因此台词上限为 1,100 个字符。此外，声音描述、语气指示与台词共用 2,048 个字符，因此描述过长就会压缩台词的空间。如果台词超出限制，在发送任何内容前就会被拒绝，bot 会提示你缩短台词。
OpenRouter 按音频秒数对 Seed 计费，折合每分钟费用约为 Fish 的十倍左右。要切换到 Gemini 或清空该槽位，请使用 `/config` > 模型 > 切换模型。

个人语音生成失败遵循服务器模型备用设置及服务器权限。成功备用会体现在指令回执中。提供方可能会对失败或取消的请求计费；台词和音频长度限制并不代表费用上限。

### ElevenLabs

ElevenLabs 提供云端声音、声音克隆模型和语音识别。在 `/providers` 中添加密钥并为人格分配声音，系统会将 `eleven_v4` 选为声音克隆模型。你也可以切换到 `eleven_v4_turbo`（速度更快，每个字符消耗一半额度）、`eleven_v3` 或 `eleven_multilingual_v2`（适用于 v3 之前调好的声音）。v3 和 v4 模型会演绎 `[whispers]` 这样的方括号提示；`eleven_multilingual_v2` 会在朗读前移除这些提示。

你也可以在 `/personal providers` 中添加密钥，并在 `/personal config` 中选择 ElevenLabs 模型。开启服务器备用后，来自其他账号的人格声音会使用服务器密钥。切换到其他声音克隆模型后，若所选模型无法使用人格的样本或描述，人格仍可使用其 ElevenLabs 声音。在 `/providers` 中移除 ElevenLabs 密钥可停止使用服务器账号发送这些请求。

ElevenLabs 也可以使用人格保存的语音样本。先从语音库分配样本，再为声音克隆选择 ElevenLabs。首次请求会在所用密钥对应的账号中创建声音，需要即时语音克隆功能和空余声音槽位。共享样本的人格会复用该账号上的同一个克隆声音。账号所有者可以从 ElevenLabs 下载音频。

要导入现有的即时语音克隆，先在 `/config` > `模型` > `切换模型` 中为声音克隆选择 ElevenLabs 模型，再打开 `TTS 参数与语音` 并选择 `从 ElevenLabs 导入`。工作区的 ElevenLabs 账号必须拥有该克隆声音。导入时会将其上传的音频合并为一个语音库样本。将样本分配给人格后，就可以用于其他声音克隆模型。

### 本地语音克隆引擎（自部署）

在自部署实例上，你可以运行本地语音克隆服务器。工作流程：启动服务器，在 `/providers` 中注册其连接和模型，在 `/providers` 中选择它。本地克隆需要参考样本：在 `/config` > `人格` > `语音` 的语音列表中选择 **+ 添加样本**，即可一步上传并分配给该人格；也可以在 `/config` > `模型` > `TTS 参数与语音` 中管理整个样本库。接受任何音频格式（自动转换为单声道 WAV）；没有背景音乐的 10 到 20 秒剪辑效果最佳。

每个引擎都有自己的设置指南：

- [Chatterbox-Turbo/Nano](/zh-CN/self-hosting/local-endpoints/text-to-speech/chatterbox/)：快速英语语音克隆，带有`[laugh]`等情感标签。
- [Qwen3-TTS](/zh-CN/self-hosting/local-endpoints/text-to-speech/qwen3tts/)：多语言（10种语言）加上自然语言VoiceDesign模式。
- [MOSS-TTS](/zh-CN/self-hosting/local-endpoints/text-to-speech/moss/)：多语言克隆和英文或中文语音设计。
- [IrodoriTTS](/zh-CN/self-hosting/local-endpoints/text-to-speech/irodoritts/)：日本专用引擎，将表情符号读取为情感线索。

有关硬件指南和完整引擎列表，请参阅[文本到语音比较表](/zh-CN/self-hosting/local-endpoints/text-to-speech/)。

## 语音转文字
<!-- anchor: speech-to-text -->

转写模型将音频附件转换为 TomoriBot 可以在对话中使用的文本。在 `/config` > `模型` > `切换模型` 中先选提供方、再选模型，将其与 TTS 分开配置。选择 `- 无模型` 可以停止使用服务器密钥进行转写。Google、Vertex AI、OpenRouter 和 ElevenLabs 提供托管的转写模型，在还没有其他转写模型时，添加它们的密钥会自动选择默认模型。OpenRouter 列出了许多转写模型；可在 `/providers` 中通过模型 ID 注册任意模型。ElevenLabs 提供默认的 `scribe_v3` 和较早的 `scribe_v2`。自定义语音识别端点仅供服务器使用。本地选项请参阅[语音识别指南](/self-hosting/local-endpoints/speech-to-text/)。

你也可以在 `/personal config` 下选择个人转写模型。开启服务器备用后，你自己的语音消息会优先使用你自己的密钥，失败时退回服务器的模型。托管转写会由提供方按转写的每条语音消息计费。

语音转写默认关闭，文本依然会进入对话上下文。要在聊天中发布转写内容，请在 `/config` > `行为` > `提示行为` 中启用 `语音转写`。关闭期间，TomoriBot会将每条转写保留两小时，因此两小时后或重启后仍处于近期聊天记录中的语音消息会被重新转写并再次计费。
