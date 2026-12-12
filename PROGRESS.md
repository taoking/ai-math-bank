# 进度

新会话接手：在本目录启动，先读本文件和 [CLAUDE.md](CLAUDE.md)，再看 `docs/02-工作流/任务看板.md` 和 `git worktree list`。

## 当前状态
- 阶段：**S2 已通过 G3（2026-12-12），下一步拆 S3**。
- S1 成果（`apps/desktop/`）：工程骨架与按域类型化 IPC（T010）、数据目录与 `node:sqlite` 迁移 + 单实例锁（T011）、持久化任务队列（T012）、设置后端（safeStorage 加密 Key、OpenAI 兼容适配器走 `net.fetch`、外部工具检测，T013）、界面外壳（T014）、设置页（T015）。main 上 `npm run check` 194 测试 + `npm run smoke` 通过。
- S2 成果：题目内容格式 v1 与校验（`src/shared/question/`）、迁移 0004、按 sha256 存图与 `mathbank-asset:` 协议、版本历史（每次打开编辑页留一版）、`questions`/`assets` IPC（T017，Codex）；Tiptap 编辑器 + MathLive 公式浮层 + 只读渲染（T018）；题库临时列表、详情页、编辑页（自动保存、冲突、属性、版本恢复、⌘Q 保存后退出）（T019，Codex）；`npm run accept:s2` 验收脚本（T020）。main 上 check 380 测试 + smoke/smoke:editor/smoke:question + accept:s2 通过。
- 设计：T009（G2 修订）、T016（§15 决定）已合入总体设计。G0/G1/G2/G3(S1、S2) 记录见关口记录。

## 阶段进度
| 阶段 | 内容 | 状态 |
|---|---|---|
| G0 | 总体设计 | ✅ 2026-12-10 |
| G1 | 前端页面设计（原型） | ✅ 2026-12-10 |
| S0 | 技术实验 | ✅ 2026-12-11（汇总见 `docs/03-实验/S0-汇总.md`；T008 挪到 S6 前） |
| G2 | S0 结论 | ✅ 2026-12-11，6 项全按推荐，见关口记录 |
| S1 | 骨架（T010～T015） | ✅ 2026-12-12 G3 通过 |
| S2 | 题目与编辑器（T017～T020） | ✅ 2026-12-12 G3 通过 |
| S3～S7 | 见总体设计 §13 | 待开始 |

## 下一步
0. 上个会话（2026-12-12）合并了 4 个任务：T017、T018、T019、T020，并过了 G3（S2）。新会话从 0 计数，每合完 4 个再提示 `/clear`。
1. **拆 S3**（总体设计 §13 S3：`.doc` 转换、内容读取、MathType/OMML → LaTeX、符号规范化 §8.4、失败公式预览识别、大模型切题、审核工作台；验收：样本 `.doc` 导入后可审核入库，公式与原文一致）。开工前提：产品负责人提供新样本、开通腾讯云 TokenHub 按量 API，并完成 §6.3 的 S3 补测——先问产品负责人这两项是否就绪。先读总体设计 §6、§7、§8.4、§6.3，`docs/03-实验/S0-汇总.md`，前端说明 P4/P5，原型 `review.html`、`import.html`；S0 实验代码在 `experiments/s0/`（可参考，不进正式工程）。拆任务写进看板，按依赖派 Codex（`scripts/codex-run.sh`）/ Claude 子进程。下面 2b、2c 的要求要写进相关任务说明。
2c. S2 遗留（择机/S4 顺手）：新建题第一次编辑会话会留一条空白"版本 1 · 编辑前"（建议：题目从未保存过内容时不留版本）；版本时间只显示到分钟（同一分钟多版时显示秒）；MathLive 输出与 §8.4 不一致（表在 README"题目编辑器"，S3 规范化时一并处理，含被编辑过的公式）；Office"文字+预览图"粘贴、真实 Finder ⌘C 未实测；T020 评审 5 条建议（`docs/02-工作流/评审/T020.md`）；渲染进程构建未开压缩（主包约 2.1 MB）。
2d. 新 worktree 里 `npm install` 可能拦下 electron 安装脚本，跑 Electron 前执行 `node node_modules/electron/install.js`。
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
