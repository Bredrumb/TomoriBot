---
title: "Breeze TTS 2（C++）"
---

[Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp) 支持英语和普通话的声音克隆与语音设计。你可以在台词中加入笑声等效果，也可以单独描述表现方式。该[模型许可证](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE)涵盖研究与非商业用途的自部署。

## 启动服务器
<!-- anchor: start-the-server -->

1. 从 [releases 页面](https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases)下载 Windows 或 Linux Vulkan 构建版本。解压后进入包含 `breeze-server` 的文件夹。
2. 从 [GGUF 文件](https://huggingface.co/HoppouAI/Breeze-TTS-2.cpp/tree/main)下载 `breeze-tts-2-q4_k.gguf` 到同一文件夹中。上游指南估算 Q4_K 需要约 3 GB 显存，Q8_0 需要约 4 GB 显存。
3. 在该文件夹中启动服务器。

```powershell
.\breeze-server.exe breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

```sh
./breeze-server breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

预构建服务器会在受支持的 NVIDIA、AMD 与 Intel GPU 上使用 Vulkan。添加 `--cpu` 可强制使用 CPU 推理。如果 TomoriBot 在开发环境中运行在同一台主机上，请将 `127.0.0.1:8137` 加入 `ALLOW_PRIVATE_NETWORK`，并注册 `http://127.0.0.1:8137`。

对于远程运行的 bot，请将 Breeze 置于带身份验证的反向代理之后。服务器本身没有身份验证或速率限制。请转发 `GET /health` 和 `POST /v1/audio/speech`。如果使用 [Cloudflare Tunnel TTS 配置](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/)，请将 Breeze 的 TTS 路径改为 `^/(health|v1/audio/speech)$`。填写代理的根 URL，若代理需要认证令牌，请一并填写。

## 注册 Breeze

1. 在 `/providers` 或 `/personal providers` 中选择 `+ 添加新自定义端点`。输入服务器根 URL，并在 `API 兼容性` 下选择 `Breeze TTS 2（C++）`。
2. 在该连接上添加一个 `语音合成` 模型。将 `声音来源模式` 保留为 `自动` 即可同时使用克隆和语音设计，也可以只选其中一种模式，把另一种留给其他引擎。

在服务器级注册中，添加语音合成模型会自动启用它支持的模式。之后可在 `/config` > `模型` > `切换模型` 中切换引擎。在 `人格` > `语音` 下指定参考样本或语音描述，即可用于自动语音回复。

要在通话中使用Breeze，请将样本或描述分配给主人格，再按[语音通话设置指南](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel)操作。Breeze会在默认和精简通话中流式输出语音。

在个人级注册中，请在 `/generate voice-message` 的 `model` 选项中选择该端点，并在同一次调用中提供 `voice_sample` 或 `voice_design`。服务器保存的人格语音材料仍归服务器配置的语音目标使用。

## 克隆声音与表现指示

Breeze 需要一段清晰的参考片段及其逐字一致的参考文本。在向服务器库添加样本时，或者在为上传片段打开 `/generate voice-message` 表单时，填写该参考文本。

如果已保存的样本没有参考文本，TomoriBot会改用下一个可用的人格声音来源。Breeze繁忙时，通话中的请求会重试两次，语音消息则最多重试约16秒。

英文台词中可使用 `[laugh]`、`[sigh]`、`[cough]` 或 `[clears throat]`。中文台词中可使用 `[笑]`、`[叹气]`、`[咳嗽]` 或 `[清嗓子]`。如需控制整句台词的演绎方式，请使用 `表现指示（可选）`。例如在那里填写 `Whisper the whole sentence softly`，而台词正文中只写要说的话。
