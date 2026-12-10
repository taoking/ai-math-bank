# ai-math-bank

初中数学个人题库与组卷桌面工具：把 Word / PDF 题目资料导入、识别、审核编辑后存入题库，按年级、章节、标签搜索选题，组卷导出 Word（公式可编辑）和 PDF。

- 总体设计：[docs/01-设计/总体设计.md](docs/01-设计/总体设计.md)
- 协作规范（多 agent 开发流程）：[docs/02-工作流/协作规范.md](docs/02-工作流/协作规范.md)
- 当前进度：[PROGRESS.md](PROGRESS.md)
- 早期需求草稿（仅参考）：[docs/00-需求草稿/](docs/00-需求草稿/)
- 样本资料：[samples/](samples/)；界面参考截图：[docs/reference/](docs/reference/)

技术路线：Electron + TypeScript + React，SQLite，Tiptap + MathLive + KaTeX；识别走云端（MinerU / PP-StructureV3 / 通义千问 / DeepSeek）；Word 公式导出经 Pandoc 转 OMML。
