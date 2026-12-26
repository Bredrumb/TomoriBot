---
title: "Gemini Live"
sidebar:
  order: 3
aiGenerated: true
---

Gemini Live提供一對一通話。Gemini會直接聽你說話，並以你選的人格開口回答，不需要另外設定轉錄或語音模型。你需要一組有Gemini Live 1存取權的Google金鑰。

## 開始Live通話
<!-- anchor: start-a-live-call -->

1. 啟用Google作為個人文字供應商，即可使用自己的Gemini金鑰。若伺服器和你的個人設定都允許，也可改由伺服器的Google金鑰付費。
2. 勾選`語音訊息與語音聊天`，並授予bot[設定說明](/features/capabilities/voice-chat/setup/#set-up-the-server)列出的權限。
3. 獨自加入語音頻道並執行`/voice join mode:Live`。你可以從`persona`清單選擇alter，留空則會和主要人格通話。請等到收到開始聆聽的通知再說話。

在`/config` > `人格` > `語音` > `Live語音`選擇人格的聲音，或留空以使用Google的預設語音。你可以打斷回覆，也可以用`/voice say`輸入文字。執行`/voice leave`、離開語音頻道或有人加入時，通話就會結束。

由伺服器付費時，通話會套用伺服器的聊天冷卻時間。如果你在冷卻期間開口，通話會繼續，但Gemini聽不到這次發言。請到語音頻道的聊天查看何時可以再試，等一下再重說一次。使用`/voice say`時，只有你看得到警告。

## Gemini知道哪些資訊
<!-- anchor: what-gemini-knows -->

Gemini會參考人格的範例對話，並使用人格的伺服器記憶與你符合條件的個人記憶。這些內容都會計入每個回合的費用。範例對話只會載入前8,000個字元，請把最常用的範例放在前面。若要載入通話期間儲存的變更或記憶，請執行`/voice refresh`。

啟用工具後，Gemini可以搜尋網路、讀取網頁、設定提醒、讀取Discord頻道的訊息、在頻道發文或掛斷。Gemini讀取私人頻道後，若要請它在其他地方發文，請先執行`/voice refresh`。

開啟`語音逐字稿`時，你說的話和你聽到的回覆片段會出現在語音頻道的聊天中。通話使用的文字模型若和Live採用相同的付費方式，例如兩者都使用你自己的金鑰，TomoriBot就能儲存這場通話的長期記憶。
