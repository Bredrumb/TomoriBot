---
title: "圖片生成"
sidebar:
  order: 1
---

TomoriBot 可以根據描述產生圖片或編輯參考圖片。在聊天中詢問她，或使用 `/generate image`。手動 [NovelAI](/features/integrations/novelai/#image-generation) 生成請使用 `/novelai generate image`。

:::tip
如果在聊天中請她畫圖卻沒收到圖片，試試在`/generate image`選擇`自己寫提示詞`。即使聊天模型無法使用工具，這個模式也會直接呼叫圖片模型。
:::

選擇`畫出目前的場景`時，可以用`persona`指定由哪個人格構思並張貼圖片。留空時由主要人格發圖。如果你在這裡無法使用主要人格，TomoriBot會選第一個可用的人格。`自己寫提示詞`模式會忽略`persona`。

## 她可以做什麼

- **文字到圖像**：根據描述產生圖像。
- **圖像到圖像**：編輯或重新設計現有圖像。
- **修復**：重畫特定區域，同時保留其餘區域。
- **外畫**：將畫布延伸到原始框架之外。
- **可自訂的寬高比**。
- **參考圖像**：從訊息附件、貼圖、表情符號或使用者和人格頭像中提取。提及使用者或人格以將其頭像作為參考。

可選的 `model` 參數可為此圖片選擇模型，而不會變更你的預設設定。自動完成選項包含來自伺服器已儲存供應商與你的個人供應商中相容的模型；個人項目會顯示 `（透過個人供應商）`。留空則使用平常的模型。在自動模式下，這會選擇圖片模型，而規劃提示詞的模型維持不變。

在任一模式下，將 `nsfw` 設為 `true` 即可將生成的圖片隱藏在 Discord 防雷標記後方。這只會改變 Discord 顯示圖片的方式；不會改變生成內容或供應商的內容篩選器。

可用的編輯模式取決於活動後端。文字到圖像和圖像到圖像在雲端供應商（Google、Vertex、OpenRouter）上運作。本地 [ComfyUI](/zh-TW/self-hosting/local-endpoints/setup-comfyui/) 自訂端點支援修復和修復，並且取決於該端點聲明的功能。你的設定不支援的模式會自動從模型中隱藏。

當她生成圖像時，她會將你的人格的外觀標籤與伺服器範圍的正面和負面標籤（如果支援）結合。結果以Discord媒體庫的形式出現，其中包含生成詳細資訊，包括任何引用的使用者或人格。

## 標籤自訂
<!-- anchor: tag-customization -->

每個標籤來源都可以使用預填模式進行就地編輯：

- **`/config` > `人格` > 圖像產生詳細資訊**：所選人格的`外觀`標籤（她的外觀）。需要管理伺服器權限。
- **`/personal config`**：你自己的外觀標籤，每當圖像生成引用你時就會套用。跟隨你穿越每台伺服器（請參閱[個人化](/zh-TW/features/knowledge/personalization/)）。
- **`/config` > `模型` > 影像產生預設值**：使用`編輯正向`和`編輯負向`設定新增至每一代或遠離每一代的預設標籤。負標籤僅在後端支援負提示時適用。提交空框將重設為內建預設值。

預設情況下，TomoriBot會嘗試為聊天中的趣味互動以及`/reward`和`/punish`配圖。在指令中把`generate_image`設為`false`就能略過配圖，連人格回應這次互動時也不會配圖。每次互動雙方合計最多一張圖。如果一開始沒有配圖，而且你沒關閉配圖功能，人格第一次回應時還能補上一張。再次執行指令就會開始新的互動。

- 在`/providers`或`/personal providers`選擇`變更預設圖片模型`。選擇`自動`時，會使用最近啟用且能根據文字畫圖的模型。
- 在`/config` > `模型` > `圖片生成預設`選擇`變更預設風格片段`。若只想為這次互動更換風格，請在`style_snippet`依名稱或用途搜尋。

這些設定只適用於趣味互動。每張用伺服器金鑰生成的圖片都會扣掉你一次圖片額度。

如果你沒有外觀標籤，也沒有可用的參考圖，TomoriBot可能會把你的Discord頭像傳給圖片供應商。將隱私等級設為`完整`就能避免傳送頭像。

## 風格片段
<!-- anchor: style-snippets -->

在`/generate image`的兩種模式中，都可以用`style_snippet`依名稱或用途搜尋已儲存的風格。選好一種後，再描述你想畫的場景。使用`自己寫提示詞`時，TomoriBot會直接將風格片段套用到你的提示詞。

聊天時，你可以說「請用『雨天的午後』風格畫一座寧靜的車站。」在聊天中，或在自動模式下將`style_snippet`留空時，TomoriBot也能根據風格描述幫你挑選。這兩種情況下，她都會把風格片段加到伺服器的正向預設標籤中。

伺服器管理員可以在`/config` > `模型` > `圖片生成預設`儲存最多24種風格，伺服器裡的每個人都能使用。儲存時會保留名稱原本的大小寫，使用時則不分大小寫，所以`Rainy Afternoon`和`rainy afternoon`指的是同一種風格。

聊天模型只會看到每個片段的名稱和用途。圖片供應商會收到所選片段中的標籤或文字描述。伺服器管理員可以在編輯器和設定匯出檔中查看完整內容。

## 標籤查詢
<!-- anchor: tag-lookup -->

開啟 **Danbooru 搜尋** 後（`/config` > `外掛` > `可用工具`），她可以在作畫前查詢角色的準確標籤與服裝，例如「我的 OC 穿著萊莎的衣服」就能讓你的 OC 穿上萊莎的服裝。請參閱 [Danbooru 標籤查詢](/features/capabilities/tools-and-extensions/danbooru/)。

使用 `Default + Image Generation Expert` 系統提示詞預設集（`/config` > `行為` > `一般行為`）時，她查詢標籤會更加穩定，該預設集也會指導她如何排列動漫標籤以及何時改用自然語言描述。在 Auto 模式下執行 `/generate image` 也能查詢標籤。

## 設定

1. 透過`/config` > `模型` > `切換模型`配置影像模型。
2. 在`/config` > `外掛` > `可用工具`中開啟`圖片生成`。
3. 在聊天中詢問她，或運行`/generate image`。

## 供應商支援

本機影像生成可在Google、Vertex AI、Vertex AI Express、OpenRouter、Z.ai、NVIDIA NIM和NovelAI（動畫風格）上使用。有關完整的供應商矩陣，請參閱[供應商和模型](/zh-TW/features/setup-administration/providers-and-models/#supported-providers)。

對於透過ComfyUI在你自己的硬體上進行本地生成，請參閱[設定：ComfyUI](/zh-TW/self-hosting/local-endpoints/setup-comfyui/)。
