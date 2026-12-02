---
title: "网页搜索与URL读取"
sidebar:
  order: 2
---

TomoriBot按下列顺序尝试搜索引擎，并使用第一个成功的结果。她会跳过不可用或不支持所请求类别的引擎，搜索失败时会尝试下一个。

| 顺序 | 搜索引擎 | 可用性与范围 |
|---|---|---|
| 1 | Brave | 需要在`/providers`中配置Brave API密钥。支持文本、图像、视频和新闻搜索。 |
| 2 | SearXNG | 可选的自部署服务器。除上述类别外，还支持论文、代码、文件和音乐。 |
| 3 | OpenRouter Search | 使用已保存凭据的OpenRouter对话中可用。支持文本、新闻、论文和代码。即使聊天模型免费，搜索仍消耗OpenRouter额度。 |
| 4 | DuckDuckGo | 无需API密钥，仅支持文本搜索。速率限制或bot检查仍可能导致搜索失败。 |

例如，Brave不可用或失败时，TomoriBot会尝试SearXNG，再尝试支持该类别的OpenRouter和DuckDuckGo。图像和视频搜索无法回退到DuckDuckGo。

:::tip
在Brave控制台中设置用量上限可以控制搜索费用。
:::

SearXNG和Crawl4AI是可选的自部署服务器；Crawl4AI提供浏览器渲染的页面获取功能。参阅[自部署](/self-hosting/)。
