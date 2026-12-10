"""Recover the original PNG and JPEG payloads embedded in the sample .doc."""
from collections import defaultdict
import hashlib
from io import BytesIO
import re
from struct import unpack_from

from PIL import Image, ImageChops, ImageStat


def png_end(raw, start):
    cursor = start + 8
    while cursor + 12 <= len(raw):
        size, kind = unpack_from(">I4s", raw, cursor)
        cursor += 12 + size
        if kind == b"IEND" and size == 0 and cursor <= len(raw):
            return cursor
    raise ValueError("missing PNG IEND")


def jpeg_end(raw, start):
    cursor = start + 2
    while cursor + 4 <= len(raw) and raw[cursor] == 255:
        marker = raw[cursor + 1]
        if marker == 0xDA:
            # Stuffed entropy bytes cannot contain an unescaped FF D9.
            return raw.index(b"\xff\xd9", cursor + 2) + 2
        cursor += 2 + unpack_from(">H", raw, cursor + 2)[0]
    raise ValueError("missing JPEG scan")


def white_background(image):
    rgba = image.convert("RGBA")
    return Image.alpha_composite(Image.new("RGBA", rgba.size, "white"), rgba).convert("RGB")


class OriginalImages:
    def __init__(self, doc):
        self.by_size = defaultdict(list)
        for stream in ("Data", "WordDocument"):
            raw = doc.openstream(stream).read()
            for match in re.finditer(rb"\x89PNG\r\n\x1a\n|\xff\xd8\xff", raw):
                start = match.start()
                png = match[0].startswith(b"\x89")
                try:
                    stop = (png_end if png else jpeg_end)(raw, start)
                    payload = raw[start:stop]
                    with Image.open(BytesIO(payload)) as image:
                        rgb = white_background(image)
                except (ValueError, OSError):
                    continue
                self.by_size[rgb.size].append((payload, rgb, stream, start, ".png" if png else ".jpeg"))
        self.total = sum(map(len, self.by_size.values()))

    def pop(self, converted):
        with Image.open(BytesIO(converted)) as image:
            rgb = white_background(image)
        candidates = self.by_size[rgb.size]
        ranked = []
        for position, (payload, original, *_) in enumerate(candidates):
            error = sum(ImageStat.Stat(ImageChops.difference(rgb, original)).mean) / 3
            ranked.append((error, position, payload))
        ranked.sort()
        if not ranked or (len(ranked) > 1 and ranked[1][0] == ranked[0][0] and ranked[1][2] != ranked[0][2]):
            raise ValueError(f"Original image match missing or ambiguous for {rgb.size}")
        error, position, _ = ranked[0]
        payload, _, stream, offset, ext = candidates.pop(position)
        metadata = {
            "width": rgb.width, "height": rgb.height,
            "original_stream": stream, "original_offset": offset,
            "sha256": hashlib.sha256(payload).hexdigest(),
            "docx_byte_identical": payload == converted, "docx_rgb_mae": round(error, 3),
        }
        return payload, ext, metadata
