---
title: "維護與備份"
sidebar:
  order: 5
aiGenerated: true
---

使用CLI維護腳本來管理你的自架TomoriBot實例：更新程式碼、備份或還原資料、輪換加密金鑰以及檢查你的設定。從主機終端機或Docker環境執行這些指令。關於Discord內的資料匯出與刪除，請參閱[資料處理](/features/knowledge/data-handling/)。

TomoriBot會在啟動時套用擱置的資料庫遷移。部分遷移可能會移除資料且不會自動回溯，因此在更新或切換分支之前請先備份。

## 維護腳本

| 指令 | 說明 |
|---|---|
| `bun run setup` | 開啟設定精靈，進行基礎安裝與選用模組。 |
| `bun run update` | 先備份，再拉取最新程式碼並安裝相依套件、預設集美術圖、語音片段與字型。 |
| `bun run backup` | 在`backups/`中建立包含資料庫傾印與所需加密版本中繼資料的套件。秘密資訊分開保存。 |
| `bun run restore-backup` | 使用分開佈建的加密金鑰還原資料庫（`--latest`或`--from backups/<dir>`）。 |
| `bun run backup:personas` | 僅匯出所有伺服器上的人格（含伺服器記憶）。透過`/persona import`重新匯入。它無法還原資料庫。 |
| `bun run nuke-db` | 捨棄所有資料表（之後啟動bot即可重新初始化）。 |
| `bun run purge-commands` | 清除所有已註冊的Discord斜線指令。 |
| `bun run rotate-keys --bot-stopped` | 把所有加密欄位重新加密到目前的金鑰版本。 |
| `bun run env-doctor` | 唯讀檢查你的設定：列出沒有任何程式碼讀取的`.env`項目（僅名稱，絕不包含值）以及每個變數的使用位置。 |

| 指令 | 主機需求 |
|---|---|
| `bun run backup`、`bun run update` | PATH中有`pg_dump` |
| `bun run restore-backup` | PATH中有`psql` |
| `bun run update --docker` | Bun、Git與Docker。備份在容器內執行，因此不需要PostgreSQL工具 |

若使用本機頭像，請保留TomoriBot管理的網路鉤子。刪除它們會導致bot無法編輯較舊的網路鉤子訊息。

## 更新

先停止正在執行的bot，使用`git rev-parse HEAD`記錄目前的提交，然後執行備份優先的更新程式：

```sh
bun run update
```

- 更新程式會備份資料庫、拉取程式碼並安裝相依套件與資產。媒體與加密金鑰請分開備份。
- 若你從`dist/`執行，請加上`--build`。關於Compose，請參閱[Docker Compose](/self-hosting/docker-compose/#maintenance-updating-and-backups)。
- 請使用獨立的資料庫測試分支，因為切換回去並不會復原遷移。
- 若遷移失敗，請保持bot停止狀態、檢查紀錄，並在返回先前的版本前遵循[還原步驟](#database-backups-and-recovery-keys)。

### 環境變更

- 執行`bun run env-doctor`來尋找`.env`中未使用的設定。
- 指令冷卻使用`COMMAND_COOLDOWN_SCALE`（預設為`1`；`0`會停用冷卻）。
- 本機TTS伺服器不再接受先前的Bearer權杖設定，且每個引擎使用自己的連接埠設定。在將其公開至機器外部之前，請檢視[網路存取](/self-hosting/local-endpoints/text-to-speech/#network-access)。

## 備份

```sh
bun run backup
```

套件儲存在`backups/`或`TOMORI_BACKUP_DIR`中。使用Docker Compose時：

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run backup
docker compose start tomoribot
```

Compose會將主機的`backups/`目錄掛載到容器中，因此套件會寫入主機。

| 資料 | 包含在資料庫套件中 | 備份方式 |
|---|---|---|
| 資料庫與所需的加密版本 | 是 | `bun run backup` |
| `.env`與加密金鑰 | 否 | 將每個金鑰版本保存在受保護的儲存空間中。少了舊金鑰，使用該金鑰加密的憑證將無法復原 |
| `data/`中的本機媒體（頭像、語音樣本、`data/custom-expressions/`） | 否 | 複製該目錄，並還原到相同路徑 |
| GCS或S3表情 | 否 | 備份`custom-expressions/`物件，並還原到相同的儲存貯體 |
| 連結表情 | 否 | 取決於其外部主機 |

套件包含私人資料，請妥善保護。較舊的套件可能在`config.env`中包含秘密資訊。還原程式不會載入它：請私下檢查，並透過常規秘密資訊來源提供金鑰。

### 自動備份

在非生產環境中，當bot版本變更或最新備份已超過設定的間隔時，啟動會建立備份。Docker Compose會在應用程式容器內執行此動作。

| 變數 | 預設值 | 作用 |
|---|---|---|
| `TOMORI_AUTO_BACKUP_ENABLED` | `true` | 設為`false`會關閉自動備份 |
| `TOMORI_AUTO_BACKUP_INTERVAL_HOURS` | `24` | 建立新備份前，最新備份至少要經過的時數 |
| `TOMORI_AUTO_BACKUP_MAX` | `5` | 保留的備份數量 |

自動備份不包含媒體或加密金鑰。

## 資料庫備份與復原金鑰
<!-- anchor: database-backups-and-recovery-keys -->

若要還原受信任的備份：

1. 停止每個bot實例。設定目標資料庫、Discord權杖與原始加密金鑰。
2. 安裝`psql`與所需的資料庫擴充功能，包含`pgvector`。資料庫帳號必須能夠啟用`pgcrypto`，或者必須先由管理員啟用。
3. 執行`bun run restore-backup --latest`或`bun run restore-backup --from "backups/<bundle-directory>"`。檢查目標並確認提示。還原程式會在執行破壞性SQL之前先檢查金鑰。
4. 重新啟動前執行`bun run audit-keys`與`bun run rotate-keys --dry-run`。若憑證需要遷移，請執行`bun run rotate-keys --bot-stopped`並再次稽核。

若還原失敗，請保持bot停止狀態：先前的SQL陳述式可能已經變更了資料庫。

使用Docker Compose時：

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run restore-backup --latest
docker compose up -d
```

## 輪換加密金鑰
<!-- anchor: rotating-encryption-keys -->

1. 備份資料庫並將所有現有金鑰保存在受保護的儲存空間中。在停用任何金鑰之前，先在一次性資料庫上測試復原。
2. 使用`openssl rand -base64 32`產生新金鑰。將其作為`CRYPTO_SECRET_V<version>`新增到bot的秘密資訊來源中，並使用`CRYPTO_SECRET_CURRENT`選取它。保留較舊版本；`CRYPTO_SECRET`即為V1。
3. 停止每個bot實例與憑證寫入程式。使用與bot相同的秘密資訊來源與資料庫設定；生產腳本還需要`RUN_ENV=production`。
4. 執行`bun run audit-keys`與`bun run rotate-keys --dry-run`。兩者都必須成功才能繼續。
5. 執行`bun run rotate-keys --bot-stopped`，然後執行`bun run audit-keys`。若任一項失敗，請保持bot停止狀態，並在修復問題時保留所有金鑰版本。
6. 使用保留的目前金鑰在還原的一次性資料庫上進行測試。在從現行秘密資訊來源移除舊版本之前，先使用封存金鑰測試較舊的備份。只要其備份仍存在，就請保留封存金鑰，然後重新啟動bot。

`--bot-stopped`記錄你的確認；它無法偵測另一個正在執行的實例，也無法清除其憑證快取。

## 閒置API金鑰清理
<!-- anchor: inactive-api-key-cleanup -->

將`API_KEY_INACTIVITY_DAYS`設定為正整數並重新啟動bot，即可刪除長期未使用的已儲存API金鑰。未設定則會保留它們。

```dotenv
API_KEY_INACTIVITY_DAYS=90
```

- **哪些算是使用：** 任何經過驗證的請求，包含失敗的供應商回應。從未使用的金鑰自新增或替換時起算。現有金鑰在首次安裝追蹤功能時已獲得完整的寬限期。
- **日後才開啟：** 即使刪除功能關閉，追蹤仍會持續進行，因此啟用此設定可能會立即移除已休眠的金鑰。
- **執行時機：** 在啟動時以及每小時執行一次，於主要處理程序上分批定量處理。
- **涵蓋範圍：** 伺服器、個人、額外輪替以及選用服務的API金鑰。已儲存的模型設定會保留，符合資格的額外輪替金鑰可以取代過期的主要金鑰。不會動到Vertex ADC等主機憑證。
- **恢復服務：** 在`/providers`或`/personal providers`重新輸入金鑰。語音模型可能需要重新選取。

刪除並不會向供應商撤銷金鑰，也不會從保留的備份中抹除金鑰。受侵害的金鑰請在供應商控制台撤銷，已建立的語音等供應商端資源則需手動移除。

## 乾淨重新安裝

`bun run nuke-db`會捨棄所有資料表。之後啟動bot會從頭重建結構描述、種子資料與遷移。絕不要在沒有全新`bun run backup`的情況下執行它，這樣你才能回溯。
