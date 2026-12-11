"""Drop out-of-bounds MFCOMMENT records from MathType WMF previews."""
from struct import pack, pack_into, unpack_from
from zipfile import ZipFile


META_ESCAPE = 0x0626
MFCOMMENT = 0x000F
EMPTY_WMF = pack("<HHHIHIHIH", 1, 9, 0x0300, 12, 0, 3, 0, 3, 0)


def clean_wmf(data):
    start = 22 if data.startswith(b"\xd7\xcd\xc6\x9a") else 0
    if len(data) < start + 18:
        raise ValueError("Truncated WMF header")
    kind, header_words, version, file_words = unpack_from("<HHHI", data, start)
    end = start + file_words * 2
    if kind not in (1, 2) or header_words != 9 or version not in (0x0100, 0x0300) or end > len(data):
        raise ValueError("Invalid WMF header")

    cursor = start + header_words * 2
    records = []
    max_words = 0
    dropped = 0
    while cursor + 6 <= end:
        words, function = unpack_from("<IH", data, cursor)
        stop = cursor + words * 2
        if words < 3 or stop > end:
            raise ValueError("Invalid WMF record length")
        malformed_comment = False
        if function == META_ESCAPE:
            if words < 5:
                raise ValueError("Truncated WMF escape record")
            escape, byte_count = unpack_from("<HH", data, cursor + 6)
            malformed_comment = escape == MFCOMMENT and byte_count > words * 2 - 10
        if malformed_comment:
            dropped += 1
        else:
            records.append(data[cursor:stop])
            max_words = max(max_words, words)
        cursor = stop
        if function == 0 and words == 3 and cursor == end:
            break
    else:
        raise ValueError("Missing WMF end record")

    if dropped == 0:
        return data, 0
    header = bytearray(data[:start + 18])
    record_bytes = b"".join(records)
    pack_into("<I", header, start + 6, header_words + len(record_bytes) // 2)
    pack_into("<I", header, start + 12, max_words)
    return bytes(header) + record_bytes + data[end:], dropped


def clean_docx(source, destination, preview_parts):
    changed, invalid = {}, {}
    with ZipFile(source) as original, ZipFile(destination, "w") as cleaned:
        for entry in original.infolist():
            data = original.read(entry)
            if entry.filename in preview_parts and entry.filename.lower().endswith(".wmf"):
                try:
                    data, removed = clean_wmf(data)
                except ValueError as error:
                    invalid[entry.filename] = str(error)
                    # Preserve the relationship and prevent Writer from reading malformed WMF data.
                    data = EMPTY_WMF
                else:
                    if removed:
                        changed[entry.filename] = removed
            cleaned.writestr(entry, data)
    return changed, invalid
