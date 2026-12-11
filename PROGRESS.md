# 进度

新会话接手：在本目录启动，先读本文件和 [CLAUDE.md](CLAUDE.md)，再看 `docs/02-工作流/任务看板.md` 和 `git worktree list`。

## 当前状态
- 阶段：**S0 技术实验**。G1 原型已通过（2026-12-10）。
- S0a 已全部合并（2026-12-11）：
  - T005 导出链路：常见公式 48/48 转 Word 原生公式，WPS 检查正常；建议 Pandoc + 参考模板。已知问题（≌/⊥/° 符号、选项对齐）见 `docs/03-实验/S0a-导出链路.md`。
  - T004 Word 路线：七年级 715/715 MathType 保留并转 LaTeX，预览 715/715 可读。见 `docs/03-实验/S0a-Word路线.md`。
  - T007 八、九年级：八年级 1058/1058，九年级 959/961（2 个老版本 MTEF 3），七年级不退化；几何符号已支持。八、九年级样本及其公式清单只留本地，不入库（`.gitignore` 已设）。
- T006（S0b 大模型切题）已细化，等派给 Codex：用腾讯云 Token Plan（Key 在主目录 `ai云端.md`，已忽略不入库；产品负责人知悉条款禁止脚本调用，自担风险，后续换正式 API）；对比 deepseek-v4.1-flash-1017、hy4、glm-5.4；PDF 路线先用多模态模型直读页面图。
- 版面引擎 MinerU / PP-StructureV3 改为以后本地运行（T008，后期）。

## 阶段进度
| 阶段 | 内容 | 状态 |
|---|---|---|
| G0 | 总体设计 | ✅ 2026-12-10 |
| G1 | 前端页面设计（原型） | ✅ 2026-12-10 |
| S0 | 技术实验 | 🔄 T004、T005、T007 ✅；T006 待执行；T008 后期 |
| S1～S7 | 见总体设计 §13 | 待开始 |

## 下一步
1. T006：worktree 已建（`../ai-math-bank-worktrees/feat-T006-s0-llm-slicing`），prompt 在 `.codex-runs/T006-brief.md`。等产品负责人在 Codex CLI 里执行（要开网络权限），完成后说"T006 完成"，统筹者提交并派评审。
2. S0 完成后 architect 汇总一页报告，交 G2（T008 不阻塞 G2）。

## Codex 使用方式（2026-12-11 起）
- 统筹者不通过任何脚本或命令调用 Codex。只写 prompt（`.codex-runs/T<编号>-brief.md`，同时贴在对话里），用 `scripts/codex-prep.sh` 建 worktree（只执行 git 操作）。产品负责人在 Codex CLI 里执行，完成后通知；统筹者检查改动，以 `Codex <codex@users.noreply.local>` 为作者提交。
- 返工：统筹者写 `.codex-runs/T<编号>-fix<N>.md` 并贴出来。

## 已定事项（G1 时）
- 导出时公式转不成 Word 公式：允许导出，以 LaTeX 原文保留并标记。
- 深色主题下 A4 预览固定白纸。
- 审核"通过"时一并采纳章节/标签建议，按钮"通过并采纳建议"。
- 审核台合并两道都带选项组的题时后一题选项丢失：S3 正式开发时处理。
- 导出文件按 WPS 验证。

## 备注
- 远程仓库 `taoking/ai-math-bank`：统筹者合并后推送 main（2026-12-10 起授权）；feature 分支只在本地。
