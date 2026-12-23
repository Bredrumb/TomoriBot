---
title: "供應商與模型"
sidebar:
  order: 1
---

TomoriBot連接到外部AI供應商，而不是託管內建模型。你可以連接Google Gemini、OpenRouter和NovelAI等託管服務，或將其指向本機自架端點。你至少需要一位供應商才能開始聊天。

## 訂閱

在啟用了訂閱功能的代管版 TomoriBot 中，可以使用 `/subscribe` 連結你的 Patreon 會員資格並查看剩餘配額。擁有管理伺服器權限的成員可以在總覽中選擇 `贊助此伺服器`，或在 `已贊助的伺服器` 下選擇 `+ 贊助目前伺服器`。`/providers` 也提供贊助選項。
每個伺服器只能有一位生效中的贊助者。在移除既有贊助前，`伺服器已設定贊助` 處於停用狀態。你可以贊助多個伺服器；它們將與你的個人使用共享配額。

## API金鑰
<!-- anchor: api-keys -->

在首次設定期間使用`/setup`新增供應商金鑰，或稍後透過選擇`+ 新增供應商`從`/providers`新增供應商金鑰。金鑰在靜態時進行加密，因此任何人（包括伺服器管理員）都無法讀回它們。

`/setup`詢問回覆應該如何先到達模型，答案決定它收集的內容：

| 模式 | 它收集什麼 |
|---|---|
| 人工智慧供應商（推薦） | 目錄中的供應商及其API金鑰，已作為草稿進行驗證和加密。|
| 自訂端點 | 端點連接和一個文字模型，在設定精靈內註冊。請參閱[自訂端點](#custom-endpoints)。|
| 使用者BYOK（僅限伺服器） | 什麼都沒有：伺服器不保留自己的供應商，因此成員必須提供個人供應商。|

在你按`完成設定`之前，不會將任何內容寫入資料庫。中途放棄或過期的設定精靈不會影響伺服器現有的供應商資料列。若要取代現有金鑰，請使用`/providers`，因為`/setup`不會在已設定的伺服器上執行。

替換供應商的金鑰會保留其儲存的取樣設定，包括輸出詞元上限。

每個供應商都有自己的密鑰產生步驟。在`/help`中，選擇`設定`，然後選擇`取得API金鑰`，然後選擇你的供應商進行逐步演練，或使用以下起點：

| 供應商 | 備註 | 取得金鑰 |
|---|---|---|
| Google Gemini | 免費方案即可使用所有功能。建議先設定。| [Google AI Studio](https://aistudio.google.com/apikey) |
| OpenRouter | 透過單一金鑰存取付費模型。| [OpenRouter金鑰](https://openrouter.ai/settings/keys) |
| NovelAI | 訂閱制，支援故事創作、角色扮演與圖片生成。| [NovelAI](https://novelai.net/) |
| DeepSeek | 即用即付推理模型。| [DeepSeek](https://platform.deepseek.com/api_keys) |
| NVIDIA NIM | 託管文字、嵌入和圖像。| [NVIDIA Build](https://build.nvidia.com/) |
| Anthropic | 透過API使用Claude模型（不是Claude Code）。| [Anthropic](https://console.anthropic.com/) |
| Z.ai | GLM系列。🟡 ToS僅允許用於程式設計和代理情境。| [Z.ai](https://z.ai/) |
| Vertex AI | 透過`gcloud` ADC的Google Cloud（最適合本地運行或開發設定）。| 見下文 |
| Vertex AI Express | 以Google Cloud API金鑰BYOK（預覽版，部分Gemini模型）。| [Express Mode](https://console.cloud.google.com/expressmode) |
| 自訂 | 任何OpenAI相容端點（Ollama、vLLM、LiteLLM，...）。| 請參閱[自訂端點](#custom-endpoints) |

:::caution
切勿與其他人分享你的API金鑰。從`/providers`中的`編輯端點`操作新增或取代自訂端點的Bearer 身分驗證權杖。
:::

維運者可以啟用未使用 API 金鑰的自動移除功能。若已儲存的設定遺失了金鑰，可在 `/providers` 或 `/personal providers` 中使用**編輯**重新新增。已儲存的模型設定將會保留。移除已儲存的金鑰並不會向供應商撤銷該金鑰，也不會抹除備份中的複本。

Vertex AI使用應用程式預設憑證 (ADC) 而不是儲存的機密進行身份驗證。對於本機託管，ADC可以來自`gcloud`；託管部署應使用工作負載身分或服務帳戶。AI Studio API金鑰單獨無法驗證完整的Vertex AI。所選的Google雲端專案必須啟用計費和Vertex AI API，且主機身分需要Vertex存取權限。架設 TomoriBot 的人可以將 Vertex AI 限制為僅供特定伺服器與使用者使用；其他人需要選擇其他供應商。設定指南可從`/help`中的`API Keys`頁面上的Google Vertex AI取得。

Google Gemini 與 Vertex AI 的設定透過已通過驗證的模型清單端點來驗證憑證，而 Vertex AI Express 則使用 `countTokens` 驗證 API 金鑰，因此設定過程絕不會生成文字。

### 選用：Brave Search金鑰

Brave Search與你的AI供應商是分開的。在`/providers`新增它的金鑰後，她就能搜尋網路。其他設定搜尋的方式請參閱[網路搜尋](/features/capabilities/tools-and-extensions/web-search/)。🟡 Brave包含每月5美元的免費額度，因此請在Brave儀表板中設定5美元的使用限額，以避免意外收費。

## 選擇模型

使用`/providers`管理伺服器憑證、模型目錄和端點註冊。使用`/config` > `模型` > `切換模型`來設定伺服器預設值。這兩個指令都需要伺服器管理權限。

個人成員使用`/personal providers`管理自己的憑證和目錄，然後在`/personal config`中選擇個人模型。個人設定遵循他們使用TomoriBot的每台伺服器。使用者設定請參考[個人化](/features/knowledge/personalization/#your-own-providers)。

新的 OpenRouter 設定使用 DeepSeek Flash Latest 進行聊天，並以 Gemini 3.1 Flash Lite 作為視覺備用模型。兩者皆消耗 OpenRouter 額度。更換金鑰時會保留你的視覺模型選用，包含 `- No Model`。

面板的標題為`伺服器供應商`和`個人供應商`，因此開啟時所有權很明確。

大多數功能一次只使用一個模型。至於[圖片生成](#choosing-image-models)，你可以讓Tomori從多個模型中挑選。

- **文字**：主要聊天模型。
- **視覺**：當聊天模型無法讀取影像時。
- **嵌入**：為[文件知識庫](/features/knowledge/memory/documents/)提供支援。
- **判定**：已註冊的[判定模型](#decision-models)。[Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges)使用它來決定何時加入對話。
- **影片**：影片產生。
- **TTS（語音設計）**：使用已儲存的語音描述發聲。
- **TTS（語音複製）**：使用參考樣本或供應商語音發聲。
- **語音轉文字**：使用託管轉錄模型或自訂端點轉錄音訊附件。先選擇供應商再選擇其模型；選取 `- 無模型` 即可停止使用伺服器的金鑰進行轉錄。

模型清單會標示各供應商的預設模型，並以美元顯示價格。文字與判定模型顯示每 100 萬輸入與輸出 token 的價格。OpenRouter 的影像、影片與語音模型則會顯示 OpenRouter 計費的單位：每張圖片或每 100 萬圖片 token、以 TomoriBot 預設解析度計算的每秒影片，以及每 100 萬字元或每秒音訊。自行註冊的影像模型不會顯示價格。未列出價格的模型可能是未計量，或是未記錄在 TomoriBot 的目錄中，依賴該模型前請先查看供應商的定價頁面。

在 `/providers` 管理模型與自訂端點，並在 `/config` 選擇伺服器模型。你也可以在 `/personal config` 選擇個人語音模型；自訂語音與轉錄端點僅限伺服器使用。

你也可以管理`/providers`中的自動故障轉移和負載平衡的備份金鑰。

### 選擇圖片模型
<!-- anchor: choosing-image-models -->

在 `/config` 或 `/personal config` 中開啟 `模型` > `切換模型` > `變更可用的圖片模型`。勾選 Tomori 在[聊天中生成圖片](/features/capabilities/media-generation/image-generation/)或自動生成時可以選擇的模型。如果清單跨越多頁，儲存其中一頁不會影響其他頁面的設定。

個人選擇會分別覆蓋伺服器的 [NovelAI](/features/integrations/novelai/#image-generation) 與其他所有圖片模型選項。例如，你可以使用自己的 NovelAI 金鑰，同時繼續使用伺服器的 Google 模型。要求自備金鑰的伺服器只會提供你自己的模型。

若要註冊其他模型，請在 `/providers` 或 `/personal providers` 中選取其供應商或端點，並選擇 `+ 新增圖片模型`。在 `用途／描述` 中用最多 160 個字元說明何時該選擇此模型，例如「用於編輯照片並保持臉部特徵不變。」聊天模型會收到這段文字，因此請勿填入私密細節或金鑰。如果想讓 Tomori 自行選擇這個新模型，請在 `切換模型` 中將它勾選。

`/generate image` 與 `/novelai generate image` 的 `model` 選項讓你即使沒有勾選，也能單次使用相容的已註冊模型。手動生成會優先使用已勾選的預設模型，其次是該指令對應的第一個已勾選模型；如果沒有勾選任何模型，則會使用已儲存的預設模型。

## 判定模型
<!-- anchor: decision-models -->

判定模型是 `/providers` 與 `/personal providers` 中的一個獨立類別。它們以機率形式回答具型別的問題（是或否，或從多個選項中選擇一個）。註冊不會改變進行中的聊天模型。在 `/config` > `模型` > `切換模型` 中選擇伺服器的判定模型。除非在 `/config` > `外掛` > `Natural Nudges` 中選擇了其他檢查模型，否則 [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) 會將其用作主動搭話檢查模型，以判斷對話是否切合某個人格的興趣。

OpenRouter 是受支援的原生供應商。儲存其金鑰，開啟其模型下拉選單，然後選擇 `+ 新增判定模型`。從其已驗證的判定目錄中輸入 ID。全域目錄保留了一份滿足不同需求的精選清單：Decider Flash V1.2（預設，快速且低成本）、Jev 1.14（更高精準度）、GPT-6 Luna Decisions（最大輸入）以及 Mercury Decide Free（實驗用途）。這些角色遵循記載的能力；精準度與閾值需要針對你自己的問題進行測試。每週目錄檢查會提供新項目以供審查。其他註冊歸屬於其伺服器或個人擁有者。原生探索提供記載的輸入限制與價格。聊天目錄無法建立判定支援。

若為自訂服務，選擇 `新增自訂端點`，然後在 `API 相容性` 中選擇 `相容 System One` 或 `相容 OpenAI Decisions`。儲存 API 基底 URL 與選用的 Bearer 憑證。其模型下拉選單提供 `+ 新增判定模型` 並繼承該通訊協定。輸入記載的模型 ID 與輸入 token 限制（至少 512）。Jev、Laya 和 Kev 使用 System One 相容性。現有的聊天相容與 Ollama 原生端點不提供此操作。

裸來源標準化為 `/v1`。明確的版本與閘道前置詞保持不變：`https://decision.example.invalid/gateway/v1` 在 System One 下呼叫 `/gateway/v1/systemone`，在 OpenAI Decisions 下呼叫 `/gateway/v1/decisions`。可達性檢查使用 `GET <stored-base>/models` 且不傳送對話資料；它不證明模型能力。當自動探索無法建立必要的能力中繼資料時，自訂模型將根據其服務文件手動註冊。

開啟已儲存的判定註冊即可對其進行編輯。自訂編輯會保留其確切的模型與端點身分。在 `註冊操作` 下選擇 `刪除此判定註冊` 可以在保留連線與憑證的同時將其移除。移除其父供應商或端點會移除該擁有者的註冊。其他擁有者保留共用項目。模型列表在達到 18 個可編輯註冊後使用現有頁面控制項進行分頁。

供應商註冊與憑證保留在預設/設定匯出與匯入之外。重設設定會保留儲存的註冊；刪除父項會明確清理它們。

## 自訂端點
<!-- anchor: custom-endpoints -->

自訂端點可讓你將自架或代理支援的服務（Ollama、LM Studio、LiteLLM、vLLM、ComfyUI、本機TTS/STT）註冊為標記的供應商捆綁包。

- **伺服器範圍**：開啟`/providers`註冊和編輯伺服器端點。
- **個人範圍**：開啟`/personal providers`以取得個人模型目錄（請參閱[個人化](/features/knowledge/personalization/#your-own-providers)）。自訂語音與轉錄端點僅限伺服器使用。

標籤是面向使用者的選單名稱，當它們共用一個端點URL時，會將功能分組到一個捆綁包中。它永遠不會發送到遠端服務。從不同URL提供的功能需要不同的標籤。

新增自訂端點：

1. 在`/providers`中，選擇`+ 新增自訂端點`。
2. 選擇API相容性並儲存連線。保存準備該協議支援的功能，而無需註冊任何模型。
3. 選擇新端點並使用其模型下拉清單來註冊準確的模型程式碼和功能。新增模型會啟動它的該功能。
4. 使用相同的下拉式選單附加更多模型或編輯現有註冊。文字模型以這種形式聲明自己的功能，圖像模型聲明它們支援哪些請求模式。

對於TTS和STT，在`/providers`中註冊端點及其模型，然後在`/config` > `模型` > `切換模型`中選擇並啟用端點。這些語音槽選擇端點而不是模型目錄條目。

API相容性決定了服務實現的請求路徑和有效負載，因此它也決定了連線準備哪些功能槽。為這些插槽註冊確切的模型是一個單獨的步驟，因為無法僅從端點URL可靠地推斷出協定。

`/setup`的`自訂端點`模式在精靈中執行相同的兩個步驟：`設定連線`在可達性檢查後面保存API相容性、標籤、URL和可選的身分驗證權杖，`設定文字模型`註冊確切的文字模型及其功能聲明。模型按鈕保持停用狀態，直到連線驗證為止，重新儲存連線會清除模型聲明，因為聲明取決於API相容性。當你按`完成設定`時，精靈會同時建立連線、已儲存的供應商、模型和活動模型行。此設定精靈僅註冊文字模型；圖像、視訊、TTS和STT功能註冊在`/providers`中。

OpenCode Go (`https://opencode.ai/zen/go/v1`) 和OpenCode Zen (`https://opencode.ai/zen/v1`) 作為OpenAI相容的自訂端點。TomoriBot向它們發送所需的每次對話會話ID，該ID源自頻道和人格的雜湊值，因此Discord ID不會離開機器人。

對於 OpenAI 相容的文字模型，請在新增或編輯模型時選擇 **文字請求格式**。**Chat Completions**（預設）會將請求傳送到 `/chat/completions`，**Responses API** 則使用 `/responses`。舉例來說，兩個模型可以共用 `https://gateway.example/v1` 與同一組金鑰，並使用不同的格式。單看模型清單無法判斷哪些路徑可用，請確認你的服務支援所選的格式，以及你需要的工具與推理功能組合。Tomori 絕不會為了重試請求而切換格式。

當你使用 Responses 時，**聊天完成相容性**設定會繼續保留，切換回來時會再次生效。無論使用哪種格式，請個別設定工具呼叫、圖片輸入與結構化輸出。

有關運行本機伺服器的完整演練，請參閱：

- [設定：本機LLM](/self-hosting/local-endpoints/setup-local-llm/)：Ollama、KoboldCPP、LM Studio、vLLM、LiteLLM。
- [Setup: ComfyUI](/self-hosting/local-endpoints/setup-comfyui/)：本機影像與影片產生。
- [設定：ChatMock](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/)：ChatGPT帳戶或Codex CLI。

## 支援的供應商
<!-- anchor: supported-providers -->

如果你沒有硬體來託管自己的模型，TomoriBot支援廣泛的雲端服務。並非每個供應商都提供所有功能。

### LLM供應商

| 供應商 | 串流 | 工具呼叫 | 影像輸入 | 嵌入 | 備註 |
|---|---|---|---|---|---|
| Google Gemini | ✅ | ✅ | ✅ | ✅ | 提供免費模型 |
| OpenRouter | ✅ | ✅ | ✅ | ✅ | 消耗 OpenRouter 額度 |
| Anthropic (API) | ✅ | ✅ | ✅ | - | 不是Claude Code |
| NovelAI | ✅ | - | - | - | 文字模型無法使用工具；請參閱 [NovelAI](/features/integrations/novelai/) |
| NVIDIA NIM | ✅ | ✅ | ✅ | ✅ | 提供免費模型 |
| DeepSeek | ✅ | ✅ | - | - | - |
| Z.ai | ✅ | ✅ | ✅ | - | 免費模型； 🟡 ToS = 僅限編碼和代理使用 |
| Z.ai Coding | ✅ | ✅ | - | - | 訂閱方案 |
| Google Vertex AI | ✅ | ✅ | ✅ | ✅ | 包括「免費」Express版本 |
| Codex CLI（透過ChatMock） | ✅ | ✅ | ✅ | - | [設定](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/) |

### 圖片生成

| 供應商 | 文字轉圖像 | 影像到影像 | 局部重繪 | 備註 |
|---|---|---|---|---|
| Google | ✅ | ✅ | - | - |
| OpenRouter | ✅ | ✅ | - | - |
| NovelAI | ✅ | ✅ | ✅ | 參考圖與局部重繪支援視[模型版本](/features/integrations/novelai/#image-generation)而定。 |
| NVIDIA | ✅ | - | - | 僅文字生圖 |
| Z.ai | ✅ | - | - | - |

這些是預設功能。在 `圖片功能` 中，請只勾選該模型與其 API 真正支援的模式。這些設定決定 Tomori 能對該模型使用哪些選項。

若自訂 OpenAI 相容模型透過 `/chat/completions` 生成圖片，請在 `/providers` 或 `/personal providers` 的該端點底下編輯圖片模型。將 `圖片請求格式` 設為 `Chat Completions`。Images API 格式會將選擇的比例轉換為像素尺寸，例如正方形圖片會使用 `1024x1024`。端點可能會限制接受的尺寸。

開啟`參考圖片`後，Images API 格式會像 OpenAI 一樣以 JSON 將參考圖片傳送到 `/images/edits`。若伺服器僅接受以檔案上傳方式提供參考圖片，便無法搭配此格式使用參考圖片。

### 影片生成

| 供應商 | 文字轉影片 | 影像轉影片 | 備註 |
|---|---|---|---|
| Google | ✅ | ✅ | 非同步輪詢工作流程 |
| OpenRouter | ✅ | ✅ | 非同步輪詢工作流程 |
| Z.ai | ✅ | ✅ | 非同步輪詢工作流程 |

### 語音與音訊
<!-- anchor: voice-and-audio -->

| 供應商 | 文字轉語音 | 語音轉文字 |
|---|---|---|
| ElevenLabs | 語音複製（`eleven_v4`、`eleven_v4_turbo`、`eleven_v3`、`eleven_multilingual_v2`） | ✅（`scribe_v3`、`scribe_v2`） |
| Google Gemini | 語音設計 | ✅ |
| Vertex AI（標準、全域） | 語音設計 | ✅ |
| OpenRouter Fish | 語音複製 | 否 |
| OpenRouter Seed Audio、Qwen-Audio-3.1-TTS Next | 語音設計 | 否 |
| OpenRouter 轉錄模型 | 否 | ✅ |

OpenRouter的語音複製預設使用Fish S3 Pro，語音設計預設使用Seed Audio 1.0。若要新增其他模型，請在`/providers`或`/personal providers`中開啟OpenRouter，選擇`+ 新增語音模型`，再輸入OpenRouter語音模型目錄中列出的完整模型ID。儲存後，你選擇的模式就會使用這個模型。

- 若模型接受參考音訊，請選擇`語音複製`。若模型支援`[laughs]`這類語氣提示，請選擇`方括號標籤`。若模型也支援`<whisper>just these words</whisper>`這類寫法，請選擇`方括號+成對標籤`。用表情符號提示語氣時，請選擇`表情符號`。若要移除所有語氣提示，請選擇`純文字`。
- 若模型接受一段包含語音描述、語氣指示和台詞的提示詞，請選擇`語音設計`。需要指定預設語音的模型可能會把描述也念出來。使用Qwen Next或自行新增的模型時，整段提示詞最多可輸入1,100個字元。

內建模型各有自己的腳本標記格式，且只能使用表中列出的模式。

#### ElevenLabs
<!-- anchor: elevenlabs -->

ElevenLabs提供雲端語音和轉錄。在`/providers`新增它的金鑰，會為語音複製選擇`eleven_v4`；若沒有其他模型負責轉錄，也會為語音轉文字選擇`scribe_v3`。

| 模型 | 用途 |
|---|---|
| `eleven_v4` | 預設模型，會演出`[whispers]`等方括號提示 |
| `eleven_v4_turbo` | 速度較快，每個字元消耗一半點數 |
| `eleven_v3` | 會演出方括號提示 |
| `eleven_multilingual_v2` | 適合v3之前調整的語音。發聲前會移除方括號提示 |

| 目的 | 做法 |
|---|---|
| 為人格設定ElevenLabs語音 | 在`/config` > `人格` > `語音`指派語音 |
| 複製已儲存的語音樣本 | 從語音庫指派樣本，並為語音複製選擇ElevenLabs |
| 匯入現有的Instant Voice Clone | 選擇ElevenLabs語音複製模型，再開啟`/config` > `模型` > `TTS 參數與語音` > `從 ElevenLabs 匯入` |
| 使用你自己的帳號 | 在`/personal providers`新增金鑰，並在`/personal config`選擇模型 |
| 停止透過伺服器帳號發送請求 | 在`/providers`移除金鑰 |

複製樣本時，第一次請求會在所用金鑰的帳號中建立語音，需要Instant Voice Cloning和空的語音欄位。共用樣本的人格會重用同一個複製語音，帳號擁有者可以從ElevenLabs下載音訊。匯入的複製語音必須屬於工作區的ElevenLabs帳號，匯入時會把它的音訊合併為一個語音庫樣本，其他語音複製模型也能使用。

開啟伺服器備援時，來自其他帳號的人格語音會使用伺服器金鑰。切換到其他語音複製模型後，若新模型無法使用人格的樣本或描述，人格仍會保留原本的ElevenLabs語音。

本機語音引擎包含在[自架](/self-hosting/) 中。內建的網路搜尋和URL讀取，請參閱[工具和擴充功能](/features/capabilities/tools-and-extensions/web-search/)。

為自訂端點取一個能在選單和語音報告中辨認的標籤。例如將WhisperX伺服器標為`whisperx`，選擇OpenAI相容轉錄，並輸入它提供的模型，例如`large-v3-turbo`。自訂語音及轉錄端點僅限伺服器使用。
