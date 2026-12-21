---
title: "维护与备份"
sidebar:
  order: 5
aiGenerated: true
---

使用CLI脚本管理你的自部署TomoriBot实例：更新代码、备份或恢复数据、轮换加密密钥以及检查设置。从宿主机终端或Docker环境运行这些命令。有关Discord内的数据导出与删除，请参见[数据处理](/features/knowledge/data-handling/)。

TomoriBot 会在启动时应用待处理的数据库迁移。部分迁移可能会删除数据且不会自动回滚，因此在更新或切换分支前请务必备份。

## 维护脚本

| 指令 | 说明 |
|---|---|
| `bun run setup` | 打开安装向导，用于基础安装与可选模块。 |
| `bun run update` | 先备份，再拉取最新代码并安装依赖、预设集插画、语音片段和字体。 |
| `bun run backup` | 在 `backups/` 中创建包含数据库转储与所需加密版本元数据的备份包。密钥单独保留。 |
| `bun run restore-backup` | 使用单独配置的加密密钥恢复数据库（`--latest` 或 `--from backups/<dir>`）。 |
| `bun run backup:personas` | 仅导出所有服务器上的人格（含服务器记忆）。用`/persona import`重新导入。它不能用于恢复数据库。 |
| `bun run nuke-db` | 清除所有数据表（之后启动 bot 会重新初始化）。 |
| `bun run purge-commands` | 清除所有已注册的 Discord 斜杠指令。 |
| `bun run rotate-keys --bot-stopped` | 将所有加密字段重新加密到当前密钥版本。 |
| `bun run env-doctor` | 只读检查配置：列出没有任何代码读取的 `.env` 条目（仅名称，绝不包含值）以及每个变量的使用位置。 |

| 指令 | 宿主机需要 |
|---|---|
| `bun run backup`、`bun run update` | PATH中包含`pg_dump` |
| `bun run restore-backup` | PATH中包含`psql` |
| `bun run update --docker` | Bun、Git和Docker。备份在容器内运行，因此不需要PostgreSQL工具 |

对于本地头像，请保留TomoriBot托管的Webhook。删除它们会导致bot无法编辑较早的Webhook消息。

## 更新

先停止正在运行的bot，用`git rev-parse HEAD`记录当前提交，然后运行优先备份的更新程序：

```sh
bun run update
```

- 它会备份数据库、拉取代码，并安装依赖和资源文件。媒体文件和加密密钥请单独备份。
- 如果你从`dist/`运行，请加上`--build`。对于Compose，请参见[Docker Compose](/self-hosting/docker-compose/#maintenance-updating-and-backups)。
- 请在单独的数据库上测试分支，因为切回分支不会撤销数据库迁移。
- 如果迁移失败，请保持bot处于停止状态，检查日志，并按照[恢复步骤](#database-backups-and-recovery-keys)操作，然后再返回之前的版本。

### 环境配置变更

- 运行`bun run env-doctor`查找`.env`中未使用的设置。
- 指令冷却使用`COMMAND_COOLDOWN_SCALE`（默认值为`1`；`0`表示禁用冷却）。
- 本地TTS服务器不再接受先前的Bearer令牌设置，且每个引擎使用各自的端口设置。在将它们向本机以外的网络公开前，请查看[网络访问](/self-hosting/local-endpoints/text-to-speech/#network-access)。

## 备份

```sh
bun run backup
```

备份包保存在`backups/`或`TOMORI_BACKUP_DIR`中。使用Docker Compose时：

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run backup
docker compose start tomoribot
```

Compose会把宿主机的`backups/`目录挂载到容器中，因此备份包会写到宿主机上。

| 数据 | 是否包含在数据库备份包中 | 备份方式 |
|---|---|---|
| 数据库与所需的加密版本 | 是 | `bun run backup` |
| `.env`与加密密钥 | 否 | 把每个密钥版本都存放在受保护的存储中。使用丢失的密钥加密的凭据将无法恢复 |
| `data/`中的本地媒体（头像、语音样本、`data/custom-expressions/`） | 否 | 复制该目录，并恢复到相同路径 |
| GCS或S3表情图片 | 否 | 备份`custom-expressions/`对象，并恢复到同一个存储桶 |
| 外链表情图片 | 否 | 取决于其外部主机 |

备份包包含私密数据，请妥善保护。较旧的备份包可能在`config.env`中包含密钥。恢复程序不会加载该文件：请在私密环境下检查它，并通过正常的密钥源提供所需的密钥。

### 自动备份

在非生产环境中，当bot版本发生变更或最新备份已超过间隔时间时，启动过程会创建一个备份。Docker Compose会在应用容器内执行此操作。

| 变量 | 默认值 | 作用 |
|---|---|---|
| `TOMORI_AUTO_BACKUP_ENABLED` | `true` | 设为`false`会关闭自动备份 |
| `TOMORI_AUTO_BACKUP_INTERVAL_HOURS` | `24` | 最新备份需达到多久才会创建新备份 |
| `TOMORI_AUTO_BACKUP_MAX` | `5` | 保留的备份数量 |

自动备份不包含媒体文件或加密密钥。

## 数据库备份与恢复密钥
<!-- anchor: database-backups-and-recovery-keys -->

要恢复受信任的备份：

1. 停止所有 bot 实例。配置目标数据库、Discord 令牌和原始加密密钥。
2. 安装 `psql` 和所需的数据库扩展，包括 `pgvector`。数据库账户必须有权启用 `pgcrypto`，或者必须由管理员预先启用它。
3. 运行 `bun run restore-backup --latest` 或 `bun run restore-backup --from "backups/<bundle-directory>"`。检查目标并确认提示。恢复程序会在执行具有破坏性的 SQL 前检查密钥。
4. 在重启前运行 `bun run audit-keys` 和 `bun run rotate-keys --dry-run`。如果凭据需要迁移，请运行 `bun run rotate-keys --bot-stopped` 并再次审计。

如果恢复失败，请保持bot处于停止状态：先前的SQL语句可能已经更改了数据库。

使用Docker Compose时：

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run restore-backup --latest
docker compose up -d
```

## 轮换加密密钥
<!-- anchor: rotating-encryption-keys -->

1. 备份数据库并将所有现有密钥存放在受保护的存储中。在停用任何密钥前，先在一次性数据库上测试恢复。
2. 使用 `openssl rand -base64 32` 生成新密钥。将其作为 `CRYPTO_SECRET_V<version>` 添加到 bot 的密钥源中，并使用 `CRYPTO_SECRET_CURRENT` 选中它。保留较旧的版本；`CRYPTO_SECRET` 为 V1。
3. 停止所有 bot 实例和凭据写入进程。使用与 bot 相同的密钥源和数据库设置；生产脚本还需要 `RUN_ENV=production`。
4. 运行 `bun run audit-keys` 和 `bun run rotate-keys --dry-run`。两者都必须成功才能继续。
5. 运行 `bun run rotate-keys --bot-stopped`，然后运行 `bun run audit-keys`。如果其中任何一个失败，请保持 bot 处于停止状态并保留所有密钥版本，同时排查修复失败原因。
6. 在配置了保留的当前密钥的一次性数据库上测试恢复。在从活动密钥源中移除旧版本前，先使用归档密钥测试较早的备份。只要备份存在，就请一直保留归档密钥，然后重启 bot。

`--bot-stopped` 用于记录你的确认；它无法检测另一个正在运行的实例，也无法清除其凭据缓存。

## 闲置 API 密钥清理
<!-- anchor: inactive-api-key-cleanup -->

将`API_KEY_INACTIVITY_DAYS`设置为正整数并重启bot，即可删除长期未使用的已存储API密钥。保持未设置则保留这些密钥。

```dotenv
API_KEY_INACTIVITY_DAYS=90
```

- **什么算作使用：** 任何已通过验证的请求，包括提供方返回的失败响应。从未使用过的密钥从添加或替换时开始计算。首次安装追踪功能时，现有密钥获得了完整的宽限期。
- **之后再开启：** 即使删除处于关闭状态，追踪仍会运行，因此开启该设置可能会立即移除已经休眠的密钥。
- **运行时机：** 启动时以及每小时一次，在主进程上分批有限执行。
- **涵盖范围：** 服务器、个人、额外轮换以及可选服务的API密钥。已保存的模型设置会保留，符合条件的额外轮换密钥可以替换过期的主密钥。Vertex ADC等主机凭据不受影响。
- **恢复服务：** 在`/providers`或`/personal providers`中重新输入密钥。语音模型可能需要重新选择。

删除不会在提供方处撤销密钥，也不会把它从保留的备份中清除。若密钥泄露，请在提供方控制台中撤销，并手动移除提供方侧的资源，例如已创建的声音。

## 全新重装

`bun run nuke-db`会清除所有数据表。之后启动bot会从头重建数据库结构、种子数据和迁移。切勿在没有最新`bun run backup`的情况下运行它，这样你才能回滚。
