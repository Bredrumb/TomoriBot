---
title: "视频生成"
sidebar:
  order: 2
---

TomoriBot可以根据描述生成短视频，或让图像动起来。你可以在聊天中请求，或使用`/generate video`。图像转视频会使用引用消息中的第一张图像作为起始帧。支持的模型还可以将它作为最终帧来创建循环视频。

图像和循环功能取决于所选模型。视频生成可能需要一些时间，提供方完成后TomoriBot会发布结果。`nsfw`选项会使用Discord防剧透遮罩隐藏视频，但不会改变提供方的内容过滤。

:::tip
超过25 MB的视频无法发布。如果视频超出限制，请尝试生成较短的视频。
:::

## 设置与提供方

在`/config` > `模型` > `切换模型`中选择视频模型，并在`/config` > `插件` > `可用工具`中开启`视频生成`。Google、OpenRouter和Z.ai支持视频生成，详见[提供方与模型](/features/setup-administration/providers-and-models/#supported-providers)。本地生成请参阅[设置：ComfyUI](/self-hosting/local-endpoints/setup-comfyui/)。
