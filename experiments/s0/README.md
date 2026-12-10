# T004 Word 路线实验

依赖 Python 3.11–3.14、LibreOffice（`soffice` 在 PATH 中）及 [requirements.txt](requirements.txt) 所列 Python 包。Pandoc 不参与提取。命令从仓库根目录运行，首次安装依赖用 pip 联网，其余步骤离线。

```sh
python3 -m venv experiments/s0/.venv && experiments/s0/.venv/bin/python -m pip install --no-cache-dir -r experiments/s0/requirements.txt && experiments/s0/.venv/bin/python experiments/s0/test_word.py && experiments/s0/.venv/bin/python experiments/s0/run_word.py
```

输入为 `samples/7期中药卷--2026年.doc`。若有同名原样 PDF，仅记录页数并供人工核对。命令先跑字符分类与 WMF 清洗自测，再生成下列产物。影像和转换文件均位于忽略目录 `out/`。请串行运行。

- `out/converted.docx` 和 `out/preview-cleaned.docx` 保存首次转换结果和清洗版本。
- `out/comparison-original.pdf` 由 DOC 直转，供对照清洗前的渲染效果。`out/comparison.pdf` 由清洗版 DOCX 导出，`out/pages/` 为其 150 DPI 页面图。
- `out/images/` 为原始配图。`out/previews/` 为清洗后的公式预览，`out/previews/png/` 为裁边后的非全白预览 PNG。
- `out/content-stream.json`、`out/metrics.json` 和 `results/formulas.csv` 保存内容、实测指标及公式状态。

脚本每次调用 `soffice` 转换都传入 `-env:UserInstallation=file://<工作区绝对路径>/experiments/s0/out/lo-profile`，缓存和临时目录也放在 `out/`，避免沙箱内写入 `~/Library`。macOS 还使用 `svp` 渲染、独立 Fontconfig 配置和工作区内的 UNO 服务表副本，副本省略会调用 AppKit 的系统拼写服务。系统上的 LibreOffice 安装保持原样。若 LibreOffice 安装在其他位置，可将 `S0_LO_RESOURCES` 指向其 `Contents/Resources` 目录。本实验在 macOS 实测。

转换、清洗均按对象核对 `Equation Native` 的 SHA-256 多重集合。脚本按 DOCX 关系定位 MTEF 与预览，公式流有差异时停止并报告。未支持字符按码位记为单个公式失败，其余公式继续提取。图片按 DOCX 的插入顺序，通过尺寸与白底像素差匹配 DOC 内嵌原图。

预览在清洗前后均用 LibreOffice Draw 全量转 PNG。清洗在 DOCX 副本内删除越界的 WMF MFCOMMENT 记录。指标分别统计非全白、全白和未生成，非全白只说明画出了内容。

字段和样本局限见 [实验报告](../../docs/03-实验/S0a-Word路线.md)。PDF 核对使用随附的原始 PDF。
