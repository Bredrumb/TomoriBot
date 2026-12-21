---
title: "SillyTavern支持"
# Keyword-rich <title> targeting "SillyTavern character cards in Discord"
# queries; replaces Starlight's default for this page only. H1 and sidebar
# keep the plain title.
head:
  - tag: title
    content: "TomoriBot | 在Discord里使用SillyTavern角色卡"
# Hand-written search snippet; overrides the auto-derived description from
# routeData.ts middleware.
description: "用TomoriBot把SillyTavern角色卡与提示词预设集导入Discord。把你手上的角色带进你的服务器。"
sidebar:
  order: 2
aiGenerated: true
---

TomoriBot可以从 [SillyTavern](https://github.com/SillyTavern/SillyTavern) 导入资源：
提示管理器预设集（控制提示词结构）、角色卡（角色定义）以及世界书（内嵌的角色书或独立的世界设定文件）。
如果你从未使用过SillyTavern，可以放心地跳过此页面。

## 角色卡导入

使用`/persona import`将现有的SillyTavern角色带入Discord，导入时会自动转换卡片。如果想根据该角色创建一个全新的人格，请把卡片传给`/persona generate`。

| 格式 | 识别依据 |
|---|---|
| PNG卡片 | 内嵌的`chara`或`char`元数据 |
| v2格式JSON | 根级的`name`、`description`、`first_mes` |
| v3 JSON | 带有嵌套`data`对象的`spec: "chara_card_v3"` |
| `.charx`（角色卡V3包） | 包含`card.json`的ZIP压缩包。捆绑的图标、立绘、音频和视频会被跳过；请在`/config` > `人格` > `身份与性格`中设置头像，在`/config` > `人格` > `立绘`中添加立绘 |

| 导入的字段 | 默认上限 |
|---|---|
| 每个文本字段 | 5,000个字符 |
| 属性 | 200 |
| 示例对话 | 每侧100条 |
| 触发词 | 100 |

有关字段映射和转换，请参阅[卡片支持架构](/architecture/integrations/sillytavern/card-support/)。

:::tip
卡片中的角色书会成为该人格的[世界书](/features/knowledge/memory/lorebooks/)。已停用的条目会保持停用状态。重新导入卡片会替换该人格的整本世界书，包括你自己添加的条目。
:::

## 角色卡导出

使用`/persona export`并选择一个`output_format`：

| 格式 | 打开位置 | 包含内容 |
|---|---|---|
| `兼容 SillyTavern 的 PNG` | SillyTavern | 头像、性格、示例对话、人格提示词和人格世界书。不含触发设置、搭话、语音设置和世界书频道限制 |
| `TomoriBot 卡片`、`原始 JSON` | TomoriBot | 全部TomoriBot人格设置 |
| `TomoriBot 压缩包`（ZIP） | TomoriBot | 人格设置，外加立绘、角色参考媒体和已指定的语音参考音频 |

SillyTavern卡片不包含开场白，开始聊天前请在SillyTavern中自行添加。

## 提示词预设集
<!-- anchor: prompt-presets -->

SillyTavern提示管理器预设集控制发送给模型的提示词顺序和布局。打开 `/config` > `插件` > `SillyTavern 预设集` 可以导入预设集、开关单个节点、切换生效的预设集或恢复默认格式。

:::tip
导入与已有预设集同名的预设集会替换该预设集（包括你之前开启或关闭的节点状态），并激活新的预设集。如果你想同时保留两者，请给每个变体起不同的名称。
:::

### 预设集控制的内容

- 提示词顺序与标记位置
- 自定义提示词节点
- 历史记录后置节点与深度注入节点
- 导入节点的初始启用状态

### 预设集无法替换的内容

预设集用于构建提示词布局，它不会替换填充其中的文本来源：

- 系统指令和人格字段：`/config` > `行为` > `常规行为`、`/config` > `人格` > `高级` 以及 `/config` > `人格` > `身份与性格`。
- 实时聊天历史记录、检索到的文档上下文以及生效的世界书条目。
- 自动上下文：服务器记忆、表情与贴纸数据、参与者列表以及短期记忆。

### 原生区块如何映射

| 原生区块 | 内容来源 |
|---|---|
| `main` | 配置时的频道提示词覆盖 |
| `charDescription` | `/config` > `人格` > `高级` |
| `charPersonality`、`dialogueExamples` | `/config` > `人格` > `身份与性格` |
| `chatHistory` | 实时的频道消息历史 |
| `worldInfoBefore`、`worldInfoAfter` | 对应插入位置的世界书条目，其后是检索到的文档上下文 |

### 系统提示词规则

生效中的导入预设集会完全控制系统提示词。TomoriBot的内置提示词以及你在`/config` > `行为` > `常规行为`中设置的自定义提示词都不会发送，该处的系统提示词按钮也会被锁定。关闭该预设集后，你的自定义提示词会恢复生效。

### 预设集宏
<!-- anchor: preset-macros -->

使用[预设集宏](/features/prompt-macros/#sillytavern-preset-macros)在预设集节点中插入人格详情、最新用户消息或服务器时间。

### 条件语句指令
<!-- anchor: conditional-instructions -->

使用[预设集条件语句](/features/prompt-macros/#preset-conditionals)根据某个值（例如人格是否有描述）来选择指令。

### 兼容性说明

- 在 `prompt_order` 中关闭的节点将保持停用状态，直到在 `/config` > `插件` > `SillyTavern 预设集` 中启用为止。空节点和仅含注释的节点永远不会发送给模型。
- 标记顺序按字面顺序执行：将 `chatHistory` 置于 `dialogueExamples` 之前会将聊天历史放在最前面。世界书标记定位常驻（Always On）设定；已激活的世界书、检索到的文档、在线状态和时钟则保持在最近四个发言轮次附近。新鲜的或跨频道的短期记忆同样保持在这些消息附近，若有配置也可更靠近末尾。
- 历史记录后置注入会合并到现有的对话历史中，而不是作为独立消息发送。
- 不支持正则表达式后处理、预设集定义的采样参数（温度、top-p）以及分层预设集。旧版文本补全预设集在导入时会丢弃SillyTavern专属区块。

在 `/help` 中选择 `插件`，然后选择 `SillyTavern 预设集`，可查看Discord内指南。有关内部预设集处理机制，请参阅[预设系统架构](/architecture/integrations/sillytavern/preset-system/)。
