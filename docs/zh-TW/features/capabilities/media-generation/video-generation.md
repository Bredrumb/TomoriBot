---
title: "影片生成"
sidebar:
  order: 2
---

TomoriBot 可以根據描述生成短片或讓圖片動起來。在聊天中提出請求，或使用 `/generate video`。圖生影片會使用被回覆訊息中的第一張圖片作為起始畫面。支援的模型也能將它作為最後畫面，製作循環影片。

圖片和循環功能取決於所選模型。影片生成可能需要一些時間；供應商完成後，TomoriBot 會發布結果。`nsfw` 選項會用 Discord 防雷標記隱藏影片，不會變更供應商的內容過濾器。

:::tip
超過 25 MB 的影片無法發布。若影片超過上限，請嘗試生成較短的影片。
:::

## 設定與供應商

在 `/config` > `模型` > `切換模型` 選擇影片模型，並在 `/config` > `外掛` > `可用工具` 開啟`影片生成`。Google、OpenRouter 和 Z.ai 支援影片生成；請參閱[供應商與模型](/features/setup-administration/providers-and-models/#supported-providers)。如需本機生成，請參閱[設定 ComfyUI](/self-hosting/local-endpoints/setup-comfyui/)。
