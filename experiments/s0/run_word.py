"""Run the S0a Word route on a WPS sample."""
import argparse
import csv
from collections import Counter
import hashlib
from io import BytesIO
import json
from pathlib import Path
import posixpath
import shutil
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import olefile
from PIL import Image, ImageChops
import pymupdf

from mtef import MtefError, to_latex
from office import Office
from raster import OriginalImages
from wmf import clean_docx

HERE = Path(__file__).resolve().parent
SAMPLE = HERE.parents[1] / "samples" / "7期中药卷--2026年.doc"
NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "o": "urn:schemas-microsoft-com:office:office",
    "v": "urn:schemas-microsoft-com:vml",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "m": "http://schemas.openxmlformats.org/officeDocument/2006/math",
}


def q(prefix, name):
    return f"{{{NS[prefix]}}}{name}"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def native_streams(ole):
    return [ole.openstream(path).read() for path in ole.listdir() if path[-1] == "Equation Native"]


def embedded_equations(docx):
    by_part = {}
    for name in docx.namelist():
        if name.startswith("word/embeddings/") and name.endswith(".bin"):
            with olefile.OleFileIO(BytesIO(docx.read(name))) as ole:
                streams = native_streams(ole)
                if len(streams) != 1:
                    raise ValueError(f"Expected one Equation Native stream in {name}")
                by_part[name] = streams[0]
    return by_part


class ParagraphStyles:
    def __init__(self, document):
        root = ET.fromstring(document.read("word/styles.xml"))
        self.styles = {
            e.get(q("w", "styleId")): e for e in root.findall("w:style", NS)
            if e.get(q("w", "type")) == "paragraph"
        }
        self.default = next((key for key, style in self.styles.items()
                             if style.get(q("w", "default")) in ("1", "true")), None)

    def metadata(self, paragraph):
        ref = paragraph.find("w:pPr/w:pStyle", NS)
        style_id = self.default if ref is None else ref.get(q("w", "val"))
        outline = paragraph.find("w:pPr/w:outlineLvl", NS)
        key = style_id
        seen = set()
        while outline is None and key in self.styles and key not in seen:
            seen.add(key)
            style = self.styles[key]
            outline = style.find("w:pPr/w:outlineLvl", NS)
            parent = style.find("w:basedOn", NS)
            key = parent.get(q("w", "val")) if parent is not None else None
        value = int(outline.get(q("w", "val"))) if outline is not None else 9
        return {"style": style_id, "outline_level": value + 1 if 0 <= value < 9 else None}


class Numbering:
    def __init__(self, document):
        root = ET.fromstring(document.read("word/numbering.xml"))
        self.abstract = {e.get(q("w", "abstractNumId")): e for e in root.findall("w:abstractNum", NS)}
        self.instances = {e.get(q("w", "numId")): e for e in root.findall("w:num", NS)}
        self.counters = Counter()

    def label(self, paragraph):
        ref = paragraph.find("w:pPr/w:numPr/w:numId", NS)
        if ref is None or ref.get(q("w", "val")) == "0":
            return None
        num_id = ref.get(q("w", "val"))
        instance = self.instances[num_id]
        abstract = instance.find("w:abstractNumId", NS).get(q("w", "val"))
        level = paragraph.find("w:pPr/w:numPr/w:ilvl", NS).get(q("w", "val"))
        style = self.abstract[abstract].find(f"w:lvl[@w:ilvl='{level}']", NS)
        format_name = style.find("w:numFmt", NS).get(q("w", "val"))
        template = style.find("w:lvlText", NS).get(q("w", "val"))
        if "%" not in template:
            return template
        key = (num_id, level)
        value = self.counters[key] + int(style.find("w:start", NS).get(q("w", "val")))
        self.counters[key] += 1
        if format_name in ("upperLetter", "lowerLetter") and 1 <= value <= 26:
            letter = chr(ord("A") + value - 1)
            value = letter if format_name == "upperLetter" else letter.lower()
        elif format_name != "decimal":
            raise ValueError(f"Unsupported list format: {format_name}")
        return template.replace(f"%{int(level) + 1}", str(value))


class Content:
    def __init__(self, docx, original_images, equations, output):
        self.docx = docx
        root = ET.fromstring(docx.read("word/_rels/document.xml.rels"))
        self.parts = {
            e.get("Id"): posixpath.normpath(posixpath.join("word", e.get("Target")))
            for e in root if e.get("TargetMode") != "External"
        }
        self.numbering = Numbering(docx)
        self.styles = ParagraphStyles(docx)
        self.original_images = original_images
        self.equations = equations
        self.output = output
        self.paragraphs, self.formulas, self.images = [], [], {}
        self.equation_refs = Counter()
        self.image_refs = Counter()
        self.preview_parts = {}
        self.tables = 0
        for name in ("images", "previews"):
            (output / name).mkdir()

    def formula(self, node):
        ole = node.find(".//o:OLEObject", NS)
        preview = node.find(".//v:imagedata", NS)
        part = self.parts[ole.get(q("r", "id"))]
        self.equation_refs[part] += 1
        native = self.equations[part]
        fid = f"f{len(self.formulas) + 1:04d}"
        item = {"type": "formula", "id": fid, "latex": None, "status": "failed",
                "failure_reason": None, "preview_source": None, "preview_png": None}
        try:
            item.update(latex=to_latex(native), status="ok")
        except MtefError as error:
            item["failure_reason"] = str(error)
        if preview is not None:
            target = self.parts[preview.get(q("r", "id"))]
            path = f"previews/{fid}{Path(target).suffix.lower()}"
            (self.output / path).write_bytes(self.docx.read(target))
            item["preview_source"] = path
            self.preview_parts[fid] = target
        self.formulas.append(item)
        return item

    def picture(self, node):
        blip = node.find(".//a:blip", NS)
        part = self.parts[blip.get(q("r", "embed"))]
        self.image_refs[part] += 1
        payload, ext, metadata = self.original_images.pop(self.docx.read(part))
        iid = f"i{len(self.images) + 1:03d}"
        path = f"images/{iid}{ext}"
        (self.output / path).write_bytes(payload)
        crop = node.find(".//a:srcRect", NS)
        self.images[iid] = {
            "path": path, **metadata, "docx_part": part,
            "placement": "anchor" if node.find("wp:anchor", NS) is not None else "inline",
            "crop": {edge: int(crop.get(edge, "0")) if crop is not None else 0 for edge in "ltrb"},
        }
        return {"type": "image", "id": iid}

    def inline(self, element, underline=False, bold=False):
        tag = element.tag
        if tag == q("w", "r"):
            prop = element.find("w:rPr/w:u", NS)
            underline = prop is not None and prop.get(q("w", "val"), "single") != "none"
            prop = element.find("w:rPr/w:b", NS)
            bold = prop is not None and prop.get(q("w", "val")) not in ("0", "false", "off")
        elif tag == q("w", "rPr") or tag == q("w", "pPr"):
            return
        elif tag == q("w", "object"):
            yield self.formula(element)
            return
        elif tag == q("w", "drawing"):
            yield self.picture(element)
            return
        elif tag == q("w", "pict") or tag == q("m", "oMath"):
            raise ValueError(f"Unhandled inline element: {tag}")
        elif tag in (q("w", "t"), q("w", "tab"), q("w", "br"), q("w", "cr"),
                     q("w", "noBreakHyphen")):
            value = {
                q("w", "tab"): "\t", q("w", "br"): "\n", q("w", "cr"): "\n",
                q("w", "noBreakHyphen"): "‑",
            }.get(tag, element.text)
            if value:
                item = {"type": "text", "text": value}
                if underline:
                    item["underline"] = True
                if bold:
                    item["bold"] = True
                yield item
            return

        for child in element:
            yield from self.inline(child, underline, bold)

    def paragraph(self, element, table_path):
        result = {"number": len(self.paragraphs) + 1,
                  "table_path": table_path, "list_label": self.numbering.label(element),
                  **self.styles.metadata(element),
                  "items": []}
        items = result["items"]
        for item in self.inline(element):
            if (items and item["type"] == items[-1]["type"] == "text"
                    and item.get("underline") == items[-1].get("underline")
                    and item.get("bold") == items[-1].get("bold")):
                items[-1]["text"] += item["text"]
            else:
                items.append(item)
        self.paragraphs.append(result)

    def walk(self, container, table_path=()):
        for element in container:
            if element.tag == q("w", "p"):
                self.paragraph(element, table_path)
            elif element.tag == q("w", "tbl"):
                self.tables += 1
                table = self.tables
                for row_number, row in enumerate(element.findall("w:tr", NS), 1):
                    for cell_number, cell in enumerate(row.findall("w:tc", NS), 1):
                        self.walk(cell, (*table_path, (table, row_number, cell_number)))

    def validate(self):
        if self.equation_refs != Counter(self.equations.keys()):
            raise ValueError("Body references do not match the embedded Equation Native streams")
        if len(self.images) != self.original_images.total:
            raise ValueError("Body image count does not match the original image stream inventory")


def render_previews(formulas, office, stage, *, phase, save_crops=False):
    directory = stage / f"preview-render-{phase}"
    directory.mkdir()
    crops = stage / "previews/png"
    if save_crops:
        crops.mkdir()
    vectors = []
    for item in formulas:
        if item["preview_source"] is not None and "preview_failure_reason" not in item:
            source = stage / item["preview_source"]
            if source.suffix in (".wmf", ".emf"):
                vectors.append(source)

    log_path = stage / "preview-conversion.log"
    with log_path.open("a", encoding="utf-8") as log:
        log.write(f"\n{phase}\n")
        for start in range(0, len(vectors), 100):
            log.write(office.convert(vectors[start:start + 100], "png:draw_png_Export", directory, check=False))

    results = {"nonwhite": [], "blank": [], "missing": []}
    for item in formulas:
        fid = item["id"]
        if item["preview_source"] is None or "preview_failure_reason" in item:
            results["missing"].append(fid)
            continue
        source = stage / item["preview_source"]
        raster = directory / f"{fid}.png" if source.suffix in (".wmf", ".emf") else source
        if not raster.is_file():
            results["missing"].append(fid)
            continue
        with Image.open(raster) as raw:
            rgba = raw.convert("RGBA")
        white = Image.new("RGBA", rgba.size, "white")
        image = Image.alpha_composite(white, rgba).convert("RGB")
        bounds = ImageChops.difference(image, white.convert("RGB")).getbbox()
        if bounds is None:
            results["blank"].append(fid)
        else:
            results["nonwhite"].append(fid)
            if save_crops:
                path = crops / f"{fid}.png"
                image.crop(bounds).save(path)
                item["preview_png"] = path.relative_to(stage).as_posix()
    shutil.rmtree(directory)
    return results


def write_formulas(path, formulas):
    failures = {}
    with path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        fields = ("id", "latex", "status", "failure_reason")
        writer.writerow(fields)
        for item in formulas:
            writer.writerow([item[key] for key in fields])
            if item["status"] == "failed":
                failures.setdefault(item["failure_reason"], []).append(item["id"])
    return failures


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run(sample, stage, office):
    timings = {}

    def timed(key, operation):
        start = perf_counter()
        result = operation()
        timings[key] = round(perf_counter() - start, 3)
        return result

    def convert(source, target, destination):
        log = office.convert([source], target, stage)
        output = stage / source.with_suffix(destination.suffix).name
        if not output.is_file():
            raise RuntimeError(f"LibreOffice did not produce {destination.name}: {log}")
        output.rename(destination)

    converted = stage / "converted.docx"
    cleaned = stage / "preview-cleaned.docx"
    timed("doc_to_docx", lambda: convert(sample, "docx:Office Open XML Text", converted))
    timed("doc_to_baseline_pdf", lambda: convert(sample, "pdf:writer_pdf_Export", stage / "comparison-original.pdf"))

    def render_pages():
        directory = stage / "pages"
        directory.mkdir()
        with pymupdf.open(stage / "comparison.pdf") as pdf:
            for index, page in enumerate(pdf, 1):
                page.get_pixmap(dpi=150, alpha=False).save(directory / f"page-{index:02d}.png")
            return len(pdf)

    def extract():
        with olefile.OleFileIO(sample) as original, ZipFile(converted) as docx:
            before = Counter(map(digest, native_streams(original)))
            equations = embedded_equations(docx)
            after = Counter(map(digest, equations.values()))
            if before != after:
                raise ValueError(f"Equation Native mismatch: source {sum(before.values())}, "
                                 f"converted {sum(after.values())}, identical {sum((before & after).values())}")
            body = ET.fromstring(docx.read("word/document.xml")).find("w:body", NS)
            result = Content(docx, OriginalImages(original), equations, stage)
            result.walk(body)
            result.validate()
            return before, after, result

    before, after, content = timed("extract", extract)
    def clean_package():
        changed, invalid = clean_docx(converted, cleaned, set(content.preview_parts.values()))
        with ZipFile(cleaned) as docx:
            if Counter(map(digest, embedded_equations(docx).values())) != after:
                raise ValueError("Cleaning previews changed Equation Native streams")
        return changed, invalid

    changes, invalid = timed("clean_wmf", clean_package)
    invalid_previews = {}
    for item in content.formulas:
        part = content.preview_parts.get(item["id"])
        if part in invalid:
            item["preview_failure_reason"] = invalid[part]
            invalid_previews[item["id"]] = invalid[part]

    raw = timed("raw_preview_png", lambda: render_previews(content.formulas, office, stage, phase="raw"))
    with ZipFile(cleaned) as docx:
        for item in content.formulas:
            part = content.preview_parts.get(item["id"])
            if part in changes:
                (stage / item["preview_source"]).write_bytes(docx.read(part))

    previews = timed("cleaned_preview_png", lambda: render_previews(
        content.formulas, office, stage, phase="cleaned", save_crops=True,
    ))
    timed("cleaned_docx_to_pdf", lambda: convert(cleaned, "pdf:writer_pdf_Export", stage / "comparison.pdf"))
    page_count = timed("pdf_to_png", render_pages)
    with pymupdf.open(stage / "comparison-original.pdf") as pdf:
        baseline_pages = len(pdf)
        baseline_image_draws = sum(len(page.get_image_info()) for page in pdf)
    with pymupdf.open(stage / "comparison.pdf") as pdf:
        comparison_image_draws = sum(len(page.get_image_info()) for page in pdf)
    reference_pages = None
    if sample.with_suffix(".pdf").is_file():
        with pymupdf.open(sample.with_suffix(".pdf")) as reference:
            reference_pages = len(reference)

    write_json(stage / "content-stream.json", {
        "schema_version": 1,
        "source": {"filename": sample.name, "sha256": digest(sample.read_bytes())},
        "paragraphs": content.paragraphs,
        "images": content.images,
    })
    failures = write_formulas(stage / "formulas.csv", content.formulas)
    restored = sorted(set(raw["blank"]) & set(previews["nonwhite"]))
    version = subprocess.check_output([*office.base, "--version"], env=office.env, text=True).strip()
    metrics = {
        "libreoffice": version, "pymupdf": pymupdf.VersionBind,
        "equations_before": sum(before.values()), "equations_after": sum(after.values()),
        "identical_equation_streams": sum((before & after).values()),
        "formulas_total": len(content.formulas),
        "formulas_success": sum(item["status"] == "ok" for item in content.formulas),
        "formulas_failure": sum(map(len, failures.values())), "failures": failures,
        "formulas_with_preview": sum(item["preview_source"] is not None for item in content.formulas),
        "preview_formats": dict(Counter(Path(item["preview_source"]).suffix
                                       for item in content.formulas if item["preview_source"])),
        "wmf_parts_cleaned": len(changes), "wmf_comments_dropped": sum(changes.values()),
        "wmf_previews_cleaned": sum(target in changes for target in content.preview_parts.values()),
        "wmf_invalid_parts": invalid, "wmf_invalid_previews": invalid_previews,
        "previews_before": {key: len(ids) for key, ids in raw.items()},
        "previews_after": {key: len(ids) for key, ids in previews.items()},
        "previews_restored": len(restored), "preview_ids_restored": restored,
        "preview_ids_blank_after": previews["blank"], "preview_ids_missing_after": previews["missing"],
        "failure_png_count": sum(item["status"] == "failed" and item["preview_png"] is not None
                                 for item in content.formulas),
        "paragraphs": len(content.paragraphs), "tables": content.tables,
        "paragraphs_with_outline": sum(p["outline_level"] is not None for p in content.paragraphs),
        "list_labels": sum(p["list_label"] is not None for p in content.paragraphs),
        "images": len(content.images), "docx_image_parts": len(content.image_refs),
        "byte_identical_images_in_docx": sum(m["docx_byte_identical"] for m in content.images.values()),
        "image_placements": dict(Counter(m["placement"] for m in content.images.values())),
        "nonzero_image_crop_rects": sum(any(m["crop"].values()) for m in content.images.values()),
        "comparison_pdf_pages": page_count, "baseline_pdf_pages": baseline_pages,
        "comparison_pdf_image_draws": comparison_image_draws,
        "baseline_pdf_image_draws": baseline_image_draws,
        "reference_pdf_pages": reference_pages,
        "dpi": 150, "timings_seconds": timings,
    }
    write_json(stage / "metrics.json", metrics)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sample", type=Path, nargs="?", default=SAMPLE, help="Input .doc file")
    args = parser.parse_args()
    sample = args.sample.resolve()
    if sample.suffix.lower() != ".doc" or not sample.is_file():
        parser.error(f"Expected an existing .doc file: {sample}")

    out = HERE / "out"
    out.mkdir(exist_ok=True)
    office = Office(out)
    sample_out = out / sample.stem
    if sample_out.is_symlink():
        parser.error(f"Output directory is a symbolic link: {sample_out}")

    with TemporaryDirectory(dir=out, prefix="word-run-") as directory:
        stage = Path(directory)
        run(sample, stage, office)
        sample_out.mkdir(exist_ok=True)
        for source in stage.iterdir():
            target = sample_out / source.name
            if target.is_dir():
                shutil.rmtree(target)
            source.replace(target)
        results = HERE / "results"
        results.mkdir(exist_ok=True)
        shutil.copyfile(sample_out / "formulas.csv", results / f"formulas-{sample.stem}.csv")
    print((sample_out / "metrics.json").read_text(encoding="utf-8"), end="")


if __name__ == "__main__":
    main()
