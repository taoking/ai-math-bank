# CLAUDE.md

初中数学个人题库与组卷桌面工具（Electron + TypeScript）。需求与设计以 [docs/01-设计/总体设计.md](docs/01-设计/总体设计.md) 为准；`docs/00-需求草稿/` 是早期草稿，仅作参考，冲突时以总体设计为准。协作规则见 [docs/02-工作流/协作规范.md](docs/02-工作流/协作规范.md)。

> 上级目录 `/Users/tao/Downloads/AGENTS.md` 属于另一个项目（面试情报库），与本仓库无关，忽略。

## 接手
1. 先读 `PROGRESS.md`：当前阶段、进行中的任务和分支、下一步。
2. 再读总体设计中与当前阶段相关的章节。
3. 任务看板：`docs/02-工作流/任务看板.md`。本地分支 `git branch`、`git worktree list`。
4. 远程仓库 `taoking/ai-math-bank`（公开）：**只有统筹者推送 main**（产品负责人 2026-12-10 授权）；开发/评审 agent 不 push。不开 PR、不建 GitHub issue。

## 主会话 = 统筹与验收
- 用户是**产品负责人**，只在关口拍板（关口见协作规范 §3）。准备关口材料时给推荐选项和理由，用 AskUserQuestion 让用户选。
- 主会话负责：拆任务、写任务说明、派开发（Claude 子进程或 Codex）、派评审、验收、合并、维护 `PROGRESS.md` 和记录。**原则上不写业务代码**；集成、冲突处理、脚手架可以自己做。
- 开发角色两种，按任务指派：
  - **Claude 子进程**：项目 agent `frontend-dev`、`app-dev`，调用时传 `isolation: "worktree"`。
  - **Codex（统筹者用脚本运行，2026-12-12 起）**：prompt 写到 `.codex-runs/T<编号>-brief.md`，用 `scripts/codex-run.sh <T编号> <分支> <brief> [后缀]` 后台运行（建 worktree + `codex exec`，GPT-6.2-Sol、xhigh、全权限，产品负责人授权）。Codex 只改文件，结束后统筹者检查改动并以 `Codex <codex@users.noreply.local>` 为作者提交。返工写 `T<编号>-fix<N>.md`，后缀传 `fix<N>`。
- 评审用 `reviewer`，测试用 `qa`，设计文档/方案用 `architect`。
- 同时最多 2 个开发（Claude 与 Codex 合计）+ 1 个评审。
- 每次派活在 `docs/02-工作流/agent调度日志.md` 记一行；关口决策记到 `docs/02-工作流/关口记录.md`。

## 任务说明模板（Claude 子进程与 Codex 通用）
只写下面几项，不贴大段对话或文件内容，让开发者自己读文件：
```
任务：T-<编号> <标题>（详情见 docs/02-工作流/任务看板.md）
分支：feat/T<编号>-<简称>，基于本地最新 main
先读：<相关文件路径，3～6 个>
已定结论：<与本任务有关的决策，几行>
验收：<可检查的完成标准>
要跑的检查：<命令>
交回：≤10 行摘要（做了什么、没做什么、风险/疑问）
```

## 合并流程（统筹者，全部本地）
1. 检查通过（任务说明里的命令）。
2. reviewer 审本地分支（`git diff main...<分支>`），评审报告写到 `docs/02-工作流/评审/T<编号>.md` 并在分支上提交，结论 `VERDICT: PASS`。统筹者不得自己写 PASS。
3. 统筹者验收：对照验收标准亲自核对（UI 类要实际打开看）。
4. `git switch main && git merge --squash <分支> && git commit`（提交信息用 Conventional Commits，结尾 `(T<编号>)`），然后 `git branch -D <分支>`。
5. 清理 worktree：`git worktree list` → `git worktree remove <路径>`。
6. 更新任务看板、`PROGRESS.md`、调度日志，提交后 `git push origin main`（推送失败就重试一次，仍失败则记入 PROGRESS 并告知产品负责人）。**每合完 4 个任务**：写好 PROGRESS 后停下，提示产品负责人 `/clear` 后发"读 PROGRESS.md 继续"。

## 约定
- 文档中文，简洁直白；代码注释、标识符英文。
- 提交信息用 Conventional Commits，结尾带任务号 `(T<编号>)`。提交作者用 GitHub noreply 邮箱（本仓库 git config 已设）。
- 只推送 main、只由统筹者推送；不 force push、不推 feature 分支、不开 PR、不改远程仓库设置。
- 单次请求内容不超过 5 MB：样本文件、图片不要整读进上下文，用脚本抽取或先压缩。

## 技术栈与命令
- 桌面应用在 `apps/desktop/`：Electron + TypeScript strict + React，electron-vite 构建，Vitest 测试，npm。详见 `apps/desktop/README.md`。
- 合并前检查：`cd apps/desktop && npm run check`（typecheck + lint + test + build）。窗口验证：`npm run smoke`（启动构建版并截图到 `out/smoke/`，截图读前先压缩）。
- IPC 按域分文件：`src/shared/ipc/<domain>.ts` + `src/main/handlers/<domain>.ts`，每次调用走 来源校验 → `parseArgs` → `handle`。
- 数据目录：`userData/data/`（开发模式 `data-dev/`），`MATHBANK_DATA_DIR` 覆盖。
- 原型：浏览器打开 `design/prototype/index.html`。
