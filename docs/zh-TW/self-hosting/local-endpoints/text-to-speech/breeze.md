---
title: "Breeze TTS 2 (C++)"
---

[Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp)支援英語與華語的語音複製與語音設計。你可以在台詞中加入笑聲等語音提示，或另外指定說話方式。[模型授權條款](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE)涵蓋研究與非商業自架用途。

## 啟動伺服器
<!-- anchor: start-the-server -->

1. 從[發布頁面](https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases)下載Windows或Linux的Vulkan建置版本。解壓縮後，進入包含`breeze-server`的資料夾。
2. 從[GGUF檔案頁面](https://huggingface.co/HoppouAI/Breeze-TTS-2.cpp/tree/main)下載`breeze-tts-2-q4_k.gguf`到同一個資料夾。上游指南預估Q4_K約需3 GB VRAM，Q8_0約需4 GB。
3. 在該資料夾中啟動伺服器。

```powershell
.\breeze-server.exe breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

```sh
./breeze-server breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

預編譯伺服器在支援的NVIDIA、AMD與Intel GPU上會使用Vulkan。加上`--cpu`可強制使用CPU推論。若在開發環境中將TomoriBot執行於同一台主機，請將`127.0.0.1:8137`加入`ALLOW_PRIVATE_NETWORK`，並註冊`http://127.0.0.1:8137`。

若為遠端bot，請將Breeze放在需要驗證的反向代理後面。伺服器本身沒有驗證或速率限制。轉發`GET /health`與`POST /v1/audio/speech`。若使用[Cloudflare Tunnel的TTS設定檔](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/)，請將Breeze的TTS路徑改為`^/(health|v1/audio/speech)$`。註冊時請使用代理的根URL，若代理需要驗證，請填入驗證權杖。

## 註冊Breeze

1. 在`/providers`或`/personal providers`中，選擇`+ 新增自訂端點`。輸入伺服器根URL，並在`API 相容性`底下選擇`Breeze TTS 2 (C++)`。
2. 在該連線上新增一個`語音`模型。將`語音來源模式`保留為`自動`即可同時使用語音複製與語音設計，或選擇單一模式，將另一種模式留給其他引擎。

若是伺服器註冊，新增語音模型後就會啟用它支援的模式。可在`/config` > `模型` > `切換模型`底下切換引擎。在`人格` > `語音`底下指派樣本或語音描述，即可用於自動語音回覆。

若要通話，請將樣本或語音描述指派給主要人格，再依照[語音聊天設定](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel)操作。Breeze在`預設`和`精簡`通話中會串流語音。

若是個人註冊，請在`/generate voice-message`的`model`選項中選取該端點，並在同一次呼叫中提供`voice_sample`或`voice_design`。伺服器上已儲存的人格語音素材仍只供伺服器設定的語音目標使用。

## 複製語音與指定語氣

Breeze需要乾淨的參考音訊及其完整逐字稿。在伺服器樣本庫新增樣本時，或開啟`/generate voice-message`表單上傳音訊時，請一併輸入逐字稿。

若已儲存的樣本沒有逐字稿，TomoriBot會改用下一個可用的人格語音來源。當Breeze忙碌時，通話會重試兩次，語音訊息最多會重試約16秒。

在英語台詞中可使用`[laugh]`、`[sigh]`、`[cough]`或`[clears throat]`。在華語台詞中則使用`[笑]`、`[叹气]`、`[咳嗽]`或`[清嗓子]`。若要指定整句話的說話方式，請使用`語氣指示`。例如，在該欄位填入「整句話輕聲用氣音說完」，台詞欄位中則只放對話內容。
