# Word 内容流（T025）

`src/main/word/reader` 提供主进程入口 `readWordContent(options)`。调用时传入 T024 留存的 `sourcePath` 和 `cleanedPath`，可传 `pandocPath`、`signal`，并提供 `storeImage`。解压、XML 遍历及 DOC 图像匹配宜在导入 worker 内运行。

- `paragraphs` 包含空段。段号 `number` 和段内元素 `position` 均从 1 起，顺序以正文 XML 为准。公式和图片引用各自使用连续的 `f0001`、`i001` 编号。段落用 `tablePath` 记录从外到内的表、行、单元格编号，`tables` 保存合并和网格列信息。支持段落样式继承、大纲级别、常用数字、字母、罗马数字和项目符号列表，以及字重、斜体、下划线和上下标。
- `pageBreaks` 保留显式分页、段前分页和缓存的渲染分页标记及其段内位置。LibreOffice 可能重新分页，阅读器不推导对照 PDF 的精确页码。浮动配图以源锚点所在段为准。
- 公式的 `source` 记录 MTEF、OMML、WPS 对象或图片。MTEF 5 只接受已支持的记录和模板，双竖线交给共享 LaTeX 规范化判别，末尾的控制空格完整移除。OMML 通过独立的临时内存 DOCX 批量传给 Pandoc，按公式 ID 取回结果。失败项仍占原位置，保留 `failureReason` 和清洗包内可用的 `preview.part`，供 `renderWordPreview` 使用。缺少可用预览时记录 `previewFailureReason`。
- `images` 每条记录对应一次引用，保留媒体像素尺寸、裁剪、锚定、用途证据和来源。有原图的图片公式通过 `imageId` 回引。Excel 等非数学嵌入对象和缺少数学证据的 OLE 保留预览图并提示审核。
- `storeImage({ bytes, sha256, mime, width, height }, signal)` 每次读取对一个哈希只调用一次，重试按同一哈希存储。原生 DOCX 使用原包媒体字节。旧 DOC 的行内配图通过正文字符的 PICF 引用定位内嵌 BLIP，浮动配图通过正文的锚点、形状 ID 和图片库定位 BLIP。以源形状名称、锚定方式和像素尺寸关联 LibreOffice 转换件中的图片，同名且同尺寸时须有进一步证据。 [Word 图片引用](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/85d6d318-0afc-4e6f-83f9-54d8444e3c35) [OfficeArt 图片库条目](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-odraw/2f2d7f5e-d5c4-4cb7-b230-59b3fe8f10d6)
- 源引用解析不完整或超出工作量上限时，按字节哈希或唯一的静态 PNG 可见像素及颜色元数据校验。名称关联与另一张原图的精确哈希冲突时，直接保留 DOCX 媒体。无法确认也保留 DOCX 媒体，记录 `original-doc-image-unmatched` 供审核。存储适配器可将应用支持的栅格格式交给 `AssetService.importBytes`，其他媒体按哈希原样保留。

## 本地核对

在仓库根目录用阅读器读取 `samples/` 的三份旧 DOC 及 `experiments/s0/out/<样本>/preview-cleaned.docx`。按各样本的 `content-stream.json` 检查源哈希、段落和元素顺序、段落元数据、公式 ID 与结果，以及图片哈希、尺寸、锚定和裁剪。

| 样本 | 段落 | 表格 | 配图引用／唯一哈希 | 确认原图／保留转换图 | 公式直接转换 | 表格内公式 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 七年级 | 660 | 4 | 34／33 | 34／0 | 715／715 | 23 |
| 八年级 | 662 | 1 | 120／114 | 120／0 | 1058／1058 | 25 |
| 九年级 | 680 | 5 | 87／87 | 87／0 | 959／961 | 26 |

所有段落的位置和样式元数据、241 处配图的原图哈希、尺寸和布局信息与 S0 一致。2732 条成功公式中 2716 条的 LaTeX 字面与 S0 一致，16 条保留原式正体字母或把弧记号改为设计 §8.4 的写法。含圈数字的 7 条公式在 KaTeX 严格模式触发 `unknownSymbol`，应用默认配置可渲染，保留原字形。九年级 `f0021`、`f0022` 均返回 `unsupported-mtef-3`，使用清洗包 WMF 重新渲染得到 628×281 和 641×517 像素的预览，目视确认两张均非空。 [S0 核对记录](../../../docs/03-实验/S0a-Word路线.md)

用 Pandoc 3.14 重建 T021 的 52 个合成 OMML 对象，52 条均转为 LaTeX 并通过 KaTeX 严格试渲染。与 S0 的旧比对函数结果逐条核对，48 条直接相等，另 4 条的度符号由 `^{\text{°}}` 统一为 `^{\circ}`。自动测试还覆盖坏 OLE、损坏与缺失预览、合并与嵌套表格、入库注入去重，以及无 Pandoc 时保留 OMML 失败项。 [T021 合成回读记录](../../../docs/03-实验/S3-Word补测.md)

真实 OMML、WPS 公式与其他系列旧 DOC 仍缺样。缺少用途标记的图片需在审核时判断。云端预览识别留给 T027。内容流读取在 macOS 验证，Windows 尚未验证。
