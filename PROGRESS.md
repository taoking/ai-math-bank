# 进度

新会话接手：在本目录启动，先读本文件和 [CLAUDE.md](CLAUDE.md)，再看 `docs/02-工作流/任务看板.md` 和 `git worktree list`。

## 当前状态
- 阶段：**S0 技术实验**。G1 原型已通过（2026-12-10）。
- S0 拆为 S0a（离线，T004 Word 路线、T005 导出链路，均派 Codex）和 S0b（T006 云端切题与 PDF 引擎比较，等 API Key）。
- **卡点**：等产品负责人在本机安装 LibreOffice 和 Pandoc（`brew install pandoc`、`brew install --cask libreoffice`）。T004/T005 任务说明已写好：`.codex-runs/T004-brief.md`、`.codex-runs/T005-brief.md`。

## 阶段进度
| 阶段 | 内容 | 状态 |
|---|---|---|
| G0 | 总体设计 | ✅ 2026-12-10 |
| G1 | 前端页面设计（原型） | ✅ 2026-12-10 |
| S0 | 技术实验 | 🔄 S0a 待派（等工具安装）；S0b 等 Key |
| S1～S7 | 见总体设计 §13 | 待开始 |

## 下一步
1. 确认 `soffice --version`、`pandoc --version` 可用后，并行派 Codex：
   - `CODEX_NETWORK=1 scripts/codex-dev.sh T004 feat/T004-s0-word-route .codex-runs/T004-brief.md`
   - `CODEX_NETWORK=1 scripts/codex-dev.sh T005 feat/T005-s0-export-chain .codex-runs/T005-brief.md`
   （`CODEX_NETWORK=1` 只为 pip 装依赖。）
2. T005 完成后把生成的 .docx 交产品负责人用 WPS 检查，结果填回报告。
3. 评审 → 验收 → 合并；T006 等 Key 到位后细化。S0 全部完成后 architect 汇总一页报告，交 G2。

## 已定事项（G1 时）
- 导出时公式转不成 Word 公式：允许导出，以 LaTeX 原文保留并标记。
- 深色主题下 A4 预览固定白纸。
- 审核"通过"时一并采纳章节/标签建议，按钮"通过并采纳建议"。
- 审核台合并两道都带选项组的题时后一题选项丢失：S3 正式开发时处理。
- 导出文件按 WPS 验证。

## 备注
- 远程仓库 `taoking/ai-math-bank`：统筹者合并后推送 main（2026-12-10 起授权）；feature 分支只在本地。
- 2026-12-10：推送 main 两次失败（GitHub 连接错误），本地 main 领先远程，下次合并后一起推。
