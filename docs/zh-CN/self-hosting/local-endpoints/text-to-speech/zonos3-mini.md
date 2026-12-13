---
title: "ZONOS3-Mini"
---

ZONOS3-Mini 使用参考录音的声音说话。TomoriBot 可以将同一人格样本用于语音消息以及默认和精简语音通话。Gemini Live 使用自己的语音预设。

## 连接服务器

1. 按[上游配置说明](https://github.com/Zyphra/ZONOS3-Mini#readme)启动 ZONOS3-Mini 服务器。同一台机器上的默认地址是 `http://127.0.0.1:1919`。
2. 在 `/providers` 中添加自定义语音端点，API 兼容性选择 `openai-compatible-tts`。输入服务器基础 URL；启用身份验证时还需输入令牌。开发环境的 bot 使用回环地址时，在 `ALLOW_PRIVATE_NETWORK` 中加入主机和端口。Docker 环境使用 bot 容器能访问的地址。
3. 添加语音模型。可以给它一个 Discord 显示名称，也可以将 ID 留空。保存连接时，TomoriBot 从 `GET /v1/models` 读取模型 ID，并通过 `GET /v2/capabilities` 检查声音上传支持。要检测已有端点，请在 `/providers` 中编辑并保存其连接。在 `/config` > `模型` > `切换模型` 中为 `TTS（声音克隆）`选择该模型。
4. 在 `/config` > `人格` > `语音` 中选择人格和参考样本，或使用 `+ 添加样本`上传清晰的单人录音。如果还配置了语音设计，请将首选来源设为 `声音克隆`以使用录音。

## 试用声音

使用 `/generate voice-message` 和人格保存的样本。TomoriBot 首次使用时将片段发送给 Zonos，并为该样本和端点保存声音 ID。后续消息和通话会复用它。命令中附加的单次片段只用于该消息。

通话时，请将样本分配给主人格，并按[语音聊天配置](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel)操作。首次通话预热时 Zonos 需要处理片段，可能耗时较长。通话使用流式 PCM 音频，消息请求 WAV 格式。

如果服务器在 `GET /v2/controls` 中声明支持情绪控制，人格可以为每次语音回复选择情绪。要自行试用，请打开 `/generate voice-message`，使用相同台词两次，并在 `表现指示（可选）`中分别输入 `calm` 和 `excited`。其他选项有 `happy`、`sad` 和 `angry`。留空可听到未指定情绪的声音。更改服务器的控制包后，请在 `/providers` 中再次保存连接。

保存的参考片段优先于旧版本中输入的声音 ID。只有旧内置声音的人格仍可使用该声音。如果 Zonos 重启后丢失已注册片段，TomoriBot 会在下次请求时重新注册。

如果内置声音可以合成而样本失败，请检查反向代理是否允许 `POST /v2/speakers`，并在注册和 `POST /v1/audio/speech` 请求中转发 `X-TTS-Session-ID`。参阅 [Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md)。
