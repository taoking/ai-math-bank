# S0a Word 路线实验

依赖 Python 3.11–3.14、LibreOffice（`soffice` 在 PATH 中）及 [requirements.txt](requirements.txt) 所列 Python 包。Pandoc 不参与提取。命令从仓库根目录运行，首次安装依赖用 pip 联网，其余步骤离线。

```sh
mkdir -p experiments/s0/out
python3 -m venv experiments/s0/.venv
TMPDIR="$PWD/experiments/s0/out" experiments/s0/.venv/bin/python -m pip install --no-cache-dir -r experiments/s0/requirements.txt
experiments/s0/.venv/bin/python experiments/s0/test_word.py
experiments/s0/.venv/bin/python experiments/s0/run_word.py 'samples/7期中药卷--2026年.doc'
```

省略输入参数时使用仓库内的七年级样本。八、九年级使用仓库外的原件，填写绝对路径后运行。若输入旁有同名 PDF，脚本只读取页数，原样 PDF 另供人工核对。三份样本共用 LibreOffice 配置，请串行运行。

```sh
sample_dir='/八九年级样本所在目录的绝对路径'
experiments/s0/.venv/bin/python experiments/s0/run_word.py "$sample_dir/8期中药卷--2026年.doc" &&
experiments/s0/.venv/bin/python experiments/s0/run_word.py "$sample_dir/9期中药卷--2026年.doc"
```

每份样本以 DOC 文件名去掉扩展名作为输出目录名。同名样本共用一个目录，重跑会更新该样本的产物。

- `out/<样本名>/` 下的 `converted.docx` 和 `preview-cleaned.docx` 保存首次转换结果和清洗版本。
- `comparison-original.pdf` 由 DOC 直转，供对照清洗前的渲染效果。`comparison.pdf` 由清洗版 DOCX 导出，`pages/` 为其 150 DPI 页面图。
- `images/` 为原始配图。`previews/` 为公式预览，`previews/png/` 为裁边后的非全白预览 PNG。
- `content-stream.json`、`metrics.json` 和 `formulas.csv` 保存内容、实测指标及公式状态。小型公式清单同时写入 `results/formulas-<样本名>.csv`。

脚本每次调用 `soffice` 转换都传入 `-env:UserInstallation=file://<工作区绝对路径>/experiments/s0/out/lo-profile`，缓存和临时目录也放在 `out/`，避免沙箱内写入 `~/Library`。macOS 还使用 `svp` 渲染、独立 Fontconfig 配置和工作区内的 UNO 服务表副本，副本省略会调用 AppKit 的系统拼写服务。系统上的 LibreOffice 安装保持原样。若 LibreOffice 安装在其他位置，可将 `S0_LO_RESOURCES` 指向其 `Contents/Resources` 目录。本实验在 macOS 实测。

实验专用配置关闭 `MathTypeToMath`，使旧版 Equation.3 对象也保留为 OLE。转换、清洗均按对象核对 `Equation Native` 的 SHA-256 多重集合。脚本按 DOCX 关系定位 MTEF 与预览，公式流有差异时停止并报告。未支持的编码或模板按单个公式记录失败，其余公式继续提取。图片按 DOCX 的插入顺序，通过尺寸与白底像素差匹配 DOC 内嵌原图。

预览在清洗前后均用 LibreOffice Draw 转 PNG。清洗在 DOCX 副本内删除越界的 WMF MFCOMMENT 记录。损坏的 WMF 保留原始预览，跳过 Draw，清洗版 DOCX 对应位置用空 WMF 占位。内容流记录 `preview_failure_reason`，指标将其计入未生成并列出对应 ID。非全白只说明画出了内容。

字段和样本局限见 [实验报告](../../docs/03-实验/S0a-Word路线.md)。PDF 核对使用随附的原始 PDF。

## S0b 大模型切题

S0b 沿用上述 Word 依赖，另装 JSON Schema 校验包。首次运行先创建环境，再安装依赖和运行两个离线测试入口。

```sh
python3 -m venv experiments/s0/.venv
experiments/s0/.venv/bin/python -m pip install -r experiments/s0/requirements.txt -r experiments/s0/llm/requirements.txt
experiments/s0/.venv/bin/python experiments/s0/test_word.py && experiments/s0/.venv/bin/python experiments/s0/llm/test_llm.py
```

把原样 DOC 及同名 PDF 保存在仓库外的同一目录，`sample_dir` 使用绝对路径。计分读取 `results/gold-<样本名>.json`。八、九年级标注只保存在本机原工作树，新工作树需要同一原件对应的本地标注。抽页、人工标注方法及评分口径见 [S0b 报告](../../docs/03-实验/S0b-大模型切题.md)。

```sh
sample_dir='/样本目录的绝对路径'
experiments/s0/.venv/bin/python experiments/s0/llm/run.py --sample-dir "$sample_dir" --key-file '/ai云端.md 的绝对路径' --with-word --run-id s0b-repro && experiments/s0/.venv/bin/python experiments/s0/llm/score.py --run-id s0b-repro
```

可用环境变量 `TOKENHUB_API_KEY` 代替 `--key-file`。两者同时存在时使用环境变量。密钥文件只需一行 `api_key:<key>`。模型 ID、推理配置、A 路线主段长度及 B 路线抽页见 [config.json](llm/config.json)。全量前先完成七年级两个段落与第 1 页的试通。同一运行编号会复用已结束的单元。只跑试通可传 `--phase smoke`。已有这三个原件生成的内容流时可省略 `--with-word`。

原始响应和逐次状态均在 `out/llm/<运行编号>/`。其中 `calls.jsonl` 记录状态、耗时及服务方返回的用量，`assembled/` 记录切题结果与逐题评分，`summary.json` 汇总数字。请求失败或校验失败的单元也会进入汇总。通过 `run.py --phase replay --sample-dir "$sample_dir" --run-id s0b-repro` 可离线复算拼装并重建日志，再用 `score.py` 计分。八、九年级原件、页面图、公式清单、切题结果与 gold 只留本地。
