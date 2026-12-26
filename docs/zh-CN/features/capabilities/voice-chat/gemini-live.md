---
title: "Gemini Live"
sidebar:
  order: 3
aiGenerated: true
---

Gemini Live用于一对一通话。Gemini会直接听你说话，再以你所选人格的身份开口回答，无需另配转写或语音模型。你需要能访问Gemini Live 1的Google密钥。

## 开始Gemini Live通话
<!-- anchor: start-a-live-call -->

1. 要使用自己的Gemini密钥，请启用Google作为个人文本提供方。如果服务器和你的个人设置都允许，也可以用服务器的Google密钥付费。
2. 勾选`语音消息和语音聊天`，并按[设置指南](/features/capabilities/voice-chat/setup/#set-up-the-server)给bot授予相应权限。
3. 独自加入语音频道并运行`/voice join mode:Live`。从`persona`列表中选择副人格，留空则使用主人格。等到提示她已开始听，再开口说话。

在`/config` > `人格` > `语音` > `实时语音`中选择人格的声音，留空则使用Google的默认声音。你可以打断回复，也可以使用`/voice say`输入文字。运行`/voice leave`、离开频道或有其他人加入时，通话就会结束。

如果由服务器付费，通话也会遵守服务器的聊天冷却设置。在冷却期间开口时，通话会保持连接，但Gemini听不到这轮发言。到语音频道的聊天里查看什么时候可以再试，稍等后再说一遍。如果用`/voice say`输入文字，只有你能看到提示。

## Gemini知道什么
<!-- anchor: what-gemini-knows -->

Gemini会参考人格的示例对话，并读取该人格的服务器记忆和你可用的个人记忆。这些内容都计入每轮费用。只有前8,000个字符能放进去，所以请把最喜欢的示例对话放在前面。在通话中有改动或保存了新记忆时，可以运行`/voice refresh`来加载。

启用工具后，Gemini可以搜索网页、读取页面、设置提醒、读取Discord频道或在频道里发送消息，也可以挂断。她读取私密频道后，请先运行`/voice refresh`，再让她去别处发消息。

开启`语音转写`后，你说的话和你实际听到的那部分回复会显示在语音频道的聊天里。如果用于通话的文本模型与Gemini Live由同一方付费，例如两者都使用你自己的密钥，TomoriBot就可以保存通话中的长期记忆。
