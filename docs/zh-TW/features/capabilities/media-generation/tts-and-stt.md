---
title: "語音：TTS與STT"
sidebar:
  order: 3
---

TomoriBot可以在Discord中說和聽：透過文字轉語音 (TTS) 發送語音回复，並透過語音轉文字 (STT) 將音訊訊息轉錄到對話上下文中。

在 `/providers` 中選擇語音供應商，或用 `/personal providers` 使用你自己的 Google、OpenRouter 或 ElevenLabs 語音模型。你也可以在自己的硬體上執行本機語音模型。

## 文字轉語音
<!-- anchor: text-to-speech -->

### Google 與 OpenRouter 語音

新增 Google 會將 Gemini Flash TTS 選為 `TTS（語音設計）`。新增 OpenRouter 會將付費的 Fish S2.1 Pro 選為 `TTS（語音複製）`，並在該位置為空時將 Seed Audio 1.0 填入 `TTS（語音設計）`。OpenRouter 絕不會取代你已經選好的 Gemini 或 Vertex 語音設計，因此兩家供應商可以同時保持啟用。如果你在 Seed 提供前新增了 OpenRouter，你的語音設計位置會保持為空，直到你手動選擇 Seed。再次新增 OpenRouter 金鑰也會將 Seed 填入空的語音設計位置，包括你特意清空的位置。Flash-Lite 與免費版 Fish 需要明確手動選擇模型；可用性與供應商額度仍然適用。用 `/config` > 模型 > 切換模型 變更或清空任一位置。
個人選擇及其開關位於 `/personal config` > 模型 > 切換模型。關閉某項個人模式後，該模式會轉為使用伺服器設定，而另一項仍保持啟用。

在所選範圍相同的範圍內使用對應供應商的 API 金鑰。僅有交談訂閱並不能獲得 API 存取權限。Gemini 的[免費 API 方案](https://ai.google.dev/gemini-api/docs/pricing)有專案額度與資格限制；請在 AI Studio 中確認存取權。免費版 Fish 是獨立的模型代碼 `fish-audio/s2.1-pro-free:free`，必須明確選擇。開啟「伺服器模型備援」後，個人免費模型調用失敗時仍可退回至伺服器設定的付費模型。

在 `/config` > 人格 > 語音 中，選擇`描述語音`可以儲存最多 1,000 個字元的描述。你可以在挑選模型之前先撰寫描述。若要使用 Fish 或本機複製模型，請在 `/config` > 模型 > TTS 參數與語音 中新增參考音訊，並在對應人格的語音頁面中指派。更換供應商後，兩項輸入內容都會保留。

語音複製和語音設計各自需要相容的模型。兩種來源都可用時，TomoriBot預設會先用參考音訊。若想優先使用描述，請開啟`/config` > `人格` > `語音` > `優先語音來源`，選擇`語音設計`。頁面會顯示目前伺服器設定下實際使用的來源。

如果無法讀取參考音訊，或語音複製供應商處理失敗，TomoriBot可以改用已儲存的語音描述再試一次。供應商可能會對兩次嘗試分別收費。如果你明確指定了來源或模型，TomoriBot就不會自動切換來源。

執行 `/generate voice-message` 輸入一段簡短台詞，或者讓人格傳送語音訊息。該指令也接受單次生效的聲音描述或參考音訊上傳。每則回覆中，人格最多只會傳送一則語音訊息。

可選的 `model` 參數可為此訊息選擇相容的語音模型或伺服器端點。個人項目會顯示 `（透過個人供應商）`。它會保留你已儲存的預設設定，且明確選擇的模型若生成失敗不會退回至其他模型。留空則使用正常路由。

儲存的描述會重複使用 Gemini 語音身分；修改描述會淘汰舊身分。單次生效的描述會建立暫時身分，bot 會在生成後將其刪除。清理失敗會在再次使用該憑證時重試；當機或出現不明確的逾時後，管理員可能需要在供應商控制台中手動移除這些聲音。
匯出的PNG與JSON格式人格卡會包含語音描述和來源優先順序。遠端語音身分、參考音訊和指派設定都不會匯出。Google 會將設計好的語音身分儲存在其 API 專案中。Gemini 基於參考音訊複製語音的功能已暫緩，直到 bot 能收集到同意錄音。

Seed Audio 的運作方式與 Gemini 不同。它每次發聲都會根據描述重新構建聲音，因此同一段描述在不同訊息之間聽起來可能會略有差異。如果你需要保持穩定不變的聲音，請使用 Gemini 或參考樣本。Seed 在英語與中文上的表現最佳，單則訊息最多生成兩分鐘音訊，因此台詞上限為 1,100 個字元。此外，聲音描述、語氣指示與台詞共用 2,048 個字元，因此描述過長就會壓縮台詞的空間。如果台詞超出限制，在傳送任何內容前就會被拒絕，bot 會提示你縮短台詞。
OpenRouter的計費單位依模型而異。Fish按UTF-8位元組數計費，Seed按音訊秒數計費，Qwen Next則按token數計費。要切換到 Gemini 或清空該位置，請使用 `/config` > 模型 > 切換模型。

個人語音生成失敗遵循「伺服器模型備援」設定及伺服器權限。成功備援會呈現在指令回執中。供應商可能會對失敗或取消的工作計費；台詞與音訊長度限制並不代表費用上限。

### 供應商與模型

Google 支援語音設計，OpenRouter 提供語音設計與複製模型，ElevenLabs 提供複製模型。在 `/config` > `模型` > `切換模型` 設定模型，或在 `/personal config` 選擇個人模型。若開啟伺服器備援，個人模型失敗時可能改用伺服器模型。明確選取的單次模型不會備援。

在 `/providers` 新增 ElevenLabs 金鑰會為語音複製選擇 `eleven_v4`。你也可以切換至 `eleven_v4_turbo`（速度較快，每個字元消耗一半點數）、`eleven_v3` 或 `eleven_multilingual_v2`（適合 v3 之前調整的語音）。v3 與 v4 會演出 `[whispers]` 等方括號提示；`eleven_multilingual_v2` 會在發聲前移除提示。你也可以在 `/personal providers` 新增金鑰，並在 `/personal config` 選擇 ElevenLabs 模型。其他帳號的人格語音可在開啟伺服器備援時使用伺服器金鑰。切換至其他複製模型後，若選取的模型無法使用人格的樣本或描述，仍可使用其 ElevenLabs 語音。在 `/providers` 移除 ElevenLabs 金鑰即可停止使用伺服器帳號發送這些請求。

ElevenLabs 也能使用人格儲存的語音樣本。從語音庫指派樣本，並選擇 ElevenLabs 語音複製模型。第一次請求會在所用金鑰的帳號中建立語音，需要 Instant Voice Cloning 與空的語音欄位。共用樣本的人格會重用該帳號上的同一個複製語音。帳號擁有者可以從 ElevenLabs 下載音訊。

若要匯入現有的 Instant Voice Clone，先在 `/config` > `模型` > `切換模型` 為語音複製選擇 ElevenLabs 模型，再開啟 `TTS 參數與語音` 並選擇 `從 ElevenLabs 匯入`。工作區的 ElevenLabs 帳號必須擁有該複製語音。匯入會將上傳的音訊合併為一個語音庫樣本；將它指派給人格後，即可搭配其他複製模型使用。

### 本機語音複製引擎（自架）

在自架執行個體上，你可以執行本機語音克隆伺服器。工作流程：啟動伺服器，在`/providers`中註冊其連接和型號，在`/providers`中選擇它，接著在`/config` > `人格` > `語音` 的語音清單中選擇 **+ 新增樣本**，即可一步上傳參考樣本並指派給該人格，或在`/config` > `模型` > `TTS 參數與語音` 中管理整個語音庫。接受任何音訊格式（自動轉換為單聲道WAV）；沒有背景音樂的10到20秒剪輯效果最佳。

每個引擎都有自己的設定指南：

- [Chatterbox-Turbo/Nano](/zh-TW/self-hosting/local-endpoints/text-to-speech/chatterbox/)：快速英語語音克隆，帶有`[laugh]`等情緒標籤。
- [Qwen3-TTS](/zh-TW/self-hosting/local-endpoints/text-to-speech/qwen3tts/)：多語言（10種語言）加上自然語言VoiceDesign模式。
- [MOSS-TTS](/zh-TW/self-hosting/local-endpoints/text-to-speech/moss/)：多語言克隆和英文或中文語音設計。
- [IrodoriTTS](/zh-TW/self-hosting/local-endpoints/text-to-speech/irodoritts/)：日本專用引擎，將表情符號讀取為情緒線索。

有關硬體指南和完整引擎列表，請參閱[文字轉語音比較表](/zh-TW/self-hosting/local-endpoints/text-to-speech/)。

## 語音轉文字
<!-- anchor: speech-to-text -->

轉錄模型會將音訊附件轉換為 TomoriBot 可在對話中使用的文字。在 `/config` > `模型` > `切換模型` 中，你可以先選擇供應商再選取模型，獨立於 TTS 進行設定。選取 `- 無模型` 即可停止使用伺服器的金鑰進行轉錄。Google、Vertex AI、OpenRouter 和 ElevenLabs 提供託管轉錄模型，若尚未設定其他轉錄模型，新增其中一家的金鑰便會自動選取其預設模型。OpenRouter 列出了許多轉錄模型，只要在 `/providers` 中輸入模型 ID 即可註冊。ElevenLabs 提供預設的 `scribe_v3` 與較舊的 `scribe_v2`。自訂轉錄端點僅限伺服器使用。如需自架選項，請參閱[語音轉文字指南](/self-hosting/local-endpoints/speech-to-text/)。

你也可以在 `/personal config` 中選取個人轉錄模型。你自己的語音訊息將優先使用你自己的金鑰，並在開啟伺服器備援時退回使用伺服器的模型。託管轉錄服務會由供應商針對每次轉錄的語音訊息計費。

逐字稿預設為關閉，但轉換後的文字仍會送入對話脈絡。若要在聊天中張貼逐字稿，請在 `/config` > `行為` > `通知行為` 中啟用 `語音逐字稿`。在關閉期間，TomoriBot 會將每則逐字稿保留兩小時，因此若語音訊息在兩小時後仍留在近期對話中，或在重新啟動後，便會再次轉錄並計費。
