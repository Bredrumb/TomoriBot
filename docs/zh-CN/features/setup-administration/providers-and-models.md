---
title: "提供方与模型"
sidebar:
  order: 1
---

TomoriBot连接到外部AI提供方，而不是托管内置模型。你可以连接Google Gemini、OpenRouter和NovelAI等托管服务，或将其指向本地自部署端点。你至少需要一位提供方才能开始聊天。

## 订阅

在启用了订阅功能的托管版 TomoriBot 中，可以使用 `/subscribe` 关联你的 Patreon 会员资格并查看剩余配额。拥有管理服务器权限的成员可以在概览中选择 `赞助此服务器`，或在 `已赞助的服务器` 下选择 `+ 赞助当前服务器`。`/providers` 也提供赞助选项。
每个服务器只能有一位生效中的赞助者。在移除现有赞助前，`服务器已设置赞助` 处于禁用状态。你可以赞助多个服务器；它们将与你的个人使用共享配额。

## API密钥
<!-- anchor: api-keys -->

在首次设置期间使用`/setup`添加提供方密钥，或者稍后通过选择`+ 添加新提供方`从`/providers`添加提供方密钥。密钥在静态时进行加密，因此任何人（包括服务器管理员）都无法读回它们。

`/setup`询问回复应该如何首先到达模型，答案决定它收集的内容：

| 模式 | 它收集什么 |
|---|---|
| 人工智能提供方（推荐） | 目录中的提供方及其API密钥，已作为草稿进行验证和加密。|
| 自定义端点 | 端点连接和一个文本模型，在向导内注册。请参阅[自定义端点](#custom-endpoints)。|
| 用户BYOK（仅限服务器） | 什么都没有：服务器不保留自己的提供方，因此成员必须提供个人提供方。|

在你按`完成设置`之前，不会将任何内容写入数据库。废弃或过期的向导不会影响服务器现有的提供方数据行。要替换现有密钥，请使用`/providers`，因为`/setup`不会在已配置的服务器上运行。

替换提供方的密钥会保留其保存的采样设置，包括输出词元上限。

每个提供方都有自己的密钥生成步骤。在`/help`中，选择`设置`，然后选择`获取API密钥`，然后选择你的提供方进行分步演练，或使用以下起点：

| 提供方 | 备注 | 获取密钥 |
|---|---|---|
| Google Gemini | 免费套餐即可使用所有功能。建议首先设置。| [Google AI Studio](https://aistudio.google.com/apikey) |
| OpenRouter | 各种付费模型，一键搞定。| [OpenRouter 密钥](https://openrouter.ai/settings/keys) |
| NovelAI | 用于故事创作、角色扮演和图像生成的订阅服务。| [NovelAI](https://novelai.net/) |
| DeepSeek | 即用即付推理模型。| [DeepSeek](https://platform.deepseek.com/api_keys) |
| NVIDIA NIM | 托管文本、嵌入和图像。| [NVIDIA Build](https://build.nvidia.com/) |
| Anthropic | 通过API使用Claude模型（不是Claude Code）。| [Anthropic](https://console.anthropic.com/) |
| Z.ai | GLM系列。🟡 ToS仅允许用于编程和智能体场景。| [Z.ai](https://z.ai/) |
| Vertex AI | 通过`gcloud` ADC的Google Cloud（最适合本地运行或开发设置）。| 见下文 |
| Vertex AI Express | 使用Google Cloud API密钥的BYOK（预览版，部分Gemini模型）。| [Express Mode](https://console.cloud.google.com/expressmode) |
| 自定义 | 任何OpenAI兼容端点（Ollama、vLLM、LiteLLM，...）。| 请参阅[自定义端点](#custom-endpoints) |

:::caution
切勿与其他人共享你的API密钥。从`/providers`中的`编辑端点`操作添加或替换自定义端点的承载身份验证令牌。
:::

运维人员可开启自动移除闲置 API 密钥的功能。若已保存的配置遗失了密钥，可在 `/providers` 或 `/personal providers` 中使用**编辑**重新添加。已保存的模型设置将保留。移除存储的密钥不会在提供方处将其撤销，也不会清除备份中的副本。

Vertex AI使用应用程序默认凭证 (ADC) 而不是存储的机密进行身份验证。对于本地托管，ADC可以来自`gcloud`； 托管部署应使用工作负载身份或服务帐户。AI Studio API密钥单独无法验证完整的Vertex AI。所选的Google云项目必须启用计费和Vertex AI API，并且主机身份需要Vertex访问权限。部署 TomoriBot 的人可以将 Vertex AI 限制为仅供特定服务器和用户使用；其他人需要选择其他提供方。设置指南可从`/help`中的`API Keys`页面上的Google Vertex AI获取。

Google Gemini 与 Vertex AI 的配置通过已认证的模型列表端点来验证凭据，Vertex AI Express 则使用 `countTokens` 验证 API 密钥，因此配置过程绝不会生成文本。

### 可选：Brave Search密钥

Brave Search与你的AI提供方是分开的。在`/providers`中添加它的密钥，她就能搜索网页。其他设置搜索的方式请参阅[网页搜索](/features/capabilities/tools-and-extensions/web-search/)。🟡 Brave包含每月5美元的免费额度，因此请在Brave仪表板中设置5美元的使用限额，以避免意外收费。

## 选择模型

使用 `/providers` 管理服务器凭据、模型目录和端点注册。使用 `/config` > `模型` > `切换模型` 设置服务器默认模型。这两个命令都需要管理服务器权限。

个人成员使用`/personal providers`管理自己的凭据和目录，然后在`/personal config`中选择个人模型。个人设置遵循他们使用TomoriBot的每台服务器。用户设置请参见[个性化](/features/knowledge/personalization/#your-own-providers)。

新的 OpenRouter 配置使用 DeepSeek Flash Latest 作为聊天模型，Gemini 3.1 Flash Lite 作为视觉备用模型。两者均消耗 OpenRouter 积分。更换密钥时会保留你的视觉模型选择，包括 `- No Model`。

面板的标题为`服务器提供方`和`个人提供方`，因此打开时所有权很明确。

大多数功能每次只使用一个模型。对于[图像生成](#choosing-image-models)，你可以让 Tomori 从多个模型中选择。

- **文本**：主要聊天模型。
- **视觉**：当聊天模型无法读取图像时。
- **嵌入**：为[文档知识库](/features/knowledge/memory/documents/)提供支持。
- **判定**：已注册的[判定模型](#decision-models)。[Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges)使用它来决定何时加入对话。
- **视频**：视频生成。
- **TTS（语音设计）**：使用已保存的语音描述进行朗读。
- **TTS（声音克隆）**：使用参考样本或提供方语音进行朗读。
- **语音识别**：通过托管转写模型或自定义端点转写音频附件。先选择提供方，再选择其模型；`- 无模型` 会停止使用服务器密钥进行转写。

模型列表会标出各提供方的默认模型，并以美元显示价格。文本和判定模型显示每 100 万输入和输出 token 的价格。OpenRouter图像模型显示每张图片或每 100 万图片token的价格，视频模型显示TomoriBot默认分辨率下每秒视频的价格。OpenRouter语音模型的计费单位各不相同。Fish按每 100 万UTF-8字节计费，Seed按音频秒数计费，Qwen按每 100 万输入和输出token分别计费。自己注册的图像模型不显示价格。未列出价格的模型可能不按量计费，或未收录在 TomoriBot 的目录中，在使用前请查看提供方的定价页面。

前六个槽选择模型目录记录。TTS和STT插槽改为选择服务器范围的端点，激活选定的端点而不是编写模型列。在`/providers`中注册并编辑这些端点。`/personal config`保留6个个人模型路由插槽，不包括个人TTS/STT端点选择器。

你还可以管理`/providers`中的自动故障转移和负载平衡的备份密钥。

### 选择图像模型
<!-- anchor: choosing-image-models -->

在 `/config` 或 `/personal config` 中，打开 `模型` > `切换模型` > `更改可用图像模型`。勾选 Tomori 在[聊天中生成图像](/features/capabilities/media-generation/image-generation/)以及自动生成时可以选择的模型。如果列表有多页，保存其中一页不会影响其他页的勾选状态。

个人选择会分别替换服务器的 [NovelAI](/features/integrations/novelai/#image-generation) 和其他所有图像模型选择。例如，你可以使用自己的 NovelAI 密钥，同时继续使用服务器的 Google 模型。要求个人密钥的服务器只会提供你自己的模型。

要注册其他模型，请在 `/providers` 或 `/personal providers` 中选择对应的提供方或端点，然后选择 `+ 添加新的图像模型`。在 `用途／描述` 中用不超过 160 个字符说明何时选用该模型，例如「编辑照片时，如果要保留人物的面貌，就用这个模型。」聊天模型会收到这段文字，因此请勿写入私密信息或密钥。希望 Tomori 自己选用这个新模型时，请到 `切换模型` 中勾选它。

`/generate image` 和 `/novelai generate image` 中的 `model` 选项允许你单次使用任意兼容的已注册模型，即使它没有被勾选。手动生成会优先使用已勾选的默认模型，其次是该指令对应的第一个已勾选模型；如果没有任何模型被勾选，则使用已保存的默认模型。

## 判定模型
<!-- anchor: decision-models -->

判定模型是 `/providers` 和 `/personal providers` 中的一个独立类别。它们以概率形式回答具类型的问题（是或否，或从多个选项中选择一个）。注册不会改变活动的聊天模型。在 `/config` > `模型` > `切换模型` 中选择服务器的判定模型。除非在 `/config` > `插件` > `Natural Nudges` 中选择了其他检查模型，否则 [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) 会将其用作主动搭话检查模型，以判断对话是否契合某个人格的兴趣。

OpenRouter 是受支持的原生提供方。保存其密钥，打开其模型下拉菜单，然后选择 `+ 添加判定模型`。从其已验证的判定目录中输入 ID。全局目录保留了一份满足不同需求的精选列表：Decider Flash V1.2（默认，快速且低成本）、Jev 1.14（更高精度）、GPT-6 Luna Decisions（最大输入）以及 Mercury Decide Free（实验用途）。这些角色遵循记录在案的功能；准确率与阈值需要针对你自己的问题进行测试。每周目录检查会提供新条目以供审查。其他注册归属于其服务器或个人所有者。原生发现提供记录在案的输入限制和价格。聊天目录无法建立判定支持。

对于自定义服务，选择 `添加新的自定义端点`，然后在 `API 兼容性` 中选择 `兼容 System One` 或 `兼容 OpenAI Decisions`。保存 API 基础 URL 和可选的 Bearer 凭据。其模型下拉菜单提供 `+ 添加判定模型` 并继承该协议。输入记录在案的模型 ID 和输入 token 限制（至少 512）。Jev、Laya 和 Kev 使用 System One 兼容性。现有的聊天兼容和 Ollama 原生端点不提供此操作。

裸源规范化为 `/v1`。显式版本和网关前缀保持不变：`https://decision.example.invalid/gateway/v1` 在 System One 下调用 `/gateway/v1/systemone`，在 OpenAI Decisions 下调用 `/gateway/v1/decisions`。可达性检查使用 `GET <stored-base>/models` 且不发送对话数据；它不证明模型功能。当自动发现无法建立必要的功能元数据时，自定义模型将根据其服务文档手动注册。

打开已保存的判定注册即可对其进行编辑。自定义编辑会保留其确切的模型和端点身份。在 `注册操作` 下选择 `删除此判定注册` 可以在保留连接和凭据的同时将其删除。删除其父提供方或端点会移除该所有者的注册。其他所有者保留共享条目。模型列表在达到 18 个可编辑注册后使用现有页面控件进行分页。

提供方注册和凭据保留在预设/配置导出和导入之外。重置配置会保留保存的注册；删除父项会显式清理它们。

## 自定义端点
<!-- anchor: custom-endpoints -->

自定义端点允许你将自部署或代理支持的服务（Ollama、LM Studio、LiteLLM、vLLM、ComfyUI、本地TTS/STT）注册为标记的提供方捆绑包。自定义语音合成和语音识别端点仅供服务器使用。

- **服务器范围**：打开`/providers`注册和编辑服务器端点。
- **个人范围**：打开`/personal providers`获取个人模型目录（参见[个性化](/features/knowledge/personalization/#your-own-providers)）。个人语音端点不是从`/personal config`中选择的。

为端点设置一个便于在模型菜单和语音报告中识别的标签。相关注册可使用相同标签分组；共享端点URL的模型可以归入同一连接。例如，将WhisperX服务器标记为`whisperx`，选择OpenAI兼容转写，再输入它提供的模型，例如`large-v3-turbo`。

添加自定义端点：

1. 在`/providers`中，选择`+ 添加新自定义端点`。
2. 选择API兼容性并保存连接。保存准备该协议支持的功能，而无需注册任何模型。
3. 选择新端点并使用其模型下拉列表来注册准确的模型代码和功能。添加模型会激活它的该功能。
4. 使用相同的下拉菜单附加更多模型或编辑现有注册。文本模型以这种形式声明自己的功能，图像模型声明它们支持哪些请求模式。

对于TTS和STT，在`/providers`中注册端点及其模型，然后在`/config` > `模型` > `切换模型`中选择并激活端点。这些语音槽选择端点而不是模型目录条目。

API兼容性决定了服务实现的请求路径和有效负载，因此它也决定了连接准备哪些功能槽。为这些插槽注册确切的模型是一个单独的步骤，因为无法仅从端点URL可靠地推断出协议。

`/setup`的`自定义端点`模式在向导中执行相同的两个步骤：`配置连接`在可达性检查后面保存API兼容性、标签、URL和可选的身份验证令牌，`配置文本模型`注册确切的文本模型及其功能声明。模型按钮保持禁用状态，直到连接验证为止，重新保存连接会清除模型声明，因为声明取决于API兼容性。当你按`完成设置`时，向导会同时创建连接、已保存的提供方、模型和活动模型行。该向导仅注册文本模型； 图像、视频、TTS和STT功能注册在`/providers`中。

OpenCode Go (`https://opencode.ai/zen/go/v1`) 和OpenCode Zen (`https://opencode.ai/zen/v1`) 作为OpenAI兼容的自定义端点。TomoriBot向它们发送所需的每次对话会话ID，该ID源自频道和人格的哈希值，因此Discord ID不会离开机器人。

对于OpenAI兼容的文本模型，请在添加或编辑模型时选择**文本请求格式**。**聊天补全**（默认）会将请求发送至 `/chat/completions`。**Responses API** 会使用 `/responses`。例如，两个模型可以共用 `https://gateway.example/v1` 和同一把密钥，同时使用不同的格式。仅凭模型列表无法判断哪些路由可用。请确认你的服务支持所选格式，以及你需要的工具和推理组合。Tomori 绝不会为了重试请求而切换格式。

**聊天补全兼容性**在使用 Responses 期间仍会保持保存状态，如果切回聊天补全，这些设置会重新生效。请为两种格式分别设置工具调用、图像输入和结构化输出。

有关运行本地服务器的完整演练，请参阅：

- [设置：本地LLM](/self-hosting/local-endpoints/setup-local-llm/)：Ollama、KoboldCPP、LM Studio、vLLM、LiteLLM。
- [Setup: ComfyUI](/self-hosting/local-endpoints/setup-comfyui/)：本地图像和视频生成。
- [设置：ChatMock](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/)：ChatGPT帐户或Codex CLI。

## 支持的提供方
<!-- anchor: supported-providers -->

如果你没有硬件来托管自己的模型，TomoriBot支持广泛的云服务。并非每个提供方都提供所有功能。

### LLM提供方

| 提供方 | 流式输出 | 工具调用 | 图像输入 | 嵌入 | 备注 |
|---|---|---|---|---|---|
| Google Gemini | ✅ | ✅ | ✅ | ✅ | 提供免费模型 |
| OpenRouter | ✅ | ✅ | ✅ | ✅ | 消耗 OpenRouter 积分 |
| Anthropic (API) | ✅ | ✅ | ✅ | - | 不是Claude Code |
| NovelAI | ✅ | - | - | - | 文本模型无法使用工具；参见 [NovelAI](/features/integrations/novelai/) |
| NVIDIA NIM | ✅ | ✅ | ✅ | ✅ | 提供免费模型 |
| DeepSeek | ✅ | ✅ | - | - | - |
| Z.ai | ✅ | ✅ | ✅ | - | 免费模型； 🟡 ToS = 仅限编码和代理使用 |
| Z.ai Coding | ✅ | ✅ | - | - | 订阅方案 |
| Google Vertex AI | ✅ | ✅ | ✅ | ✅ | 包括“免费”Express版本 |
| Codex CLI（通过ChatMock） | ✅ | ✅ | ✅ | - | [设置](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/) |

### 图像生成

| 提供方 | 文本转图像 | 图像到图像 | 局部重绘 | 备注 |
|---|---|---|---|---|
| Google | ✅ | ✅ | - | - |
| OpenRouter | ✅ | ✅ | - | - |
| NovelAI | ✅ | ✅ | ✅ | 参考图与局部重绘支持取决于[模型版本](/features/integrations/novelai/#image-generation)。 |
| NVIDIA | ✅ | - | - | 仅文生图 |
| Z.ai | ✅ | - | - | - |

这些是默认能力。在 `图像能力` 中，只勾选该模型及其 API 支持的模式。这些设置决定了 Tomori 在使用该模型时可以调用哪些选项。

对于通过 `/chat/completions` 生成图像的自定义OpenAI兼容模型，请在 `/providers` 或 `/personal providers` 中打开对应端点并编辑该图像模型。将 `图像请求格式` 设为 `聊天补全`。Images API格式会将所选比例转换为像素尺寸，例如正方形图像为 `1024x1024`。端点可能会限制接受的尺寸。

开启 `参考图像` 后，图像API格式会像OpenAI那样以JSON形式将参考图像发送至 `/images/edits`。如果服务器只接受以文件上传形式传入参考图像，则无法在该格式下使用参考图像。

### 视频生成

| 提供方 | 文本转视频 | 图像转视频 | 备注 |
|---|---|---|---|
| Google | ✅ | ✅ | 异步轮询工作流程 |
| OpenRouter | ✅ | ✅ | 异步轮询工作流程 |
| Z.ai | ✅ | ✅ | 异步轮询工作流程 |

### 语音与音频
<!-- anchor: voice-and-audio -->

| 提供方 | 文本转语音 | 语音识别 |
|---|---|---|
| ElevenLabs | 声音克隆（`eleven_v4`、`eleven_v4_turbo`、`eleven_v3`、`eleven_multilingual_v2`） | ✅（`scribe_v3`、`scribe_v2`） |
| Google Gemini | 语音设计 | ✅ |
| Vertex AI（标准、全局） | 语音设计 | ✅ |
| OpenRouter Fish | 声音克隆 | 否 |
| OpenRouter Seed Audio、Qwen-Audio-3.1-TTS Next | 语音设计 | 否 |
| OpenRouter 转写模型 | 否 | ✅ |

OpenRouter的声音克隆默认使用Fish S3 Pro，语音设计默认使用Seed Audio 1.0。要添加其他模型，请在`/providers`或`/personal providers`中打开OpenRouter，选择`+ 添加新的语音合成模型`，再从OpenRouter的语音模型目录中复制并填入完整的模型ID。保存后，你选择的模式就会使用这个模型。

- 如果模型接受参考录音，请选择`声音克隆`。如果模型支持`[laughs]`这类提示，选`方括号标签`。如果还支持`<whisper>just these words</whisper>`这类写法，选`方括号+成对标签`。要用表情提示语气，选`表情`。要去掉所有提示，选`纯文本`。
- 如果模型接受一条包含声音描述、语气指示和台词的提示词，请选择`语音设计`。需要指定预设音色的模型可能会把声音描述也读出来。使用Qwen Next或你自己添加的模型时，整条提示词最多可写 1,100 个字符。

内置模型使用各自的脚本标记，只能选择表中列出的模式。

#### ElevenLabs
<!-- anchor: elevenlabs -->

ElevenLabs提供云端声音和语音转写。在`/providers`中添加它的密钥后，会将`eleven_v4`选为声音克隆模型；如果还没有其他转写模型，也会将`scribe_v3`选为语音识别模型。

| 模型 | 用途 |
|---|---|
| `eleven_v4` | 默认模型，会演绎`[whispers]`这类方括号提示 |
| `eleven_v4_turbo` | 速度更快，每个字符消耗一半额度 |
| `eleven_v3` | 会演绎方括号提示 |
| `eleven_multilingual_v2` | 适用于v3之前调好的声音，朗读前会移除方括号提示 |

| 目标 | 操作 |
|---|---|
| 给人格分配ElevenLabs声音 | 在`/config` > `人格` > `语音`中分配声音 |
| 克隆已保存的语音样本 | 从语音库分配样本，并为声音克隆选择ElevenLabs |
| 导入现有的即时语音克隆 | 先选择ElevenLabs的声音克隆模型，再打开`/config` > `模型` > `TTS 参数与语音` > `从 ElevenLabs 导入` |
| 使用你自己的账号 | 在`/personal providers`中添加密钥，并在`/personal config`中选择模型 |
| 停止使用服务器账号发送请求 | 在`/providers`中移除密钥 |

克隆样本时，首次请求会在所用密钥对应的账号中创建声音，需要即时语音克隆（Instant Voice Cloning）功能和空余声音槽位。共享同一样本的人格会复用该克隆声音，账号所有者可以从ElevenLabs下载这段音频。导入的克隆声音必须属于工作区的ElevenLabs账号，导入时会将其音频合并为一个语音库样本，其他声音克隆模型也可以使用这个样本。

开启服务器备用后，来自其他账号的人格声音会使用服务器密钥。切换到其他声音克隆模型后，如果新模型无法使用人格的样本或描述，人格仍会保留各自的ElevenLabs声音。

本地语音引擎包含在[自部署](/self-hosting/) 中。对于内置的网络搜索和URL读取，请参阅[工具和扩展](/features/capabilities/tools-and-extensions/web-search/)。
