import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import pymupdf

from reference import BODY_FONTS, BODY_SIZE, NS, PAGE_MARGINS, PAGE_SIZE, make_reference, w


HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "out" / "export"
ATTR = ["", [], []]
BOOKMARK_PREFIX = "_formula_"
FALLBACK_MARK = "【公式未转换，LaTeX 原文】"


def node(kind, content=None):
    return {"t": kind} if content is None else {"t": kind, "c": content}


def paragraph(*parts, style=None):
    content = [node("Str", part) if isinstance(part, str) else part for part in parts]
    block = node("Para", content)
    if style:
        return node("Div", [["", [], [["custom-style", style]]], [block]])
    return block


def heading(text):
    return node("Header", [1, ATTR, [node("Str", text)]])


class TestDocument:
    def __init__(self, title):
        self.title = title
        self.blocks = []
        self.formulas = {}

    def formula(self, case):
        case_id = case["id"]
        if case_id in self.formulas:
            raise ValueError(f"Duplicate formula ID: {case_id}")
        mode = "DisplayMath" if case.get("display") else "InlineMath"
        span = node("Span", [[f"formula_{case_id}", [], []], [node("Math", [node(mode), case["latex"]])]])
        self.formulas[case_id] = (case, span)
        return span

    def pandoc_input(self, api_version):
        return {
            "pandoc-api-version": api_version,
            "meta": {"title": node("MetaInlines", [node("Str", self.title)])},
            "blocks": self.blocks,
        }


def formula_gallery(catalog):
    doc = TestDocument("初中数学公式转换样本")
    current_group = None
    for case in catalog.values():
        if case["group"] != current_group:
            current_group = case["group"]
            doc.blocks.append(heading(current_group))
        math = doc.formula(case)
        if case.get("display"):
            doc.blocks.extend([paragraph(case["id"], style="Formula Label"), paragraph(math, style="Compact")])
        else:
            doc.blocks.append(paragraph(f'{case["id"]}　', math, style="Compact"))
    return doc


def options_row(formulas):
    cells = [
        [ATTR, node("AlignLeft"), 1, 1, [node("Plain", [node("Str", f"{letter}. "), formula])]]
        for letter, formula in zip("ABCD", formulas, strict=True)
    ]
    columns = [[node("AlignLeft"), node("ColWidth", 0.25)] for _ in cells]
    return node("Table", [ATTR, [None, []], columns, [ATTR, []],
                          [[ATTR, 0, [], [[ATTR, cells]]]], [ATTR, []]])


def number_line(output):
    with pymupdf.open() as pdf:
        page = pdf.new_page(width=228, height=42)
        page.draw_line((7, 23), (220, 23), width=1)
        page.draw_polyline([(213, 19), (220, 23), (213, 27)], width=1)
        for value, label in [(-3.3, "a"), (-2.6, "b"), (0, "0"), (1.6, "c")]:
            x = 123 + value * 28
            page.draw_circle((x, 23), 1.8, fill=(0, 0, 0))
            page.insert_text((x - 2.5, 37 if value == 0 else 16), label, fontname="tiit", fontsize=11)
        page.get_pixmap(matrix=pymupdf.Matrix(3, 3), alpha=False).save(output)


def sample_paper(catalog, figure):
    doc = TestDocument("初中数学练习卷")

    def inline(number, latex):
        return doc.formula({"id": f"P{number:02}", "latex": latex})

    def reuse(number, case_id):
        return doc.formula({**catalog[case_id], "id": f"P{number:02}"})

    blank = node("Underline", [node("Str", "\u00a0" * 12)])
    image = node("Image", [["", [], [["width", "8cm"]]], [node("Str", "标有 a、b、0、c 的数轴")],
                           [str(figure), ""]])
    doc.blocks = [
        paragraph("班级 __________　姓名 __________　满分 24 分", style="Paper Meta"),
        heading("一、选择题（每题 3 分，共 6 分）"),
        paragraph("1．若 ", inline(1, "x<0"), "，则 ", reuse(2, "F03"), " 的值是（　　）。", style="Question Stem"),
        options_row([reuse(3, "F01"), inline(4, r"-\dfrac{2}{3}"), inline(5, "0"), reuse(6, "F02")]),
        paragraph("2．", inline(7, "a"), "、", inline(8, "b"), "、", inline(9, "c"),
                  " 在数轴上的位置如图所示，下列结论错误的是（　　）。", style="Question Stem"),
        paragraph(image, style="Paper Figure"),
        options_row([inline(10, "a+b<0"), inline(11, "a+c<0"), inline(12, "a-b>0"), inline(13, "b-c<0")]),
        heading("二、填空题（每题 3 分，共 6 分）"),
        paragraph("3．若 ", reuse(14, "F13"), "，则 ", inline(15, "a^b"), " 的值为", blank, "。"),
        paragraph("4．若 ", reuse(16, "F25"), "，则该角等于", blank, "秒。"),
        heading("三、解答题（每题 6 分，共 12 分）"),
        paragraph("5．计算 ", reuse(17, "F43"), "。", style="Question Stem"),
        paragraph("\u00a0", style="Answer Space"),
        paragraph("6．解下列方程组。", style="Question Stem"),
        paragraph(reuse(18, "F20")),
        paragraph("\u00a0", style="Answer Space"),
    ]
    return doc


def write_docx(doc, api_version, reference, output, log):
    data = json.dumps(doc.pandoc_input(api_version), ensure_ascii=False).encode("utf-8")
    subprocess.run(
        ["pandoc", "-f", "json", "-t", "docx", f"--reference-doc={reference}",
         f"--log={log}", "-o", str(output)],
        input=data, check=True,
    )


def document_xml(path):
    with ZipFile(path) as docx:
        return ET.fromstring(docx.read("word/document.xml"))


def formula_ranges(root):
    ranges = {}
    for paragraph_element in root.iter(w("p")):
        active = None
        for child in paragraph_element:
            if child.tag == w("bookmarkStart") and child.get(w("name"), "").startswith(BOOKMARK_PREFIX):
                case_id = child.get(w("name")).removeprefix(BOOKMARK_PREFIX)
                if active or case_id in ranges:
                    raise ValueError(f"Nested or repeated formula bookmark: {case_id}")
                active = child.get(w("id"))
                ranges[case_id] = ET.Element("range")
            elif child.tag == w("bookmarkEnd") and child.get(w("id")) == active:
                active = None
            elif active is not None:
                ranges[case_id].append(child)
        if active is not None:
            raise ValueError(f"Unclosed formula bookmark: {case_id}")
    return ranges


def joined_text(element, xpath):
    return "".join(item.text or "" for item in element.findall(xpath, NS))


def math_error(case, span):
    equations = span.findall(".//m:oMath", NS)
    if len(equations) != 1 or not joined_text(span, ".//m:t").strip():
        return f"预期一个非空 OMML 公式，找到 {len(equations)} 个"
    if span.find(".//w:t", NS) is not None:
        return "公式书签内混有普通文字"
    if bool(span.findall(".//m:oMathPara", NS)) != bool(case.get("display")):
        return "行内或独立公式模式不符"
    for path in case.get("nodes", []):
        xpath = "/".join(f"m:{part}" for part in path.split("/"))
        if equations[0].find(xpath, NS) is None:
            return f"缺少 OMML 结构 {path}"
    if case.get("text", "") not in joined_text(span, ".//m:t"):
        return f'缺少预期符号或内容 {case["text"]}'
    return None


def checked_ranges(doc, root):
    ranges = formula_ranges(root)
    if ranges.keys() != doc.formulas.keys():
        raise ValueError(f"Formula bookmark set differs: {ranges.keys() ^ doc.formulas.keys()}")
    for case_id, span in ranges.items():
        if any(span.find(f".//w:{tag}", NS) is not None for tag in ("drawing", "pict", "object")):
            raise ValueError(f"Image or embedded object inside formula: {case_id}")
    return ranges


def export_and_check(doc, api_version, reference, output, scratch):
    probe = scratch / output.name
    log = probe.with_suffix(".json")
    write_docx(doc, api_version, reference, probe, log)
    warnings = {
        entry["contents"]: entry["message"]
        for entry in json.loads(log.read_text(encoding="utf-8"))
        if entry["type"] == "CouldNotConvertTeXMath"
    }
    probed = checked_ranges(doc, document_xml(probe))
    records = []
    for case_id, (case, span) in doc.formulas.items():
        reason = math_error(case, probed[case_id])
        record = {**case, "status": "fallback" if reason else "omml"}
        if reason:
            record["reason"] = reason
            message = warnings.get(case["latex"], "").splitlines()
            record["pandoc_error"] = next((line for line in message if line.startswith("unexpected ")), None)
            span["c"][1] = [node("Span", [["", [], [["custom-style", "LaTeX Fallback"]]],
                                          [node("Str", FALLBACK_MARK), node("Str", case["latex"])]])]
        records.append(record)

    final = scratch / f"final-{output.name}"
    if any(record["status"] == "fallback" for record in records):
        write_docx(doc, api_version, reference, final, final.with_suffix(".json"))
    else:
        final = probe

    root = document_xml(final)
    ranges = checked_ranges(doc, root)
    success_count = 0
    for record in records:
        case_id = record["id"]
        span = ranges[case_id]
        if record["status"] == "omml":
            if (reason := math_error(record, span)) or record.get("control"):
                raise ValueError(f"Unexpected final OMML for {case_id}: {reason or 'control converted'}")
            success_count += 1
        else:
            marker = joined_text(span, ".//w:t")
            style = span.find(".//w:rStyle[@w:val='LaTeXFallback']", NS)
            if span.find(".//m:oMath", NS) is not None or marker != FALLBACK_MARK + record["latex"] or style is None:
                raise ValueError(f"Incomplete fallback for {case_id}: {marker!r}")
    if len(root.findall(".//m:oMath", NS)) != success_count:
        raise ValueError("Unexpected OMML outside tracked formula bookmarks")
    final.replace(output)
    return {"success": success_count, "total": len(records), "formulas": records}


def check_sample(path, figure):
    root = document_xml(path)
    with ZipFile(path) as source:
        styles = ET.fromstring(source.read("word/styles.xml"))
        relations = ET.fromstring(source.read("word/_rels/document.xml.rels"))
        blip = root.find(".//a:blip", NS)
        embed = blip.get(f"{{{NS['r']}}}embed")
        image_path = next(row.get("Target") for row in relations if row.get("Id") == embed)
        if source.read(f"word/{image_path}") != figure.read_bytes():
            raise ValueError("Embedded number line PNG differs from the input")

    page = root.find(".//w:sectPr/w:pgSz", NS)
    margins = root.find(".//w:sectPr/w:pgMar", NS)
    default = styles.find("w:docDefaults/w:rPrDefault/w:rPr", NS)
    actual = {
        "page_twips": {key: page.get(w(key)) for key in PAGE_SIZE},
        "margins_twips": {key: margins.get(w(key)) for key in PAGE_MARGINS},
        "body_fonts": {key: default.find(w("rFonts")).get(w(key)) for key in BODY_FONTS},
        "body_half_points": default.find(w("sz")).get(w("val")),
        "question_numbers": [int(match[1]) for p in root.iter(w("p"))
                             if (match := re.match(r"^(\d+)．", joined_text(p, ".//w:t")))],
        "choice_tables": len(root.findall(".//w:tbl", NS)),
        "options": [joined_text(cell, ".//w:t") for cell in root.findall(".//w:tbl//w:tc", NS)],
        "underlines": len(root.findall(".//w:u", NS)),
        "embedded_figures": len(root.findall(".//w:drawing", NS)),
        "answer_spaces": len(root.findall(".//w:pStyle[@w:val='AnswerSpace']", NS)),
    }
    expected = {
        "page_twips": PAGE_SIZE, "margins_twips": PAGE_MARGINS,
        "body_fonts": BODY_FONTS, "body_half_points": BODY_SIZE,
        "question_numbers": list(range(1, 7)), "choice_tables": 2,
        "options": list("ABCD") * 2, "underlines": 2, "embedded_figures": 1, "answer_spaces": 2,
    }
    actual["options"] = [value.strip().removesuffix(".") for value in actual["options"]]
    for key, expected_value in expected.items():
        if actual[key] != expected_value:
            raise ValueError(f"Sample layout differs for {key}: {actual[key]!r}")
    return actual


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    api_version = json.loads(subprocess.check_output(
        ["pandoc", "-f", "markdown", "-t", "json"], input=b""
    ))["pandoc-api-version"]
    version = subprocess.check_output(["pandoc", "--version"], text=True).splitlines()[0]
    catalog = {case["id"]: case for case in json.loads((HERE / "formulas.json").read_text(encoding="utf-8"))}
    reference = OUT / "reference.docx"
    figure = OUT / "number-line.png"
    make_reference(reference)
    number_line(figure)
    result = {"pandoc": version, "documents": {}}
    with TemporaryDirectory(prefix="probe-", dir=OUT) as directory:
        for name, doc in [("formula-check", formula_gallery(catalog)), ("sample-paper", sample_paper(catalog, figure))]:
            result["documents"][name] = export_and_check(doc, api_version, reference, OUT / f"{name}.docx", Path(directory))
    result["sample_layout"] = check_sample(OUT / "sample-paper.docx", figure)
    (OUT / "checks.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(version)
    for name, stats in result["documents"].items():
        ordinary = [case for case in stats["formulas"] if not case.get("control")]
        ordinary_success = sum(case["status"] == "omml" for case in ordinary)
        print(f'{name}.docx: OMML {stats["success"]}/{stats["total"]}，常见公式 {ordinary_success}/{len(ordinary)}')
        for case in stats["formulas"]:
            if case["status"] == "fallback":
                print(f'  {case["id"]} {case["latex"]} → {case["pandoc_error"] or case["reason"]}')
    print(f"样卷版式结构检查通过。逐条结果见 {OUT / 'checks.json'}")


if __name__ == "__main__":
    main()
