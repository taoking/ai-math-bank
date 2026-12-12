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
| `npm run smoke:word` | 用隔离的 Electron 实例和本机 LibreOffice 检查旧 DOC 的预检、原件校验、确认、对照页读取。再用转换所得的 DOCX 检查原生 `File` 传递和丢弃。退出后重开临时库，读内容流并写入原图资源。有 S0 本地内容流时逐图比对源流、字节偏移、哈希、尺寸、锚定和裁剪。默认读取仓库 `samples/` 的七年级样本，八、九年级样本存在时一起测。结束后清除本次临时库，不调用模型 |
| `npm run smoke:editor` | 构建后启动应用，打开编辑器演示页（`#/dev/editor`），逐项操作表格、选项组、填空横线、小问、撤销、粘贴截图、缩放、裁剪、公式浮层（MathLive）并核对内容 JSON，打印 MathLive 对 §8.4 符号的写法，截图到 `out/smoke/editor-light.png`、`editor-dark.png`；界面有任何 console error（含 CSP 拦截）即失败。用 `out/smoke/userData-editor/` |
| `npm run smoke:question` | 用两个 Electron 进程验证新建、保存、重启、查看和恢复历史版本，生成题目详情和编辑页截图。使用临时用户配置和 `MATHBANK_DATA_DIR`，需要图形界面 |
| `npm run accept:s2` | S2 阶段验收（T020）：4 个 Electron 进程依次重启，覆盖多题持久化、版本会话与恢复、软删除、资源去重与裁剪、macOS 系统剪贴板粘贴（会改写剪贴板，结束时清空）、⌘Q 有未保存改动时退出。每条验收记一项结果，写到 `out/accept-s2/results.json`，截图同目录；任一项失败则退出码非 0。仅 macOS，需要图形界面。报告见 `docs/02-工作流/测试/T020-S2验收.md` |

## 环境变量

| 变量 | 作用 |
|---|---|
| `MATHBANK_DATA_DIR` | 覆盖数据目录（优先级最高）。测试和需要隔离数据时用 |
| `MATHBANK_WORD_SAMPLES` | `smoke:word` 使用的本地样本目录，文件名与 S0 一致 |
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

## Word 预检与导入存储（T024～T026）

### 预检接口

- 多选用 `window.mathBank.invoke('word:choose')`。拖放用 `window.mathBank.dropWordFiles(Array.from(event.dataTransfer.files))`，由 preload 通过 Electron `webUtils` 把本地文件转为路径。通用 `invoke` 禁止调用 `word:drop`。
- 两种入口按文件顺序返回候选或失败原因。主进程只接受非空、至多 256 MiB 的普通 DOC/DOCX 文件，拒绝符号链接。预检按 SHA-256 查找历史和同批重复项。临时副本保存在数据目录下的 `.word-{fileId}/`。调用 `word:cancelPreflight` 取消本次选择，或用 `word:discard(fileId)` 移除一项。
- `word:confirm(fileId, allowDuplicate)` 对外部文件和暂存原件重新计算哈希。重复项需明确放行。每次确认一个文件，成功后返回来源和批次编号。数据库登记失败会撤回文件。下次启动后的首次预检通过暂存标记和已有登记恢复中断现场。
- `sources/{fileId}/original.doc[x]` 是只读原件。`prepared/` 存放 `cleaned.docx`、`comparison.pdf` 和从 1 开始编号的 `pages/{page}.png`。仅允许通过 `word:page(fileId, page)` 读取已登记来源的有效页。对照页可能重排，公式预览可能错配、漏画 ≥ 或把弧画成方框，应保留预检警告。
- LibreOffice 使用独立配置。解包核对、WMF 清洗和 PDFium 页面渲染在 `word-worker.js` 运行。对照页按 150 dpi 渲染，长边上限 4096 像素。需要识别失败公式时，`renderWordPreview` 接收清洗包内的媒体部件名。

### 内容流与审核隔离

- `readWordContent` 读取原件及清洗包，图片按哈希交给调用方存储。段号、元素位置从 1 开始。数据格式、公式失败处理和样本核对见 [Word 内容流](docs/Word内容流.md)。
- 迁移 0005 引入批次、来源、分段、模型请求与审核关联。`ImportStore` 在事务中写入待审题及独立的来源、位置、建议和疑点，同一已成功段重放时返回原记录。正常手建题直接通过。普通题库、版本和标签操作仅访问已通过题，审核读取使用单独的存储接口。
- 当前确认只登记来源。模型识别与切题、导入队列、审核操作与导入页面分别由 T027～T031 接入。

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
    pages/dev/         隐藏的开发页：EditorDemoPage（#/dev/editor，题目编辑器演示）
    question/         题目编辑器与只读渲染（见"题目编辑器"）
    styles/            tokens.css（颜色等变量，唯一可写颜色值的地方）、base.css、shell.css
tests/               Vitest 测试；helpers/ipc.ts 有假 ipcMain 和 stubHandlers；renderer/ 是界面测试（tsconfig.web 检查，需要 DOM 的文件用 jsdom）
scripts/smoke.cjs    构建后启动验证
scripts/editor-demo.cjs  编辑器演示页操作检查与截图（npm run smoke:editor）
docs/screenshots/    界面截图
```

## 题目编辑器

代码在 `src/renderer/src/question/`，从 `question/index.ts` 导入。内容格式见任务看板"题目内容格式 v1"（类型暂在 `question/content.ts`，T019 换成 `src/shared/question/` 的）。

### 组件

| 组件 | 用途 | 主要参数 |
|---|---|---|
| `QuestionEditor` | 题目富文本编辑（P3）。Tiptap（ProseMirror） | `value`、`onChange`（都是 `{ schema: 1, doc }`）、`assets: AssetPort`、`label`（编辑区无障碍名称，如"题干"）、`compact`、`autoFocus` |
| `QuestionView` | 只读渲染（详情页，以后列表、审核台）。不建编辑器实例，直接按 JSON 渲染，KaTeX 结果有缓存 | `value`、`assets?: { url }`（不给则图片显示"图片缺失"） |

- `onChange` 每次改动都调用，传新对象。`value` 换成另一个对象（如恢复历史版本）时编辑器整体重载内容，光标回到开头；把 `onChange` 收到的对象原样传回 `value` 不会重载。
- 编辑器布局：工具栏（撤销/重做、加粗/斜体/下划线/上标/下标、行内公式、独立公式、图片菜单、表格、选项组、填空横线、小问）+ 上下文栏（按当前选中显示：图片的替换/裁剪/宽度/原始大小/删除，公式的编辑/删除，横线长短，表格增删行列，选项增删，小问增删）+ 编辑区。父容器给定高度时编辑区内部滚动，工具栏不动。
- 快捷键：⌘Z / ⇧⌘Z（Ctrl 同），⌘B / ⌘I / ⌘U，⌘. 上标、⌘, 下标；选中公式按回车打开公式浮层。Markdown 式输入规则全部关闭（避免 `_x_` 变斜体）。
- 公式浮层（`FormulaPopover`）：可视化（MathLive，首次打开时按需加载，单独打包成 `mathlive` 分块）/ LaTeX 源码两种方式，LaTeX 源码模式下 KaTeX 实时预览，确定前用 KaTeX 校验，渲染不了的不让保存。MathLive 的菜单、虚拟键盘、声音都关掉，用浮层里自己的按键（与原型一致）。MathLive 启动失败时退回 LaTeX 源码模式。
- 选项组 4/2/1 列：`choiceLayout.ts` 把各选项复制到屏幕外量自然宽度（不动编辑器 DOM），按 §6.5 规则在外层写 `data-cols`；窗口或面板宽度变化、内容变化、字体加载后重算。字母 A/B/C 和小问编号 (1)(2) 用 CSS 计数器生成，不在内容里。
- 样式在 `question/question.css`（类名沿用原型 `.q-*`、`.qed-*`、`.fx-*`），颜色全部来自 tokens。KaTeX 样式和字体从 `katex` 包打包进来（字体保持独立文件，不内联成 data: URL，所以 CSP 不用加 `font-src data:`）；MathLive 用同一套 KaTeX 字体，不另外加载。

### AssetPort

组件不直接调 IPC，图片都经由传入的接口（`question/assets.ts`）：

```ts
interface AssetPort {
  pickFile(): Promise<string | null>                                              // 选文件并导入，返回 assetId；取消返回 null
  importBytes(bytes: Uint8Array, mime: string, derivedFrom?: string): Promise<string> // 粘贴、拖入、裁剪结果；裁剪时 derivedFrom = 原图 assetId
  url(assetId: string): string                                                    // 同步返回 <img> 可用的地址
}
```

- assetId = 字节的 sha256（64 位小写十六进制）。接受 png/jpeg/gif/webp/bmp，其他格式的粘贴和拖入会提示不支持。
- `createMemoryAssetPort()`（`question/memoryAssets.ts`）：内存实现，data URL，相同字节只存一份，记录 `derivedFrom`；演示页和测试用。
- 题目页面用 `assets:importFile` 选图，用 `assets:importBytes` 保存粘贴和裁剪结果，用 `mathbank-asset://<assetId>` 显示图片。裁剪用 `img.crossOrigin = 'anonymous'` 加载图片并从画布导出 PNG。构建版 `file://` 页面发送的 Origin 为 `file://`，由协议的 `corsEnabled` 支持画布读取。

### 节点清单（与格式 v1 一致）

| 节点 / mark | 编辑器里 | 只读渲染 |
|---|---|---|
| `paragraph`、`text`、`hardBreak`（⇧回车） | 直接输入 | `<p>`、`<br>` |
| mark `bold` `italic` `underline` `superscript` `subscript` | 工具栏按钮、快捷键 | `<b>` `<i>` `<u>` `<sup>` `<sub>`。JSON 里 marks 的顺序固定为这个顺序 |
| `mathInline`、`mathBlock`（attrs `latex`） | 点击打开公式浮层；KaTeX 渲染失败标黄并显示源码 | KaTeX；失败同样标黄 |
| `blank`（attrs `length` 2～20，默认 6，单位 em） | 工具栏插入，选中后在上下文栏调长短 | 下划线空 |
| `image`（attrs `assetId`、`width` 像素或 null） | 插入/替换（选文件）、粘贴截图或拖入、右下角拖动缩放、裁剪（生成新资源）、宽度输入、原始大小 | `<img>`，宽度按 `width`，最大不超过容器 |
| `table` > `tableRow` > `tableCell`（cell 只放段落；`colspan`/`rowspan` 恒为 1，`colwidth` 为 null） | 插入 2×3，上下文栏增删行列、删除表格；不合并单元格 | 细线表格 |
| `choices` > `choice`（2～8 个；choice 里可放段落、图片、独立公式） | 插入 A～D 四项，上下文栏在当前项后加一项、删当前项、移除整组 | 自动 4/2/1 列 |
| `subQuestions` > `subQuestion`（不嵌套，不含未识别块） | 光标在小问里时在其后加，否则加到最后一组末尾，没有就在文末新建；删到最后一问时整组删除 | (1)(2)… |
| `unrecognized`（attrs `assetId` 或 null、`note`） | 显示（黄色虚线框 + 原图 + 说明），可选中删除，不能编辑 | 同左 |

### 格式保护

- 只有 `text` 能带 mark：整行加粗、粘贴 `<b>` 包着公式的 HTML 时，ProseMirror 会给公式、横线、换行也加上 mark（schema 拦不住），`TextOnlyMarks` 插件在每次改动后把它们去掉。
- 粘贴会导入截图，以及剪贴板中带文件名的图片文件。Word、Excel 同时提供文字和预览图时保留文字。编辑器从 HTML 解析图片时只接受 64 位小写十六进制的 `assetId`，并将显示宽度限制在 24～2000 像素。
- 加载检查：`value` 不合格式（版本不是 1、未知节点/mark/属性/字段、非 text 节点带 mark、违反内容规则）时，编辑器不加载它（Tiptap 默认会当成空文档加载），显示错误说明，不调用 `onChange`，并通过 `onContentError(problem)` 通知页面（T019 据此停掉自动保存）。`contentProblem(schema, value)` 在 `schema.ts`。
- 公式浮层里没改动就点"确定"，保存原来的 LaTeX，不用 MathLive 重新输出的写法。

### 公式规范化（§8.4，T023）

从 `src/shared/question` 导入 `normalizeLatex(source)`，返回 `{ latex, warnings }`。导入端可以直接复用，并把 `warnings` 列入审核疑点。规则仅处理公式本身，不包含外层美元符号。支持的写法见下表，MathLive 输出列取自 `npm run smoke:editor` 的实测（0.111.4）。

- MathLive 和 LaTeX 源码新建或修改公式时，预览和确认使用规范化后的写法，源码输入框保留编辑中的原文。未编辑就确认时保留旧值。直接加载题目、版本恢复和 IPC 保存不会遍历重写历史公式。
- 保留文本参数、未知命令及其花括号参数。对常用命令集以外的命令或不完整分数给出核对提示。公式语法仍由 KaTeX 检查，无法渲染的新改动不能确认。
- 三个顶点前的 Δ 转 `\triangle`，判别式用 `\Delta`。`\widehat{AB}` 等两三个大写顶点的宽帽按教材弧记号写成 `\overset{\frown}{AB}`，普通 `\hat` 和 `\widehat{x}` 保留。若大写字母上的帽子另有含义，需核对并改用 `\hat`。
- 对 Pandoc 回读的左大括号、右侧无括号的单列多行矩阵，只有每行都含等式或不等式才转成 `cases`。角度中的分秒转为 `^{\prime}` 和 `^{\prime\prime}`，普通撇号保留。

| 输入 | MathLive 输出 | §8.4 写法 | 说明 |
|---|---|---|---|
| ° | `\degree` | `^{\circ}` | KaTeX 能显示，但写法不同 |
| ⊥ | `\bot` | `\perp` | 两边有操作数时转换，单独的 `\bot` 保留 |
| ∥ | `\Vert` | `\parallel` | 单个平行关系和 `AB∥CD∥EF` 等连续关系，成对范数保留 |
| ≌ | `≌`（Unicode 原样） | `\cong` | |
| ≅ | `\cong` | `\cong` | 一致 |
| ∠ / △ / ∽ | `\angle` / `\triangle` / `\backsim` | 同左 | 一致 |
| `\dfrac{1}{2}`（打开已有公式后再编辑） | `\dfrac12` | `\dfrac{1}{2}` | 单字符参数的花括号被去掉；`\frac12` 同样补上花括号。未改动直接确定时保存原文，不受影响 |
| `\overset{\frown}{AB}`、`\left\|a\right\|`、`30^{\circ}` | 原样 | 同左 | 一致 |

### 开发演示页与检查

- `#/dev/editor`（不在侧栏）：左边编辑器，右边同一内容的只读渲染和 JSON；预置一道用到全部节点的题（`question/sample.ts`，配图是运行时画的数轴 PNG），可切浅/深色、恢复示例题。资源只在内存里，不保存。
- 测试（`tests/renderer/`）：每种节点和 mark 的 JSON 往返（纯 schema 与带节点视图的编辑器各一遍，加 HTML 往返）、内容规则（选项数、小问不嵌套、单元格只放段落、未知节点/mark 拒绝）、编辑操作（插入位置、选项增删上限、小问增删、横线长度、撤销）、4/2/1 列规则、内存资源端口、只读渲染输出。
- `npm run smoke:editor`：在构建版里实际操作一遍并截图（见"命令"）。截图见 `docs/screenshots/editor-light.jpg`（公式浮层打开）、`editor-dark.jpg`（选中配图）。

## 题目页面

- 题库（`#/bank`）每次加载最多 20 道题，按最近更新排序。可从题目卡片进入详情、编辑或确认删除。点击「新建题目」会创建一道空白解答题，审核状态为已入库，并直接打开编辑页。
- 编辑页（`#/questions/:id/edit`）可修改题干、年级、题型、难度、标签、默认分值、来源标记和教师备注。标签可输入新名称，也可选择已有标签。停笔约 1 秒后自动保存，离开页面时立即保存待写的改动。底部显示保存状态，失败后可重试。遇到版本冲突可确认重新载入最新版本，格式错误会显示校验结果。
- 详情页（`#/questions/:id`）显示题干、只读属性和历史版本。可查看快照，确认后恢复到该版本。一次编辑只在首次成功保存前留一份快照，恢复前另留一份。答案与解析暂为占位。章节和 AI 建议在 S4 提供，打开原文在 S3 提供，选题篮与导出预览在 S5 提供。
- `npm run smoke:question` 会新建含两类公式、图片、表格、选项、填空和两个小问的题，操作属性面板并裁剪真实资源。重启后逐字段比对 `questions:get`，并通过界面查看和恢复历史、验证软删除。截图写到 `SMOKE_OUT_DIR`（默认 `out/smoke/`），本次验收截图见 [界面截图](docs/screenshots/README.md)。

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

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；preload 只暴露 `invoke` 和 `dropWordFiles`，未知命令在 preload 侧直接拒绝。
- 所有 IPC 先校验来源再校验参数（见上）。
- 所有 WebContents 禁止页面跳转（`will-navigate`）、禁止新窗口（`setWindowOpenHandler` 一律 deny）、禁止 `<webview>`。外链要在系统浏览器打开时，把 https 源加进 `src/main/window/navigation.ts` 的 `EXTERNAL_ORIGIN_ALLOWLIST`，目前为空。
- ESLint：界面和 `shared/` 代码禁止 import `electron`、Node 内置模块、主进程和 preload 模块。
