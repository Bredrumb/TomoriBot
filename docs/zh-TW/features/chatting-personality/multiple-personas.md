---
title: "多個人格"
# 針對「AI companion Discord」查詢的關鍵字豐富 <title>，只取代這一頁
# Starlight的預設 "{title} | TomoriBot"。H1與側邊欄仍使用單純的標題。
# 首頁標題主打 "AI agent" 加 "roleplay"，這一頁則改扛 "companion" 關鍵字。
head:
  - tag: title
    content: "TomoriBot | 你的Discord伺服器上的AI夥伴與人格"
# 手寫的搜尋摘要，會覆寫routeData.ts中介層自動產生的description。
description: "在同一個Discord伺服器裡跑多個AI夥伴。自訂人格各自擁有頭像、觸發詞與說話風格。"
sidebar:
  order: 2
---

TomoriBot的名稱、頭像、性格、說話風格與行為都保存在人格中。你可以同時使用多個人格，讓每個角色透過自己的觸發詞與網路鉤子頭像參與對話。這一頁介紹人格的行為；知識與記憶請見[記憶](/zh-TW/features/knowledge/memory/long-term-memory/)。

## 建立人格

- `/persona create`：從頭開始建立自訂人格。
- `/persona generate`：讓人工智慧根據提示和影像產生人格（需要支援結構化輸出的供應商）。你也可以提供現有的TomoriBot預設集或SillyTavern角色卡（請參閱[SillyTavern支援](/zh-TW/features/integrations/sillytavern-support/)）。
- `/persona default`：切換到內建預設角色之一。
- `/persona export`和`/persona import`：備份或共用人格檔案。匯入時可以新增alter人格，並設定其觸發詞與網路鉤子頭像。
- `/persona replace`：伺服器管理員可以更換角色，同時保留人格的記憶、主要人格或alter身分，以及頻道指派。可選擇內建角色，或上傳符合SFW要求的PNG或JSON角色卡。若要保留舊人格的設定與立繪，請先匯出舊人格。JSON角色卡不含頭像，因此會保留目前的頭像。
- `/persona remove`：刪除alter人格。

取代角色時，除非你選擇 `從角色卡匯入世界書` 或 `清除現有世界書`，否則會保留原本的世界書。匯入會讀取角色卡中的條目。空白清單會清除世界書。請仔細確認，因為此伺服器中記憶同脈相同的人格會共用這本世界書。

### 將人格移到另一個伺服器

若要讓bot在另一個伺服器認出同一個自訂人格並沿用個人記憶，請先在原伺服器執行`/persona export`。接著到另一個伺服器，用同一個bot匯入剛取得的TomoriBot檔案。匯入時選擇`是，保留使用者與伺服器記憶`。如果舊版角色卡沒有身分證明，匯入從未使用過這張卡的伺服器時，記憶會從頭開始。

檔案不含個人記憶。任何拿到檔案的人都能用它還原同一個人格。成員在這兩個伺服器的任何一邊和這個人格聊天時，她都能想起和對方有關的個人記憶。伺服器記憶只會留在原伺服器。

## alter人格

每個伺服器預設最多能有50個人格，包含主要人格和最多49個alter。自架時可以用`MAX_PERSONAS_PER_SERVER`調整上限。達到上限後，仍然可以更換主要人格。若要再新增alter，請先用`/persona remove`移除一個。

alter人格讓多個角色在同一個伺服器中共存：

- 每個alter都有自己的性格、觸發詞與網路鉤子頭像，所以同一頻道裡的角色會以各自的名稱與圖片發文。
- 新的alter需要至少一個沒有其他人格使用的觸發詞。如果它的所有觸發詞都已被使用，bot會拒絕新增，並列出每個觸發詞目前所屬的人格。可用`/persona default`或`/persona import`的`triggers`選項加上新的觸發詞。
- 多個alter可以回覆同一則訊息，上限在`/config` > `行為` > `觸發行為`中設定。
- 直接回覆網路鉤子訊息，就能繼續與該人格對話。
- 使用`/persona import`並選擇alter選項來新增，再用`/persona`與`/persona remove`管理。

回覆路由與網路鉤子身分的細節，請見[多人格架構](/en/architecture/subsystems/multi-persona/)。

## 選擇場景中的發言人格

使用`/generate scene`時，在`persona_1`和`persona_2`選擇兩個不同的人格。如果需要第三個人格，請在`persona_3`指定。輸入名稱就能搜尋你在這個頻道可用的人格。接著在表單中設定輪數，視需要補充指示。每一輪都會按照你選擇的順序發言。

## 塑造人格

透過 `/config` 微調人格的外觀、對話與行為方式。在伺服器中，這需要 `管理伺服器` 權限，包含檢視或編輯屬性與範例對話。私訊擁有者可以自行設定自己的人格。

### 屬性
<!-- anchor: attributes -->

開啟`/config` > `人格` > 身分和個性來定義個性特徵或身體細節（例如`friendly`、`red hair`或`ends sentences with *Nya~*`）。

:::tip
新增或編輯屬性時，勾選 `顯示範圍` 下方的 `公開屬性`，讓其他人格在共用對話時可以看到該細節。秘密請保持私密，而外觀或舉止等其他角色會注意到的細節，建議設為公開。
:::

### 範例對話
<!-- anchor: sample-dialogues -->

開啟`/config` > `人格` > `身分與個性`，透過範例來教導她的說話風格。
使用名稱巨集來指稱觸發回覆的使用者或目前作用中的人格。
請參閱[提示詞巨集](/features/prompt-macros/#names)。

```text
{user}: What's your favorite hobby?
{bot}: Fufu~ I like knitting tiny clothes for tiny plushies~♥
```

有效範例對話的提示：

- 寫出自然的交流，展示而不是講述。
- 展現你希望她使用的語氣和詞彙。
- 在幾個例子中增加多樣性，以便她能夠很好地概括。

### 名稱與頭像

開啟`/config` > `人格` > 身份和個性，設定她對自己的稱呼並上傳她的頭像。

對於自訂過的內建人格，伺服器管理員可以在此頁面選擇`與預設集重新同步`。確認畫面會顯示哪些提示詞、屬性、範例對話、頭像與立繪將發生變更。重新同步後將跟隨未來的預設集更新，並捨棄這些本地修改。這會保留人格的名稱、觸發詞、稱呼習慣、記憶、歷史紀錄與其他設定。已跟隨其預設集的人格會顯示`已與預設集同步`；自訂人格則沒有重新同步按鈕。

你也可以在`/config` > `行為` > `一般行為`中設定自訂系統提示；請參閱[行為調整](/zh-TW/features/chatting-personality/behavior-tweaking/)。

### 命名習慣

伺服器管理員可以開啟`/config` > `人格` > 命名習慣來設定人格如何稱呼成員：

- 配置單獨的男性、女性和中性前綴、後綴和地址術語。
- 不同的人格可以用不同的頭銜來稱呼同一使用者（例如，一個稱其為“隊長”，另一個稱其為“前輩”）。
- 個人覆蓋遵循跨伺服器的每個使用者；參見[個人化](/zh-TW/features/knowledge/personalization/)。

## 立繪（表情頭像）
<!-- anchor: sprites-emotion-avatars -->

立繪是人格在對話期間切換的替代化身，以反映情緒（例如`happy`、`mad`或`embarrassed`）。

回覆時，她會選擇符合她情緒的立繪。要使用其中一個，她以`PersonaName (label):`開始回覆行，然後Discord傳遞帶有匹配立繪頭像的訊息。如果沒有合適的立繪，她會用預設頭像回覆。

在`/config` > `人格` > Sprites中管理sprites（需要管理伺服器）：

- **新增或取代**：選擇人格，提供標籤，上傳圖像（PNG、JPG或GIF），並可選擇撰寫描述何時顯示它的使用說明。
- **編輯**：更新現有立繪的標籤、圖像或說明。
- **刪除**：刪除不再需要的立繪。
- **匯出和匯入**：將人格的完整立繪包共用或備份為檔案。

`儲存為身分`切換將訊息作者顯示為Discord中的`Label (Persona)`，這對於具有多種形式的字元非常有用。

替換預設人格的頭像會清除其內建立繪，因為它們描繪的是原始人格。你自己新增的立繪保持不變。運行`/persona default`會恢復內建立繪。

## 各頻道的人格選擇

若要選擇在特定頻道中回覆你的人格而不更改伺服器範圍的設置，請使用Personal Spotlight；請參閱[個人化](/zh-TW/features/knowledge/personalization/#personal-spotlight)。
