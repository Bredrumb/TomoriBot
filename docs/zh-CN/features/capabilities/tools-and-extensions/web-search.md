---
title: "网页搜索与URL读取"
sidebar:
  order: 2
---

TomoriBot按下列顺序尝试搜索引擎，并使用第一个成功的结果。她会跳过不可用或不支持所请求类别的引擎，搜索失败时会尝试下一个。

| 顺序 | 搜索引擎 | 可用性与范围 |
|---|---|---|
| 1 | Brave | 优先使用`/providers`中配置的Brave API密钥。如果那里没有配置密钥，就使用bot宿主配置的密钥。支持文本、图像、视频和新闻搜索。 |
| 2 | SearXNG | 可选的自部署服务器。除上述类别外，还支持论文、代码、文件和音乐。 |
| 3 | OpenRouter Search | 使用已保存凭据的OpenRouter对话中可用。支持文本、新闻、论文和代码。即使聊天模型免费，搜索仍消耗OpenRouter额度。OpenRouter通过Exa执行这些搜索，Exa会按照[自己的政策](https://exa.ai/privacy-policy)保留查询内容。 |

例如，Brave不可用或失败时，TomoriBot会先尝试SearXNG；如果OpenRouter支持这类搜索，再尝试OpenRouter。如果这三个引擎都没有设置，她就只能通过搜索类MCP来搜索。

:::tip
在Brave控制台中设置用量上限可以控制搜索费用。
:::

SearXNG和Crawl4AI是可选的自部署服务器；Crawl4AI提供浏览器渲染的页面获取功能。参阅[自部署](/self-hosting/)。

### 使用其他搜索提供方

如果某个提供方有搜索类MCP，你也可以连接使用。请按照[MCP 服务器](/features/capabilities/tools-and-extensions/mcp-servers/)中的说明添加它的服务器URL。

| 提供方 | 服务器URL | 使用条件 |
|---|---|---|
| Exa | `https://mcp.exa.ai/mcp` | 无需密钥，但受免费档位的速率限制 |

你选择的`服务器类型`决定了它如何与上面的引擎配合：

- `网络搜索`会取代所有内置搜索，包括图像、视频和新闻搜索。同一时间只能启用一个这类MCP。[它失败时](/features/capabilities/tools-and-extensions/mcp-servers/#when-a-search-mcp-fails)，上面的引擎会接手，因此查询仍有可能发送给Brave。
- `通用型`会保留内置搜索，由人格在两者之间自行选择。

通过MCP搜索可能会消耗多得多的词元，因为人格会完整读取MCP返回的结果。测试时，每次Exa搜索都返回了约27,000个字符。
