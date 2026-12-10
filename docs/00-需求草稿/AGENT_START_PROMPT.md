# 本地 Coding Agent 启动指令（V1.1）

请先完整阅读 `AI数学题库_需求分析与开发方案_V1.1.md`，将其作为当前需求基线。

## 本轮范围：只执行 P0 技术验证，不开发完整业务 UI

### 首先
1. 检查仓库当前状态、已有代码、分支、未提交修改和运行环境。
2. 不得清空、覆盖或重建已有仓库。
3. 建立 `docs/PRD.md`、`docs/FUNCTION_LIST.md`、`docs/ARCHITECTURE.md`、`docs/DATA_MODEL.md`、`docs/IMPLEMENTATION_PLAN.md`、`docs/POC_REPORT.md` 和 `docs/ADR/`。
4. 把需求文档中的已确认需求、技术建议、待确认事项分开记录。

### P0 必须验证
1. DOCX OOXML 原生解析：段落、表格、图片、原生 OMML。
2. MinerU 本地解析与 PaddleOCR 本地解析对比。
3. 至少一条完整本地解析链路。
4. 至少一种 API 文档解析/OCR/视觉接口完整链路。
5. 本地、API、混合模式可切换；验证全局、单次导入、文件/页面、失败重试四级覆盖。
6. 低置信度页面混合路由可触发 API；未授权时必须阻止上传。
7. 统一 Document IR 能承接不同引擎结果。
8. Tiptap + MathLive：文字、行内公式、独立公式、表格、图片和 JSON 保存恢复。
9. LaTeX→OMML：生成 DOCX 并在 Word 中验证公式可编辑。
10. PrintDocumentModel → PDF：A4、多页、图片、表格、分页。
11. 图片增强前后 OCR 对比，检查数学符号和几何标注是否变化。
12. Windows 与 macOS 运行、安装、模型体积、内存和许可证评估。

### 本地/API 解析架构约束
- 本地解析引擎与云端 API 都必须通过 Provider Adapter 接入。
- 业务层只消费统一 Document IR，不依赖供应商原始 JSON。
- MinerU、PaddleOCR 使用独立 Python 环境，具体版本由 POC 锁定。
- API Key 存操作系统凭据管理器，不写入数据库、配置文件或日志。
- API 调用前显示将上传的文件/页面/区域，取得用户授权。
- 默认不自动上传整份试卷；支持按页/区域上传。
- 记录 provider、engine、model、version、request id、usage、cost 和路由原因。
- API 失败不得导致本地题库不可用；本地模式不得依赖 API Key。
- 重试次数和费用必须有上限。

### 交付物
- `docs/POC_REPORT.md`
- `docs/ADR/0001-desktop-stack.md`
- `docs/ADR/0002-parser-and-provider.md`
- `docs/ADR/0003-math-editor.md`
- `docs/ADR/0004-docx-pdf-export.md`
- `docs/ADR/0005-image-enhancement.md`
- OCR 识别对比表和人工标注说明
- 本地/API/混合模式测试报告
- OMML 公式覆盖率和 Word 可编辑性报告
- Windows/macOS 资源与安装报告
- 软件、模型、字体和依赖许可证清单

### 汇报格式
每项 POC 说明：目标、样本、环境、版本、执行命令、结果、错误样例、耗时/资源、费用（如有）、结论、遗留风险。

P0 结束后停止，不要自动进入 P1；先提交报告和技术决策，等待确认。
