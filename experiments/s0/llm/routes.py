"""Build experiment inputs and recover source-linked questions."""
import base64
from dataclasses import dataclass
from functools import lru_cache
import re

import pymupdf

from protocol import A_PROMPT, B_PROMPT, COMMON_PROMPT, SOURCE_MARK

CHAPTER = re.compile(r"^第[一二三四五六七八九十\d]+章")
TAG = re.compile(r"^(?:类型|考点)[一二三四五六七八九十\d]+")


@dataclass(frozen=True)
class Job:
    route: str
    sample: str
    unit: int
    messages: list
    focus: tuple = ()
    visible: tuple = ()

    @property
    def name(self):
        return f"{self.sample}-{self.route}-{self.unit:03d}"


def plain(paragraph):
    return "".join(item["text"] for item in paragraph["items"] if item["type"] == "text")


def word_line(paragraph):
    tokens = []
    for index, item in enumerate(paragraph["items"], 1):
        if item["type"] == "text":
            value = item["text"].replace("\n", "↵").replace("\t", "⇥")
        elif item["type"] == "formula":
            value = f"F{item['id']}={item['latex'] if item['latex'] is not None else '〔待审核〕'}"
        else:
            value = item["id"]
        tokens.append(f"{index}「{value}」")
    label = paragraph["list_label"] or ""
    table = " 表" + str(paragraph["table_path"]) if paragraph["table_path"] else ""
    return f"p{paragraph['number']} {label}{table} {' '.join(tokens)}"


def word_jobs(sample, stream, config, smoke=False):
    paragraphs = stream["paragraphs"]
    if smoke:
        begin = next((p["number"] for p in paragraphs if SOURCE_MARK.search(plain(p))), 1)
        pairs = [(begin, min(begin + 1, len(paragraphs)))]
    else:
        step = config["core_paragraphs"]
        pairs = [(begin, min(begin + step - 1, len(paragraphs)))
                 for begin in range(1, len(paragraphs) + 1, step)]
    headings = [None, None]
    before = {}
    for p in paragraphs:
        before[p["number"]] = tuple(headings)
        text = plain(p).strip()
        if CHAPTER.match(text):
            headings[:] = [text, None]
        elif TAG.match(text):
            headings[1] = text
        elif re.match(r"^.*(?:期中|期末).{0,16}(试卷|试题)$", text) and len(text) <= 47:
            headings[:] = [None, None]
    overlap = 0 if smoke else config["overlap_paragraphs"]
    for unit, (first, last) in enumerate(pairs, 1):
        start, end = max(first - overlap, 1), min(last + overlap, len(paragraphs))
        context = "、".join(value for value in before[start] if value) or "无"
        text = "\n".join(word_line(p) for p in paragraphs[start - 1:end])
        yield Job("A", sample, unit, [
            {"role": "system", "content": COMMON_PROMPT + "\n" + A_PROMPT},
            {"role": "user", "content": f"主段 p{first}–p{last}，参考开头之前的最近标题：{context}\n{text}"},
        ], (first, last), (start, end))


@lru_cache(maxsize=4)
def image_message(path):
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{encoded}"}}


def pdf_jobs(sample, pdf_path, path, config, smoke=False):
    with pymupdf.open(pdf_path) as pdf:
        configured = config["pdf_pages"][sample]
        pages = [1] if smoke else range(1, len(pdf) + 1) if configured == "all" else configured
        path.mkdir(parents=True, exist_ok=True)
        for page in pages:
            main = path / f"{sample}-page-{page:02d}.png"
            current = pdf[page - 1]
            if not main.exists():
                current.get_pixmap(dpi=config["dpi"], alpha=False).save(main)
            content = []
            if page > 1:
                tail = path / f"{sample}-page-{page - 1:02d}-tail.png"
                if not tail.exists():
                    previous = pdf[page - 2]
                    clip = pymupdf.Rect(previous.rect)
                    clip.y0 = clip.y1 - clip.height * config["previous_page_fraction"]
                    previous.get_pixmap(dpi=config["dpi"], alpha=False, clip=clip).save(tail)
                content.extend([{"type": "text", "text": "下面第一张只用于参考，是上一页的底部。"},
                                image_message(tail)])
            content.extend([{"type": "text", "text": f"下面图片是待转写的完整第 {page} 页。"},
                            image_message(main)])
            yield Job("B", sample, page, [
                {"role": "system", "content": COMMON_PROMPT + "\n" + B_PROMPT},
                {"role": "user", "content": content},
            ])


def endpoints(refs, paragraphs):
    for start, stop in refs:
        p1, dot1, i1 = str(start).partition(".")
        p2, dot2, i2 = str(stop).partition(".")
        p1, p2 = int(p1), int(p2)
        left = 1 if not dot1 else int(i1)
        right = len(paragraphs[p2 - 1]["items"]) if not dot2 else int(i2)
        if (dot1 and left > len(paragraphs[p1 - 1]["items"])
                or dot2 and right > len(paragraphs[p2 - 1]["items"])
                or p1 > p2 or p1 == p2 and right and left > right):
            raise ValueError("invalid-element-range")
        yield p1, p2, left, right


def question_parts(q):
    yield q["stem"]
    yield from (p["content"] for name in ("options", "subquestions") for p in q[name])


def referenced_items(q):
    for part in question_parts(q):
        for paragraph in part:
            yield from paragraph["items"]


def check_part(part, first, last, paragraphs):
    for lo, hi in part:
        if not first <= int(str(lo).split(".")[0]) <= int(str(hi).split(".")[0]) <= last:
            raise ValueError("ref-outside-question")
    list(endpoints(part, paragraphs))


def in_visible_range(q, job):
    first, last = q["paragraphs"]
    return job.visible[0] <= first <= last <= job.visible[1]


def validate_refs(questions, job, stream):
    if job.route == "B":
        if any(x1 >= x2 or y1 >= y2 for q in questions for x1, y1, x2, y2 in q["images"]):
            raise ValueError("invalid-image-box")
        return
    paragraphs = stream["paragraphs"]
    for q in questions:
        first, last = q["paragraphs"]
        if not in_visible_range(q, job):
            raise ValueError("invalid-question-range")
        ids = {item["id"] for p in paragraphs[first - 1:last] for item in p["items"]
               if item["type"] == "image"}
        if not set(q["images"]) <= ids:
            raise ValueError("invalid-image-ref")
        for part in question_parts(q):
            check_part(part, first, last, paragraphs)


def strip_source(items):
    result, text = [], []
    for item in [*items, None]:
        if item is not None and item["type"] == "text":
            text.append(item["text"])
            continue
        if text:
            result.append({"type": "text", "text": SOURCE_MARK.sub("", "".join(text))})
            text.clear()
        if item is not None:
            result.append(item)
    return result


def assemble_word(q, job, stream):
    paragraphs = stream["paragraphs"]
    first, last = q["paragraphs"]
    section = paragraphs[first - 1:last]

    def resolve(refs, remove_mark=False):
        positions = {}
        for lo, hi, left, right in endpoints(refs, paragraphs):
            for p in paragraphs[lo - 1:hi]:
                number = p["number"]
                start_index = left - 1 if number == lo else 0
                stop_index = right if number == hi else len(p["items"])
                positions.setdefault(number, set()).update(range(start_index, stop_index))
        resolved = []
        for number, indexes in sorted(positions.items()):
            items = [paragraphs[number - 1]["items"][index] for index in sorted(indexes)]
            resolved.append({"paragraph": number, "items": strip_source(items) if remove_mark else items})
        return resolved

    parts = {name: [{**p, "refs": p["content"], "content": resolve(p["content"])}
                    for p in q[name]] for name in ("options", "subquestions")}
    result = {**q, **parts, "stem_refs": q["stem"], "stem": resolve(q["stem"], remove_mark=True),
              "content": section, "declared_image_ids": q["images"], "unit": job.unit, "focus": job.focus}
    image_ids = dict.fromkeys([*q["images"], *(i["id"] for i in referenced_items(result) if i["type"] == "image")])
    result["images"] = [{"id": key, **stream["images"][key]} for key in image_ids]
    return result


def assemble_pdf(pages):
    questions = []
    for page, fragments in sorted(pages.items()):
        for index, fragment in enumerate(fragments, 1):
            images = [{"id": f"p{page}-q{index}-i{i}", "page": page, "box": box}
                      for i, box in enumerate(fragment["images"], 1)]
            question = {**fragment, "images": images, "pages": [page, page]}
            if (index == 1 and fragment["from_previous"] and questions
                    and questions[-1]["pages"][1] == page - 1):
                previous = questions[-1]
                previous["pages"][1] = page
                previous["last"] = fragment["last"]
                previous["to_next"] = fragment["to_next"]
                previous["stem"] = "\n".join(filter(None, [previous["stem"], question["stem"]]))
                for key in ("options", "subquestions", "images", "doubts"):
                    previous[key].extend(question[key])
            else:
                questions.append(question)
    return questions
