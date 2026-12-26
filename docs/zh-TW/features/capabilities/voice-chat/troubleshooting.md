---
title: "語音聊天疑難排解"
sidebar:
  label: "疑難排解"
  order: 4
aiGenerated: true
---

如果通話無法開始、人格沒有回答，或回覆等太久，可以試試以下方法。

## 重設對話
<!-- anchor: reset-the-conversation -->

如果人格一直重複說話，或回覆很奇怪，請在通話中執行`/voice refresh`。她會忘記目前的通話內容，包括開場問候和語音頻道的短期記憶，然後等你再次說話或輸入文字。這個指令會公開確認結果。伺服器黑名單會阻擋`/voice refresh`和`/voice leave`，管理員也不例外。

## 通話無法開始或沒有回覆
<!-- anchor: fix-a-call-that-will-not-start-or-answer -->

- **`/voice join`列出未完成的設定。** 請依照只有你看得到的警告處理。確認語音頻道還有空位，並確認你和bot都沒有被伺服器靜音。
- **觸發權限擋下通話。** 請伺服器管理員開啟`/config` > `行為` > [觸發權限](/features/setup-administration/server-moderation/#trigger-access)。如果伺服器限制頻道，即使你在允許的文字頻道執行`/voice join`，語音頻道也必須在允許清單上。如果你選的人格在`人格`頁面有自己的清單，也要把語音頻道加進去。如果伺服器限制身分組，你也必須有其中一個身分組。即使開啟「總是回覆」，這些限制仍會生效。
- **只有你的帳號被擋下。** 請伺服器管理員在`/moderation` > `使用者黑名單`確認你的帳號是否在伺服器黑名單上，或你想通話的人格是否已將你禁言或封鎖。
- **隱私設定擋下通話。** 通話中的每個人都必須在`/personal config` > `隱私`選擇`部分`或`無`。想保留`完整`隱私的成員可以在通話開始前離開語音頻道。
- **模型預熱失敗。** 檢查選取的模型、金鑰，以及剩餘的配額或點數。如果使用參考樣本，請確認引擎對樣本和轉錄文字的要求。使用本機引擎時，請先啟動引擎並等它準備就緒。預熱失敗不會中斷正在進行的通話。
- **輸入文字有效，麥克風卻沒反應。** 可以先用`/voice say`。確認Discord偵測得到你的麥克風、隱私設定允許bot聽你說話，並確認語音轉文字模型支援你所說的語言。

如果你用Docker自架bot，請參閱[Docker語音疑難排解](/self-hosting/docker-compose/#voice-troubleshooting)。

## 回覆太慢
<!-- anchor: replies-are-too-slow -->

回覆模型通常最耗時，可以先檢查它。從[延遲報告](#latency-report)能看出哪個步驟比較慢。

- **選擇速度快的回覆模型。** DeepSeek上的DeepSeek Flash或Anthropic上的Claude Haiku等輕量模型，比大型模型更快回答。口頭回覆本來就會略過思考。
- **自己執行回覆模型。** 用效能好的GPU跑[本機模型](/self-hosting/local-endpoints/setup-local-llm/)，就能省下連到託管服務的往返時間。
- **選擇支援串流的語音。** [支援通話串流](/features/capabilities/voice-chat/setup/#local-text-to-speech)的語音不用等整句準備好，就能開始播放。其他語音會先做完一小段，再播放那一段。
- **邊說邊轉錄。** 能在你說話時轉錄的[語音轉文字引擎](/features/capabilities/voice-chat/setup/#local-speech-to-text)，能縮短你說完後的等待時間。

## 延遲報告
<!-- anchor: latency-report -->

在語音頻道授予bot`附加檔案`權限，並執行`/voice join diagnostics:true`開始通話。通話結束或移動時，她會在原語音頻道的聊天發布`voice-latency.md`。報告會列出你說完話到她送出第一段回覆音訊之間，每個步驟花了多久，以及使用了哪些模型。報告不會記錄誰說了什麼。

報告無法測量她說的第一個字何時從你的喇叭播出。若要知道這段延遲，請從通話中的Discord客戶端計時。
