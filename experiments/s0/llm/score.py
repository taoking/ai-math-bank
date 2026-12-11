"""Score the manually annotated pages against saved, assembled predictions."""
from argparse import ArgumentParser
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from itertools import chain
import json
from math import ceil
import re
import statistics
import unicodedata

from client import dump_json, load_json
from latex import formulas, lcs, normalize
from protocol import SOURCE_MARK
from routes import question_parts, referenced_items
from run import HERE, ROOT

METADATA = ("kind", "number", "points", "source", "chapter", "tags")
ANCHOR_SYMBOLS = {
    r"\angle": "∠", r"\triangle": "△", r"\perp": "⊥", r"\cong": "≌", r"\parallel": "∥",
    r"\backsim": "∽", r"\le": "≤", r"\ge": "≥", r"\ne": "≠", r"\times": "×",
    r"\div": "÷", r"\alpha": "α", r"\beta": "β", r"\circ": "°", r"\sqrt": "√",
}
ANCHOR_KEEP = set("+-×÷*/|=<^>≤≥≠∠△⊥≌∥∽°√")
CHOICE_PARENTHESES = {("(",), (")",)}


def cell(text):
    return "".join(unicodedata.normalize("NFKC", text or "").split())


def anchor_text(text):
    text = SOURCE_MARK.sub("", text)
    tokens = (ANCHOR_SYMBOLS.get(token, token) for token in normalize(text) if not token.startswith("<unparsed"))
    return "".join(t.lower() for t in tokens if len(t) == 1 and (t.isalnum() or t in ANCHOR_KEEP))


def anchor_strength(reference, observed):
    expected = anchor_text(reference)
    candidate = anchor_text(observed)[:120]
    if not expected or not candidate:
        return 0
    length = SequenceMatcher(None, expected, candidate, autojunk=False).find_longest_match().size
    shortest = min(len(expected), len(candidate))
    if shortest <= 3:
        return length if (length == len(candidate) and any(c.isdigit() or c in ANCHOR_KEEP for c in candidate)
                          and length >= 2) else 0
    if length >= min(5, shortest) and length / min(24, shortest) >= 0.60:
        return length
    return 0


def metadata_values(q):
    def source_values(source):
        exam = cell(source["exam"])
        return (cell(source["raw"]), source["year"], cell(source["school"]),
                {"半期": "期中", "期中考试": "期中", "期末考试": "期末"}.get(exam, exam))

    number = cell(q["number"])
    return {"kind": q["kind"], "number": str(int(number)) if number.isdecimal() else number,
            "points": q["points"], "source": tuple(map(source_values, q["source"])),
            "chapter": cell(q["chapter"]), "tags": tuple(map(cell, q["tags"]))}


def intersect(a, b):
    return max(0, min(a[1], b[1]) - max(a[0], b[0]) + 1)


def word_pair(gold, predicted):
    overlap = intersect(gold["paragraphs"], predicted["paragraphs"])
    union = max(gold["paragraphs"][1], predicted["paragraphs"][1]) - min(
        gold["paragraphs"][0], predicted["paragraphs"][0]) + 1
    exact = gold["paragraphs"] == predicted["paragraphs"]
    return (2 if exact else overlap / union, exact)


def has_content(items):
    return any(item["type"] != "text" or item["text"].strip() for item in items)


def trim_blank_span(span, paragraphs):
    def blank(number):
        p = paragraphs[number - 1]
        return not p["list_label"] and not has_content(p["items"])

    first, last = span
    while first < last and blank(first):
        first += 1
    while last > first and blank(last):
        last -= 1
    return first, last


def box_overlap(a, b):
    x1, y1, x2, y2 = a
    u1, v1, u2, v2 = b
    intersection = max(0, min(x2, u2) - max(x1, u1)) * max(0, min(y2, v2) - max(y1, v1))
    target = (x2 - x1) * (y2 - y1)
    observed = (u2 - u1) * (v2 - v1)
    if target and observed and intersection >= 0.5 * target and intersection >= 0.25 * observed:
        return intersection / (target + observed - intersection)
    return 0


def greedy(pairs):
    matched_a, matched_b = set(), set()
    for weight, i, j, extra in sorted(pairs, key=lambda row: (-row[0], row[1], row[2])):
        if weight > 0 and i not in matched_a and j not in matched_b:
            matched_a.add(i)
            matched_b.add(j)
            yield i, j, extra


def matching_images(gold, predicted, route):
    if route == "A":
        present = {image["id"] for image in predicted}
        return sum(image["id"] in present for image in gold)
    pairs = [(box_overlap(a["box"], b["box"]), i, j, None)
             for i, a in enumerate(gold) for j, b in enumerate(predicted) if a["page"] == b["page"]]
    return sum(1 for _ in greedy(pairs))


def pdf_pair(gold, predicted):
    if not intersect(gold["pages"], predicted["pages"]):
        return 0, False
    first = anchor_strength(gold["first_anchor"], predicted["first"]) if gold["pages"][0] == predicted["pages"][0] else 0
    last = anchor_strength(gold["last_anchor"], predicted["last"]) if gold["pages"][1] == predicted["pages"][1] else 0
    stem = anchor_strength(gold["first_anchor"], predicted["stem"][:90])
    equal_number = gold["number"] is not None and cell(gold["number"]) == cell(predicted["number"])
    exact = (first > 0 and last > 0 and gold["pages"] == predicted["pages"]
             and not predicted["from_previous"] and not predicted["to_next"]
             and (not gold["last_diagram"]
                  or matching_images(gold["images"], predicted["images"], "B") == len(gold["images"])))
    # A title-only or repeated end anchor cannot override a more distinctive beginning.
    weight = min(first, 24) * 3 + min(last, 24) + min(stem, 24) + (13 if equal_number else 0)
    if not first and not stem and not equal_number:
        weight = 0
    return weight + (90 if exact else 0), exact


def formula_values(q, route):
    if route == "A":
        return {item["id"]: item["latex"] for item in referenced_items(q) if item["type"] == "formula"}
    return [normalize(value) for text in question_parts(q) for value in formulas(text)]


def without_choice_parentheses(values, kind):
    return [value for value in values if value not in CHOICE_PARENTHESES] if kind == "选择" else values


def prove_gold(gold, stream, manifest_record):
    if (gold["schema_version"] != 1 or gold["source_sha256"] != stream["source"]["sha256"]
            or gold["source_sha256"] != manifest_record["doc_sha256"]
            or gold["pdf_sha256"] != manifest_record["pdf_sha256"]):
        raise ValueError("Gold 与本轮样本的哈希或版本不匹配")
    if not 4 <= len(set(gold["pages"])) <= 6:
        raise ValueError("Gold 应有 4–6 个不同 PDF 页")
    if manifest_record["pdf_pages"] != "all" and not set(gold["pages"]) <= set(manifest_record["pdf_pages"]):
        raise ValueError("Gold 页未纳入 B 路线")
    used = set()
    for q in gold["questions"]:
        start, end = q["paragraphs"]
        if not (1 <= start <= end <= len(stream["paragraphs"])) or any(p in used for p in range(start, end + 1)):
            raise ValueError("Gold 段落重叠或越界")
        if not set(range(q["pages"][0], q["pages"][1] + 1)) <= set(gold["pages"]):
            raise ValueError("Gold 包含未选页中的残题")
        used.update(range(start, end + 1))
        items = list(chain.from_iterable(p["items"] for p in stream["paragraphs"][start - 1:end]))
        if ([i["id"] for i in items if i["type"] == "formula"] != q["formula_ids"]
                or [i["id"] for i in items if i["type"] == "image"] != [i["id"] for i in q["images"]]):
            raise ValueError("Gold 题的公式或图片 ID 与相应原始段落不一致")


def score_sample(gold, predicted, stream, route):
    questions = gold["questions"]
    empty_stems = 0
    if route == "A":
        windows = defaultdict(list)
        for q in questions:
            for page in range(q["pages"][0], q["pages"][1] + 1):
                windows[page].extend(q["paragraphs"])
        predicted = [q for q in predicted if any(intersect(q["paragraphs"], [min(p), max(p)])
                                                 for p in windows.values())]
        observed = len(predicted)
        predicted = [q for q in predicted if any(has_content(p["items"]) for p in q["stem"])]
        empty_stems = observed - len(predicted)

        def pairing(expected, actual):
            if not actual["focus"][0] <= expected["paragraphs"][0] <= actual["focus"][1]:
                return 0, False
            return word_pair(expected, actual)
    else:
        predicted = [q for q in predicted if any(q["pages"][0] <= p <= q["pages"][1] for p in gold["pages"])]
        pairing = pdf_pair
    pairs = [(weight, i, j, exact) for i, q in enumerate(questions) for j, p in enumerate(predicted)
             for weight, exact in [pairing(q, p)]]
    assignments = {i: (j, exact) for i, j, exact in greedy(pairs)}
    word_latex = {item["id"]: item["latex"] for p in stream["paragraphs"] for item in p["items"]
                  if item["type"] == "formula"}
    counts = Counter(gold=len(questions), observed=len(predicted) + empty_stems, matched=len(assignments),
                     empty_stems=empty_stems)
    details = []
    for i, expected in enumerate(questions):
        ids = [key for key in expected["formula_ids"] if word_latex[key] is not None]
        counts["formula_total"] += len(ids)
        counts["formula_word_failed"] += len(expected["formula_ids"]) - len(ids)
        counts["image_total"] += len(expected["images"])
        if route == "B":
            latex_expected = [normalize(word_latex[key]) for key in ids]
            unbracketed = without_choice_parentheses(latex_expected, expected["kind"])
            counts["formula_no_choice_parens_total"] += len(unbracketed)
        if i not in assignments:
            details.append({"gold": expected["id"], "matched": False})
            continue
        j, exact = assignments[i]
        actual = predicted[j]
        counts["boundary_ok"] += int(exact)
        a, b = metadata_values(expected), metadata_values(actual)
        field_ok = {field: int(a[field] == b[field]) for field in METADATA}
        counts.update({field + "_ok": count for field, count in field_ok.items()})
        values = formula_values(actual, route)
        if route == "A":
            formula_ok = sum(key in values and word_latex[key] == values[key] for key in ids)
            paragraphs = stream["paragraphs"]
            trimmed = trim_blank_span(expected["paragraphs"], paragraphs) == trim_blank_span(
                actual["paragraphs"], paragraphs)
            counts["boundary_trimmed_ok"] += int(trimmed)
            declared = set(actual["declared_image_ids"])
            counts["image_declared_ok"] += sum(i["id"] in declared for i in expected["images"])
        else:
            formula_ok = lcs(latex_expected, values)
            counts["formula_no_choice_parens_ok"] += lcs(
                unbracketed, without_choice_parentheses(values, expected["kind"]))
        counts["formula_ok"] += formula_ok
        image_ok = matching_images(expected["images"], actual["images"], route)
        counts["image_ok"] += image_ok
        field = "paragraphs" if route == "A" else "pages"
        details.append({"gold": expected["id"], "matched": True, "prediction": actual[field],
                        "boundary_ok": exact, "fields": field_ok, "formula_ok": formula_ok,
                        "formula_total": len(ids), "image_ok": image_ok, "image_total": len(expected["images"])})
    return dict(counts), details


def call_stats(rows, planned):
    grouped = defaultdict(list)
    for row in rows:
        grouped[row["sample"], row["unit"]].append(row)
    attempts = [sorted(value, key=lambda row: row["attempt"]) for value in grouped.values()]
    times = [row["elapsed_seconds"] for row in rows]
    usage = {
        field: {"tokens": sum(row["usage"].get(field, 0) for row in rows),
                "known_attempts": sum(field in row["usage"] for row in rows)}
        for field in ("prompt_tokens", "completion_tokens", "total_tokens", "reasoning_tokens", "cached_tokens")
    }
    return {
        "planned": planned, "attempted_units": len(attempts), "calls": len(rows),
        "first_schema": sum(a[0]["replay_schema_ok"] is True for a in attempts),
        "eventual_schema": sum(any(x["replay_schema_ok"] is True for x in a) for a in attempts),
        "valid_units": sum(any(x["replay_status"] == "ok" for x in a) for a in attempts),
        "elapsed_seconds": round(sum(times), 3), "median_seconds": round(statistics.median(times), 3) if times else None,
        "usage": usage, "attempt_status": dict(Counter(row["replay_status"] for row in rows)),
    }


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", default="t006-formal")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", args.run_id):
        parser.error("无效的 --run-id")
    path = ROOT / "out" / "llm" / args.run_id
    run = load_json(path / "manifest.json")
    config = run["config"] if "config" in run else load_json(HERE / "config.json")
    calls = [json.loads(line) for line in (path / "calls.jsonl").read_text(encoding="utf-8").splitlines()]
    samples = {}
    for sample, info in run["samples"].items():
        stream = load_json(ROOT / "out" / sample / "content-stream.json")
        gold = load_json(ROOT / "results" / f"gold-{sample}.json")
        prove_gold(gold, stream, info)
        metrics = load_json(ROOT / "out" / sample / "metrics.json")
        planned = {"A": ceil(len(stream["paragraphs"]) / config["core_paragraphs"]),
                   "B": metrics["reference_pdf_pages"] if info["pdf_pages"] == "all" else len(info["pdf_pages"])}
        samples[sample] = (stream, gold, planned)
    report = {"wall_seconds": run["runner_wall_seconds"], "models": {}}
    for model in config["models"]:
        model_id = model["id"]
        folders = path / "assembled" / model_id
        model_report = report["models"][model_id] = {}
        for route in ("A", "B"):
            totals, per_sample = Counter(), {}
            selected = [row for row in calls if row["model"] == model_id and row["route"] == route]
            for sample, (stream, gold, planned) in samples.items():
                predicted = load_json(folders / f"slices-{sample}-{route}.json")
                counts, detail = score_sample(gold, predicted, stream, route)
                dump_json(folders / f"score-{sample}-{route}.json", detail)
                call_data = call_stats([row for row in selected if row["sample"] == sample], planned[route])
                per_sample[sample] = {"accuracy": counts, "calls": call_data}
                totals.update(counts)
            planned = sum(item[2][route] for item in samples.values())
            model_report[route] = {"accuracy": dict(totals), "calls": call_stats(selected, planned),
                                   "samples": per_sample}
    dump_json(path / "summary.json", report)
    print(json.dumps({m: {r: {**x["accuracy"], **x["calls"]} for r, x in routes.items()}
                      for m, routes in report["models"].items()}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
