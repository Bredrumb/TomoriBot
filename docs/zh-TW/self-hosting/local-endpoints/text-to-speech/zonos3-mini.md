---
title: "ZONOS3-Mini"
---

ZONOS3-Mini使用參考錄音的聲音說話。

## 連接伺服器

1. 依照[原專案的設定說明](https://github.com/Zyphra/ZONOS3-Mini#readme)啟動ZONOS3-Mini伺服器。同一台電腦上的預設位址為`http://127.0.0.1:1919`。
2. 在`/providers`新增自訂語音端點，API相容性選擇`openai-compatible-tts`。輸入伺服器的基底URL，若啟用驗證也要輸入權杖。本機開發bot須在`ALLOW_PRIVATE_NETWORK`加入主機和連接埠。使用Docker時，請填入bot容器能連到的位址。
3. 新增語音模型。你可以指定Discord顯示名稱，或將ID留空。儲存連線時，TomoriBot會從`GET /v1/models`讀取模型ID，並透過`GET /v2/capabilities`檢查講者上傳支援。若要偵測現有端點，請在`/providers`編輯並儲存連線。在`/config` > `模型` > `切換模型`的`TTS（語音複製）`選擇該模型。
4. 在`/config` > `人格` > `語音`選擇人格和參考樣本，或使用`+ 新增樣本`上傳乾淨的單人錄音。若也設定了語音設計，請選擇`語音複製`作為優先來源。

## 試用語音

使用`/generate voice-message`和人格儲存的樣本。TomoriBot會在首次使用時將音訊傳給Zonos，並儲存該樣本與端點的講者ID。後續訊息會重用它。指令附帶的一次性音訊只用於該訊息。
