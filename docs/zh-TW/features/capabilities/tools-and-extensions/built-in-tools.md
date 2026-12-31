---
title: "內建工具"
sidebar:
  order: 0
---

工具取決於使用中支援工具呼叫的供應商與模型。許多工具受到功能旗標（`/config` > `外掛` > `可用工具`）、Discord 權限、模型功能或選用的 API 金鑰所限制。

:::tip
如果某項功能似乎無法使用，請詢問她原因。她可以回報伺服器的功能旗標，以及目前使用的模型是否支援工具呼叫，通常能指出需要修正的設定名稱。
:::

| 工具 | 提示詞巨集 | 需要 | 功能說明 |
|---|---|---|---|
| 審核功能 | `{capabilities_tool}` | - | 在回答之前檢查目前的聊天能力、指令或設定。 |
| 建立/更新長期記憶 | `{memory_tool}` / `{memory_update_tool}` | `self_teaching_enabled` | 儲存或取代穩定的伺服器事實或使用者偏好。 |
| 更新短期記憶 | `{short_term_memory_tool}` | - | 為目前頻道或故事線儲存臨時的工作記憶。 |
| 建立/更新任務 | `{task_tool}` / `{task_update_tool}` | `task_management_enabled` | 排程或編輯提醒事項與自我任務（請參閱[排程任務](/features/capabilities/scheduled-tasks/)）。 |
| 跨頻道訊息 | `{cross_channel_tool}` | `cross_channel_messaging_enabled` + 提出請求的使用者可在該頻道發言 | 在另一個頻道或討論串中採取行動，並附帶選用的回報。 |
| 建立討論串 | `{create_thread_tool}` | `thread_creation_enabled` + 討論串權限（若為其他頻道，提出請求的使用者也須具備） | 開啟公開討論串並發布起始訊息。 |
| 擲骰子 | - | `dice_rolling_enabled` | 公開擲骰子並在角色扮演中使用傳回的結果。 |
| 選取貼圖 | `{sticker_tool}` | `sticker_usage_enabled` | 在回覆中加入相符的伺服器貼圖或自訂表情。 |
| 管理訊息 | `{manage_message_tool}` | `manage_message_enabled` | 釘選、編輯或刪除近期訊息（釘選需要「管理訊息」權限）。 |
| 封鎖/取消封鎖使用者 | `{block_user_tool}` / `{unblock_user_tool}` | `user_blocking_enabled` | 在人格範圍內將使用者靜音/封鎖（不影響記憶）。 |
| 與近期訊息互動 | `{message_interaction_tool}` | - | 對近期訊息新增反應或發送簡短回覆。 |
| 查看個人資料相片 | `{profile_picture_tool}` | 視覺模型或 `vision_llm` | 檢查使用者或人格的頭像。 |
| 讀取文件 | `{document_tool}` | - | 從 PDF 或任何 UTF-8 文字檔案提取文字：原始碼（`.py`/`.ts`/`.rs`/…）、`.json`、`.yaml`、`.md`、`.txt` 以及任何非二進位附件。 |
| 顯示訊息中繼資料 | `{message_metadata_tool}` | - | 為近期回合標註使用者名稱與時間戳記以進行精準定位。 |
| 處理 YouTube 影片 | `{youtube_tool}` | 支援影片的模型 | 依需求分析特定的 YouTube 連結。 |
| 動態檢視器 | `{motion_viewer_tool}` | `motion_viewer_enabled` + 聊天模型支援圖片或另設視覺模型 | 檢視動態GIF，或將影片附件取樣成含時間戳記的圖片。 |
| 分析圖片 | `{image_analysis_tool}` | 已設定的 `vision_llm` | 將圖片理解委派給獨立的視覺模型。 |
| 產生圖片/動漫圖片 | `{image_generation_tool}` / `{anime_image_generation_tool}` | `imagegen_enabled` + 具備能力的供應商 | 產生或編輯圖片（請參閱[媒體生成](/features/capabilities/media-generation/image-generation/)）。 |
| Danbooru 標籤查詢 | `{tag_search_tool}` | `danbooru_enabled` | 將角色名稱、暱稱與猜測的標籤轉換為精確的 Danbooru 標籤（請參閱 [Danbooru 標籤查詢](/features/capabilities/tools-and-extensions/danbooru/)）。 |
| Danbooru 插圖搜尋 | `{booru_post_search_tool}` | `danbooru_enabled` | 根據 1 或 2 個標籤發布最多 4 張現有的 Danbooru 圖片（請參閱[插圖搜尋與貼文讀取](/features/capabilities/tools-and-extensions/danbooru/#art-search-and-post-reading)）。 |
| Danbooru 貼文讀取 | - | `danbooru_enabled` | 從 ID 或連結讀取單一 Danbooru 貼文的分組標籤。 |
| 產生語音訊息 | `{voice_message_tool}` | 語音模型 + 人格語音 + `voice_message_enabled` | 發送語音 Discord 語音回覆。 |

### 動態檢視器
<!-- anchor: motion-viewer -->

附加GIF或影片並詢問Tomori畫面中的動作。支援原生影片輸入的模型會照常接收影片。否則，動態檢視器會將影片取樣成格狀圖。每個圖格都有時間戳記。取樣不包含音訊，也可能漏掉畫格之間短暫發生的動作。

如果聊天模型支援圖片輸入，這些畫格會直接傳給它。若模型只能處理文字，請在 `/config` > `模型` > `切換模型` 選擇視覺模型。Tomori會在同一個請求中把畫格與時間戳記傳給該模型，再將模型的描述交給聊天模型。這個額外請求可能會向你的視覺供應商產生費用。若既無圖片輸入，也未設定視覺模型，就無法使用動態檢視器。

有 `管理伺服器` 權限時，請開啟 `/config` > `外掛` > `動態檢視器` 調整取樣設定。前往 `/config` > `外掛` > `可用工具` 開啟或關閉此工具。

| 設定 | 預設值 | 說明 |
|---|---|---|
| 檔案大小上限 | 主機預設值（通常為 25 MB） | 動態檢視器可開啟的GIF或影片最大檔案大小。留空即可沿用主機預設值，或輸入主機顯示上限內的大小。 |
| GIF版面 | 個別畫格 | 最多傳送 10 張靜態畫格，並附上各自的開始與結束時間。選擇格狀圖可使用與影片相同的圖片數量上限。 |
| 格狀圖最長邊（像素） | 1280 px | 整張格狀圖最長邊的像素上限。 |
| 每張格狀圖的畫格數 | 9 | 每張格狀圖最多容納的畫格數。畫格較少時，每張圖片可顯示得更大。 |
| 每個附件的格狀圖數上限 | 2 | 單一附件最多可傳給模型的格狀圖數。 |

預設圖片數量上限最多可容納 18 張影片畫格。以 6 Mbps 位元率計算，25 MB 約可容納 35 秒影片，約每 1.9 秒取樣一張。相同解析度的錄影仍可能有不同位元率和片長。若影片超過大小上限，請上傳較短片段或較小的版本。畫格尺寸過大或解碼速度過慢，也可能導致處理停止。

### 條件式提示詞區塊
<!-- anchor: conditional-prompt-blocks -->

使用[工具巨集](/features/prompt-macros/#tool-macros)在已儲存的指示中插入函式名稱。使用[條件式區塊](/features/prompt-macros/#conditional-prompt-blocks)，讓這些指示只在工具或功能可用時才納入。
