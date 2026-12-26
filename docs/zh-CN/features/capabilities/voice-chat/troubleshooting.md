---
title: "语音聊天故障排查"
sidebar:
  label: "故障排查"
  order: 4
aiGenerated: true
---

如果通话无法开始、人格没有回答或回复太慢，可以按下面的方法排查。

## 重置对话
<!-- anchor: reset-the-conversation -->

如果人格重复自己说过的话，或回复变得奇怪，请在通话中运行`/voice refresh`。她会忘掉本次通话到目前为止的内容，包括开场问候和语音频道的短期记忆，然后等你开口或输入文字。指令会公开确认已重置。被服务器列入黑名单的人无法使用`/voice refresh`和`/voice leave`，即使是版主也一样。

## 通话无法开始或人格没有回答
<!-- anchor: fix-a-call-that-will-not-start-or-answer -->

- **`/voice join`列出了缺少的设置。**按只有你能看到的提示操作。检查频道是否还有空位，并确认你和bot都没有被服务器静音。
- **触发权限阻止了通话。**请服务器管理员打开`/config` > `行为` > [触发权限](/features/setup-administration/server-moderation/#trigger-access)。如果服务器限制了频道，即使你在允许的文字频道运行`/voice join`，也得把语音频道加进列表。如果所选人格在`人格`下有自己的列表，也要把语音频道加进去。如果服务器限制了身份组，你需要有其中一个身份组。即使开启了始终回复，这些限制也会生效。
- **只有你的账号被拦截。**请服务器管理员打开`/moderation` > `用户黑名单`，检查你是否在服务器黑名单中，或是否被你想通话的人格静音或屏蔽。
- **隐私设置阻止了通话。**通话中的每个人都需要在`/personal config` > `隐私`中选择`部分`或`无`。想保留`完全`隐私的成员，可以在通话开始前离开语音频道。
- **模型预热失败。**检查所选模型、对应的密钥以及剩余配额或余额。使用参考声音时，请确认音频样本和转写文本符合引擎的要求。如果是本地引擎，先启动并等它就绪。预热失败时，已在进行的通话会继续。
- **能输入文字，但麦克风不起作用。**可以先用`/voice say`。检查Discord是否检测到了你的麦克风、隐私设置是否允许bot听你说话，以及语音识别模型是否支持你的语言。

如果用Docker自部署bot，请参阅[Docker语音故障排查](/self-hosting/docker-compose/#voice-troubleshooting)。

## 回复太慢
<!-- anchor: replies-are-too-slow -->

通常回复模型最耗时，可以先从这里查起。[延迟报告](#latency-report)会显示慢在哪一步。

- **选一个速度快的回复模型。**DeepSeek上的DeepSeek Flash或Anthropic上的Claude Haiku这类小模型，通常比大模型回答得更快。语音回复已经跳过模型思考。
- **在自己的电脑上运行回复模型。**如果你的GPU性能足够好，可以用[本地模型](/self-hosting/local-endpoints/setup-local-llm/)，省去请求托管服务的往返时间。
- **选一个支持流式输出的声音。**声音[支持在通话中流式输出](/features/capabilities/voice-chat/setup/#local-text-to-speech)时，整句话还在合成就可以开始播放。其他声音要等每个短句合成完才播放。
- **边说边转写。**选用能在你说话时就开始转写的[语音识别引擎](/features/capabilities/voice-chat/setup/#local-speech-to-text)，可以缩短说完后的等待时间。

## 延迟报告
<!-- anchor: latency-report -->

在语音频道里给bot授予`添加附件`权限，再运行`/voice join diagnostics:true`开始通话。通话结束或移动时，她会把`voice-latency.md`发到刚离开的语音频道的聊天里。报告列出从你说完到她开始发送回复音频之间的各步耗时，以及所用的模型。报告省略了对话内容和发言者的身份。

报告无法测出她说的第一个字什么时候传到你的扬声器。要知道这个时间，请在加入通话的Discord客户端上测量。
