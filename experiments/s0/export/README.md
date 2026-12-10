# T005 导出链路实验

实验在本地生成公式测试卷和 A4 样卷，并解包逐条检查 Word 原生公式。公式集中的 `source` 对应 [原型样题](../../../design/prototype/assets/mock-data.js) 的题号，其余为补充用例。样卷参考 [试卷图](../../../docs/reference/试卷图.png) 的居中卷头、分题型、四列选项及随题配图。

## 从头运行

从仓库根目录执行。需要 Python 3.10+ 和 Pandoc，PyMuPDF 用于本地生成数轴 PNG 及可选的 PDF 页预览。安装依赖后，生成和检查全程离线。

```sh
python3 -m venv experiments/s0/export/.venv
experiments/s0/export/.venv/bin/python -m pip --disable-pip-version-check install --no-cache-dir -r experiments/s0/export/requirements.txt
experiments/s0/export/.venv/bin/python experiments/s0/export/export.py
```

最后一条命令从 Pandoc 默认参考文件生成 `reference.docx`，再用 `pandoc -f json -t docx --reference-doc=...` 输出。公式写入 Pandoc JSON 的数学节点，用 DOCX 书签定位每一次公式出现。用例附有代表性的结构或符号期望，例如根式、上下标、多行方程组和几何符号。

转换失败时先记录公式 ID、LaTeX 和原因，再重新输出 **【公式未转换，LaTeX 原文】** 及原样文本。退出码为 0 表示最终文件通过结构检查，允许存在已验证的公式回退。公式测试卷含行内未知命令和独立公式缺括号两个失败对照。

生成文件位于仓库根目录下的 `experiments/s0/out/export/`。

| 文件 | 用途 |
| --- | --- |
| `formula-check.docx` | WPS 公式显示、编辑、另存和失败回退检查 |
| `sample-paper.docx` | WPS 样卷版式和卷内公式检查 |
| `reference.docx` | 生成用模板，含 A4、四边 20 mm、正文五号、中文宋体和西文 Times New Roman |
| `checks.json` | 逐条转换状态、失败原因和样卷结构检查 |
| `number-line.png` | 样卷嵌入的数轴图 |

## 用 LibreOffice 预览

需要 `soffice` 在 PATH 上。沙箱运行 **必须**传入 `-env:UserInstallation=file://<工作区绝对路径>/experiments/s0/out/lo-profile`，避免 LibreOffice 默认写入 `~/Library`。以下命令已传入该参数，路径中的空格也会编码。

```sh
experiments/s0/export/.venv/bin/python experiments/s0/export/preview.py
```

macOS 上，脚本为 `/Applications/LibreOffice.app` 拷贝一份本地服务注册表，在本次预览进程禁用会启动 AppKit 的拼写服务，并为预览指定字体目录和缓存路径。临时配置均写入 `lo-profile`。

检查 PDF 或 `experiments/s0/out/export/preview/` 中的页图。WPS 的人工验收使用原始 DOCX，清单和结果栏见 [实验报告](../../../docs/03-实验/S0a-导出链路.md)。
