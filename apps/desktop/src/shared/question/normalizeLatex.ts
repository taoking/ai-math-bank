/** Conservative spelling rules for imported and explicitly edited math (design §8.4). */
export interface NormalizedLatex {
  latex: string
  warnings: string[]
}

const symbols = new Map(Object.entries({
  '≌': '\\cong', '≅': '\\cong', '⊥': '\\perp', '⟂': '\\perp',
  '△': '\\triangle', '∠': '\\angle', '∽': '\\backsim'
}))

// Keep textual arguments and unknown macros opaque. A new macro may have a
// completely different argument grammar (including units or literal text).
const opaque = /^\\(?:text(?:bf|it|rm|sf|tt|normal|up|md|sl)?|mbox|operatorname|begin|end|mathrm|mathsf|mathtt)$/
const common = new Set(`
  frac dfrac tfrac degree sqrt overline overrightarrow overleftarrow overleftrightarrow
  underline overset underset overbrace underbrace
  left right middle big Big bigg Bigg bigl bigr Bigl Bigr lbrace rbrace lbrack rbrack
  vert lvert rvert lVert rVert parallel perp cong backsim sim approx equiv angle triangle
  circ prime frown hat bar vec dot ddot widehat Delta bigtriangleup bot Vert
  le leq ge geq ne neq lt gt pm mp times div cdot cdots dots ldots infty
  pi alpha beta gamma delta theta lambda mu sigma omega phi varphi varepsilon
  sin cos tan cot log ln lg max min lim sum prod int in notin subset subseteq
  cup cap emptyset forall exists because therefore Rightarrow Leftrightarrow
  rightarrow leftarrow to lor land neg odot quad qquad displaystyle textstyle
  mathbf mathit mathbb mathcal boldsymbol binom phantom hspace
`.trim().split(/\s+/))
const vertex = String.raw`[A-Z](?:['′]|_\d|_\{\d+\}|\^\{\\prime\})?`
const arc = new RegExp(String.raw`^\{(?:${vertex}\s*){2,3}\}$`)
const vertices = new RegExp(String.raw`^(?:${vertex}\s*){3}(?![a-zA-Z])`)
const degrees = /^(?:°|∘|\\degree|\\circ|\{\s*(?:°|∘|\\degree|\\circ|\\text\{°\})\s*\})$/
const degree = '^{\\circ}'

function systemOfEquations(source: string): string {
  // Pandoc writes cases as a single-column matrix in a left brace. Require
  // a relation on every row to avoid reinterpreting an ordinary vector.
  const match = /^\\left\s*\\\{\s*\\begin\{matrix\}([\s\S]*?)\\end\{matrix\}\s*\\right\s*\.(?:\\ )?$/.exec(source)
  const body = match?.[1]
  if (!body || /&|%|\\(?:begin|end)\b/.test(body)) return source
  const rows = body.split('\\\\')
  if (rows.length < 2 || rows.some(row => !/[=<>]|\\(?:leq?|geq?|neq?)\b/.test(row))) return source
  return '\\begin{cases}' + body + '\\end{cases}'
}

const delimiterSize = /^\\(?:left|right|middle|[bB]igg?[lmr]?)$/
const beforeOperand = /^(?:[([{=<>≤≥≠+\-−×÷·*/,;，；&]|\\(?:\{|\\|times|div|cdot|ast|pm|mp|leq?|geq?|neq?|parallel|perp|cong|sim|approx|equiv))$/
const segment = String.raw`\\(?:overline|overrightarrow|overleftarrow|overleftrightarrow|vec)\s*\{(?:${vertex}\s*){2}\}`
const lineEnding = new RegExp(String.raw`(?:[A-Z]{2}|[a-zA-Z]_(?:\d|\{\d+\})|${segment})['′]?$`)
const lineBeginning = new RegExp(String.raw`^(?:[A-Z]{2}|[a-zA-Z]_|${segment})`)

// A norm's closing delimiter can be followed directly by a factor. Pair norm
// delimiters before inferring parallel relations from adjacent labels.
function parallelSigns(parts: string[]): { relations: Set<number>; norms: Set<number> } {
  const bars: { index: number; betweenOperands: boolean; lineLabels: boolean }[] = []
  const openings: { index: number; atOperandStart: boolean }[] = []
  const paired = new Set<number>()
  const norms = new Set<number>()
  const relations = new Set<number>()
  let previous = -1
  for (const [index, token] of parts.entries()) {
    if (!token.trim() || token.startsWith('%')) continue
    const left = parts[previous] ?? ''
    if ((token === '\\Vert' || token === '∥') && !delimiterSize.test(left)) {
      const before = parts.slice(Math.max(0, index - 10), index).join('').trimEnd()
      const after = parts.slice(index + 1, index + 11).join('').trimStart()
      const labeledLines = lineEnding.test(before) && lineBeginning.test(after)
      const singleLetters = /(?:^|[=,;，；+])\s*[a-zA-Z]$/.test(before) &&
        /^[a-zA-Z]\s*(?:[=,;，；+]|$)/.test(after)
      const lineLabels = labeledLines || singleLetters
      const atOperandStart = !left || beforeOperand.test(left)
      const opening = openings.at(-1)
      if (!left && !after && token === '∥') relations.add(index)
      if (atOperandStart || (opening && opening.index === previous)) {
        openings.push({ index, atOperandStart: true })
      } else if (opening) {
        openings.pop()
        paired.add(opening.index)
        paired.add(index)
        if (opening.atOperandStart) {
          norms.add(opening.index)
          norms.add(index)
        }
      } else if (!lineLabels) {
        // Allow a preceding factor when the bar lacks clear line labels.
        openings.push({ index, atOperandStart: false })
      }
      bars.push({ index, betweenOperands: !atOperandStart && !!after, lineLabels })
    } else if (token === '\\Vert' || token === '∥') norms.add(index)
    previous = index
  }
  const unmatchedOpenings = new Set(openings.filter(bar => bar.atOperandStart).map(bar => bar.index))
  const remaining = bars.filter(bar => !paired.has(bar.index))
  const ambiguous = remaining.filter(bar => !bar.lineLabels)
  for (const bar of remaining) {
    if (bar.lineLabels || (ambiguous.length === 1 && bar.betweenOperands && !unmatchedOpenings.has(bar.index))) {
      relations.add(bar.index)
    }
  }
  return { relations, norms }
}

function fractionAtom(s: string): string | null {
  if (s.startsWith('{')) return s
  if (s === 'Δ') return '{\\Delta}'
  // Never consume a command of unknown arity as a single atom.
  if (/^(?:[a-zA-Z0-9]|\\(?:pi|alpha|beta|gamma|theta|Delta))$/.test(s)) return '{' + s + '}'
  return null
}

/** Returns the original input on malformed structure. This is not a TeX parser. */
export function normalizeLatex(source: string): NormalizedLatex {
  const tokens = source.match(/\\[a-zA-Z]+|\\[\s\S]|%[^\n]*|\s+|./gu) ?? []
  const close = new Map<number, number>()
  const stack: number[] = []
  for (const [i, token] of tokens.entries()) {
    if (token === '{') stack.push(i)
    if (token === '}') {
      const open = stack.pop()
      if (open === undefined) return { latex: source, warnings: ['公式括号不匹配。'] }
      close.set(open, i)
    }
    if (stack.length > 64) return { latex: source, warnings: ['公式嵌套过深，请核对原文。'] }
  }
  if (stack.length) return { latex: source, warnings: ['公式括号不匹配。'] }

  const warnings = new Set<string>()
  function rewrite(start: number, end: number): string {
    // Treat each argument group as a single token at this level.
    const parts: string[] = []
    let keepGroup = false
    for (let i = start; i < end; i++) {
      const token = tokens[i]!
      const stop = close.get(i)
      if (stop !== undefined) {
        const raw = tokens.slice(i, stop + 1).join('')
        const previous = parts.at(-1)?.trim() === '' ? parts.at(-2) : parts.at(-1)
        const superscript = previous === '^' && degrees.test(raw)
        parts.push(keepGroup || superscript ? raw : '{' + rewrite(i + 1, stop) + '}')
        i = stop
        continue
      }
      if (token.trim()) {
        keepGroup = opaque.test(token)
        if (/^\\[a-zA-Z]+$/.test(token) && !keepGroup && !common.has(token.slice(1))) {
          keepGroup = true
          warnings.add('请核对未规范化的命令 ' + token)
        }
      }
      parts.push(token)
    }

    const next = (i: number): number => parts[i + 1]?.trim() === '' ? i + 2 : i + 1
    const prev = (i: number): string => parts[i - 1]?.trim() === '' ? parts[i - 2] ?? '' : parts[i - 1] ?? ''
    const { relations, norms } = parallelSigns(parts)
    const out: string[] = []
    let angle = false
    for (let i = 0; i < parts.length; i++) {
      const token = parts[i]!
      const j = next(i)
      const arg = parts[j] ?? ''
      let value = symbols.get(token) ?? token

      if (token === 'Δ' || token === '\\Delta' || token === '\\bigtriangleup') {
        const following = parts.slice(j, j + 16).join('')
        if (vertices.test(following)) value = '\\triangle'
        else if (token === 'Δ') value = '\\Delta'
      } else if (token === '\\widehat' && arc.test(arg)) {
        value = '\\overset{\\frown}' + arg
        i = j
      } else if (token === '\\Vert' || token === '∥') {
        if (relations.has(i)) value = '\\parallel'
        else if (norms.has(i)) value = '\\Vert'
        else warnings.add('请核对双竖线是范数界符还是平行关系。')
      } else if (token === '\\bot') {
        // Match whole tokens: e.g. the final "a" in \Delta is not a point.
        const left = prev(i)
        if (/^(?:[a-zA-Z0-9)']|\{.+\})$/.test(left) && left !== '{\\circ}' &&
            /^(?:[a-zA-Z(]|\{.+\}|\\(?:overline|vec))$/.test(arg)) value = '\\perp'
      } else if (token === '°' || token === '\\degree') {
        value = degree
      } else if (token === '^' && degrees.test(arg)) {
        value = degree
        i = j
      } else if (angle && /\d/.test(prev(i)) && ["'", '′', '″', '^'].includes(token)) {
        if (token === '^') {
          if (arg === "{''}" || arg === '{″}') {
            value = '^{\\prime\\prime}'
            i = j
          }
        } else if (token === '″' || parts[i + 1] === token) {
          value = '^{\\prime\\prime}'
          if (token !== '″') i++
        } else {
          value = '^{\\prime}'
        }
      } else if (/^\\[dt]?frac$/.test(token)) {
        const k = next(j)
        const numerator = fractionAtom(arg)
        const denominator = fractionAtom(parts[k] ?? '')
        if (numerator && denominator) {
          value += numerator + denominator
          i = k
        } else {
          warnings.add('请核对分数的分子和分母。')
        }
      }
      if (value === degree) angle = true
      else if (/^[=+\-&,;]$/.test(token) || token === '\\\\') angle = false
      if (/^\\[a-zA-Z]+$/.test(value) && /^[a-zA-Z]$/.test(parts[i + 1] ?? '')) value += ' '
      out.push(value)
    }
    return out.join('')
  }
  return { latex: systemOfEquations(rewrite(0, tokens.length)), warnings: [...warnings] }
}
