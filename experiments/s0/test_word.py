"""Small regression fixtures for formula failure isolation and WMF cleanup."""
import csv
from io import BytesIO
from pathlib import Path
from struct import pack, unpack_from
from tempfile import TemporaryDirectory
import unittest
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from mtef import Record, render, to_latex
from run_word import Content, NS, render_previews, write_formulas
from wmf import EMPTY_WMF, clean_docx, clean_wmf


def native_char(character):
    # MTEF 5 header, LINE, CHAR (MTCode), followed by two END records.
    data = b"\x05\x01\x00\x06\x05DSMT6\x00\x00\x01\x00\x02\x00\x83"
    data += pack("<H", ord(character)) + b"\x00\x00"
    return pack("<HHHHI", 28, 0, 0, 0, len(data)) + bytes(16) + data


def wmf_record(function, parameters=b""):
    return pack("<IH", 3 + len(parameters) // 2, function) + parameters


class FormulaConversion(unittest.TestCase):
    def test_unknown_mtcodes_are_recorded_and_next_formula_runs(self):
        unknown = "≃θλΩ√"
        eqs = {f"word/{index}.bin": native_char(char)
               for index, char in enumerate(unknown + "xπ", 1)}
        body = ET.Element(f'{{{NS["w"]}}}body')
        paragraph = ET.SubElement(body, f'{{{NS["w"]}}}p')
        relationships = ET.Element("Relationships")
        for index in range(1, len(eqs) + 1):
            rel = f"rId{index}"
            ET.SubElement(relationships, "Relationship", Id=rel, Target=f"{index}.bin")
            element = ET.SubElement(paragraph, f'{{{NS["w"]}}}object')
            ET.SubElement(element, f'{{{NS["o"]}}}OLEObject', {f'{{{NS["r"]}}}id': rel})
        package = BytesIO()
        with ZipFile(package, "w") as docx:
            docx.writestr("word/_rels/document.xml.rels", ET.tostring(relationships))
            docx.writestr("word/numbering.xml", "<numbering/>")
            docx.writestr("word/styles.xml", "<styles/>")
        with TemporaryDirectory() as directory, ZipFile(package) as docx:
            output = Path(directory)
            content = Content(docx, None, eqs, output)
            content.walk(body)
            failures = write_formulas(output / "formulas.csv", content.formulas)
            with (output / "formulas.csv").open() as file:
                rows = list(csv.DictReader(file))
        expected = {}
        for index, char in enumerate(unknown, 1):
            fid = f"f{index:04d}"
            reason = f"unsupported-character-U+{ord(char):04X}"
            expected[reason] = [fid]
            self.assertEqual(rows[index - 1], {
                "id": fid, "latex": "", "status": "failed", "failure_reason": reason,
            })
        self.assertEqual(failures, expected)
        self.assertEqual([p["status"] for p in rows[-2:]], ["ok", "ok"])
        self.assertEqual([p["latex"] for p in rows[-2:]], ["x", r"\pi"])

    def test_geometry_mtcodes(self):
        for symbol, latex in {"≌": r"\cong", "≅": r"\cong", "⊥": r"\perp",
                              "∽": r"\backsim", "∠": r"\angle", "△": r"\triangle",
                              "∥": r"\parallel", "°": r"{}^{\circ}"}.items():
            with self.subTest(symbol=symbol):
                self.assertEqual(to_latex(native_char(symbol)), latex)

    def test_geometry_depends_on_record_context(self):
        def chars(text):
            return tuple(Record(2, (ord(ch), 131, None)) for ch in text)

        self.assertEqual(render(chars("ΔABC")), r"\triangle ABC")
        self.assertEqual(render(chars("Δ=b")), r"\Delta =b")
        subscript = Record(3, (27, 0, 0), (Record(1, (), chars("1")), Record(1)))
        vertices = tuple(record for ch in "ABC" for record in (*chars(ch), subscript))
        self.assertEqual(render((*chars("Δ"), *vertices)), r"\triangle A_{1}B_{1}C_{1}")
        for degree in "°∘":
            superscript = Record(3, (28, 0, 0), (Record(1), Record(1, (), chars(degree))))
            self.assertEqual(render((*chars("30"), superscript)), r"30^{\circ}")
        self.assertEqual(render(chars("30°")), r"30^{\circ}")
        self.assertEqual(render(chars("f∘g")), r"f\circ g")


class WmfCleanup(unittest.TestCase):
    def test_remove_only_the_overflowing_comment(self):
        valid = wmf_record(0x0626, pack("<HH", 15, 2) + b"ok")
        invalid = wmf_record(0x0626, pack("<HH", 15, 0x2C1A) + bytes(26))
        other_escape = wmf_record(0x0626, pack("<HH", 1, 2) + bytes(2))
        end = wmf_record(0)
        records = valid + invalid + other_escape + end
        header = pack("<HHHIHIH", 1, 9, 0x0300, 9 + len(records) // 2, 0, 18, 0)
        cleaned, count = clean_wmf(header + records)
        self.assertEqual(count, 1)
        self.assertEqual(cleaned[18:], valid + other_escape + end)
        self.assertEqual(unpack_from("<I", cleaned, 6)[0], len(cleaned) // 2)
        self.assertEqual(unpack_from("<I", cleaned, 12)[0], len(valid) // 2)
        self.assertEqual(clean_wmf(cleaned), (cleaned, 0))

    def test_bad_wmf_does_not_stop_cleanup_or_reach_draw(self):
        with TemporaryDirectory() as directory:
            out = Path(directory)
            source, dest = out / "original.docx", out / "cleaned.docx"
            bad, good = "word/media/bad.wmf", "word/media/good.wmf"
            with ZipFile(source, "w") as package:
                package.writestr(bad, b"bad")
                package.writestr(good, EMPTY_WMF)
                package.writestr("word/embeddings/object.bin", b"equation")
            changed, invalid = clean_docx(source, dest, {bad, good})
            self.assertEqual(changed, {})
            self.assertEqual(invalid, {bad: "Truncated WMF header"})
            with ZipFile(dest) as package:
                self.assertEqual(package.read(bad), EMPTY_WMF)
                self.assertEqual(package.read(good), EMPTY_WMF)
                self.assertEqual(package.read("word/embeddings/object.bin"), b"equation")

            # No Office instance is needed since a known-bad source is never sent to Draw.
            previews = render_previews([{"id": "f0001", "preview_source": "bad.wmf",
                                         "preview_failure_reason": invalid[bad]}],
                                       None, out, phase="cleaned")
            self.assertEqual(previews, {"nonwhite": [], "blank": [], "missing": ["f0001"]})


if __name__ == "__main__":
    unittest.main()
