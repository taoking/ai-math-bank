// MathType 5 record and layout allowlist from experiments/s0/mtef.py.
type Line = { kind: 1; children: MtefRecord[] }
type Character = { kind: 2; code: number | null; face: number; children: MtefRecord[] }
type Template = { kind: 3; selector: number; variation: number; options: number; children: MtefRecord[] }
type Layout = { kind: 4 | 5; children: MtefRecord[] }
type Embellishment = { kind: 6; embellishment: number }
type MtefRecord = Line | Character | Template | Layout | Embellishment

export class MtefError extends Error {}

class Reader {
  private offset = 0

  constructor(private readonly data: Buffer) {}

  take(length: number): Buffer {
    const end = this.offset + length
    if (end > this.data.length) throw new MtefError('truncated-record')
    const value = this.data.subarray(this.offset, end)
    this.offset = end
    return value
  }

  byte(): number { return this.take(1)[0]! }
  word(): number { return this.take(2).readUInt16LE() }

  uint(): number {
    const value = this.byte()
    return value === 255 ? this.word() : value
  }

  cstring(): void {
    const end = this.data.indexOf(0, this.offset)
    if (end < 0) throw new MtefError('unterminated-string')
    this.offset = end + 1
  }

  dimensions(): void {
    let remaining = this.byte()
    while (remaining) {
      const pair = this.byte()
      if (pair >> 4 === 15) remaining--
      if (remaining && (pair & 15) === 15) remaining--
    }
  }

  ruler(): void { this.take(3 * this.byte()) }

  records(depth = 0): MtefRecord[] {
    if (depth > 64) throw new MtefError('record-nesting')
    const records: MtefRecord[] = []
    for (let kind = this.byte(); kind; kind = this.byte()) {
      const record = this.record(kind, depth)
      if (record) records.push(record)
    }
    return records
  }

  private record(kind: number, depth: number): MtefRecord | undefined {
    if (kind >= 100) {
      this.take(this.uint())
      return
    }
    switch (kind) {
      case 19:
        this.cstring()
        return
      case 18: {
        this.byte()
        this.dimensions()
        this.dimensions()
        const count = this.byte()
        for (let i = 0; i < count; i++) if (this.uint()) this.byte()
        return
      }
      case 8:
        this.uint()
        this.byte()
        return
      case 17:
        this.uint()
        this.cstring()
        return
      case 9: {
        const size = this.byte()
        this.take(size === 100 ? 3 : size === 101 ? 2 : 1)
        return
      }
      case 10: case 11: case 12: case 13: case 14:
        return
      case 15:
        this.uint()
        return
      case 16: {
        const options = this.byte()
        this.take(options & 1 ? 8 : 6)
        if (options & 4) this.cstring()
        return
      }
      case 7:
        this.ruler()
        return
    }
    if (kind < 1 || kind > 6) throw new MtefError(`unknown-record-${kind}`)

    const options = this.byte()
    if (options & 8 && this.word() === 0x8080) this.take(4)
    switch (kind) {
      case 1:
        if (options & 4) this.take(2)
        if (options & 2) this.ruler()
        return { kind, children: options & 1 ? [] : this.records(depth + 1) }
      case 2: {
        const face = this.uint()
        const code = options & 0x20 ? null : this.word()
        if (options & 4) this.byte()
        if (options & 0x10) this.word()
        return { kind, code, face, children: options & 1 ? this.records(depth + 1) : [] }
      }
      case 3: {
        const selector = this.byte()
        let variation = this.byte()
        if (variation & 128) variation = (variation & 127) | (this.byte() << 8)
        return { kind, selector, variation, options: this.byte(), children: this.records(depth + 1) }
      }
      case 4:
        this.take(2)
        if (options & 2) this.ruler()
        return { kind, children: this.records(depth + 1) }
      case 5: {
        this.take(3)
        const rows = this.byte()
        const cols = this.byte()
        this.take(Math.floor((rows + 4) / 4) + Math.floor((cols + 4) / 4))
        return { kind, children: this.records(depth + 1) }
      }
      case 6:
        return { kind, embellishment: this.byte() }
    }
  }

  hasTrailingData(): boolean { return this.data.subarray(this.offset).some(byte => byte !== 0) }
}

const symbols: Readonly<Partial<{ [code: number]: string }>> = {
  0x00b0: '^{\\circ}', 0x00b1: '\\pm ', 0x00d7: '\\times ',
  0x00f7: '\\div ', 0x0394: '\\Delta ', 0x03b1: '\\alpha ',
  0x03b2: '\\beta ', 0x03c0: '\\pi ', 0x2026: '\\ldots ',
  0x2032: "'", 0x2212: '-', 0x2217: '\\ast ', 0x2218: '\\circ ',
  0x2220: '\\angle ', 0x2225: '∥', 0x223d: '\\backsim ',
  0x2245: '\\cong ', 0x224c: '\\cong ', 0x2260: '\\ne ',
  0x2264: '\\le ', 0x2265: '\\ge ', 0x2299: '\\odot ',
  0x22a5: '\\perp ', 0x22c5: '\\cdot ', 0x22ef: '\\cdots ',
  0x25b3: '\\triangle ', 0x2a7d: '\\leqslant ', 0x3001: '\\text{、}',
  0xef04: '\\ ', 0xff0c: '\\text{，}', 0x7b: '\\{', 0x7d: '\\}', 0x25: '\\%', 0x5f: '\\_'
}

function character({ code, children }: Character): string {
  const embellishment = children[0]
  const primed = children.length === 1 && embellishment?.kind === 6 && embellishment.embellishment === 5
  if (children.length && !primed) throw new MtefError('unsupported-embellishment')
  const suffix = primed ? "'" : ''
  if (code !== null) {
    if (symbols[code]) return symbols[code] + suffix
    const value = String.fromCharCode(code)
    if ((0x2460 <= code && code <= 0x2473) || (0x4e00 <= code && code <= 0x9fff)) {
      return `\\text{${value}}${suffix}`
    }
    if (/^[a-zA-Z0-9 ()[\]|+\-=<>.,/']$/.test(value)) return (code === 0x20 ? '\\ ' : value) + suffix
  }
  const label = code === null ? 'missing' : 'U+' + code.toString(16).toUpperCase().padStart(4, '0')
  throw new MtefError(`unsupported-character-${label}`)
}

const fences = new Map([[1, ['(', ')', 0x28, 0x29]], [3, ['[', ']', 0x5b, 0x5d]], [4, ['|', '|', 0xec07, 0xec08]]] as const)

function template({ selector, variation, options, children }: Template): string {
  const slots = children.filter(rec => rec.kind === 1 || rec.kind === 4 || rec.kind === 5)
  const glyphs = children.filter((rec): rec is Character => rec.kind === 2 && !rec.children.length).map(rec => rec.code)
  if (slots.length + glyphs.length !== children.length) throw new MtefError(`unsupported-template-children-${selector}`)
  const [first, second] = slots
  const fence = fences.get(selector as 1 | 3 | 4)
  if (fence && variation === 3 && options === 0 && slots.length === 1 &&
      glyphs.length === 2 && glyphs[0] === fence[2] && glyphs[1] === fence[3]) {
    if (first?.kind === 1) return `\\left${fence[0]}${render(first.children)}\\right${fence[1]}`
    if (selector === 4 && first?.kind === 4) {
      // MathType represents this two-column determinant as a pile.
      const rows = first.children.map(row => render([row]).split('\\ ').filter(Boolean))
      if (rows.length === 2 && rows.every(row => row.length === 2)) {
        return '\\begin{vmatrix}' + rows.map(row => row.join(' & ')).join(' \\\\ ') + '\\end{vmatrix}'
      }
    }
  }
  if (selector === 33 && variation === 0 && options === 0 && glyphs.length === 1 && glyphs[0] === 0x0302 &&
      slots.length === 1 && first?.kind === 1 && first.children.length) {
    return `\\widehat{${render(first.children)}}`
  }
  if ((variation === 0 || (selector === 28 && variation === 1)) && options === 0 &&
      slots.length === 2 && first?.kind === 1 && second?.kind === 1) {
    const degree = second.children[0]
    if (selector === 28 && !glyphs.length && !first.children.length &&
        second.children.length === 1 && degree?.kind === 2 &&
        (degree.code === 0x00b0 || degree.code === 0x2218) && !degree.children.length) {
      return '^{\\circ}'
    }
    const a = render(first.children)
    const b = render(second.children)
    if (selector === 24 && glyphs.length === 1 && glyphs[0] === 0xfe38 && a && b) return `\\underbrace{${a}}_{${b}}`
    if (!glyphs.length) {
      if (selector === 10 && a && !b) return `\\sqrt{${a}}`
      if (selector === 11 && a && b) return `\\frac{${a}}{${b}}`
      if (selector === 27 && a && !b) return `_{${a}}`
      if (selector === 28 && b && !a) return `^{${b}}`
      if (selector === 29 && a && b) return `_{${a}}^{${b}}`
    }
  }
  throw new MtefError(`unsupported-template-${selector}-variation-${variation}`)
}

function vertex(record?: MtefRecord): boolean {
  return record?.kind === 2 && record.code !== null && 0x41 <= record.code && record.code <= 0x5a
}

function triangleName(records: MtefRecord[], from: number): boolean {
  for (let i = 0; i < 3; i++) {
    if (!vertex(records[from++])) return false
    const modifier = records[from]
    if ((modifier?.kind === 2 && (modifier.code === 0x27 || modifier.code === 0x2032)) ||
        (modifier?.kind === 3 && modifier.selector === 27 && modifier.variation === 0 && modifier.options === 0)) from++
  }
  return !vertex(records[from])
}

function render(records: MtefRecord[]): string {
  const result: string[] = []
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]!
    let value: string
    switch (rec.kind) {
      case 1:
        value = render(rec.children)
        break
      case 2:
        if (uprightLetter(rec)) {
          let text = character(rec)
          let next = records[i + 1]
          while (uprightLetter(next)) {
            text += character(next)
            i++
            next = records[i + 1]
          }
          value = `\\mathrm{${text}}`
          break
        }
        value = rec.code === 0x0394 && !rec.children.length && triangleName(records, i + 1)
          ? '\\triangle ' : character(rec)
        break
      case 3:
        value = template(rec)
        break
      default:
        throw new MtefError(`unsupported-layout-record-${rec.kind}`)
    }
    if (!result.length && /^[_^]/.test(value)) value = '{}' + value
    if (value) result.push(value)
  }
  // Drop the whole trailing control-space token; trimming only its space
  // would leave an invalid standalone backslash.
  while (result.at(-1) === '\\ ') result.pop()
  return result.join('').trim()
}

function uprightLetter(record?: MtefRecord): record is Character & { face: 129; code: number } {
  // MTEF's text face (128 + 1) is upright, including physical units in equations.
  return record?.kind === 2 && record.face === 129 && record.code !== null && !record.children.length &&
    /^[a-z]$/i.test(String.fromCharCode(record.code))
}

/** Read a bounded Equation Native stream. Unsupported input fails the entire equation. */
export function parseMtef(native: Buffer): string {
  if (native.length < 28) throw new MtefError('truncated-native-header')
  const offset = native.readUInt16LE()
  const length = native.readUInt32LE(8)
  if (offset < 28 || offset > native.length || offset + length > native.length) {
    throw new MtefError('invalid-native-length')
  }
  const reader = new Reader(native.subarray(offset, offset + length))
  const version = reader.take(5)[0]
  if (version !== 5) throw new MtefError(`unsupported-mtef-${version}`)
  reader.cstring()
  reader.byte()
  const records = reader.records()
  if (reader.hasTrailingData()) throw new MtefError('unexpected-trailing-data')
  if (records.length !== 1 || records[0]?.kind !== 1) throw new MtefError('unsupported-equation-layout')
  const latex = render(records)
  if (!latex) throw new MtefError('empty-equation')
  return latex
}
