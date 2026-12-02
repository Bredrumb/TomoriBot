---
title: "年齡限制指令"
sidebar:
  order: 3
---

TomoriBot把僅限成人的`/nsfw`指令分類放在Discord內建的年齡門檻後方，在你選擇加入之前都是隱藏的。這一頁說明如何存取它，以及它在哪裡可用。

TomoriBot 不會對生成的聊天、圖片或影片加入內容過濾器。模型能生成什麼取決於供應商與模型。圖片及影片生成也取決於伺服器的功能設定，不受 `/nsfw` 指令分類限制。其他功能可能有自己的限制，例如 [Danbooru 搜尋](/features/capabilities/tools-and-extensions/danbooru/)。

## 啟用年齡限制指令

1. 在Discord中，開啟`User Settings` > `Privacy & Safety`。
2. 切換至`Allow access to age-restricted commands in apps`。你必須年滿18歲。
3. 在標記為`Age-Restricted Channel`的通道中執行年齡限制的命令。若要標記頻道，請右鍵點選頻道，選擇`Edit Channel`，然後開啟`Age-Restricted Channel`（需要管理頻道權限）。

如果命令受到限制且頻道未標記年齡限制，則Discord將不會顯示或允許執行該命令。

:::tip
`/nsfw` 預設僅限管理員使用，也包含 NSFW 人格指令。`/nsfw persona default` 列出 NSFW 預設集，`/nsfw persona import` 可匯入標記為 NSFW 的人格；一般 `/persona` 指令會隱藏或拒絕它們。
:::

## 什麼受到限制

- **NSFW內容設定**：`/nsfw jailbreaks`會切換針對過度嚴格的*供應商端*內容過濾器的繞道做法。請看[行為調整](/zh-TW/features/chatting-personality/behavior-tweaking/#無審查輸出)。

年齡限制內容僅限成人使用者，請負責任地使用，並遵守Discord的[社群守則](https://discord.com/guidelines)。在`/help`中選擇`行為`，然後選`年齡限制指令`，就能在Discord裡看到同樣的逐步說明。
