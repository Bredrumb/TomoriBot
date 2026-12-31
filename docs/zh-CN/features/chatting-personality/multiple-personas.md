---
title: "多个人格"
# Keyword-rich <title> targeting "AI companion Discord" queries; replaces
# Starlight's default "{title} | TomoriBot" for this page only. H1 and sidebar
# keep the plain title. The homepage title bets on "AI agent" + "roleplay";
# this page carries the "companion" keyword instead.
head:
  - tag: title
    content: "TomoriBot | 为你的Discord服务器准备的AI伙伴与人格"
# Hand-written search snippet; overrides the auto-derived description from
# routeData.ts middleware.
description: "在一个Discord服务器里运行多个AI伙伴。每个人格都有自己的头像、触发设置和说话风格。"
sidebar:
  order: 2
---

TomoriBot的名称、头像、性格、说话风格与行为都保存在人格中。你可以同时使用多个人格，让每个角色通过自己的触发词与Webhook头像参与对话。这一页介绍人格的行为；知识与记忆请见[记忆](/zh-CN/features/knowledge/memory/long-term-memory/)。

## 创建人格

- `/persona create`：从头开始构建自定义人格。
- `/persona generate`：让人工智能根据提示和图像生成人格（需要支持结构化输出的提供方）。你还可以提供现有的TomoriBot预设集或SillyTavern角色卡（请参阅[SillyTavern支持](/zh-CN/features/integrations/sillytavern-support/)）。
- `/persona default`：切换到内置默认角色之一。
- `/persona export`和`/persona import`：备份或共享人格文件。导入支持添加人格作为具有自己的触发器和webhook头像的副人格。
- `/persona replace`：让服务器管理员更换人格的角色设定，同时保留记忆、主人格或副人格身份以及频道分配。可选择内置角色，或上传SFW格式的PNG或JSON角色卡。如需保留旧角色的设置和立绘，请先导出。
- `/persona remove`：删除副人格。

更换角色时，世界书默认保持不变，除非选择**从角色卡导入世界书**或**清除现有世界书**。导入会读取角色卡中的条目。如果条目列表为空，现有世界书会被清空。请仔细查看确认信息，因为此服务器上属于同一记忆谱系的人格会共用这本世界书。

### 把人格移到另一个服务器

要保留自定义人格的记忆标识，请在原服务器运行`/persona export`，再用同一个bot在目标服务器导入刚导出的TomoriBot文件。导入时选择保留记忆。如果旧角色卡没有身份证明，在首次使用这张卡的服务器里，人格的记忆会从头开始。

文件本身不含个人记忆。任何拿到文件的人都能用它恢复同一个人格。无论成员在哪个服务器与这个人格聊天，人格都能回想起与该成员有关的个人记忆。服务器记忆只保留在原服务器。

## 副人格

默认情况下，一个服务器最多可以有50个人格，包括1个主人格和最多49个副人格。自部署时可以用`MAX_PERSONAS_PER_SERVER`调整上限。达到上限后，仍可替换主人格。要再添加副人格，请先用`/persona remove`移除一个。

副人格让多个角色在同一个服务器中共存：

- 每个副人格都有自己的性格、触发词与Webhook头像，所以同一频道里的角色会以各自的名称与图像发言。
- 新的副人格至少需要一个没有被其他人格使用的触发词。如果它的所有触发词都已被占用，bot会拒绝添加，并指出每个触发词已被哪个人格占用。使用`/persona default`或`/persona import`的`triggers`选项即可添加新的触发词。
- 多个副人格可以回复同一条消息，上限在`/config` > `行为` > `触发行为`中设置。
- 直接回复Webhook消息，就能继续与该人格对话。
- 使用`/persona import`并选择副人格选项来添加，再用`/persona`与`/persona remove`管理。

回复路由与Webhook身份的细节，请见[多个人格架构](/en/architecture/subsystems/multi-persona/)。

### 选择场景中的发言人格

运行`/generate scene`，用`persona_1`和`persona_2`选择两个不同的人格。想加第三位发言者，就用`persona_3`。输入名字即可搜索你在这个频道能使用的人格。在表单中设置轮数，并按需填写附加指令。每一轮都会按你选定的顺序发言。

## 塑造性格

通过 `/config` 微调人格的外观、说话方式与行为。在服务器中，这需要 `管理服务器` 权限，包括查看或编辑属性和示例对话。私信（DM）所有者可以配置自己的人格。

### 属性
<!-- anchor: attributes -->

打开`/config` > `人格` > 身份和个性来定义个性特征或身体细节（例如`friendly`、`red hair`或`ends sentences with *Nya~*`）。

:::tip
添加或编辑属性时，勾选 `可见性` 下方的 `公开属性`，这样其他人格在共用对话时也可以看到这条细节。私密秘密请保持私密，而外貌或举止等其他角色会注意到的细节，建议设为公开。
:::

### 示例对话
<!-- anchor: sample-dialogues -->

打开 `/config` > `人格` > `身份与性格`，通过示例教她说话风格。
使用名称宏来指代触发回复的人或当前生效的人格。
参见[提示词宏](/features/prompt-macros/#names)。

```text
{user}: What's your favorite hobby?
{bot}: Fufu~ I like knitting tiny clothes for tiny plushies~♥
```

有效示例对话的提示：

- 写出自然的交流，展示而不是讲述。
- 展示你希望她使用的语气和词汇。
- 在几个例子中增加多样性，以便她能够很好地概括。

### 名字与头像

打开`/config` > `人格` > 身份和个性，设置她对自己的称呼并上传她的头像。

对于自定义过的内置人格，服务器管理员可以在此页面选择`与预设集重新同步`。确认画面会显示哪些提示词、属性、示例对话、头像和立绘将发生变更。重新同步后将跟随未来的预设集更新，并丢弃这些本地修改。这会保留人格的名称、触发词、称呼习惯、记忆、历史记录和其他设置。已跟随其预设集的人格会显示`已与预设集同步`；自定义人格没有重新同步按钮。

你还可以在`/config` > `行为` > `常规行为`中设置自定义系统提示； 请参阅[行为调整](/zh-CN/features/chatting-personality/behavior-tweaking/)。

### 命名习惯

服务器管理员可以打开`/config` > `人格` > 命名习惯来设置人格如何称呼成员：

- 配置单独的男性、女性和中性前缀、后缀和地址术语。
- 不同的人格可以用不同的头衔来称呼同一用户（例如，一个称其为“队长”，另一个称其为“前辈”）。
- 个人覆盖遵循跨服务器的每个用户； 参见[个性化](/zh-CN/features/knowledge/personalization/)。

## 立绘（表情头像）
<!-- anchor: sprites-emotion-avatars -->

精灵是人格在对话期间切换的替代化身，以反映情绪（例如`happy`、`mad`或`embarrassed`）。

回复时，她会选择符合她情绪的精灵。要使用其中一个，她以`PersonaName (label):`开始回复行，然后Discord传递带有匹配精灵头像的消息。如果没有合适的精灵，她会用默认头像回复。

在`/config` > `人格` > Sprites中管理sprites（需要管理服务器）：

- **添加或替换**：选择人格，提供标签，上传图像（PNG、JPG或GIF），并可选择编写描述何时显示它的使用说明。
- **编辑**：更新现有精灵的标签、图像或说明。
- **删除**：删除不再需要的精灵。
- **导出和导入**：将人格的完整精灵包共享或备份为文件。

`保存为身份`切换将消息作者显示为Discord中的`Label (Persona)`，这对于具有多种形式的字符非常有用。

替换默认人格的头像会清除其内置精灵，因为它们描绘的是原始人格。你自己添加的精灵保持不变。运行`/persona default`会恢复内置精灵。

## 按频道指定人格

要选择在特定频道中回复你的人格而不更改服务器范围的设置，请使用个人聚焦； 参见[个性化](/zh-CN/features/knowledge/personalization/#personal-spotlight)。
