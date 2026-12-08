---
title: "網路搜尋與網址讀取"
sidebar:
  order: 2
---

TomoriBot 依下列順序嘗試搜尋引擎，並使用第一個成功的結果。她會略過無法使用或不支援所需類別的引擎；搜尋失敗時會嘗試下一個。

| 順序 | 搜尋引擎 | 可用性與涵蓋範圍 |
|---|---|---|
| 1 | Brave | 需要在 `/providers` 設定 Brave API 金鑰。支援文字、圖片、影片與新聞搜尋。 |
| 2 | SearXNG | 選用的自架伺服器。除了上述類別，也支援論文、程式碼、檔案與音樂。 |
| 3 | OpenRouter Search | 使用已儲存憑證的 OpenRouter 回合可用。支援文字、新聞、論文與程式碼搜尋。即使聊天模型免費，搜尋仍會使用 OpenRouter 額度。 |
| 4 | DuckDuckGo | 不需要 API 金鑰，僅支援文字搜尋。速率限制或 bot 驗證仍可能導致搜尋失敗。 |

例如，Brave 無法使用或失敗時，TomoriBot 會嘗試 SearXNG，接著在支援該搜尋時嘗試 OpenRouter 與 DuckDuckGo。圖片和影片搜尋無法退回使用 DuckDuckGo。

:::tip
在 Brave 儀表板設定用量上限，控制搜尋費用。
:::

SearXNG 和 Crawl4AI 是選用的自架伺服器；Crawl4AI 可擷取經瀏覽器渲染的網頁。請參閱[自架](/self-hosting/)。
