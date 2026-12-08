---
title: "年龄限制指令"
sidebar:
  order: 3
---

TomoriBot把仅限成人的`/nsfw`指令分类放在Discord内置的年龄门槛后面，
在你主动开启之前一直隐藏。这一页说明如何访问它、以及在哪些地方可用。

TomoriBot不会为生成的聊天、图像或视频添加内容过滤。模型能生成什么取决于提供方和模型。图像和视频生成还取决于服务器的功能设置，不受`/nsfw`指令分类的限制。其他功能可能有各自的限制，例如[Danbooru搜索](/features/capabilities/tools-and-extensions/danbooru/)。

## 启用年龄限制指令

1. 在Discord中，打开`User Settings` > `Privacy & Safety`。
2. 切换至`Allow access to age-restricted commands in apps`。你必须年满18岁。
3. 在标记为`Age-Restricted Channel`的通道中运行年龄限制的命令。要标记频道，请右键单击该频道，选择`Edit Channel`，然后打开`Age-Restricted Channel`（需要管理频道权限）。

如果命令受到限制并且通道未标记年龄限制，则Discord将不会显示或允许运行该命令。

:::tip
`/nsfw`默认仅限管理员使用，其中也包括NSFW人格指令。`/nsfw persona default`列出NSFW预设集，`/nsfw persona import`接受标记为NSFW的人格；普通的`/persona`指令会隐藏或拒绝它们。
:::

## 哪些内容有门槛

- **NSFW内容设置**：`/nsfw jailbreaks`切换的是绕过*提供方一侧*过严
  内容过滤的手段。见
  [不做内容过滤](/features/chatting-personality/behavior-tweaking/#uncensored-output)。

年龄限制内容是仅供成人用户使用的，所以请负责任地使用，并遵守Discord的
[社区准则](https://discord.com/guidelines)。在`/help`里选择`行为`，再选`年龄限制指令`，可以看到Discord里的同一份
讲解。
