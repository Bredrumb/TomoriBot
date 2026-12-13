---
title: "ZONOS3-Mini"
---

ZONOS3-Mini使用參考錄音的聲音說話。TomoriBot可將同一個人格樣本用於語音訊息及預設或精簡語音通話。Gemini Live使用自己的語音預設集。

## 連接伺服器

1. 依照[原專案的設定說明](https://github.com/Zyphra/ZONOS3-Mini#readme)啟動ZONOS3-Mini伺服器。同一台電腦上的預設位址為`http://127.0.0.1:1919`。
2. 在`/providers`新增自訂語音端點，API相容性選擇`openai-compatible-tts`。輸入伺服器的基底URL，若啟用驗證也要輸入權杖。本機開發bot須在`ALLOW_PRIVATE_NETWORK`加入主機和連接埠。使用Docker時，請填入bot容器能連到的位址。
3. 新增語音模型。你可以指定Discord顯示名稱，或將ID留空。儲存連線時，TomoriBot會從`GET /v1/models`讀取模型ID，並透過`GET /v2/capabilities`檢查講者上傳支援。若要偵測現有端點，請在`/providers`編輯並儲存連線。在`/config` > `模型` > `切換模型`的`TTS（語音複製）`選擇該模型。
4. 在`/config` > `人格` > `語音`選擇人格和參考樣本，或使用`+ 新增樣本`上傳乾淨的單人錄音。若也設定了語音設計，請選擇`語音複製`作為優先來源。

## 試用語音

使用`/generate voice-message`和人格儲存的樣本。TomoriBot會在首次使用時將音訊傳給Zonos，並儲存該樣本與端點的講者ID。後續訊息和通話會重用它。指令附帶的一次性音訊只用於該訊息。

若要通話，請將樣本指派給主要人格，再依照[語音聊天設定](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel)操作。首次通話可能需要較長時間，因為Zonos會在預熱時處理音訊。通話串流PCM音訊，訊息則使用WAV。

若伺服器透過`GET /v2/controls`宣告支援情緒控制，人格便可為每次語音回覆選擇情緒。你也可以開啟`/generate voice-message`，使用相同腳本兩次，在`語氣指示（選填）`分別輸入`calm`和`excited`。其他選項有`happy`、`sad`和`angry`。留空可聽到未指定情緒的聲音。變更伺服器的控制套件後，請在`/providers`重新儲存連線。

已儲存的參考音訊優先於舊版輸入的講者ID。只有舊版內建講者的人格仍可使用該講者。若Zonos重啟後遺失已註冊的音訊，TomoriBot會在下次請求時重新註冊。

如果內建講者能合成語音但樣本失敗，請確認反向代理允許`POST /v2/speakers`，並在註冊和`POST /v1/audio/speech`時都轉送`X-TTS-Session-ID`。請參閱[Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md)。
