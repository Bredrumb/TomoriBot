---
title: "图像生成"
sidebar:
  order: 1
---

TomoriBot 可以根据描述生成图像，或编辑参考图像。在聊天中向她提出请求，或使用 `/generate image`。如需手动使用 [NovelAI](/features/integrations/novelai/#image-generation) 生成，请使用 `/novelai generate image`。

:::tip
如果在聊天中没能生成图像，请试试`/generate image`中的`自己写提示词`。这个模式会直接调用图像模型，即使聊天模型不能使用工具也可以画图。
:::

选择`画出现在正在发生的事`时，用`persona`指定由哪个人格构思并发送图像。留空时由主人格发图。如果你在这个频道不能使用主人格，TomoriBot会选择第一个可用的人格。`自己写提示词`模式会忽略`persona`。

## 她能做什么

- **文本到图像**：根据描述生成图像。
- **图像到图像**：编辑或重新设计现有图像。
- **修复**：重画特定区域，同时保留其余区域。
- **外画**：将画布延伸到原始框架之外。
- **可定制的宽高比**。
- **参考图像**：从消息附件、贴纸、表情符号或用户和人格头像中提取。提及用户或人格以将其头像作为参考。

可选的 `model` 参数可为当前图像选择模型，而不会更改你的默认设置。自动补全选项包含来自服务器已保存提供方和你的个人提供方中的兼容模型；个人条目会显示 `（通过个人提供方）`。留空则使用常用模型。在自动模式下，这会选择图像模型，而规划提示词的模型保持不变。

在任一模式下，将 `nsfw` 设置为 `true` 即可将生成的图像隐藏在 Discord 防剧透遮罩后。这只会更改 Discord 显示图像的方式；不会更改生成内容或提供方的内容过滤器。

可用的编辑模式取决于活动后端。文本到图像和图像到图像在云提供方（Google、Vertex、OpenRouter）上工作。本地 [ComfyUI](/zh-CN/self-hosting/local-endpoints/setup-comfyui/) 自定义端点支持修复和修复，并且取决于该端点声明的功能。你的设置不支持的模式会自动从模型中隐藏。

当她生成图像时，她会将你的人格的外观标签与服务器范围的正面和负面标签（如果支持）结合起来。结果以Discord媒体库的形式出现，其中包含生成详细信息，包括任何引用的用户或人格。

## 标签自定义
<!-- anchor: tag-customization -->

每个标签源都可以使用预填充模式进行就地编辑：

- **`/config` > `人格` > `图像生成细节`**：所选人格的`外貌`标签（她的外观）。需要管理服务器权限。
- **`/personal config`**：你自己的外观标签，每当图像生成引用你时就会应用。跟随你穿越每台服务器（请参阅[个性化](/zh-CN/features/knowledge/personalization/)）。
- **`/config` > `模型` > `图像生成默认值`**：使用`编辑正向`和`编辑负向`设置添加到每一代或远离每一代的默认标签。负标签仅在后端支持负提示时适用。提交空框将重置为内置默认值。

在聊天中发起趣味互动，或使用`/reward`和`/punish`时，TomoriBot默认会尝试配图。把指令的`generate_image`设为`false`就能跳过配图，人格回应时也不会配图。每次互动最多配一张图。如果开启了配图，但发起互动时没有图，第一次回应时还可以补上。每条新指令都会开始一次新的互动。

- 打开`/providers`或`/personal providers`，选择`更改默认图像模型`。选`自动`时，TomoriBot会使用最近启用的文生图模型。
- 在`/config` > `模型` > `图像生成默认值`中选择`更改默认风格片段`。想只为这次互动换个风格，可以在`style_snippet`中按名称或用途搜索。

这些设置只影响趣味互动。用服务器密钥生成的每张图都会消耗你的一次图像配额。

如果你没有外貌标签，也没有可用的参考图，TomoriBot可能会把你的Discord头像发给图像提供方。将隐私等级设为`完全`即可阻止发送头像。

## 风格片段
<!-- anchor: style-snippets -->

`/generate image`的两种模式都可以用`style_snippet`按名称或用途搜索已保存的风格。选好风格后再描述场景。在`自己写提示词`模式下，TomoriBot会把风格片段直接加进你的提示词。

在聊天里，你可以说「用Rainy Afternoon风格画一座安静的车站」。在聊天中，或在自动模式下将`style_snippet`留空时，TomoriBot也可以根据风格描述自行选择。两种情况下，她都会把片段加到服务器默认的正向标签里。

服务器管理员可以在 `/config` > `模型` > `图像生成默认值` 里保存最多 24 种风格，服务器里的所有人都能使用。风格名称会保留原来的大小写，使用时不区分大小写。比如 `Rainy Afternoon` 和 `rainy afternoon` 指的是同一种风格。

聊天模型只能看到每个片段的名称和用途。图像提供方会收到所选片段里的标签或文字描述。服务器管理员可以在编辑器和导出的配置文件里查看片段全文。

## 标签查询
<!-- anchor: tag-lookup -->

开启 **Danbooru 搜索** 后（`/config` > `插件` > `可用工具`），她可以在作画前查询角色的准确标签与服装，比如「我的 OC 穿着莱莎的衣服」就能让你的 OC 穿上莱莎的服装。参见 [Danbooru 标签查询](/features/capabilities/tools-and-extensions/danbooru/)。

使用 `Default + Image Generation Expert` 系统提示词预设集（`/config` > `行为` > `常规行为`）时，她查询标签会更加稳定，该预设集还会指导她如何排列动漫标签以及何时改用自然语言描述。在 Auto 模式下运行 `/generate image` 同样支持查询标签。

## 设置

1. 通过`/config` > `模型` > `切换模型`配置图像模型。
2. 在`/config` > `插件` > `可用工具`中开启`图像生成`。
3. 在聊天中询问她，或者运行`/generate image`。

## 提供方支持

本机图像生成可在Google、Vertex AI、Vertex AI Express、OpenRouter、Z.ai、NVIDIA NIM和NovelAI（动漫风格）上使用。有关完整的提供方矩阵，请参阅[提供方和模型](/zh-CN/features/setup-administration/providers-and-models/#supported-providers)。

对于通过ComfyUI在你自己的硬件上进行本地生成，请参阅[设置：ComfyUI](/zh-CN/self-hosting/local-endpoints/setup-comfyui/)。
