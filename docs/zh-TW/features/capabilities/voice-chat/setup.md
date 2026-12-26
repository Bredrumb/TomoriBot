---
title: "設定語音聊天"
sidebar:
  label: "設定"
  order: 1
aiGenerated: true
---

TomoriBot可以加入伺服器的語音頻道，聽每個人說話，並以主要人格或alter的身分開口回覆。預設和精簡模式的通話都會用到三個模型，分別負責聽你說話、撰寫回覆和把回覆說出來。每個模型都能使用託管服務，也能在你自己的電腦上執行。

## 實際示範
<!-- anchor: live-demo -->

<iframe
  src="https://www.youtube-nocookie.com/embed/aT7w9wrhPQ8"
  title="TomoriBot Voice Chat live demo"
  style="display: block; width: 100%; aspect-ratio: 16/9; border: 0; border-radius: 12px;"
  loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin"
  allow="encrypted-media; picture-in-picture; fullscreen"
  allowfullscreen
></iframe>

[在YouTube觀看實際示範](https://youtu.be/aT7w9wrhPQ8)

## 設定伺服器
<!-- anchor: set-up-the-server -->

1. 在`/providers`新增你打算使用的金鑰或端點。
2. 在`/config` > `模型` > `切換模型`選擇回覆模型、支援你所說語言的`語音轉文字`模型，以及`TTS（語音設計）`或`TTS（語音複製）`模型。
3. 在`/config` > `人格` > `語音`為每個要通話的人格儲存聲音設定。依照語音模型支援的方式，你可以輸入文字描述、提供參考樣本或指定語音名稱。
4. 在`/config` > `外掛` > `可用工具`勾選`語音訊息與語音聊天`。
5. 在語音頻道授予bot`檢視頻道`、`連接`、`說話`和`發送訊息`權限。如果想顯示轉錄文字，再授予`管理 Webhooks`權限。

伺服器管理員可以在`/config` > `頻道` > `頻道覆寫`為每個語音頻道分別設定回覆模型、提示詞或脈絡備註。這些設定適用於預設和精簡模式的通話。如果發言者用自己的金鑰產生文字回覆，TomoriBot會優先使用發言者的模型。為人格另行指定的模型也優先於頻道模型。

[Gemini Live](/features/capabilities/voice-chat/gemini-live/)在一對一通話中使用自己的模型。

## 設定個人模型
<!-- anchor: set-up-for-your-own-use -->

伺服器設定完成後，任何成員都能在通話中使用自己的金鑰。TomoriBot會用你的模型聽你說話和回覆你，其他人則各自沿用自己的設定。如果伺服器要求成員自備金鑰，請在加入通話前完成以下設定。

1. 在`/personal providers`新增你的金鑰或端點。
2. 在`/personal config` > `模型` > `切換模型`選擇回覆模型、`語音轉文字`模型，以及`TTS（語音設計）`或`TTS（語音複製）`模型。沒選的模型會沿用伺服器設定，除非伺服器要求你使用自己的金鑰。
3. 在`/personal config` > `模型` > `備援`下的`伺服器模型備援`區塊中，選擇個人供應商發生錯誤時是否改用伺服器模型。

## 選擇語音模型
<!-- anchor: choose-speech-models -->

Google、OpenRouter、ElevenLabs和Vertex AI都提供託管語音模型。想知道各家提供哪些功能，請參閱[語音：TTS與STT](/features/capabilities/media-generation/tts-and-stt/#text-to-speech)。

| 語音轉文字模型 | 通話中 |
|---|---|
| ElevenLabs Scribe v3和v2、Google Gemini 3.5 Transcribe | 邊說邊轉錄，由所用金鑰的擁有者支付即時費率 |
| 支援手動即時轉錄的OpenAI相容自訂端點 | 邊說邊轉錄 |
| Vertex AI、OpenRouter、其他自訂端點 | 等你停頓後逐段轉錄 |

串流請求失敗時，TomoriBot會改用單次請求轉錄已儲存的片段。

本機引擎在你自己的電腦上執行，不會按次收費。支援串流的引擎不必等整句準備好就能開始播放，讓你更快聽到回覆。

### 本機文字轉語音
<!-- anchor: local-text-to-speech -->

| 引擎 | 語音複製 | 語音設計 | 語言 | 支援通話串流 |
|---|---|---|---|---|
| [Breeze TTS 2](/self-hosting/local-endpoints/text-to-speech/breeze/) | 是 | 是 | 英語、華語 | 是 |
| [ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/) | 是 | 否 | [查看專案說明](https://github.com/Zyphra/ZONOS3-Mini#readme) | 是 |
| [Qwen3-TTS](/self-hosting/local-endpoints/text-to-speech/qwen3tts/) | 是 | 是 | 多語言 | 僅限NVIDIA |
| [VoxCPM2](/self-hosting/local-endpoints/text-to-speech/voxcpm2/) | 是 | 是 | 30種語言 | 是 |
| [Fish Audio S2 Pro](/self-hosting/local-endpoints/text-to-speech/fishs2/) | 是 | 否 | 多語言 | 是 |
| [CosyVoice 3](/self-hosting/local-endpoints/text-to-speech/cosyvoice3/) | 是 | 否 | 9種語言 | 需手動開啟 |
| [MOSS-TTS](/self-hosting/local-endpoints/text-to-speech/moss/) | 是 | 英語、中文 | 多語言 | 否 |
| [Chatterbox](/self-hosting/local-endpoints/text-to-speech/chatterbox/) | 是 | 否 | 英語 | 否 |
| [IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/)（v5 Small、v4.1） | 是 | 是 | 日語 | 否 |

想試聽樣本或比較速度，請參閱[TTS引擎比較](/self-hosting/local-endpoints/text-to-speech/comparison/)。

### 本機語音轉文字
<!-- anchor: local-speech-to-text -->

| 引擎 | 語言 | 邊說邊轉錄 |
|---|---|---|
| [WhisperX](/self-hosting/local-endpoints/speech-to-text/whisperx/) | 多語言 | 是 |
| [whisper.cpp](/self-hosting/local-endpoints/speech-to-text/whispercpp/) | 多語言 | 否，等你停頓才轉錄 |
| [KoboldCPP](/self-hosting/local-endpoints/speech-to-text/koboldcpp/) | 多語言 | 否，等你停頓才轉錄 |
| [Cohere Transcribe](/self-hosting/local-endpoints/speech-to-text/cohere-transcribe/) | 14種語言 | 否，等你停頓才轉錄 |

如果你自架bot，可以用[本機語音回合偵測器](/self-hosting/local-endpoints/turn-detection/)判斷你何時說完話。

若要讓託管的bot使用你自己的引擎，請註冊一個bot能透過公開HTTPS連到的位址，例如[Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/)。

## 開始第一場通話
<!-- anchor: start-your-first-call -->

加入語音頻道並執行`/voice join`。想和alter通話時，請從`persona`清單選擇對方。TomoriBot會預熱三個模型，並透過只有你看得到的回覆告知何時準備就緒。接下來請參閱[在通話中交談](/features/capabilities/voice-chat/talking-in-a-call/)。如果她沒有回答，請參閱[疑難排解](/features/capabilities/voice-chat/troubleshooting/)。
