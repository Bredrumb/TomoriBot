---
title: "内置工具"
sidebar:
  order: 0
---

工具取决于支持工具调用的活动提供方和模型。许多都受到功能开关（`/config` > `插件` > `可用工具`）、Discord权限、模型能力或可选的API密钥的限制。

:::tip
如果某个功能似乎不可用，请询问她原因。她可以报告服务器的功能开关以及活动模型是否支持工具调用，这通常能指出需要修改的设置项。
:::

| 工具 | 提示词宏 | 需要 | 它的作用 |
|---|---|---|---|
| 审核能力 | `{capabilities_tool}` | - | 在回答之前检查当前的聊天能力、指令或设置。 |
| 创建/更新长期记忆 | `{memory_tool}` / `{memory_update_tool}` | `self_teaching_enabled` | 保存或替换稳定的服务器事实或用户偏好。 |
| 更新短期记忆 | `{short_term_memory_tool}` | - | 为当前频道或故事线保存临时工作记忆。 |
| 创建/更新任务 | `{task_tool}` / `{task_update_tool}` | `task_management_enabled` | 安排或编辑提醒与自我任务（参见[计划任务](/features/capabilities/scheduled-tasks/)）。 |
| 跨频道消息 | `{cross_channel_tool}` | `cross_channel_messaging_enabled` + 请求者可在该频道发言 | 在另一个频道或子区中行动，并提供可选的报告。 |
| 创建子区 | `{create_thread_tool}` | `thread_creation_enabled` + 子区权限（在其他频道时请求者也需具备） | 打开公共子区并发布其起始消息。 |
| 掷骰子 | - | `dice_rolling_enabled` | 公开掷骰子并将返回的结果用于角色扮演。 |
| 选择贴纸 | `{sticker_tool}` | `sticker_usage_enabled` | 在回复中添加匹配的服务器贴纸或自定义表达。 |
| 管理消息 | `{manage_message_tool}` | `manage_message_enabled` | 置顶、编辑或删除最近的消息（置顶需要`管理消息`）。 |
| 屏蔽/取消屏蔽用户 | `{block_user_tool}` / `{unblock_user_tool}` | `user_blocking_enabled` | 人格范围内的用户静音/屏蔽（不触及记忆）。 |
| 与最近的消息互动 | `{message_interaction_tool}` | - | 对最近的消息添加反应或发送简短的回复。 |
| 查看头像 | `{profile_picture_tool}` | 视觉模型或 `vision_llm` | 检查用户或人格的头像。 |
| 阅读文档 | `{document_tool}` | - | 从PDF或任何UTF-8文本文件中提取文本：源代码（`.py`/`.ts`/`.rs`/…）、`.json`、`.yaml`、`.md`、`.txt`以及任何非二进制附件。 |
| 显示消息元数据 | `{message_metadata_tool}` | - | 为最近的回合附带标识符和时间戳，以实现精准定位。 |
| 处理YouTube视频 | `{youtube_tool}` | 具有视频支持的模型 | 按需分析特定的YouTube链接。 |
| 动态查看器 | `{motion_viewer_tool}` | `motion_viewer_enabled` + 聊天模型支持图像输入，或配置了单独的视觉模型 | 查看动画GIF，或将视频附件采样为带时间戳的图像。 |
| 分析图像 | `{image_analysis_tool}` | 配置为 `vision_llm` | 将图像理解委托给单独的视觉模型。 |
| 生成图像/动漫图像 | `{image_generation_tool}` / `{anime_image_generation_tool}` | `imagegen_enabled` + 具备能力的提供方 | 生成或编辑图像（参见[媒体生成](/features/capabilities/media-generation/image-generation/)）。 |
| Danbooru 标签查询 | `{tag_search_tool}` | `danbooru_enabled` | 将角色名称、昵称和猜测的标签转换为准确的 Danbooru 标签（参见[Danbooru 标签查询](/features/capabilities/tools-and-extensions/danbooru/)）。 |
| Danbooru 插画搜索 | `{booru_post_search_tool}` | `danbooru_enabled` | 发送最多 4 张符合 1 到 2 个标签的现有 Danbooru 图像（参见[插画搜索与投稿读取](/features/capabilities/tools-and-extensions/danbooru/#art-search-and-post-reading)）。 |
| Danbooru 投稿读取 | - | `danbooru_enabled` | 通过 ID 或链接读取单个 Danbooru 投稿的分组标签。 |
| 生成语音消息 | `{voice_message_tool}` | 语音模型 + 人格语音 + `voice_message_enabled` | 发送 Discord 语音回复。 |

### 动态查看器
<!-- anchor: motion-viewer -->

上传GIF或视频，并让Tomori分析其中的动作。原生支持视频的模型仍会按平常方式接收视频。其他情况下，动态查看器会将视频中的采样画面排列成网格。每个画面都会标注时间戳。采样不包含音频，也可能漏掉帧与帧之间的短暂动作。

如果聊天模型支持图像，它会直接收到这些画面。对于纯文本模型，请在 `/config` > `模型` > `切换模型` 中选择视觉模型。Tomori会在一次请求中把这些画面和时间戳发送给该模型，再把模型的描述交给聊天模型。向视觉模型提供方发出的额外请求可能会产生费用。如果模型既不支持图像输入，也没有视觉模型，动态查看器就无法使用。

拥有 `管理服务器` 权限的成员可以在 `/config` > `插件` > `动态查看器` 中调整采样设置。在 `/config` > `插件` > `可用工具` 中启用或关闭该工具。

| 设置 | 默认值 | 效果 |
|---|---|---|
| 文件大小上限 | 主机默认值（通常为 25 MB） | 动态查看器会打开的GIF或视频最大大小。留空则沿用主机默认值，或输入不超过显示的主机上限的大小。 |
| GIF输出 | 单独画面 | 最多发送 10 张静态图像，并标注各自的起止时间。选择网格可让GIF与视频使用相同的图像数量上限。 |
| 网格最长边 | 1280 px | 整张网格图像最长边的尺寸上限。 |
| 每个网格的画面数 | 9 | 每张网格最多包含的画面数。画面越少，每个画面可占的空间越大。 |
| 每个附件的网格数上限 | 2 | 单个附件最多发送给模型的网格数。 |

默认预算最多可容纳 18 个视频画面。码率为 6 Mbps 时，25 MB 大约可存放 35 秒视频，平均每 1.9 秒采样一次。同一分辨率的录像，其码率和时长也可能不同。如果片段超过上限，请上传更短的片段或较小的副本。画面尺寸过大或解码速度过慢也会导致处理停止。

### 条件提示词区块
<!-- anchor: conditional-prompt-blocks -->

使用[工具宏](/features/prompt-macros/#tool-macros)在保存的指令中插入函数名称。使用[条件区块](/features/prompt-macros/#conditional-prompt-blocks)仅在工具或功能可用时才包含这些指令。
