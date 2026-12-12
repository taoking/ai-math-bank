import type { Element } from '@xmldom/xmldom'
import { attr, child, children, integer, is, ns } from './xml'

const val = (element: Element | undefined): string | null => attr(element, 'val')
function on(element: Element | undefined): boolean | undefined {
  return element && !/^(?:0|false|off)$/.test(val(element) ?? 'true')
}

export interface RunFormatting {
  bold?: true
  italic?: true
  underline?: true
  verticalAlign?: 'superscript' | 'subscript'
}

export class ParagraphStyles {
  private readonly styles = new Map<string, Element>()
  private readonly defaults: Element | undefined
  private defaultStyle: string | null = null

  constructor(root?: Element) {
    if (!root) return
    this.defaults = child(root, 'docDefaults')
    for (const style of children(root)) {
      if (!is(style, ns.w, 'style')) continue
      const id = attr(style, 'styleId')
      if (id === null) continue
      this.styles.set(id, style)
      if (attr(style, 'type') === 'paragraph' && /^(?:1|true|on)$/.test(attr(style, 'default') ?? '')) {
        this.defaultStyle = id
      }
    }
  }

  private chain(from: string | null): Element[] {
    const result: Element[] = []
    const seen = new Set<Element>()
    let current = this.styles.get(from ?? '')
    while (current && !seen.has(current)) {
      result.push(current)
      seen.add(current)
      current = this.styles.get(val(child(current, 'basedOn')) ?? '')
    }
    return result
  }

  paragraph(node: Element) {
    const direct = child(node, 'pPr')
    const style = val(child(direct, 'pStyle')) ?? this.defaultStyle
    const chain = this.chain(style)
    const defaults = child(child(this.defaults, 'pPrDefault'), 'pPr')
    const properties = [direct, ...chain.map(style => child(style, 'pPr')), defaults]
    const outline = integer(val(properties.map(property => child(property, 'outlineLvl')).find(Boolean)), 9)
    const numberings = properties.map(property => child(property, 'numPr'))
    const numId = numberings.map(property => val(child(property, 'numId'))).find(value => value !== null) ?? null
    const ilvl = numberings.map(property => val(child(property, 'ilvl'))).find(value => value !== null) ?? null
    const runDefaults = child(child(this.defaults, 'rPrDefault'), 'rPr')
    const runStyles = chain.reverse().map(style => child(style, 'rPr'))
    return {
      style, outlineLevel: outline >= 0 && outline <= 8 ? outline + 1 : null,
      numId, level: ilvl === null ? null : integer(ilvl, -1),
      pageBreakBefore: on(properties.map(property => child(property, 'pageBreakBefore')).find(Boolean)),
      formatting: (run: Element): RunFormatting => {
        const formatting: RunFormatting = {}
        const direct = child(run, 'rPr')
        const linked = this.chain(val(child(direct, 'rStyle'))).reverse().map(style => child(style, 'rPr'))
        const inheritedStyles = [...runStyles, ...linked]
        const cascade = [runDefaults, ...inheritedStyles, direct]
        const alignment = val(cascade.map(properties => child(properties, 'vertAlign')).findLast(Boolean))
        if (alignment === 'superscript' || alignment === 'subscript') formatting.verticalAlign = alignment
        for (const [key, tag] of [['bold', 'b'], ['italic', 'i'], ['underline', 'u']] as const) {
          const find = (properties?: Element) => child(properties, tag)
          const explicit = find(direct)
          if (key === 'underline') {
            const last = cascade.map(find).findLast(Boolean)
            if (last && val(last) !== 'none') formatting.underline = true
          } else {
            // Word's style-level toggle flips an inherited value. Direct run
            // properties set the value regardless of the current style.
            let value = !!on(find(runDefaults))
            for (const inherited of inheritedStyles) {
              if (on(find(inherited))) value = !value
            }
            if (explicit ? on(explicit) : value) formatting[key] = true
          }
        }
        return formatting
      }
    }
  }
}

type Level = { format: string; label: string; start: number; restart: number; legal: boolean; style: string | null }

function letters(value: number, uppercase: boolean): string {
  // Word numbers uppercase/lowercase letter lists as A ... Z, AA ... ZZ.
  if (value < 1 || value > 2600) return String(value)
  const code = (uppercase ? 65 : 97) + (value - 1) % 26
  return String.fromCharCode(code).repeat(1 + Math.floor((value - 1) / 26))
}

function roman(value: number): string {
  if (value < 1 || value > 3999) return String(value)
  let result = ''
  for (const [n, glyph] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const) {
    result += glyph.repeat(Math.floor(value / n))
    value %= n
  }
  return result
}

function listValue(format: string, value: number): string | null {
  switch (format) {
    case 'decimal': return String(value)
    case 'decimalZero': return String(value).padStart(2, '0')
    case 'upperLetter': return letters(value, true)
    case 'lowerLetter': return letters(value, false)
    case 'upperRoman': return roman(value)
    case 'lowerRoman': return roman(value).toLowerCase()
    case 'none': return ''
    default: return null
  }
}

export class Numbering {
  private readonly abstracts = new Map<string, Element>()
  private readonly instances = new Map<string, Element>()
  private readonly counters = new Map<string, Map<number, number>>()

  constructor(root?: Element) {
    for (const item of root ? children(root) : []) {
      const abstractId = is(item, ns.w, 'abstractNum') ? attr(item, 'abstractNumId') : null
      const instanceId = is(item, ns.w, 'num') ? attr(item, 'numId') : null
      if (abstractId !== null) this.abstracts.set(abstractId, item)
      if (instanceId !== null) this.instances.set(instanceId, item)
    }
  }

  private level(instance: Element, index: number): Level | null {
    const abstract = this.abstracts.get(val(child(instance, 'abstractNumId')) ?? '')
    const override = children(instance).find(item => is(item, ns.w, 'lvlOverride') && integer(attr(item, 'ilvl'), -1) === index)
    const base = (abstract ? children(abstract) : []).find(item => is(item, ns.w, 'lvl') && integer(attr(item, 'ilvl'), -1) === index)
    const properties = child(override, 'lvl') ?? base
    if (!properties) return null
    const label = val(child(properties, 'lvlText'))
    if (label === null) return null
    return {
      format: val(child(properties, 'numFmt')) ?? 'decimal',
      label, start: integer(val(child(override, 'startOverride')), integer(val(child(properties, 'start')), 1)),
      restart: integer(val(child(properties, 'lvlRestart')), index),
      legal: !!on(child(properties, 'isLgl')), style: val(child(properties, 'pStyle'))
    }
  }

  label(id: string | null, index: number | null, style: string | null): string | null {
    if (!id || id === '0') return null
    const instance = this.instances.get(id)
    if (!instance) return null
    if (index === null) {
      index = 0
      if (style) {
        for (let i = 0; i <= 8; i++) {
          if (this.level(instance, i)?.style !== style) continue
          index = i
          break
        }
      }
    }
    if (index < 0 || index > 8) return null
    const level = this.level(instance, index)
    if (!level) return null
    const counters = this.counters.get(id) ?? new Map<number, number>()
    counters.set(index, (counters.get(index) ?? level.start - 1) + 1)
    for (const deeper of counters.keys()) {
      if (deeper > index && this.level(instance, deeper)?.restart === index + 1) counters.delete(deeper)
    }
    this.counters.set(id, counters)

    let unrecognised = false
    const label = level.label.replace(/%([1-9])/g, (token, n: string) => {
      const referenced = Number(n) - 1
      if (referenced > index) return ''
      const refLevel = this.level(instance, referenced)
      const value = refLevel && listValue(level.legal ? 'decimal' : refLevel.format, counters.get(referenced) ?? refLevel.start)
      if (value === null) unrecognised = true
      return value ?? token
    })
    return unrecognised ? null : label
  }
}
