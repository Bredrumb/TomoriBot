---
title: "網路搜尋與網址讀取"
sidebar:
  order: 2
---

TomoriBot 依下列順序嘗試搜尋引擎，並使用第一個成功的結果。她會略過無法使用或不支援所需類別的引擎；搜尋失敗時會嘗試下一個。

| 順序 | 搜尋引擎 | 可用性與涵蓋範圍 |
|---|---|---|
| 1 | Brave | 使用`/providers`設定的Brave API金鑰。若未設定，就使用bot主機的金鑰。支援文字、圖片、影片與新聞搜尋。 |
| 2 | SearXNG | 選用的自架伺服器。除了上述類別，也支援論文、程式碼、檔案與音樂。 |
| 3 | OpenRouter Search | 使用已儲存憑證的OpenRouter回合可用。支援文字、新聞、論文與程式碼搜尋。即使聊天模型免費，搜尋仍會使用OpenRouter額度。OpenRouter會透過Exa執行這些搜尋，而Exa會依[自己的政策](https://exa.ai/privacy-policy)保留查詢內容。 |

例如，Brave無法使用或失敗時，TomoriBot會先嘗試SearXNG；若OpenRouter支援該類搜尋，接著再嘗試OpenRouter。如果三者都沒有設定，她就只能透過搜尋用的MCP來搜尋。

:::tip
在 Brave 儀表板設定用量上限，控制搜尋費用。
:::

SearXNG 和 Crawl4AI 是選用的自架伺服器；Crawl4AI 可擷取經瀏覽器渲染的網頁。請參閱[自架](/self-hosting/)。

### 使用其他搜尋供應商

只要供應商提供搜尋用的MCP，你就可以連接使用。請依照[MCP 伺服器](/features/capabilities/tools-and-extensions/mcp-servers/)的說明，新增它的伺服器URL。

| 供應商 | 伺服器URL | 使用條件 |
|---|---|---|
| Exa | `https://mcp.exa.ai/mcp` | 不需要金鑰，但有免費版的速率限制 |

你選擇的`伺服器類型`會決定它如何與上述引擎搭配：

- `網頁搜尋`會取代所有內建搜尋，包括圖片、影片與新聞搜尋。這類MCP一次只能啟用一個。它[失敗時](/features/capabilities/tools-and-extensions/mcp-servers/#when-a-search-mcp-fails)會由上述引擎接手，因此查詢仍可能送到Brave。
- `一般用途`會保留內建搜尋，由人格決定要用內建搜尋還是MCP。

透過MCP搜尋可能會多消耗許多Token，因為人格會完整讀取MCP傳回的結果。以Exa測試時，每次搜尋約傳回27,000個字元。
