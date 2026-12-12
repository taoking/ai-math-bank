import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import * as CFB from 'cfb'
import type { Element } from '@xmldom/xmldom'
import { normalizeLatex } from '../../../shared/question/normalizeLatex'
import { readWordParts } from '../package'
import { EMPTY_WMF } from '../wmf'
import { digest, imageMime, imageResource, OriginalImages, type WordDrawingIdentity } from './images'
import { MtefError, parseMtef } from './mtef'
import { convertOmml, serializeOmml } from './omml'
import { Numbering, ParagraphStyles, type RunFormatting } from './styles'
import type {
  WordContentStream, WordFormulaFields, WordFormulaItem, WordImage, WordImageToStore, WordParagraph,
  WordReaderOptions, WordTablePath
} from './types'
import { attr, child, children, descendants, integer, is, ns, parseXml, readRelationships } from './xml'

export type * from './types'

const mainPart = 'word/document.xml'
const signature = Buffer.from('d0cf11e0a1b11ae1', 'hex')
const excludedWordElements = new Set(['pPr', 'rPr', 'del', 'moveFrom', 'delText', 'instrText', 'sdtPr', 'sdtEndPr'])

function storage(data: Buffer): CFB.CFB$Container {
  if (!data.subarray(0, 8).equals(signature)) throw new Error('OLE 签名无效')
  return CFB.parse(data)
}

function normalizedFormula(fields: WordFormulaFields, raw: string): WordFormulaItem {
  const normalized = normalizeLatex(raw)
  return { ...fields, warnings: normalized.warnings, status: 'ok', latex: normalized.latex, failureReason: null }
}

function failedFormula(fields: WordFormulaFields, failureReason: string): WordFormulaItem {
  return { ...fields, status: 'failed', latex: null, failureReason }
}

function blockNodes(elements: Element[], name: string): Element[] {
  return elements.flatMap(element => {
    if (is(element, ns.w, name)) return [element]
    if (is(element, ns.w, 'sdt')) {
      const content = child(element, 'sdtContent')
      return content ? blockNodes(children(content), name) : []
    }
    if (is(element, ns.w, 'customXml') || is(element, ns.w, 'ins') || is(element, ns.w, 'moveTo')) {
      return blockNodes(children(element), name)
    }
    return []
  })
}

function mediaNodes(node: Element): Element[] {
  return [...descendants(node, ns.a, 'blip'), ...descendants(node, ns.v, 'imagedata')]
}

function mediaLabel(node: Element): string[] {
  const descriptions = [...descendants(node, ns.wp, 'docPr'), ...descendants(node, ns.v, 'shape')]
  return descriptions.flatMap(item => ['descr', 'title', 'name', 'alt'].flatMap(key => {
    const value = item.getAttribute(key)?.trim()
    return value ? [value] : []
  }))
}

function pictureIdentity(group: Element, media: Element[]): WordDrawingIdentity | undefined {
  if (media.length !== 1) return
  const name = child(group, 'docPr', ns.wp)?.getAttribute('name')
  const pictures = descendants(group, ns.pic, 'pic')
  if (!name || pictures.length !== 1 || descendants(pictures[0]!, ns.a, 'blip')[0] !== media[0]) return
  const pictureName = descendants(pictures[0]!, ns.pic, 'cNvPr')[0]?.getAttribute('name')
  if (name !== pictureName) return
  if (is(group, ns.wp, 'anchor')) return { name, placement: 'anchor' }
  if (is(group, ns.wp, 'inline')) return { name, placement: 'inline' }
}

function roleOf(labels: string[]): WordImage['role'] {
  if (labels.some(label => /^(?:math\s?type|equation|math(?:ematical)? formula|formula|数学公式|公式)(?:$|[\s:：#_\-\d])/i.test(label))) return 'formula'
  if (labels.some(label => /^(?:figure|diagram|illustration)(?:$|[\s:：#_\-\d])|^(?:配图|示意图|图\s*[\d一二三四五六七八九十])/i.test(label))) return 'figure'
  return 'unclassified'
}

function cropValue(value: string | null | undefined): number {
  if (value && /^[+-]?\d+(?:\.\d+)?%$/.test(value)) {
    return Math.round(Number.parseFloat(value) * 1000)
  }
  return integer(value, 0)
}

class Reader {
  readonly stream: WordContentStream
  readonly resources = new Map<string, WordImageToStore>()
  private readonly omml: { fields: WordFormulaFields; xml: string; paragraph: WordParagraph }[] = []
  private readonly rels: Map<string, string>
  private readonly styles: ParagraphStyles
  private readonly numbering: Numbering
  private formulaCount = 0
  private imageCount = 0

  constructor(
    private readonly parts: Record<string, Uint8Array>,
    source: WordContentStream['source'],
    private readonly originals: OriginalImages | Record<string, Uint8Array>,
    private readonly signal?: AbortSignal
  ) {
    const read = (part: string) => parts[part] ? parseXml(parts[part]).documentElement ?? undefined : undefined
    this.rels = readRelationships(parts, mainPart)
    this.styles = new ParagraphStyles(read('word/styles.xml'))
    this.numbering = new Numbering(read('word/numbering.xml'))
    this.stream = { version: 1, source, paragraphs: [], tables: [], images: {}, warnings: [] }
  }

  private mediaPart(node?: Element): string | null {
    const id = attr(node, 'embed', ns.r) ?? attr(node, 'id', ns.r) ?? attr(node, 'relid', ns.o)
    return id ? this.rels.get(id) ?? null : null
  }

  private readImage(part: string | null, image: WordImage, drawing?: WordDrawingIdentity): void {
    if (!part || !this.parts[part]?.length) {
      image.warnings.push('missing-image')
      return
    }
    const bytes = this.parts[part]
    const packaged = imageResource(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), part)
    let resource = packaged
    image.origin = 'cleaned-docx'
    if (this.originals instanceof OriginalImages) {
      const original = this.originals.match(packaged, this.signal, drawing)
      if (original) {
        resource = original.resource
        image.origin = 'original-doc'
        image.originalLocation = original.location
      } else {
        image.warnings.push('original-doc-image-unmatched')
      }
    } else {
      const original = this.originals[part]
      if (original?.length) {
        resource = imageResource(Buffer.from(original.buffer, original.byteOffset, original.byteLength), part)
        image.origin = 'original-docx'
      } else {
        image.warnings.push('original-docx-image-missing')
      }
    }
    if (!resource.width || !resource.height) image.warnings.push('unsupported-image-format')
    image.sha256 = resource.sha256
    image.mime = resource.mime
    image.width = resource.width
    image.height = resource.height
    if (!this.resources.has(resource.sha256)) this.resources.set(resource.sha256, resource)
  }

  private image(node: Element, part: string | null, labels: string[], role: WordImage['role'], drawing?: WordDrawingIdentity): WordImage {
    const id = 'i' + String(++this.imageCount).padStart(3, '0')
    const crop = descendants(node, ns.a, 'srcRect')[0]
    const anchor = is(node, ns.wp, 'anchor') || descendants(node, ns.wp, 'anchor').length > 0
    const image: WordImage = {
      id, part, sha256: null, mime: null, width: null, height: null, origin: 'missing',
      placement: anchor ? 'anchor' : 'inline',
      crop: {
        l: cropValue(crop?.getAttribute('l')), t: cropValue(crop?.getAttribute('t')),
        r: cropValue(crop?.getAttribute('r')), b: cropValue(crop?.getAttribute('b'))
      },
      role, altText: labels[0] ?? null, warnings: []
    }
    this.readImage(part, image, drawing)
    if (role === 'unclassified') image.warnings.push('image-classification-uncertain')
    this.stream.images[id] = image
    return image
  }

  private formulaFields(
    paragraph: WordParagraph, source: WordFormulaFields['source'], display: WordFormulaFields['display'], part: string | null
  ): WordFormulaFields {
    const fields: WordFormulaFields = {
      type: 'formula', position: paragraph.items.length + 1, id: 'f' + String(++this.formulaCount).padStart(4, '0'),
      source, display, preview: null, previewFailureReason: 'missing-preview', warnings: []
    }
    const bytes = part ? this.parts[part] : undefined
    if (!part || !bytes) return fields
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (bytes.length === 0 || buffer.equals(EMPTY_WMF)) {
      fields.previewFailureReason = 'damaged-preview'
      return fields
    }
    const mime = imageMime(buffer, part)
    if (/^word\/media\/[^/]+\.(?:wmf|emf|png|jpe?g)$/i.test(part) &&
        ['image/wmf', 'image/emf', 'image/png', 'image/jpeg'].includes(mime)) {
      fields.preview = { part, mime }
      fields.previewFailureReason = null
    } else fields.previewFailureReason = mime === 'application/octet-stream' &&
        /\.(?:wmf|emf|png|jpe?g)$/i.test(part) ? 'damaged-preview' : 'unsupported-preview-type'
    return fields
  }

  private object(node: Element, paragraph: WordParagraph): void {
    const object = descendants(node, ns.o, 'OLEObject')[0]
    const id = attr(object, 'id', ns.r)
    const part = id ? this.rels.get(id) : undefined
    const preview = this.mediaPart(mediaNodes(node)[0])
    const labels = mediaLabel(node)
    const program = object?.getAttribute('ProgID')?.trim() ?? ''
    const nonMath = /^(?:Excel|Word|PowerPoint|Package|Visio|AcroExch)(?:\.|$)/i.test(program)
    const wps = /(?:wps|kingsoft).*(?:equation|math|formula)/i.test(program)
    const knownMath = /^(?:equation|mathtype)(?:\.|$)/i.test(program) || roleOf(labels) === 'formula'
    let failure = 'missing-ole-object'
    let hasEquationStream = false
    let native: Buffer | undefined
    const bytes = part && this.parts[part]
    if (!nonMath && bytes) {
      try {
        const data = storage(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
        const streams = data.FileIndex.filter(item => item.type === 2 && item.name === 'Equation Native')
        hasEquationStream = streams.length > 0
        if (streams.length === 1 && streams[0]?.content?.length && streams[0].size === streams[0].content.length) {
          native = Buffer.from(streams[0].content)
        } else failure = streams.length > 0 ? 'invalid-equation-native' : 'missing-equation-native'
      } catch {
        failure = 'invalid-ole-object'
      }
    }
    if (nonMath || (!hasEquationStream && !knownMath && !wps)) {
      const image = this.image(node, preview, labels, 'unclassified')
      image.warnings.push('unsupported-embedded-object')
      paragraph.items.push({ type: 'image', position: paragraph.items.length + 1, id: image.id })
      return
    }

    const fields = this.formulaFields(paragraph, native || !wps ? 'mtef' : 'wps', 'inline', preview)
    if (part) fields.olePart = part
    if (!native) {
      paragraph.items.push(failedFormula(fields, wps ? 'wps-equation-needs-vision' : failure))
      return
    }
    try {
      paragraph.items.push(normalizedFormula(fields, parseMtef(native)))
    } catch (error) {
      if (!(error instanceof MtefError)) throw error
      paragraph.items.push(failedFormula(fields, error.message))
    }
  }

  private drawing(node: Element, paragraph: WordParagraph): void {
    const groups = children(node).filter(element => is(element, ns.wp, 'anchor') || is(element, ns.wp, 'inline'))
    for (const group of groups.length ? groups : [node]) {
      const media = mediaNodes(group)
      const labels = mediaLabel(group)
      const role = roleOf(labels)
      const identity = pictureIdentity(group, media)
      for (const reference of media.length ? media : [undefined]) {
        const part = this.mediaPart(reference)
        const image = this.image(group, part, labels, role, identity)
        if (role === 'formula') {
          const fields = this.formulaFields(paragraph, 'image', 'inline', part)
          fields.imageId = image.id
          paragraph.items.push(failedFormula(fields, 'picture-equation-needs-vision'))
        } else {
          paragraph.items.push({ type: 'image', position: paragraph.items.length + 1, id: image.id })
        }
      }
    }
  }

  private math(node: Element, paragraph: WordParagraph, display: 'inline' | 'block', preview: string | null): void {
    const fields = this.formulaFields(paragraph, 'omml', display, preview)
    const xml = serializeOmml(node, this.signal)
    if (xml) this.omml.push({ fields, paragraph, xml })
    paragraph.items.push(failedFormula(fields, xml ? 'omml-conversion-failed' : 'unsupported-omml-element'))
  }

  private alternate(node: Element) {
    const branches = children(node)
    const fallback = branches.find(branch => is(branch, ns.mc, 'Fallback'))
    const supported = new Set(Object.values(ns))
    const choice = branches.find(branch => {
      if (!is(branch, ns.mc, 'Choice')) return false
      const prefixes = branch.getAttribute('Requires')?.trim().split(/\s+/) ?? []
      return prefixes.length > 0 && prefixes.every(prefix => supported.has(branch.lookupNamespaceURI(prefix) ?? ''))
    })
    return { branch: choice ?? fallback, preview: choice && fallback ? this.mediaPart(mediaNodes(fallback)[0]) : null }
  }

  private text(paragraph: WordParagraph, text: string, formatting: RunFormatting): void {
    if (!text) return
    const last = paragraph.items.at(-1)
    if (last?.type === 'text' && paragraph.pageBreaks.at(-1)?.afterPosition !== last.position &&
        last.bold === formatting.bold && last.underline === formatting.underline && last.italic === formatting.italic &&
        last.verticalAlign === formatting.verticalAlign) {
      last.text += text
    } else {
      paragraph.items.push({ type: 'text', position: paragraph.items.length + 1, text, ...formatting })
    }
  }

  private inline(
    node: Element, paragraph: WordParagraph, formatting: RunFormatting, runFormatting: (run: Element) => RunFormatting,
    preview: string | null = null
  ): void {
    this.signal?.throwIfAborted()
    if (is(node, ns.mc, 'AlternateContent')) {
      const alternate = this.alternate(node)
      if (alternate.branch) {
        for (const element of children(alternate.branch)) this.inline(element, paragraph, formatting, runFormatting, alternate.preview)
      }
      return
    }
    if (is(node, ns.m, 'oMath')) {
      this.math(node, paragraph, 'inline', preview)
      return
    }
    if (is(node, ns.m, 'oMathPara')) {
      for (const math of children(node).filter(element => is(element, ns.m, 'oMath'))) this.math(math, paragraph, 'block', preview)
      return
    }
    const name = node.localName
    if (name && is(node, ns.w, name)) {
      if (excludedWordElements.has(name)) return
      if (is(node, ns.w, 'r')) formatting = runFormatting(node)
      switch (name) {
        case 'object':
          this.object(node, paragraph)
          return
        case 'drawing':
        case 'pict':
          this.drawing(node, paragraph)
          return
        case 't':
          this.text(paragraph, node.textContent ?? '', formatting)
          return
        case 'tab': case 'ptab':
          this.text(paragraph, '\t', formatting)
          return
        case 'noBreakHyphen':
          this.text(paragraph, '‑', formatting)
          return
        case 'softHyphen':
          this.text(paragraph, '\u00ad', formatting)
          return
        case 'sym': {
          const code = attr(node, 'char')
          if (code && /^[0-9a-f]{4}$/i.test(code)) this.text(paragraph, String.fromCharCode(Number.parseInt(code, 16)), formatting)
          this.stream.warnings.push(`第 ${paragraph.number} 段包含依赖字体的符号，请核对原件。`)
          return
        }
        case 'br':
          if (attr(node, 'type') === 'page') paragraph.pageBreaks.push({ afterPosition: paragraph.items.length, kind: 'manual' })
          this.text(paragraph, '\n', formatting)
          return
        case 'cr':
          this.text(paragraph, '\n', formatting)
          return
        case 'lastRenderedPageBreak':
          paragraph.pageBreaks.push({ afterPosition: paragraph.items.length, kind: 'rendered' })
          return
      }
    }
    for (const element of children(node)) this.inline(element, paragraph, formatting, runFormatting, preview)
  }

  private paragraph(node: Element, tablePath: WordTablePath): void {
    const props = this.styles.paragraph(node)
    const number = this.stream.paragraphs.length + 1
    const listLabel = this.numbering.label(props.numId, props.level, props.style)
    const paragraph: WordParagraph = {
      number, tablePath, style: props.style, outlineLevel: props.outlineLevel, listLabel, items: [], pageBreaks: []
    }
    if (props.pageBreakBefore) paragraph.pageBreaks.push({ afterPosition: 0, kind: 'before-paragraph' })
    if (props.numId && props.numId !== '0' && listLabel === null) this.stream.warnings.push(`第 ${number} 段的自动编号未能还原。`)
    for (const element of children(node)) this.inline(element, paragraph, {}, props.formatting)
    this.stream.paragraphs.push(paragraph)
  }

  private table(node: Element, parentPath: WordTablePath): void {
    const number = this.stream.tables.length + 1
    const table: WordContentStream['tables'][number] = { number, parentPath, rows: [] }
    this.stream.tables.push(table)
    for (const [rowIndex, row] of blockNodes(children(node), 'tr').entries()) {
      const cells: (typeof table.rows)[number]['cells'] = []
      const before = child(child(row, 'trPr'), 'gridBefore')
      let gridColumn = 1 + Math.max(0, integer(attr(before, 'val'), 0))
      for (const [cellIndex, cell] of blockNodes(children(row), 'tc').entries()) {
        const props = child(cell, 'tcPr')
        const merge = child(props, 'vMerge')
        const gridSpan = Math.max(1, integer(attr(child(props, 'gridSpan'), 'val'), 1))
        cells.push({ gridColumn, gridSpan, verticalMerge: merge ? attr(merge, 'val') === 'restart' ? 'restart' : 'continue' : null })
        this.walk(cell, [...parentPath, [number, rowIndex + 1, cellIndex + 1]])
        gridColumn += gridSpan
      }
      table.rows.push({ cells })
    }
  }

  private walk(container: Element, tablePath: WordTablePath): void {
    for (const element of children(container)) {
      this.signal?.throwIfAborted()
      if (is(element, ns.w, 'p')) this.paragraph(element, tablePath)
      else if (is(element, ns.w, 'tbl')) this.table(element, tablePath)
      else if (is(element, ns.w, 'sdt')) {
        const content = child(element, 'sdtContent')
        if (content) this.walk(content, tablePath)
      } else if (is(element, ns.w, 'customXml') || is(element, ns.w, 'ins') || is(element, ns.w, 'moveTo')) {
        this.walk(element, tablePath)
      } else if (is(element, ns.mc, 'AlternateContent')) {
        const { branch } = this.alternate(element)
        if (branch) this.walk(branch, tablePath)
      } else if (is(element, ns.w, 'altChunk')) {
        this.stream.warnings.push('正文包含未展开的外部文档对象，请核对原件。')
      }
    }
  }

  async read(pandocPath?: string): Promise<void> {
    const main = this.parts[mainPart]
    const body = main && child(parseXml(main).documentElement ?? undefined, 'body')
    if (!body) throw new Error('DOCX 缺少 Word 正文')
    this.walk(body, [])
    const results = await convertOmml(this.omml.map(({ fields, xml }) => ({ id: fields.id, xml })), pandocPath, this.signal)
    for (const { fields, paragraph } of this.omml) {
      const result = results.get(fields.id)
      paragraph.items[fields.position - 1] = result?.latex ? normalizedFormula(fields, result.latex)
        : failedFormula(fields, result?.failureReason ?? 'omml-conversion-failed')
    }
    const undetermined = Object.values(this.stream.images).filter(image => image.role === 'unclassified').length
    if (undetermined) this.stream.warnings.push(`${undetermined} 处图片缺乏用途标记，已保留供审核。`)
  }
}

/** Read the prepared body and original image payloads. Run in an import worker for large files. */
export async function readWordContent(options: WordReaderOptions): Promise<WordContentStream> {
  const { sourcePath, cleanedPath, signal } = options
  signal?.throwIfAborted()
  const ext = extname(sourcePath).toLowerCase()
  if (ext !== '.doc' && ext !== '.docx') throw new Error('请选择 DOC 或 DOCX 文件')
  const source = await readFile(sourcePath, { signal })
  const prepared = sourcePath === cleanedPath ? source : await readFile(cleanedPath, { signal })
  const parts = readWordParts(prepared)
  const originals = ext === '.doc' ? new OriginalImages(storage(source), signal)
    : source === prepared ? parts : readWordParts(source)
  const reader = new Reader(parts, { filename: basename(sourcePath), sha256: digest(source) }, originals, signal)
  await reader.read(options.pandocPath)
  for (const resource of reader.resources.values()) {
    signal?.throwIfAborted()
    await options.storeImage(resource, signal)
  }
  signal?.throwIfAborted()
  return reader.stream
}
