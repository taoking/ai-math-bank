# MathBank 桌面端（apps/desktop）

Electron + TypeScript（strict）+ React，构建用 electron-vite，测试用 Vitest，npm 管理。设计见 [总体设计](../../docs/01-设计/总体设计.md)。

## 命令

在本目录（`apps/desktop/`）下执行：

| 命令 | 作用 |
|---|---|
| `npm install` | 安装依赖。Electron 二进制在第一次运行时自动下载（也可手动 `node node_modules/electron/install.js`） |
| `npm run dev` | 开发模式：打开窗口，界面热更新 |
| `npm run build` | 构建到 `out/`（main、preload、renderer） |
| `npm start` | 运行构建后的应用（`electron-vite preview`） |
| `npm run typecheck` | 类型检查（主进程/preload 与界面两套 tsconfig） |
| `npm run lint` | ESLint，警告也算失败 |
| `npm test` | Vitest 单元测试（`tests/`） |
| `npm run check` | **合并前必须通过** = typecheck + lint + test + build |
| `npm run smoke` | 构建后启动应用，打开设置页（`#/settings`），等"关于"区显示 `app:getInfo` 结果，打印到终端并截图到 `out/smoke/app-info.png`；再检查 `tasks:list`、schema 版本，启动第二个实例确认它直接退出且已有窗口被恢复，最后正常退出（需要图形界面，不在 check 里）。smoke 用自己的 userData（`out/smoke/userData/`，每次启动前清空），不碰 `data-dev/`，`npm run dev` 开着也能跑 |

## 环境变量

| 变量 | 作用 |
|---|---|
| `MATHBANK_DATA_DIR` | 覆盖数据目录（优先级最高）。测试和需要隔离数据时用 |
| `SMOKE_OUT_DIR` | `npm run smoke` 输出目录（截图和 smoke 专用 userData），默认 `out/smoke/` |

## 数据目录

应用数据目录 = Electron `app.getPath('userData')`（应用名 MathBank；macOS `~/Library/Application Support/MathBank/`，Windows `%APPDATA%\MathBank\`）。Electron 自己的缓存也在这里，题库数据单独放子目录（设计 §5）：

| 运行方式 | 数据目录 |
|---|---|
| 打包后的正式版 | `<userData>/data/` |
| 未打包（`npm run dev`、`npm start`） | `<userData>/data-dev/`，不碰正式数据 |
| `npm run smoke` | `out/smoke/userData/data-dev/`（smoke 自己的 userData） |
| 设了 `MATHBANK_DATA_DIR` | 该路径（转成绝对路径） |

路径逻辑在 `src/main/dataDir.ts`。启动时（`src/main/db/index.ts` 的 `openAppDatabase`）建好目录结构并打开数据库，已有内容不动：

```
<数据目录>/
  bank.sqlite（+ -wal/-shm）  题库数据库
  sources/  assets/  exports/  backups/
```

数据库打不开或迁移失败时，弹窗报错并退出，不会带着半套表结构运行。对话框先给一句中文说明（如"题库由更新版本创建，请升级""文件损坏，可从 backups/ 恢复"），再附数据目录和英文原始错误（`src/main/db/startupError.ts`）。

应用是单实例的（`app.requestSingleInstanceLock()`，按 userData 区分）：再次启动时不开库、直接退出，已有窗口被拉到前面（`npm run smoke` 会验证）。

## 数据库与迁移

- SQLite 用 Node 内置的 `node:sqlite`（`DatabaseSync`，同步 API）。Electron 45 自带 Node 24，**没有原生模块，不需要为 Electron 重编译**；Vitest 在本机 Node 下跑同一套代码。注意两边版本不同（Vitest 用本机 Node，需 ≥ 22.13；应用里是 Electron 自带的 Node 24 和它的 SQLite），`node:sqlite` API 还在演进，升级 Electron 后要重跑 db 测试；需要时可用 `ELECTRON_RUN_AS_NODE=1 npx electron node_modules/vitest/vitest.mjs run` 在 Electron 的 Node 下跑测试。它也带在线备份 `backup()`，留给 S7（设计 §12）。
- 连接设置：WAL、外键开、`synchronous = NORMAL`、忙等 5 秒（`src/main/db/connection.ts`）。
- 主进程只有一个连接（单实例保证只有一个进程），启动时打开、退出时关闭。处理函数里用 `ctx.db`（`handlers/context.ts`）；需要原子写入时用 `withTransaction(db, () => ...)`（从 `src/main/db` 导入，不可嵌套）。
- `schema_migrations` 表记录已执行的迁移（版本、名称、时间）。启动时把还没执行过的迁移按版本号从小到大逐个执行，每个迁移和它的记录在同一个事务里；失败则该迁移整体回滚、后面的不再执行，启动报错。库里有本程序不认识的版本（被更新版本写过），或同一版本号记录的名称和迁移文件名不一致（两个分支用了同一个号）时，拒绝启动。
- `db:status` IPC：schema 版本、数据目录、库文件路径和大小（库文件 + WAL），供设置页显示。

### 新增一个迁移

只加一个文件，不改其他文件：在 `src/main/db/migrations/` 下新建 `NNNN-名称.ts`（4 位版本号，如 `0002-tasks.ts`），导出 `up(db)`：

```ts
import type { Database } from '../connection'

export function up(db: Database): void {
  db.exec(`CREATE TABLE tasks (...) STRICT`)
}
```

- 版本号必须唯一，重复时测试和启动都会报错。并行开发的分支先约定好各自的版本号（任务看板里预留）。开发库里已跑过同号的别的迁移时，启动会报名称不一致，删掉 `data-dev/` 或换号即可。
- 已经发布（或已在别人数据库里跑过）的迁移不要再改，改表就再加一个迁移。
- `up` 里不要改 `PRAGMA foreign_keys`/`journal_mode`（事务内无效或报错）。每个迁移结束时都会做 `PRAGMA foreign_key_check`，有违反就整体回滚。

### 重建表（改列、改约束）

SQLite 改列或约束要重建表：建新表 → 拷数据 → `DROP TABLE` 旧表 → 改名。**被别的表外键引用的表，重建时必须关外键**，否则 `DROP TABLE` 会触发 `ON DELETE CASCADE`，子表数据被悄悄删光，且不报错（`defer_foreign_keys` 也拦不住）。做法：在迁移文件里导出 `disableForeignKeys`，执行器会在事务外关外键、事务内跑 `up` 和外键检查、结束后（失败也）恢复：

```ts
import type { Database } from '../connection'

export const disableForeignKeys = true

export function up(db: Database): void {
  db.exec(`
    CREATE TABLE questions_new (id TEXT PRIMARY KEY, stem TEXT NOT NULL, grade INTEGER) STRICT;
    INSERT INTO questions_new (id, stem) SELECT id, stem FROM questions;
    DROP TABLE questions;
    ALTER TABLE questions_new RENAME TO questions;
    -- re-create indexes and triggers of the old table here
  `)
}
```

只加列（`ALTER TABLE ... ADD COLUMN`）或建新表时不需要这个开关。恢复外键这一步万一出错：迁移本身失败时报原错误（`MigrationError`，附带恢复失败的信息）；迁移已提交时报 `ForeignKeyRestoreError`（不说"已回滚"），两种都会让启动失败。

## 任务队列

长任务（导入识别、AI 补全、导出、备份）走持久化任务队列（设计 §5），代码在 `src/main/tasks/`，表是迁移 `0002-tasks`。

- **状态**：`queued` → `running` → `succeeded` / `failed`；另有 `cancelled`、`interrupted`。每个任务存类型、参数 JSON、结果 JSON、进度（0～1 + 一句说明）、最近一次错误、运行次数 `attempts`、本轮自动重试次数 `retries`、重试上限 `maxRetries`、下次可运行时间 `runAfter` 和各时间戳。
- **执行**：主进程事件循环里跑，任务体是 async 函数，等 I/O 时 IPC 照常响应；CPU 重活以后再放 worker。并发数默认 2（`TaskQueueOptions.concurrency`，运行中可 `setConcurrency`）；按入队顺序取任务。
- **失败与重试**：任务体抛错即本次失败，自动重试，默认最多 2 次（共 3 次运行），指数退避 2 s、4 s……上限 60 s。抛 `TaskError(msg, { retryable: false })` 不重试（参数错、文件不存在等）；带 `retryAfterMs`（如 429 的 Retry-After）时至少等这么久。用尽后为 `failed`。
- **取消**：`queued` / `interrupted` 直接变 `cancelled`；`running` 立即标 `cancelled` 并中止 `signal`，任务体之后上报的进度和结果都被丢弃。任务体返回前仍占一个并发名额（不强制释放，否则不配合的任务体会在后台超出并发上限继续跑）；取消后 30 s 仍未返回会记一条警告日志。
- **重启**：`start()`（启动时）把上次留下的 `running` 标为 `interrupted`，不自动重跑；`queued` 的照常执行。`stop()`（`will-quit`，关库前）中止正在运行的任务并标为 `interrupted`。`interrupted` 可以手动重试或取消。
- **手动重试**：`failed` / `cancelled` / `interrupted` → `queued`，自动重试次数清零。
- **依赖**：队列在 `src/main/index.ts` 启动时用 `createTaskQueue({ db, dataDir })` 创建一次，放进 handler context（`ctx.tasks`）；任务体从 `ctx.deps` 拿数据库、数据目录。S3 需要大模型适配器、设置等时，加到 `TaskDeps`（`src/main/tasks/types.ts`）并在创建队列处传入，测试里可换成假的。
- **IPC**（`tasks` 域）：`tasks:list({ status?, type?, limit? })`（新的在前，默认 200 条）、`tasks:get(id)`、`tasks:retry(id)`、`tasks:cancel(id)`。界面**轮询**拿进度（如任务页开着时每秒一次 `tasks:list`），不做推送事件。界面不能按类型直接入队，入队由各业务域的命令在主进程里做。

### 新增一种任务

1. 在 `src/main/tasks/`（或业务域自己的目录）写一个 `TaskTypeDef`：`type`（`域:动作`）、`parseParams`（校验参数，入队时和每次运行前都会调用）、`run(ctx)`（async；用 `ctx.params`、`ctx.deps`、`ctx.signal`、`ctx.progress(0.5, '第 3/6 页')`；返回 JSON 结果）、可选 `maxRetries`。参照 `demo.ts`。
   **硬性约定**：任务体必须响应 `ctx.signal`——步骤之间检查它，并把它传给 fetch 和子进程（如 LibreOffice、MinerU），中止后尽快返回。评审按这条检查。
2. 在 `src/main/tasks/index.ts` 的 `createDefaultTaskTypes()` 里加一行 `register(...)`。
3. 主进程里入队：`ctx.tasks.enqueue('import:docx', params)`，返回任务（含 id）给界面。参数和错误信息都会存库并返回给界面，**不要放 API Key 或带 Key 的 URL**（错误信息存库时截到 2000 字）。

## 设置（settings 域）

- **非敏感设置**存数据库 `settings` 表（迁移 0003，键值 + JSON 值，键名集中在 `src/main/settings/store.ts`）；读的时候与默认值合并，旧版本缺的字段取默认。调用记录存 `llm_calls` 表。
- **API Key**（通用、视觉、图片重画）用 Electron `safeStorage` 加密后存 `<userData>/secrets/api-keys.json`（未打包运行用 `api-keys-dev.json`），文件权限 0600。加密密钥由系统保管：macOS 钥匙串（条目"MathBank Safe Storage"）、Windows DPAPI（绑定当前用户登录凭据）。文件在数据目录之外，备份数据目录不会带上；`MATHBANK_DATA_DIR` 不影响它。系统不能加密时（Linux 只有 basic_text 时也算）拒绝保存，不写任何东西。换电脑或系统账户后解不开的 Key 显示为"无法读取"，需重新填写。明文只在主进程内存里，界面只拿到掩码（`••••••••` + 末 4 位）；错误信息里出现的 Key 会被替换成 `***`。
- **大模型适配器**（`src/main/llm/client.ts`）：POST `<接入点>/chat/completions`；每次尝试单独超时（`timeoutSec`，测试连接最多 60 秒）；429、5xx、网络错误按 `maxRetries`（默认 2）重试，退避 1 秒起翻倍、优先用 `Retry-After`、单次最多 30 秒；超时不在这里重试（长任务由任务队列重试）。推理档位字段名由预设决定（目前都是 `reasoning_effort`），值为空就不传。应用里请求走 Electron `net.fetch`（Chromium 网络栈，自动用系统代理/PAC），测试注入 Node 的 fetch。接入点只允许 https；http 只放行本机（`localhost`、`127.0.0.1`、`[::1]`），保存时校验，适配器发请求前再查一次。错误信息先脱敏（所有已存 Key）再截断。业务代码用 `LlmService.chat('text' | 'vision', purpose, messages)`，它按 §6.2 选模型：视觉接入点、视觉 Key **留空**时复用通用的；视觉或图片重画 Key 存了但解不开时报"视觉 Key 无法读取，请重新填写"，不会改用通用 Key；每次调用写一条调用记录（服务、模型、返回的模型版本、耗时、用量，无用量为 null 即"未知"、状态、重试次数）。
- **并发与重试（S3 接入任务队列时落实）**：`concurrency`（默认 2）目前只存不用。S3 接入任务队列时：适配器内重试 2 次，任务层对已耗尽重试的大模型错误（`LlmError` 的 `rate_limited`、`server`、`network`）标不重试，避免两层叠加成最多 9 次请求；并发由任务队列按 `concurrency` 调度大模型任务。
- **外部工具检测**（`src/main/tools/detect.ts`）：手动指定路径优先（指定了就只看它；macOS 选 `.app` 会找包内可执行文件），否则查 PATH，再查各平台常见安装位置（表在 `candidatePaths`）。用 `execFile`（不经 shell）跑 `--version` 解析版本；没输出版本时 LibreOffice 再读安装目录的 `program/version.ini`（或 `versionrc`、macOS 的 `Contents/Resources/versionrc`），仍读不到就显示"已找到，版本未知"，照样算可用。Windows 上手动选了 `soffice.exe` 时改用同目录的 `soffice.com`；结果存设置，`settings:getTools` 只读存的结果，不运行。PP-StructureV3 按 PaddleOCR 3.x 的 `paddleocr` 命令检测（`--version` 输出格式未在真机核实）。

IPC（类型见 `src/shared/ipc/settings.ts`）：

| 命令 | 作用 |
|---|---|
| `settings:getLlm` | 配置、三个 Key 的状态与掩码、能否保存 Key、状态条（未配置/未测试/已就绪/失败及原因） |
| `settings:saveLlm({ config?, keys? })` | 保存；`keys` 里字符串=设置、`null`=清除、不给=不变；有改动就清掉上次测试结果 |
| `settings:testLlm` | 用已保存的设置对文本、视觉模型各发一次最小请求，结果存为状态 |
| `settings:listLlmCalls(limit?)` | 最近调用记录（默认 50） |
| `settings:getTools` / `settings:detectTools(id?)` | 工具状态（存的）/ 重新检测（一个或全部） |
| `settings:setToolPath(id, path \| null)` / `settings:chooseToolPath(id)` | 手动指定（`null` 恢复自动）/ 弹文件选择框，都会立即检测 |
| `settings:getTheme` / `settings:setTheme` | 浅色/深色 |
| `settings:getPdfEngine` / `settings:setPdfEngine` | PDF 默认版面引擎（S6 生效，S1 只存） |
| `settings:openDataDir` | 在访达/资源管理器中打开数据目录 |

服务商预设和"一键配置推荐"的值在 `src/shared/llmPresets.ts`（`LLM_PRESETS`、`applyLlmPreset`），界面直接 import。智谱官方、TokenHub 按量的接入点和推理档位写法待 S3 核实（预设里 `unverified: true`）。

## 题目与资源

`src/shared/question/` 提供内容格式 v1 的类型、`validateQuestionContent`、`collectAssetIds` 和 `EXAMPLE_QUESTION`。示例题涵盖全部节点和 mark，使用前把 `EXAMPLE_IMAGE_BASE64` 解码为 `Uint8Array`，通过 `assets:importBytes` 导入，返回 id 应为 `EXAMPLE_ASSET_ID`。题干、答案、解析各存 `{ schema: 1, doc }`，单字段上限为紧凑 JSON 的 2 MiB（UTF-8），最大 JSON 深度 32，根为第 1 层。校验失败返回首个错误的 JSON 路径和说明。`blank.attrs.length` 省略时按 6 em 解释，公式保留 LaTeX 原文。创建手工题时题型默认 `other`、答案状态默认 `none`、审核状态为 `accepted`，答案和解析默认为 `null`。来源文件 id、页码和审核状态由后续导入、审核阶段写入。教师备注上限 20,000 个 UTF-16 代码单元，来源标记上限 500。标签每题最多 50 个，每个最多 100 个代码单元，去掉首尾空白后按首次出现顺序去重。年级也按首次出现顺序去重。

迁移 `0004-questions` 新增以下表。

| 表 | 内容与索引 |
|---|---|
| `questions` | 整数主键、三个内容 JSON、备注、年级 JSON、题型、难度、默认分值、来源标记、来源文件 id 和页码、答案与审核状态、`revision`、时间戳和 `deleted_at`。活动题目有 `(updated_at DESC, id DESC)` 部分索引 |
| `tags`、`question_tags` | 唯一标签名、题目与标签的多对多关联及题内顺序，关联表按题目和标签双向索引 |
| `question_versions` | 题目 id、会话、保存原因、原 revision、完整题目 JSON 快照、时间；每题按版本 id 倒序索引，编辑快照的题目 id 和会话组合唯一 |
| `assets` | SHA-256 id、MIME、字节数、像素宽高、可空的 `derived_from` 外键、导入时间；磁盘路径由 id 和 MIME 推导 |

所有命令沿用来源校验、`parseArgs`、`handle`。参数错误使用 `IpcValidationError`，内容错误会带字段路径。业务错误的消息含稳定前缀，界面可据此前缀处理 Electron IPC 拒绝。例如 `QuestionRevisionConflictError:` 表示应重新读取题目 revision，`AssetNotFoundError:` 表示图片引用或裁剪来源尚未入库。题目 id、版本 id 和 revision 均为正安全整数。

| IPC | 参数和结果 |
|---|---|
| `questions:create(input)` | `stem` 必填，可传编辑字段 `answer`、`analysis`、`note`、`grades`、`type`、`difficulty`、`tags`、`defaultScore`、`sourceLabel`、`answerStatus`。返回完整题目，初始 `revision = 1` |
| `questions:get(id)` | 完整题目，找不到返回 `null` |
| `questions:update(id, { patch, editSession, expectedRevision })` | `patch` 部分更新上述编辑字段。会话可用 `crypto.randomUUID()`，接受 1～128 位 ASCII 字母、数字、下划线与连字符。返回保存后的完整题目 |
| `questions:list({ limit?, offset? }?)` | `{ items, nextOffset }`，默认每页 20 条，最多 50 条，`offset` 默认 0。按更新时间、id 倒序。摘要含题干及属性，省略答案、解析和教师备注，`nextOffset` 为 `null` 时已到末页 |
| `questions:delete(id)` | 软删除，成功返回 `true`，已删除或找不到返回 `false` |
| `questions:listVersions(id)` | 快照元数据 `{ id, revision, reason, createdAt }`，最新在前，题目不存在时返回 `[]` |
| `questions:getVersion(id, versionId)` | 元数据和完整 `snapshot`，找不到返回 `null` |
| `questions:restoreVersion(id, versionId, expectedRevision)` | 恢复快照中的内容、属性及标签，返回新 revision 的完整题目 |
| `questions:listTags()` | 活动题目使用的标签名，按名称排序 |
| `assets:importFile()` | 主进程弹图片选择框，取消返回 `null`，选中后返回资源信息 |
| `assets:importBytes(bytes, { derivedFrom? }?)` | `bytes` 为 `Uint8Array`，最大 20 MiB。可传已入库的裁剪来源 id。返回 `{ id, mime, size, width, height, derivedFrom }` |
| `assets:getInfo(id)` | 资源信息，找不到返回 `null` |

每次打开编辑页生成一个新 `editSession`，保存成功后用返回的 revision 作为下一次的 `expectedRevision`。同一题、同一会话仅在首次保存前留一份快照。恢复先留当前快照，再写入目标版本内容，保留题目身份和创建时间。更新和恢复每次成功都递增 revision，冲突时整次写入失败。题目、标签与版本事务提交，所有快照保留。软删后题目与版本查询都隐藏这道题，历史快照、标签关联及资源仍在磁盘上。保存和恢复时校验题干、答案及解析中引用的资源均已入库。

导入按文件头识别 PNG、JPEG、GIF、WebP、BMP 并读取尺寸，文件选择和粘贴均限制为 20 MiB。原件写入 `assets/{id 前两位}/{id}.{扩展名}`，JPEG 使用 `.jpg`。同一内容只写一次，裁剪字节不同则生成新 id 并记录来源。重复导入沿用首条资源元数据。中断后重新导入可复用已经完整写入的同名原件。[WebP 容器规范](https://developers.google.com/speed/webp/docs/riff_container)

界面用 `mathbank-asset://<64 位小写十六进制 id>` 加载图片，CSP 在 `img-src` 放行。协议在 Electron ready 前注册 `secure` 和 `corsEnabled`，保留 URL 中 id 的原始大小写供校验，ready 后绑定 GET 处理器。只按库中存在的 id 和 MIME 推导文件名，校验目录、文件大小和哈希，返回匹配的 `Content-Type`。本应用页面可用 `Image.crossOrigin = 'anonymous'` 加载供裁剪画布读取。[Electron 协议文档](https://raw.githubusercontent.com/electron/electron/main/docs/api/protocol.md)

## 目录

```
src/
  shared/ipc/        IPC 契约（主进程、preload、界面共用，不得引用 Node/Electron）
    index.ts           只做组合：IpcContract、IPC_CHANNELS、MathBankApi
    define.ts          defineChannels 辅助
    app.ts db.ts tasks.ts settings.ts questions.ts assets.ts   每个域一个文件
  shared/question/   内容格式 v1、校验、资源引用收集、示例题
  shared/llmPresets.ts 大模型服务商预设、默认值、一键推荐（主进程和界面共用）
  main/
    index.ts           建窗口、导航防护、注册 IPC
    dataDir.ts         数据目录路径与目录结构
    db/                SQLite 连接、迁移执行器、migrations/（每个迁移一个文件）
    tasks/             持久化任务队列：queue.ts（执行器）、store.ts（tasks 表读写）、types.ts（任务类型、TaskError）、demo.ts（演示类型 demo:sleep）、index.ts（任务类型注册、createTaskQueue）
    ipc/register.ts    registerIpcHandlers：来源校验 -> 参数校验 -> 处理函数
    ipc/sender.ts      来源校验（只认本应用页面）
    handlers/          每个域一个文件 + context.ts（共享服务）+ index.ts（只做组合）
    window/navigation.ts  禁止页面跳转和新窗口；外链白名单（目前为空，全部拒绝）
    settings/          设置服务（store 键值表、validate 参数校验、service、electronPlatform 懒加载的 Electron 部分）
    questions/         题目、标签、版本服务与入参校验
    assets/            原图存储、图片文件头和只读资源协议
    secrets/keyStore.ts  API Key 加密存储、掩码、脱敏
    llm/               OpenAI 兼容适配器（client）、按设置选端点并记调用（service）、调用记录（callLog）
    tools/detect.ts    外部工具检测
  preload/           contextBridge 暴露 window.mathBank（只放行契约里的命令）
  renderer/src/      界面（React）
    App.tsx            路由（HashRouter，见下）
    nav.ts             侧栏 7 项：路径、标题、图标
    theme.ts           浅/深色：以设置（settings:getTheme/setTheme）为准，localStorage 只作首帧缓存
    components/        AppShell（侧栏 + 顶栏 + 页面）、Sidebar、Topbar、Icon、ThemeProvider
    pages/             各页面；未实现的页面用 PlaceholderPage
    pages/settings/    设置页（P10）：SettingsPage（分区列表 SECTIONS + 右侧目录）、LlmSection、KeyField、ToolsSection、sections（PDF 引擎/数据/外观/关于）、form.ts（纯逻辑，tests/settings-page.test.ts）
    styles/            tokens.css（颜色等变量，唯一可写颜色值的地方）、base.css、shell.css
tests/               Vitest 测试；helpers/ipc.ts 有假 ipcMain 和 stubHandlers
scripts/smoke.cjs    构建后启动验证
docs/screenshots/    界面截图
```

## 界面约定

- 视觉规范从原型 `design/prototype/assets/tokens.css`、`base.css` 移植，类名沿用原型，后续页面可直接照原型写结构。
- 页面和组件里不写颜色值，只用 `var(--c-*)`；`tests/renderer-shell.test.ts` 会扫描 `src/renderer/src`，在 `tokens.css` 之外发现颜色字面量即失败。
- 路由只用 hash（`#/bank`、`#/settings` …）。主进程来源校验只认 `index.html`，BrowserRouter 打包后 IPC 会全部被拒。
- 主题：`<html data-theme="light|dark">`，启动时先按 localStorage 缓存设置（避免闪烁），再读 `settings:getTheme` 校正；切换时写设置和缓存。
- 设置页加分区：写一个接收 `{ id }` 的分区组件，在 `pages/settings/SettingsPage.tsx` 的 `SECTIONS` 和 `render` 各加一项。
- API Key 明文只在输入框和页面草稿里，保存成功后草稿清空；界面只显示主进程给的掩码。

## 新增一个 IPC 命令

以 `db` 域加 `db:getQuestion` 为例，只动该域的两个文件：

1. `src/shared/ipc/db.ts`：在 `DbIpc` 加 `'db:getQuestion': { args: [id: string]; result: Question }`，并把名字加进 `defineChannels<DbIpc>()([...])`。漏加会编译报错。
2. `src/main/handlers/db.ts`：在返回对象里加同名项，必须同时给 `parseArgs` 和 `handle`，漏写会编译报错：

   ```ts
   'db:getQuestion': {
     // Renderer input is untrusted: check count and types, throw IpcValidationError.
     parseArgs: (raw) => {
       const [id] = raw
       if (raw.length !== 1 || typeof id !== 'string' || id === '') {
         throw new IpcValidationError('db:getQuestion expects one non-empty string id')
       }
       return [id]
     },
     handle: (id) => getQuestion(ctx.db, id)
   }
   ```

   无参数的命令用 `parseArgs: noArgs`。来源校验（调用必须来自本应用页面：打包后是 `out/renderer/index.html`，开发时是 dev server 地址）在 `registerIpcHandlers` 里对所有命令统一做，各命令不用管。
3. 界面里调用 `window.mathBank.invoke('db:getQuestion', id)`，参数和返回值自动带类型。
4. 测试用 `tests/helpers/ipc.ts` 的 `stubHandlers({ 'db:getQuestion': ... })`，只写要测的命令；已有测试不用改。

新增一个域（如 `export`）：照 `db.ts` 建 `shared/ipc/export.ts` 和 `main/handlers/export.ts`，再在 `shared/ipc/index.ts`（`IpcContract` 和 `IPC_CHANNELS` 各一行）和 `main/handlers/index.ts`（一行展开）登记；漏登记会编译报错。需要的共享服务加到 `handlers/context.ts`。

## 安全设置

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；preload 只暴露 `invoke`，未知命令在 preload 侧直接拒绝。
- 所有 IPC 先校验来源再校验参数（见上）。
- 所有 WebContents 禁止页面跳转（`will-navigate`）、禁止新窗口（`setWindowOpenHandler` 一律 deny）、禁止 `<webview>`。外链要在系统浏览器打开时，把 https 源加进 `src/main/window/navigation.ts` 的 `EXTERNAL_ORIGIN_ALLOWLIST`，目前为空。
- ESLint：界面和 `shared/` 代码禁止 import `electron`、Node 内置模块、主进程和 preload 模块。
