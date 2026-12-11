# 进度

新会话接手：在本目录启动，先读本文件和 [CLAUDE.md](CLAUDE.md)，再看 `docs/02-工作流/任务看板.md` 和 `git worktree list`。

## 当前状态
- 阶段：**S2 进行中**（2026-12-12 拆好：T017 后端→Codex、T018 编辑器组件→Claude frontend-dev 并行；之后 T019 页面、T020 验收测试）。
- S1 成果（`apps/desktop/`）：工程骨架与按域类型化 IPC（T010）、数据目录与 `node:sqlite` 迁移 + 单实例锁（T011）、持久化任务队列（T012）、设置后端（safeStorage 加密 Key、OpenAI 兼容适配器走 `net.fetch`、外部工具检测，T013）、界面外壳（T014）、设置页（T015）。main 上 `npm run check` 194 测试 + `npm run smoke` 通过。
- 设计：T009（G2 修订）、T016（§15 决定）已合入总体设计。G0/G1/G2/G3(S1) 记录见关口记录。

## 阶段进度
| 阶段 | 内容 | 状态 |
|---|---|---|
| G0 | 总体设计 | ✅ 2026-12-10 |
| G1 | 前端页面设计（原型） | ✅ 2026-12-10 |
| S0 | 技术实验 | ✅ 2026-12-11（汇总见 `docs/03-实验/S0-汇总.md`；T008 挪到 S6 前） |
| G2 | S0 结论 | ✅ 2026-12-11，6 项全按推荐，见关口记录 |
| S1 | 骨架（T010～T015） | ✅ 2026-12-12 G3 通过 |
| S2～S7 | 见总体设计 §13 | 待开始 |

## 下一步
0. 本会话（2026-12-12 起）合并计数从 0 开始，每合完 4 个再提示 `/clear`。
1. **S2 进行中**：任务和 S2 通用约定见任务看板"S2 题目与编辑器"。T017 已合并（926a726，240 测试）。T018 第 2 轮修改中（Claude frontend-dev，worktree `.claude/worktrees/agent-aa909fed29ae6b076`），之后再评审。T018 合并后派 T019（Codex，prompt 已写好 `.codex-runs/T019-brief.md`），再 T020。本会话已合并 1 个。合并时注意 `src/renderer/index.html` CSP 和 `package.json`/`package-lock.json` 可能冲突。
2. S1 遗留（不阻塞，择机处理）：
   - T013：Windows 上 `.exe`→`.com` 只应对 LibreOffice 生效；旧的非本机 http 接入点读出时会静默重置为默认值；`concurrency` 只存不用、S3 接任务队列时处理重试叠加（见 README）；PP-StructureV3 检测与真实钥匙串路径待真机验证；Electron 45 已弃用 safeStorage 同步接口，升级 Electron 大版本前把 `SecretCipher` 改异步（旧密文可直接用新接口解密），届时登记任务。
   - T015：原型 `.flow-table .flow-actions` 未移植（暂无页面用）。
2b. S3 导入任务要求（T012 评审）：重启后 queued 任务会自动继续、自动重试次数不清零，所以导入任务重做时不能重复写题、不能重复计费；任务列表要有"全部取消"。
3. T014 评审遗留：S4 做题库页搜索框前要定顶栏插槽机制（`AppShell.tsx:15`）；颜色扫描测试漏检 `white`/`black` 等命名颜色。T010 评审遗留（Windows 来源校验补测等）S5 Windows 验证时处理。
4. 设计文档小修积压（下次改设计时一并处理，见 `docs/02-工作流/评审/T016.md`）：§6.3"T008 正式比较"与 §6.1b"只确认可用"不一致；前端说明 P4 补识别来源标注；§6.2 注明温度 0 为 S0 值、腾讯云推荐 1，S3 比较；"自定义"时一键推荐填哪些项；§3/§15 MinerU 表述统一；T013 已用 safeStorage（密钥由系统凭据库保管、密文存 `userData/secrets/`），§3、§6.2"保存"行和 P10 措辞要跟着改（建议写法见 `docs/02-工作流/评审/T013.md`）。
5. 2026-12-12 产品负责人恢复使用 Codex（GPT-6.2-Sol、xhigh、全部权限），统筹者也可把其他合适任务派给 Codex。
6. 产品负责人待办（G2）：S3 前提供新样本、开通腾讯云 TokenHub 按量 API；S6 前准备 Windows 独显机器。
7. `experiments/s0/.venv` 已删，要跑实验时按 `experiments/s0/README.md` 重建。

## Codex 使用方式（2026-12-12 起）
- 统筹者写 prompt（`.codex-runs/T<编号>-brief.md`），用 `scripts/codex-run.sh <T编号> <分支> <brief> [后缀]` 后台运行（GPT-6.2-Sol、xhigh、全权限）。结束后检查改动，以 `Codex <codex@users.noreply.local>` 为作者提交。
- 返工：写 `.codex-runs/T<编号>-fix<N>.md`，后缀传 `fix<N>`。长时间无进展（events.jsonl 不再增长）时告诉产品负责人。

## 已定事项（G1 时）
- 导出时公式转不成 Word 公式：允许导出，以 LaTeX 原文保留并标记。
- 深色主题下 A4 预览固定白纸。
- 审核"通过"时一并采纳章节/标签建议，按钮"通过并采纳建议"。
- 审核台合并两道都带选项组的题时后一题选项丢失：S3 正式开发时处理。
- 导出文件按 WPS 验证。

## 备注
- 远程仓库 `taoking/ai-math-bank`：统筹者合并后推送 main（2026-12-10 起授权）；feature 分支只在本地。
