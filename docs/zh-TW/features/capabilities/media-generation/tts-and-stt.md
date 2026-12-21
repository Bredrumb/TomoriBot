---
title: "語音：TTS與STT"
sidebar:
  order: 3
---

TomoriBot可以傳送語音訊息，也能轉錄音訊附件。文字轉語音（TTS）讓人格擁有聲音；語音轉文字（STT）把你的語音轉成人格能回答的文字。若要在語音頻道即時交談，請參閱[設定語音聊天](/features/capabilities/voice-chat/setup/)。

## 文字轉語音
<!-- anchor: text-to-speech -->

請人格傳送語音訊息，或使用`/generate voice-message`。她每次回覆最多傳送一則語音訊息。

| 目的 | 前往 |
|---|---|
| 允許語音訊息 | `/config` > `外掛` > `可用工具` > `語音訊息與語音聊天` |
| 設定人格的聲音 | `/config` > `人格` > `語音` |
| 選擇伺服器的TTS模型 | `/config` > `模型` > `切換模型` > `TTS（語音設計）`或`TTS（語音複製）` |
| 選擇你自己的TTS模型 | `/personal config` > `模型` > `切換模型` |
| 管理語音樣本 | `/config` > `模型` > `TTS 參數與語音` |

:::tip
在`/generate voice-message`使用`voice_design`或`voice_sample`，就能只為單則訊息試用聲音，不會變更人格已儲存的語音。
:::

### 語音類型
<!-- anchor: voice-types -->

| 類型 | 建立依據 | 範例 |
|---|---|---|
| 語音設計 | 文字描述 | 「溫暖、輕聲細語的聲音」 |
| 語音複製 | 參考錄音 | 單一講者的乾淨音訊片段 |

每種類型都需要相容的模型。人格兩者都有時，TomoriBot會先嘗試錄音。若想優先使用描述，請在`/config` > `人格` > `語音`將`優先語音來源`設為`語音設計`。如果無法讀取錄音，或語音複製供應商處理失敗，TomoriBot會改用描述再試一次，供應商可能會對兩次嘗試分別收費。明確指定來源或模型時，就不會進行這次重試。

已與預設集同步且有預設集語音的人格，選擇相容的模型後就能開口。指派自己的錄音後，若要切換回來，請在語音清單選擇該角色的預設集參考樣本。匯出的人格卡會保留描述和來源優先順序，但不包含錄音。

### 供應商
<!-- anchor: tts-providers -->

| 供應商 | 語音設計 | 語音複製 | 詳細資訊 |
|---|---|---|---|
| Google Gemini、Vertex AI | 是 | 否 | [語音與音訊](/features/setup-administration/providers-and-models/#voice-and-audio) |
| OpenRouter | 是 | 是 | [語音與音訊](/features/setup-administration/providers-and-models/#voice-and-audio) |
| ElevenLabs | 否 | 是 | [ElevenLabs](/features/setup-administration/providers-and-models/#elevenlabs) |
| 本機引擎 | 部分 | 是 | [文字轉語音指南](/self-hosting/local-endpoints/text-to-speech/) |

個人模型失敗時，若開啟伺服器備援，TomoriBot會改用伺服器的模型。為單則訊息選擇的模型一律不會備援。

## 語音轉文字
<!-- anchor: speech-to-text -->

轉錄模型會把音訊附件和語音訊息轉成人格可以使用的文字。

| 目的 | 前往 |
|---|---|
| 選擇伺服器的模型 | `/config` > `模型` > `切換模型` > `語音轉文字` |
| 停止使用伺服器的金鑰轉錄 | 在該欄位選擇`- 無模型` |
| 選擇你自己的模型 | `/personal config` > `模型` > `切換模型` > `語音轉文字` |
| 在聊天中顯示轉錄文字 | `/config` > `行為` > `通知行為` > `語音逐字稿` |

| 供應商 | 模型 |
|---|---|
| Google Gemini、Vertex AI | Gemini轉錄模型 |
| OpenRouter | 任何轉錄模型，在`/providers`以模型ID新增 |
| ElevenLabs | `scribe_v3`（預設）、`scribe_v2` |
| 本機引擎（僅限伺服器） | [語音轉文字指南](/self-hosting/local-endpoints/speech-to-text/) |

新增託管供應商的金鑰時，若沒有其他模型負責轉錄，會自動選擇它的預設模型。供應商會針對每則轉錄的語音訊息計費。你自己的模型會優先使用你的金鑰，開啟伺服器備援時則改用伺服器的模型。通話中的轉錄請參閱[設定語音聊天](/features/capabilities/voice-chat/setup/#choose-speech-models)。

`語音逐字稿`預設關閉，TomoriBot仍會在對話中使用成功的轉錄文字。關閉期間，轉錄文字會快取兩小時。如果兩小時後或重新啟動後，訊息仍在近期對話中，再次轉錄可能會收費。
