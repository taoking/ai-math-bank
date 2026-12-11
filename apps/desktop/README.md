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

## 目录

```
src/
  shared/ipc/        IPC 契约（主进程、preload、界面共用，不得引用 Node/Electron）
    index.ts           只做组合：IpcContract、IPC_CHANNELS、MathBankApi
    define.ts          defineChannels 辅助
    app.ts db.ts tasks.ts settings.ts   每个域一个文件（settings 目前是空占位，留给 T013）
  main/
    index.ts           建窗口、导航防护、注册 IPC
    dataDir.ts         数据目录路径与目录结构
    db/                SQLite 连接、迁移执行器、migrations/（每个迁移一个文件）
    tasks/             持久化任务队列：queue.ts（执行器）、store.ts（tasks 表读写）、types.ts（任务类型、TaskError）、demo.ts（演示类型 demo:sleep）、index.ts（任务类型注册、createTaskQueue）
    ipc/register.ts    registerIpcHandlers：来源校验 -> 参数校验 -> 处理函数
    ipc/sender.ts      来源校验（只认本应用页面）
    handlers/          每个域一个文件 + context.ts（共享服务）+ index.ts（只做组合）
    window/navigation.ts  禁止页面跳转和新窗口；外链白名单（目前为空，全部拒绝）
  preload/           contextBridge 暴露 window.mathBank（只放行契约里的命令）
  renderer/src/      界面（React）
    App.tsx            路由（HashRouter，见下）
    nav.ts             侧栏 7 项：路径、标题、图标
    theme.ts           浅/深色读写（暂存 localStorage，T013 后改存设置）
    components/        AppShell（侧栏 + 顶栏 + 页面）、Sidebar、Topbar、Icon、ThemeProvider
    pages/             各页面；未实现的页面用 PlaceholderPage
    styles/            tokens.css（颜色等变量，唯一可写颜色值的地方）、base.css、shell.css
tests/               Vitest 测试；helpers/ipc.ts 有假 ipcMain 和 stubHandlers
scripts/smoke.cjs    构建后启动验证
docs/screenshots/    界面截图
```

## 界面约定

- 视觉规范从原型 `design/prototype/assets/tokens.css`、`base.css` 移植，类名沿用原型，后续页面可直接照原型写结构。
- 页面和组件里不写颜色值，只用 `var(--c-*)`；`tests/renderer-shell.test.ts` 会扫描 `src/renderer/src`，在 `tokens.css` 之外发现颜色字面量即失败。
- 路由只用 hash（`#/bank`、`#/settings` …）。主进程来源校验只认 `index.html`，BrowserRouter 打包后 IPC 会全部被拒。
- 主题：`<html data-theme="light|dark">`，启动时在首次渲染前设置，避免闪烁。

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
