"""Conservative, syntax-aware normalization of printed math."""
import re
import unicodedata

MATH = re.compile(r"(?<!\\)\$\$(.*?)\$\$|(?<!\\)\$((?:\\.|[^$\\])*?)\$"
                  r"|\\\((.*?)\\\)|\\\[(.*?)\\\]", re.DOTALL)
LEX = re.compile(r"\\[a-zA-Z]+|\\.|[^\s]")
SYMBOLS = {
    "≌": r"\cong", "≅": r"\cong", "⊥": r"\perp", "⟂": r"\perp",
    "∠": r"\angle", "△": r"\triangle", "∥": r"\parallel", "∽": r"\backsim",
    "≤": r"\le", "≥": r"\ge", "≠": r"\ne", "±": r"\pm", "∓": r"\mp",
    "×": r"\times", "÷": r"\div", "·": r"\cdot", "π": r"\pi",
    "α": r"\alpha", "β": r"\beta", "θ": r"\theta", "Δ": r"\Delta",
    "⊙": r"\odot", "√": r"\sqrt", "−": "-", "′": "'", "″": "''",
    "…": r"\ldots", "°": r"^{\circ}",
}
ALIASES = {
    r"\dfrac": r"\frac", r"\tfrac": r"\frac", r"\leq": r"\le", r"\geq": r"\ge",
    r"\neq": r"\ne", r"\vert": "|", r"\lvert": "|", r"\rvert": "|",
    r"\lbrace": r"\{", r"\rbrace": r"\}", r"\lbrack": "[", r"\rbrack": "]",
    r"\dots": r"\ldots", r"\colon": ":", r"\prime": "'",
}
FORMATS = {
    r"\left", r"\right", r"\middle", r"\big", r"\Big", r"\bigg", r"\Bigg",
    r"\bigl", r"\bigr", r"\Bigl", r"\Bigr", r"\biggl", r"\biggr", r"\Biggl", r"\Biggr",
    r"\displaystyle", r"\textstyle", r"\scriptstyle", r"\scriptscriptstyle",
    r"\,", r"\;", r"\!", r"\:", "\\ ", r"\enspace", r"\quad", r"\qquad",
}
FONT_WRAPPERS = {r"\text", r"\mathrm", r"\mathbf", r"\mathit", r"\mathsf", r"\operatorname"}
VERTICES = r"(?=\s*(?:[A-Z](?:['′]|_\{?\d+\}?)?\s*){3}(?![A-Za-z]))"
SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺"
SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉₋₊"


def formulas(text):
    return [next(group for group in match.groups() if group is not None)
            for match in MATH.finditer(text)]


def read_atom(tokens, index):
    if index >= len(tokens):
        raise ValueError("missing argument")
    if tokens[index] != "{":
        return [tokens[index]], index + 1
    depth = 1
    for end in range(index + 1, len(tokens)):
        token = tokens[end]
        depth += (token == "{") - (token == "}")
        if depth == 0:
            return tokens[index + 1:end], end + 1
    raise ValueError("unclosed argument")


def structural(tokens):
    result = []
    index = 0
    while index < len(tokens):
        token = tokens[index]
        index += 1
        if token in FONT_WRAPPERS:
            atom, index = read_atom(tokens, index)
            result.extend(structural(atom))
            continue
        result.append(token)
        if token in {r"\frac", r"\sqrt", "^", "_"}:
            if token == r"\sqrt" and index < len(tokens) and tokens[index] == "[":
                end = tokens.index("]", index)
                result.extend(["[", *structural(tokens[index + 1:end]), "]"])
                index = end + 1
            for _ in range(2 if token == r"\frac" else 1):
                atom, index = read_atom(tokens, index)
                result.extend(["{", *structural(atom), "}"])
    return tuple(result)


def normalize(text):
    text = text.strip().replace(r"\(", "").replace(r"\)", "").replace(r"\[", "").replace(r"\]", "")
    text = text.strip("$")
    for symbols, marker in ((SUPERSCRIPTS, "^"), (SUBSCRIPTS, "_")):
        table = str.maketrans(symbols, "0123456789-+")
        text = re.sub(f"[{symbols}]+", lambda match: marker + "{" + match[0].translate(table) + "}", text)
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"(?:Δ|\\Delta\b)" + VERTICES, r"\\triangle ", text)
    text = re.sub(r"\\overset\s*\{\s*\\frown\s*\}\s*\{([A-Z]{2})\}", r"\\widehat{\1}", text)
    text = re.sub(r"\^\s*(?:\{\s*[∘°]\s*\}|[∘°])", r"^{\\circ}", text)
    text = re.sub(r"\^\s*(?:\{\s*(?P<group>(?:\\prime\s*)+)\}|(?P<single>\\prime)(?![A-Za-z]))",
                  lambda match: "'" * (match["group"] or match["single"]).count(r"\prime"), text)
    text = "".join(SYMBOLS[c] + " " if c in SYMBOLS else c for c in text)
    tokens = [ALIASES.get(token, token) for token in LEX.findall(text) if token not in FORMATS]
    try:
        return structural(tokens)
    except ValueError:
        return ("<unparsed>", *tokens)


def lcs(expected, observed):
    scores = [0] * (len(observed) + 1)
    for target in expected:
        diagonal = 0
        for index, candidate in enumerate(observed, 1):
            up = scores[index]
            scores[index] = diagonal + 1 if target == candidate else max(up, scores[index - 1])
            diagonal = up
    return scores[-1]
