---
title: "ZONOS3-Mini"
---

ZONOS3-Mini使用參考錄音的聲音說話。TomoriBot可將同一個人格樣本用於語音訊息及預設或精簡語音通話。Gemini Live使用自己的語音預設集。

## 連接伺服器

1. 依照[原專案的設定說明](https://github.com/Zyphra/ZONOS3-Mini#readme)啟動ZONOS3-Mini伺服器。同一台電腦上的預設位址為`http://127.0.0.1:1919`。
2. 在`/providers`新增自訂語音端點，API相容性選擇`openai-compatible-tts`。輸入伺服器的基底URL，若啟用驗證也要輸入權杖。本機開發bot須在`ALLOW_PRIVATE_NETWORK`加入主機和連接埠。使用Docker時，請填入bot容器能連到的位址。
3. 新增語音模型。你可以指定Discord顯示名稱，或將ID留空。儲存連線時，TomoriBot會從`GET /v1/models`讀取模型ID，並檢查伺服器是否支援上傳講者錄音或提供選用的參考語音輔助程式。若要偵測現有端點，請在`/providers`編輯並儲存連線。在`/config` > `模型` > `切換模型`的`TTS（語音複製）`選擇該模型。
4. 在`/config` > `人格` > `語音`選擇人格和參考樣本，或使用`+ 新增樣本`上傳乾淨的單人錄音。若也設定了語音設計，請選擇`語音複製`作為優先來源。

## 試用語音

使用`/generate voice-message`和人格儲存的樣本。使用原版伺服器時，TomoriBot會在首次使用時將音訊傳給Zonos，並儲存講者ID供後續訊息和通話使用。若有使用參考語音輔助程式，TomoriBot會儲存編碼後的語音。指令附帶的一次性音訊只用於該訊息。

若要通話，請將樣本指派給主要人格，再依照[語音聊天設定](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel)操作。首次通話可能需要較長時間，因為Zonos會在預熱時處理音訊。通話串流PCM音訊，訊息則使用WAV。

## 準備完整的參考語音

如果上傳樣本後，合成的短句聽起來含糊不清，請在Zonos主機啟用參考語音編碼。TomoriBot的選用輔助程式使用`zac-encoder-cli`、`zac-encoder.gguf`和`ssl-teacher.gguf`，最多編碼樣本的前60秒。TomoriBot會為這個連線把編碼資料和樣本一起儲存，讓Zonos重新啟動後，通話和語音訊息仍可使用這個聲音。

1. 選用包含`zac-encoder-cli`的Zonos映像檔。在TomoriBot存放庫根目錄，使用該映像檔建置輔助程式。

   ```sh
   docker build --build-arg ZONOS_IMAGE=tomori-zonos3-mini:cuda -t zonos-reference-helper servers/tts/zonos
   ```

2. 在shell中把`ZONOS_HELPER_TOKEN`設為這個語音連線所用的Bearer權杖。掛載兩個編碼檔案所在的資料夾，再啟動輔助程式。

   ```sh
   docker run -d --name zonos-reference-helper --gpus all -p 127.0.0.1:1920:1920 \
     -e ZONOS_HELPER_TOKEN -v "/absolute/path/to/encoder:/encoder:ro" zonos-reference-helper --device gpu
   ```

   若要使用CPU編碼，請以CPU映像檔建置，省略`--gpus all`並改用`--device cpu`。若Zonos是原生安裝，請把`zac-encoder-cli`放到`PATH`，再執行`python3 servers/tts/zonos/reference_helper.py --encoder-dir /absolute/path/to/encoder --device cpu`。
3. 將語音服務主機名稱下的`/tomori/zonos/v1`及其子路徑轉送到1920連接埠的輔助程式。保留原本在1919連接埠的Zonos路由，並把Bearer權杖轉送給輔助程式。若基底URL為`https://tts.example.com/speech`，請將`https://tts.example.com/speech/tomori/zonos/v1`及其子路徑導向輔助程式，並在轉送前移除`speech`前綴。使用Cloudflare Tunnel時，把輔助程式的路徑規則放在通用語音規則之前，並保留兩者的驗證。
4. 在`/providers`編輯連線，連同權杖一起儲存。執行`/voice join`，或使用已儲存的樣本生成語音訊息。第一次使用時會上傳WAV並定期向輔助程式查詢進度。通話時會顯示準備通知。輔助程式一次只處理一段音訊。如果它正在處理另一個聲音，請等處理完成後再試。

本機的編碼資料存放在`data/voice-samples/`，和WAV放在一起。若使用S3或GCS，請讓bot有權讀取、寫入、列出及刪除語音樣本前綴下的物件。刪除樣本時，也會刪除已儲存的編碼資料。一次性附件使用Zonos的一般上傳流程。

## 語氣指示

若伺服器透過`GET /v2/controls`宣告支援情緒控制，人格便可為每次語音回覆選擇情緒。你也可以開啟`/generate voice-message`，使用相同腳本兩次，在`語氣指示（選填）`分別輸入`calm`和`excited`。其他選項有`happy`、`sad`和`angry`。留空可聽到未指定情緒的聲音。變更伺服器的控制套件後，請在`/providers`重新儲存連線。

已儲存的參考音訊優先於舊版輸入的講者ID。只有舊版內建講者的人格仍可使用該講者。若Zonos重啟後遺失已註冊的音訊，TomoriBot會在下次請求時重新註冊。

如果內建講者能合成語音但樣本失敗，請確認反向代理允許`POST /v2/speakers`，並在註冊和`POST /v1/audio/speech`時都轉送`X-TTS-Session-ID`。請參閱[Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md)。
