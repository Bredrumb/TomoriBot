---
title: "ZONOS3-Mini"
---

ZONOS3-Mini 使用参考录音的声音说话。

## 连接服务器

1. 按[上游配置说明](https://github.com/Zyphra/ZONOS3-Mini#readme)启动 ZONOS3-Mini 服务器。同一台机器上的默认地址是 `http://127.0.0.1:1919`。
2. 在 `/providers` 中添加自定义语音端点，API 兼容性选择 `openai-compatible-tts`。输入服务器基础 URL；启用身份验证时还需输入令牌。开发环境的 bot 使用回环地址时，在 `ALLOW_PRIVATE_NETWORK` 中加入主机和端口。Docker 环境使用 bot 容器能访问的地址。
3. 添加语音模型。可以给它一个 Discord 显示名称，也可以将 ID 留空。保存连接时，TomoriBot 从 `GET /v1/models` 读取模型 ID，并通过 `GET /v2/capabilities` 检查声音上传支持。要检测已有端点，请在 `/providers` 中编辑并保存其连接。在 `/config` > `模型` > `切换模型` 中为 `TTS（声音克隆）`选择该模型。
4. 在 `/config` > `人格` > `语音` 中选择人格和参考样本，或使用 `+ 添加样本`上传清晰的单人录音。如果还配置了语音设计，请将首选来源设为 `声音克隆`以使用录音。

## 试用声音

使用 `/generate voice-message` 和人格保存的样本。TomoriBot 首次使用时将片段发送给 Zonos，并为该样本和端点保存声音 ID。后续消息会复用它。命令中附加的单次片段只用于该消息。
