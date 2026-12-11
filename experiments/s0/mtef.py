"""Read MathType MTEF 5 records from an Equation Native stream."""
from dataclasses import dataclass
from struct import unpack_from


class MtefError(ValueError):
    pass


@dataclass
class Record:
    kind: int
    data: tuple = ()
    children: tuple = ()


class Reader:
    def __init__(self, data):
        self.data = data
        self.offset = 0

    def take(self, length):
        end = self.offset + length
        if end > len(self.data):
            raise MtefError("truncated-record")
        value = self.data[self.offset:end]
        self.offset = end
        return value

    def byte(self):
        return self.take(1)[0]

    def uint(self):
        value = self.byte()
        return int.from_bytes(self.take(2), "little") if value == 255 else value

    def cstring(self):
        end = self.data.find(b"\0", self.offset)
        if end < 0:
            raise MtefError("unterminated-string")
        self.take(end - self.offset + 1)

    def dimensions(self):
        remaining = self.byte()
        while remaining:
            pair = self.byte()
            remaining -= (pair >> 4 == 15)
            if remaining:
                remaining -= (pair & 15 == 15)

    def nudge(self, options):
        if options & 0x08 and self.take(2) == b"\x80\x80":
            self.take(4)

    def ruler(self):
        self.take(3 * self.byte())

    def records(self, depth=0):
        if depth > 64:
            raise MtefError("record-nesting")
        records = []
        while kind := self.byte():
            rec = self.record(kind, depth)
            if rec is not None:
                records.append(rec)
        return tuple(records)

    def record(self, kind, depth):
        if kind >= 100:
            self.take(self.uint())
        elif kind == 19:
            self.cstring()
        elif kind == 18:
            self.byte()
            self.dimensions()
            self.dimensions()
            for _ in range(self.byte()):
                if self.uint():
                    self.byte()
        elif kind in (8, 17):
            self.uint()
            if kind == 17:
                self.cstring()
            else:
                self.byte()
        elif kind == 9:
            size = self.byte()
            self.take(3 if size == 100 else 2 if size == 101 else 1)
        elif kind in (10, 11, 12, 13, 14):
            pass
        elif kind == 15:
            self.uint()
        elif kind == 16:
            options = self.byte()
            self.take(8 if options & 1 else 6)
            if options & 4:
                self.cstring()
        elif kind == 7:
            self.ruler()
        elif kind in (1, 2, 3, 4, 5, 6):
            options = self.byte()
            self.nudge(options)
            if kind == 1:
                if options & 4:
                    self.take(2)
                if options & 2:
                    self.ruler()
                return Record(kind, (), () if options & 1 else self.records(depth + 1))
            if kind == 2:
                face = self.uint()
                code = None if options & 0x20 else int.from_bytes(self.take(2), "little")
                encoded = self.byte() if options & 4 else None
                if options & 0x10:
                    encoded = int.from_bytes(self.take(2), "little")
                embell = self.records(depth + 1) if options & 1 else ()
                return Record(kind, (code, face, encoded), embell)
            if kind == 3:
                selector, variation = self.take(2)
                if variation & 128:
                    variation = (variation & 127) | (self.byte() << 8)
                template_options = self.byte()
                return Record(kind, (selector, variation, template_options), self.records(depth + 1))
            if kind == 4:
                horizontal, vertical = self.take(2)
                if options & 2:
                    self.ruler()
                return Record(kind, (horizontal, vertical), self.records(depth + 1))
            if kind == 5:
                vertical, horizontal, justification, rows, cols = self.take(5)
                partitions = self.take((rows + 4) // 4 + (cols + 4) // 4)
                return Record(kind, (rows, cols, horizontal, partitions), self.records(depth + 1))
            return Record(kind, (self.byte(),))
        else:
            raise MtefError(f"unknown-record-{kind}")


def parse(native):
    if len(native) < 28:
        raise MtefError("truncated-native-header")
    offset, _, _, _, length = unpack_from("<HHHHI", native)
    if not 28 <= offset <= len(native) or offset + length > len(native):
        raise MtefError("invalid-native-length")
    reader = Reader(native[offset:offset + length])
    version, *_ = reader.take(5)
    if version != 5:
        raise MtefError(f"unsupported-mtef-{version}")
    reader.cstring()
    reader.byte()
    records = reader.records()
    if any(reader.data[reader.offset:]):
        raise MtefError("unexpected-trailing-data")
    return records


SYMBOLS = {
    0x00B0: r"^{\circ}", 0x00B1: r"\pm ", 0x00D7: r"\times ",
    0x00F7: r"\div ", 0x0394: r"\Delta ", 0x03B1: r"\alpha ",
    0x03B2: r"\beta ", 0x03C0: r"\pi ", 0x2026: r"\ldots ",
    0x2032: "'", 0x2212: "-", 0x2217: r"\ast ", 0x2218: r"\circ ",
    0x2220: r"\angle ", 0x2225: r"\parallel ", 0x223D: r"\backsim ",
    0x2245: r"\cong ", 0x224C: r"\cong ", 0x2260: r"\ne ",
    0x2264: r"\le ", 0x2265: r"\ge ", 0x2299: r"\odot ",
    0x22A5: r"\perp ", 0x22C5: r"\cdot ", 0x22EF: r"\cdots ",
    0x25B3: r"\triangle ", 0x2A7D: r"\leqslant ", 0x3001: r"\text{、}", 0xEF04: r"\ ",
    0xFF0C: r"\text{，}",
    ord("{"): r"\{", ord("}"): r"\}", ord("%"): r"\%", ord("_"): r"\_",
}


def character(record):
    code, _, _ = record.data
    prime = bool(record.children) and record.children == (Record(6, (5,)),)
    if record.children and not prime:
        raise MtefError("unsupported-embellishment")
    suffix = "'" if prime else ""
    if code in SYMBOLS:
        return SYMBOLS[code] + suffix
    if code is not None and (0x2460 <= code <= 0x2473 or 0x4E00 <= code <= 0x9FFF):
        return r"\text{" + chr(code) + "}" + suffix
    if code is not None and code < 128 and (chr(code).isalnum() or chr(code) in " ()[]|+-=<>.,/'"):
        return (chr(code) if code != 0x20 else r"\ ") + suffix
    label = "missing" if code is None else f"U+{code:04X}"
    raise MtefError(f"unsupported-character-{label}")


def template(record):
    selector, variation, options = record.data
    slots = [r for r in record.children if r.kind in (1, 4, 5)]
    glyphs = tuple(r.data[0] for r in record.children if r.kind == 2)
    if len(slots) + len(glyphs) != len(record.children):
        raise MtefError(f"unsupported-template-children-{selector}")

    fences = {
        1: ("(", ")", (0x28, 0x29)),
        3: ("[", "]", (0x5B, 0x5D)),
        4: ("|", "|", (0xEC07, 0xEC08)),
    }
    if selector in fences and variation == 3 and options == 0 and len(slots) == 1:
        left, right, expected = fences[selector]
        if glyphs == expected:
            slot = slots[0]
            if slot.kind == 1:
                return r"\left" + left + render(slot.children) + r"\right" + right
            if selector == 4 and slot.kind == 4:
                # A two-column determinant encoded as a pile with explicit column space.
                rows = [render((row,)).split(r"\ ") for row in slot.children]
                columns = [[item for item in row if item] for row in rows]
                if len(columns) == 2 and all(len(row) == 2 for row in columns):
                    return r"\begin{vmatrix}" + r" \\ ".join(" & ".join(row) for row in columns) + r"\end{vmatrix}"
    if selector == 33 and variation == 0 and options == 0 and glyphs == (0x0302,) and len(slots) == 1:
        slot = slots[0]
        if slot.kind == 1 and slot.children:
            return rf"\widehat{{{render(slot.children)}}}"

    # The sample has both selector 28 variants attached after the base.
    if ((variation == 0 or (selector == 28 and variation == 1)) and options == 0
            and len(slots) == 2 and all(s.kind == 1 for s in slots)):
        exponent = slots[1].children
        if selector == 28 and not glyphs and not slots[0].children and len(exponent) == 1:
            degree = exponent[0]
            if degree.kind == 2 and degree.data[0] in (0x00B0, 0x2218) and not degree.children:
                return r"^{\circ}"
        a, b = (render(s.children) for s in slots)
        if selector == 10 and not glyphs and a and not b:
            return rf"\sqrt{{{a}}}"
        if selector == 11 and not glyphs and a and b:
            return rf"\frac{{{a}}}{{{b}}}"
        if selector == 24 and glyphs == (0xFE38,) and a and b:
            return rf"\underbrace{{{a}}}_{{{b}}}"
        if not glyphs:
            if selector == 27 and a and not b:
                return f"_{{{a}}}"
            if selector == 28 and b and not a:
                return f"^{{{b}}}"
            if selector == 29 and a and b:
                return f"_{{{a}}}^{{{b}}}"
    raise MtefError(f"unsupported-template-{selector}-variation-{variation}")


def vertex(record):
    return record.kind == 2 and record.data[0] is not None and 0x41 <= record.data[0] <= 0x5A


def triangle_name(records, start):
    # WPS samples use Greek Delta for triangle names as well as U+25B3.
    for _ in range(3):
        if start == len(records) or not vertex(records[start]):
            return False
        start += 1
        if start < len(records):
            modifier = records[start]
            if ((modifier.kind == 2 and modifier.data[0] in (0x0027, 0x2032))
                    or (modifier.kind == 3 and modifier.data == (27, 0, 0))):
                start += 1
    return start == len(records) or not vertex(records[start])


def render(records):
    result = []
    for index, rec in enumerate(records):
        if rec.kind == 1:
            value = render(rec.children)
        elif rec.kind == 2:
            if rec.data[0] == 0x0394 and not rec.children and triangle_name(records, index + 1):
                value = r"\triangle "
            else:
                value = character(rec)
        elif rec.kind == 3:
            value = template(rec)
        else:
            raise MtefError(f"unsupported-layout-record-{rec.kind}")
        if not result and value.startswith(("_", "^")):
            value = "{}" + value
        if value:
            result.append(value)
    return "".join(result).strip()


def to_latex(native):
    records = parse(native)
    if len(records) != 1 or records[0].kind != 1:
        raise MtefError("unsupported-equation-layout")
    latex = render(records)
    if not latex:
        raise MtefError("empty-equation")
    return latex
