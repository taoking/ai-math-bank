# AI 数学题库与智能组卷系统 V1.1

本开发包包含：
- `AI数学题库_需求分析与开发方案_V1.1.docx`：可编辑需求分析文档。
- `AI数学题库_需求分析与开发方案_V1.1.pdf`：便于阅读和评审的 PDF。
- `AI数学题库_需求分析与开发方案_V1.1.md`：Markdown 源文档。
- `功能清单与验收跟踪表_V1.1.xlsx`：77 项功能清单、P0-P7 路线和验收跟踪表。
- `AGENT_START_PROMPT.md`：交给本地 Coding Agent 的首轮指令。
- `P0_ACCEPTANCE_CHECKLIST.md`：P0 技术验证清单。

## 本地 AI 启动建议
1. 将需求文档和启动 Prompt 放入项目仓库 `docs/`。
2. 先让 Coding Agent 阅读需求并检查现有仓库。
3. 首轮严格只执行 P0 技术验证。
4. 重点确认本地解析、API 解析、混合路由、数学公式编辑和 OMML Word 导出。
5. P0 报告和 ADR 完成后，再进入 P1 桌面基础开发。
