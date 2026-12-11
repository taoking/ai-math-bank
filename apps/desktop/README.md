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
| `npm run smoke` | 构建后启动应用，打开设置页（`#/settings`），等"关于"区显示 `app:getInfo` 结果，打印到终端并截图到 `out/smoke/app-info.png` 后退出（需要图形界面，不在 check 里） |

## 环境变量

| 变量 | 作用 |
|---|---|
| `MATHBANK_DATA_DIR` | 覆盖数据目录（优先级最高）。测试和需要隔离数据时用 |
| `SMOKE_OUT_DIR` | `npm run smoke` 截图输出目录，默认 `out/smoke/` |

## 数据目录

应用数据目录 = Electron `app.getPath('userData')`（应用名 MathBank；macOS `~/Library/Application Support/MathBank/`，Windows `%APPDATA%\MathBank\`）。Electron 自己的缓存也在这里，题库数据单独放子目录（设计 §5）：

| 运行方式 | 数据目录 |
|---|---|
| 打包后的正式版 | `<userData>/data/` |
| 未打包（`npm run dev`、`npm start`、`npm run smoke`） | `<userData>/data-dev/`，不碰正式数据 |
| 设了 `MATHBANK_DATA_DIR` | 该路径（转成绝对路径） |

逻辑在 `src/main/dataDir.ts`。T010 只算路径，不建目录。

## 目录

```
src/
  shared/ipc/        IPC 契约（主进程、preload、界面共用，不得引用 Node/Electron）
    index.ts           只做组合：IpcContract、IPC_CHANNELS、MathBankApi
    define.ts          defineChannels 辅助
    app.ts db.ts tasks.ts settings.ts   每个域一个文件（db/tasks/settings 目前是空占位，留给 T011/T012/T013）
  main/
    index.ts           建窗口、导航防护、注册 IPC
    dataDir.ts         数据目录路径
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
     handle: (id) => ctx.db.getQuestion(id)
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
