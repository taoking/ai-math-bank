"""Offline tests with small synthetic inputs and fake API responses."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import pymupdf

from client import Cooldown, Transport, decode_answer, execute, key_from, load_json
from latex import formulas, lcs, normalize
from protocol import validate
from routes import Job, assemble_pdf, assemble_word, pdf_jobs, strip_source, validate_refs, word_jobs
from run import batch_outputs
from score import box_overlap, pdf_pair, score_sample, word_pair

BASIC = {
    "kind": "填空", "number": None, "points": None, "source": [], "chapter": None,
    "tags": [], "doubts": [], "options": [], "subquestions": [],
}
LINK = {"A": 300, "B": 400}
CONFIG = {"service": "Fake", "endpoint": "https://example.invalid/api", "max_tokens": LINK}
MODEL = {"id": "fake"}
FORMULA = {"type": "formula", "id": "f0001", "latex": r"\frac{1}{2}", "status": "ok"}
IMAGE = {"type": "image", "id": "i001"}


def paragraph(number, *items):
    return {"number": number, "list_label": None, "table_path": [], "items": list(items)}


def text(value):
    return {"type": "text", "text": value}


STREAM = {"paragraphs": [paragraph(1, text("【21年附中期中】求 "), FORMULA),
                         paragraph(2, IMAGE), paragraph(3, text("下一个段落"))],
          "images": {"i001": {"path": "images/i001.png"}}}
WORD = {**BASIC, "paragraphs": [1, 2], "stem": [[1, 1]], "images": ["i001"]}
PAGE = {**BASIC, "kind": "解答", "stem": r"如图求 $\frac{1}{2}$。", "images": [[10, 20, 50, 80]],
        "first": "如图求1/2", "last": "末尾22", "from_previous": False, "to_next": False}
JOB = Job("A", "fixture", 1, [], (1, 2), (1, 3))


def envelope(content):
    return json.dumps({"model": "fake", "usage": {"prompt_tokens": 10, "completion_tokens": 5,
                        "total_tokens": 15}, "choices": [{"finish_reason": "stop",
                        "message": {"content": content}}]}).encode()


def answer(*questions):
    return json.dumps({"questions": list(questions)}, ensure_ascii=False)


def gold_word(span=(1, 2), formula_ids=("f0001",), image_ids=("i001",)):
    return {"questions": [{**BASIC, "id": "question-1", "pages": [1, 1], "paragraphs": list(span),
                          "formula_ids": list(formula_ids), "images": [{"id": i} for i in image_ids]}]}


class ProtocolTest(unittest.TestCase):
    def test_exact_schema_and_documented_display_alias(self):
        self.assertEqual(validate(answer({**WORD, "images": ["Ii001"]}), "A"), [WORD])
        for invalid in ("prose" + answer(WORD), answer({**WORD, "images": ["f0001"]}),
                        answer({**WORD, "extra": True}), '{"questions":[],"questions":[]}'):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                validate(invalid, "A")

    def test_word_assembly_keeps_formula_and_picture_ids(self):
        q = {**WORD, "stem": [[1, "1.1"], [1, "1.2"]]}
        validate_refs([q], JOB, STREAM)
        assembled = assemble_word(q, JOB, STREAM)
        self.assertEqual(assembled["stem"][0]["items"], [text("求 "), FORMULA])
        self.assertEqual(assembled["images"], [{"id": "i001", "path": "images/i001.png"}])
        self.assertEqual(assembled["content"][0], STREAM["paragraphs"][0])
        self.assertEqual(strip_source([text("保留【3】这一记号")]), [text("保留【3】这一记号")])

    def test_replay_drops_entire_failed_segment_and_prefers_valid_retry(self):
        invalid = {**WORD, "stem": [[3, 3]]}
        failed_response = envelope(answer(WORD, invalid))
        diagnostic = {}
        self.assertIsNone(decode_answer(failed_response, JOB, STREAM, diagnostic))
        self.assertTrue(diagnostic["schema_ok"])
        self.assertEqual(diagnostic["status"], "references")
        for second, expected in ((failed_response, 0), (envelope(answer(WORD)), 1)):
            with self.subTest(expected=expected), TemporaryDirectory() as directory:
                path = Path(directory)
                pdf = path / "source.pdf"
                pdf.write_bytes(b"fixture")
                folder = path / "full" / MODEL["id"]
                folder.mkdir(parents=True)
                attempts = []
                for index, response in enumerate((failed_response, second), 1):
                    name = f"response-{index}.raw"
                    (folder / name).write_bytes(response)
                    attempts.append({"http": 200, "raw_file": name, "status": "references", "started_utc": str(index)})
                run = {"service": "Fake", "model": MODEL["id"], "sample": JOB.sample,
                       "route": "A", "unit": JOB.unit, "questions": [WORD], "attempts": attempts}
                stream = {**STREAM, "source": {"sha256": "fixture"}}
                batch_outputs(path, {JOB.sample: (stream, pdf)}, {"models": [MODEL]}, [(JOB, MODEL["id"], run)])
                questions = load_json(path / "assembled" / MODEL["id"] / "slices-fixture-A.json")
                count, _ = score_sample(gold_word(), questions, stream, "A")
                self.assertEqual(len(questions), expected)
                self.assertEqual(count.get("boundary_ok", 0), expected)
                if not expected:
                    self.assertIsNone(run["questions"])
                    self.assertEqual(count["formula_total"], 1)
                    self.assertEqual(count.get("formula_ok", 0), 0)

    def test_word_jobs_central_segments_cover_all_source(self):
        jobs = list(word_jobs("fixture", STREAM, {"core_paragraphs": 2, "overlap_paragraphs": 1}))
        self.assertEqual([(j.focus, j.visible) for j in jobs], [((1, 2), (1, 3)), ((3, 3), (2, 3))])
        prompt = jobs[0].messages[0]["content"]
        material = jobs[0].messages[-1]["content"]
        self.assertIn('填题内所有关联图片的原始 ID，如 ["i001"]', prompt)
        self.assertIn("Ff0001=", material)
        self.assertIn("「i001」", material)
        self.assertNotIn("Ii001", material)


class WordScoringTest(unittest.TestCase):
    def test_empty_parsed_stem_gets_no_credit_even_if_span_matches(self):
        stream = {**STREAM, "paragraphs": [paragraph(1, text("【21年附中期中】  ")),
                                          *STREAM["paragraphs"][1:]]}
        for refs in ([], [[1, 1]]):
            with self.subTest(refs=refs):
                q = assemble_word({**WORD, "stem": refs}, JOB, stream)
                counts, details = score_sample(gold_word(formula_ids=()), [q], stream, "A")
                self.assertEqual(counts["empty_stems"], 1)
                self.assertEqual(counts.get("boundary_ok", 0), 0)
                self.assertEqual(counts.get("image_ok", 0), 0)
                self.assertFalse(details[0]["matched"])

    def test_only_structured_formula_and_picture_references_score(self):
        option_formula = {**FORMULA, "id": "f0002"}
        subquestion_formula = {**FORMULA, "id": "f0003"}
        stream = {**STREAM, "paragraphs": [*STREAM["paragraphs"][:2],
                                          paragraph(3, option_formula, subquestion_formula)]}
        q = {**WORD, "paragraphs": [1, 3], "stem": [[1, "1.1"]], "images": [],
             "options": [{"label": "A", "content": [["3.1", "3.1"]]}],
             "subquestions": [{"label": "1", "content": [["3.2", "3.2"]]}]}
        gold = gold_word((1, 3), ("f0001", "f0002", "f0003"))
        validate_refs([q], JOB, stream)
        omitted = assemble_word(q, JOB, stream)
        counts, _ = score_sample(gold, [omitted], stream, "A")
        self.assertEqual(counts["boundary_ok"], 1)
        self.assertEqual((counts["formula_ok"], counts["formula_total"]), (2, 3))
        self.assertEqual((counts["image_ok"], counts["image_total"]), (0, 1))
        for declared in (False, True):
            with self.subTest(declared=declared):
                q["images"] = ["i001"] if declared else []
                q["stem"] = [[1, 1]] if declared else [[1, 2]]
                counts, _ = score_sample(gold, [assemble_word(q, JOB, stream)], stream, "A")
                self.assertEqual(counts["formula_ok"], 3)
                self.assertEqual(counts["image_ok"], 1)
                self.assertEqual(counts["image_declared_ok"], int(declared))

    def test_blank_trim_and_failed_owner_window(self):
        stream = {**STREAM, "paragraphs": [*STREAM["paragraphs"][:2], paragraph(3, text(" \t"))]}
        q = assemble_word({**WORD, "paragraphs": [1, 3]}, JOB, stream)
        counts, _ = score_sample(gold_word(), [q], stream, "A")
        self.assertEqual(counts["boundary_ok"], 0)
        self.assertEqual(counts["boundary_trimmed_ok"], 1)
        q["focus"] = [2, 3]
        counts, _ = score_sample(gold_word(), [q], stream, "A")
        self.assertEqual(counts["matched"], 0)


class TransportTest(unittest.TestCase):
    def test_429_then_schema_failure_then_success_and_resume(self):
        responses = iter([(429, {"Retry-After": "5"}, b"limited"),
                          (200, {}, envelope(answer({**WORD, "extra": "invalid"}))),
                          (200, {}, envelope(answer(WORD)))])
        posted, delays = [], []
        time = 0

        def transport(body):
            posted.append(json.loads(body))
            return next(responses)

        def pause(seconds):
            nonlocal time
            delays.append(seconds)
            time += seconds

        cooldown = Cooldown(clock=lambda: time, pause=pause)
        with TemporaryDirectory() as directory:
            path = Path(directory)
            args = (JOB, MODEL, STREAM, CONFIG, path, transport, cooldown)
            result = execute(*args, pause=pause)
            self.assertEqual(result["questions"], [WORD])
            self.assertEqual([row["status"] for row in result["attempts"]], ["http-429", "schema", "ok"])
            self.assertEqual(delays, [5])
            self.assertIn("上一份输出未通过校验", posted[2]["messages"][-1]["content"])
            self.assertEqual(len(list(path.glob("*.raw"))), 3)
            self.assertEqual(execute(*args, pause=pause)["questions"], [WORD])
            self.assertEqual(len(posted), 3)

    def test_schema_retried_once_and_unauthorized_never_retried(self):
        for status, expected in [(200, 2), (401, 1)]:
            with self.subTest(status=status), TemporaryDirectory() as directory:
                transport = lambda _: (status, {}, envelope("invalid JSON"))
                state = execute(JOB, MODEL, STREAM, CONFIG, Path(directory), transport, Cooldown(),
                                pause=lambda _: None)
                self.assertEqual(len(state["attempts"]), expected)
                self.assertIsNone(state["questions"])

    def test_credential_redaction_and_env_precedence(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "auth"
            path.write_text("api_key:fake-disk-key\n")
            with patch.dict("os.environ", {"TOKENHUB_API_KEY": ""}):
                self.assertEqual(key_from(path), "fake-disk-key")
            with patch.dict("os.environ", {"TOKENHUB_API_KEY": "fake-env-key"}):
                self.assertEqual(key_from(path), "fake-env-key")
        transport = Transport("https://example.invalid", "fake-env-key")
        self.assertEqual(transport.redact(b"bad key fake-env-key"), b"bad key [REDACTED]")


class PDFTest(unittest.TestCase):
    def test_render_sends_data_url_and_previous_bottom(self):
        with TemporaryDirectory() as directory:
            path = Path(directory)
            pdf = path / "fixture.pdf"
            with pymupdf.open() as doc:
                for i in range(2):
                    doc.new_page().insert_text((50, 100), f"Page {i + 1}")
                doc.save(pdf)
            jobs = list(pdf_jobs("fixture", pdf, path, {"dpi": 72, "previous_page_fraction": 0.25,
                                                       "pdf_pages": {"fixture": "all"}}))
            images = [m["image_url"]["url"] for m in jobs[1].messages[1]["content"] if m["type"] == "image_url"]
            self.assertEqual(len(images), 2)
            self.assertTrue(all(image.startswith("data:image/png;base64,iVBOR") for image in images))
            self.assertTrue((path / "fixture-page-01-tail.png").exists())

    def test_cross_page_stitch_and_rough_boxes(self):
        pieces = assemble_pdf({1: [{**PAGE, "to_next": True}],
                               2: [{**PAGE, "from_previous": True, "last": "最终的末尾22"}]})
        self.assertEqual(len(pieces), 1)
        self.assertEqual(pieces[0]["pages"], [1, 2])
        self.assertEqual(pieces[0]["last"], "最终的末尾22")
        self.assertEqual([i["page"] for i in pieces[0]["images"]], [1, 2])
        self.assertGreater(box_overlap([10, 20, 50, 80], [5, 15, 52, 85]), 0)
        self.assertEqual(box_overlap([10, 20, 50, 80], [0, 0, 1000, 1000]), 0)

    def test_strict_boundaries_on_both_routes(self):
        self.assertEqual(word_pair({"paragraphs": [1, 2]}, WORD), (2, True))
        self.assertFalse(word_pair({"paragraphs": [1, 3]}, WORD)[1])
        gold = {"pages": [1, 1], "first_anchor": "如图求1/2", "last_anchor": "最终末尾22",
                "last_diagram": False, "number": None}
        q = {**PAGE, "pages": [1, 1]}
        self.assertTrue(pdf_pair(gold, q)[1])
        self.assertFalse(pdf_pair(gold, {**q, "last": "另一个段落"})[1])


class FormulaTest(unittest.TestCase):
    def test_pdf_variant_excludes_only_choice_standalone_parentheses(self):
        stream = {"paragraphs": [paragraph(1, FORMULA, {**FORMULA, "id": "f0002", "latex": "("},
                                                        {**FORMULA, "id": "f0003", "latex": r"\left)"},
                                                        {**FORMULA, "id": "f0004", "latex": "(x)"})]}
        for kind, expected in (("选择", 2), ("解答", 4)):
            with self.subTest(kind=kind):
                q = {**PAGE, "pages": [1, 1], "stem": r"如图求 $\frac{1}{2}$ 和 $(x)$。", "images": []}
                gold = {**q, "kind": kind, "id": "question-1", "first_anchor": PAGE["first"],
                        "last_anchor": PAGE["last"], "last_diagram": False,
                        "formula_ids": ["f0001", "f0002", "f0003", "f0004"]}
                counts, _ = score_sample({"questions": [gold], "pages": [1]}, [q], stream, "B")
                self.assertEqual((counts["formula_ok"], counts["formula_total"]), (2, 4))
                self.assertEqual((counts["formula_no_choice_parens_ok"],
                                  counts["formula_no_choice_parens_total"]), (2, expected))

    def test_latex_equivalences_and_order(self):
        equivalents = [
            (r"\left|x\right|", "|x|"), (r"\frac{1}{2}", r"\dfrac12"),
            (r"30^{\circ}", "30°"), (r"30^\circ", "30^{∘}"), (r"A^{\prime}", "A′"),
            (r"\triangle ABC\cong\triangle DEF", "ΔABC≌△DEF"),
            (r"\angle A\perp BC\parallel DE\backsim F", "∠A⊥BC∥DE∽F"),
            (r"\overset{\frown}{AB}", r"\widehat{AB}"), (r"x_1^{2}", "x₁²"),
        ]
        for a, b in equivalents:
            with self.subTest(a=a, b=b):
                self.assertEqual(normalize(a), normalize(b))
        self.assertNotEqual(normalize(r"\Delta x"), normalize(r"\triangle x"))
        self.assertNotEqual(normalize(r"\frac{1}{2}"), normalize(r"\frac{2}{1}"))
        self.assertEqual(formulas(r"$x$ $$y$$ \(z\) \[w\]"), ["x", "y", "z", "w"])
        self.assertEqual(lcs(["x", "x", "y"], ["x", "y", "x"]), 2)


if __name__ == "__main__":
    unittest.main()
