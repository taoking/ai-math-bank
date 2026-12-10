# 进度

新会话接手：在本目录启动，先读本文件和 [CLAUDE.md](CLAUDE.md)，再看 `docs/02-工作流/任务看板.md` 和 `git worktree list`。

## 当前状态
- 阶段：**S0 技术实验**。G1 原型已通过（2026-12-10）。
- S0a 两项已合并（2026-12-11）：
  - T005 导出链路：常见公式 48/48 转 Word 原生公式，WPS 检查正常；建议 Pandoc + 参考模板。已知问题（≌/⊥/° 符号、选项对齐）见 `docs/03-实验/S0a-导出链路.md`。
  - T004 Word 路线：七年级样本 715/715 MathType 保留并转 LaTeX（评审独立核实 714/715 字形一致，唯一例外是预览配错）；清洗 WMF 后预览 715/715 可读、对照 PDF 公式完整。100% 只适用于该样本与当前白名单。见 `docs/03-实验/S0a-Word路线.md`。
- 产品负责人已补八、九年级样本（`samples/8…`、`samples/9…`，不入库、只在本地），含 ≌ ⊥ ° ∠ △ ∥。

## 阶段进度
| 阶段 | 内容 | 状态 |
|---|---|---|
| G0 | 总体设计 | ✅ 2026-12-10 |
| G1 | 前端页面设计（原型） | ✅ 2026-12-10 |
| S0 | 技术实验 | 🔄 T004、T005 ✅；T007 待派；T006（S0b）等 Key |
| S1～S7 | 见总体设计 §13 | 待开始 |

## 下一步
1. 派 T007（Codex）：`CODEX_NETWORK=1 scripts/codex-dev.sh T007 feat/T007-s0-geometry-samples .codex-runs/T007-brief.md`（说明已写好）。
2. T006 等产品负责人准备 API Key 后细化。S0 全部完成后 architect 汇总一页报告，交 G2。

## Codex 使用经验
- 网络不稳时 Codex 会很慢（"failed to refresh available models" 反复超时）。卡住时可停掉 `codex exec` 进程，在 worktree 里用 `codex exec resume <thread_id> -c sandbox_mode='"workspace-write"' -c sandbox_workspace_write.network_access=true --json -o <last-msg> "<续做说明>"` 续跑（thread_id 在 events.jsonl 第一行），之后由统筹者手动提交（作者 `Codex <codex@users.noreply.local>`）。
- 评审员为重跑会把 Codex 产物挪到会话暂存区，worktree 里是复跑产物，合并不受影响。

## 已定事项（G1 时）
- 导出时公式转不成 Word 公式：允许导出，以 LaTeX 原文保留并标记。
- 深色主题下 A4 预览固定白纸。
- 审核"通过"时一并采纳章节/标签建议，按钮"通过并采纳建议"。
- 审核台合并两道都带选项组的题时后一题选项丢失：S3 正式开发时处理。
- 导出文件按 WPS 验证。

## 备注
- 远程仓库 `taoking/ai-math-bank`：统筹者合并后推送 main（2026-12-10 起授权）；feature 分支只在本地。
