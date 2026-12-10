import io
import subprocess
from xml.etree import ElementTree as ET
from zipfile import ZipFile


NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "m": "http://schemas.openxmlformats.org/officeDocument/2006/math",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
}
for prefix, uri in NS.items():
    ET.register_namespace(prefix, uri)

PAGE_SIZE = {"w": "11906", "h": "16838"}  # A4 in twips.
PAGE_MARGINS = dict.fromkeys(("top", "right", "bottom", "left"), "1134")  # 20 mm.
BODY_FONTS = {"ascii": "Times New Roman", "hAnsi": "Times New Roman", "eastAsia": "SimSun"}
BODY_SIZE = "21"  # 10.5 pt in half-points.


def w(name):
    return f"{{{NS['w']}}}{name}"


def set_child(parent, name, **attributes):
    child = parent.find(w(name))
    if child is None:
        child = ET.SubElement(parent, w(name))
    child.attrib.clear()
    child.attrib.update({w(key): value for key, value in attributes.items()})
    return child


def set_font(properties, size):
    set_child(properties, "rFonts", **BODY_FONTS)
    set_child(properties, "sz", val=size)
    set_child(properties, "szCs", val=size)


def add_style(styles, name, kind, base):
    attributes = {w("type"): kind, w("styleId"): name.replace(" ", ""), w("customStyle"): "1"}
    style = ET.SubElement(styles, w("style"), attributes)
    set_child(style, "name", val=name)
    set_child(style, "basedOn", val=base)
    return set_child(style, "pPr" if kind == "paragraph" else "rPr")


def style_exam(styles):
    defaults = styles.find("w:docDefaults/w:rPrDefault/w:rPr", NS)
    set_font(defaults, BODY_SIZE)
    styles_by_id = {style.get(w("styleId")): style for style in styles.findall("w:style", NS)}
    paragraphs = styles_by_id["BodyText"].find(w("pPr"))
    set_child(paragraphs, "spacing", before="0", after="120", line="288", lineRule="auto")
    compact = styles_by_id["Compact"].find(w("pPr"))
    set_child(compact, "spacing", before="0", after="40", line="288", lineRule="auto")

    title = styles_by_id["Title"]
    set_child(title.find(w("pPr")), "spacing", before="0", after="140", line="264", lineRule="auto")
    set_font(title.find(w("rPr")), "36")
    heading = styles_by_id["Heading1"]
    set_child(heading.find(w("pPr")), "spacing", before="200", after="80")
    heading_font = heading.find(w("rPr"))
    set_font(heading_font, "24")
    set_child(heading_font, "color", val="000000")
    heading_font.insert(1, ET.Element(w("b")))

    meta = add_style(styles, "Paper Meta", "paragraph", "BodyText")
    set_child(meta, "jc", val="center")
    for name, base in [("Question Stem", "BodyText"), ("Formula Label", "Compact"), ("Paper Figure", "BodyText")]:
        paragraph = add_style(styles, name, "paragraph", base)
        set_child(paragraph, "keepNext")
        if name == "Paper Figure":
            set_child(paragraph, "jc", val="center")
    answer = add_style(styles, "Answer Space", "paragraph", "BodyText")
    set_child(answer, "spacing", before="0", after="0", line="560", lineRule="atLeast")
    fallback = add_style(styles, "LaTeX Fallback", "character", "DefaultParagraphFont")
    set_child(fallback, "b")
    set_child(fallback, "color", val="9C2424")

    table = styles_by_id["Table"]
    table.remove(table.find("w:tblStylePr", NS))


def make_reference(output):
    default = subprocess.check_output(["pandoc", "--print-default-data-file=reference.docx"])
    with ZipFile(io.BytesIO(default)) as source, ZipFile(output, "w") as target:
        styles = ET.fromstring(source.read("word/styles.xml"))
        style_exam(styles)
        document = ET.fromstring(source.read("word/document.xml"))
        section = document.find("w:body/w:sectPr", NS)
        set_child(section, "pgSz", **PAGE_SIZE)
        set_child(section, "pgMar", **PAGE_MARGINS, header="567", footer="567", gutter="0")
        replacements = {"word/styles.xml": styles, "word/document.xml": document}
        for entry in source.infolist():
            content = source.read(entry)
            if entry.filename in replacements:
                content = ET.tostring(replacements[entry.filename], encoding="utf-8", xml_declaration=True)
            target.writestr(entry, content)
