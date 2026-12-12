import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as CFB from 'cfb'
import { encode } from 'fast-png'
import { strToU8, zipSync } from 'fflate'
import katex from 'katex'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readWordContent } from '../src/main/word/reader'
import { EMPTY_WMF } from '../src/main/word/wmf'

const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const wp = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
const m = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const namespaces = `xmlns:w="${w}" xmlns:r="${r}" xmlns:a="${a}" xmlns:wp="${wp}" xmlns:m="${m}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:v="urn:schemas-microsoft-com:vml"`

function document(body: string): Uint8Array {
  return strToU8(`<w:document ${namespaces}><w:body>${body}</w:body></w:document>`)
}

function relations(...rels: string[]): Uint8Array {
  return strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`)
}

function text(value: string): string {
  return `<w:r><w:t>${value}</w:t></w:r>`
}

function picture(id: string, label: string, placement = 'inline'): string {
  return `<w:drawing><wp:${placement}><wp:docPr id="1" name="${label}"/><a:graphic><a:blip r:embed="${id}"/><a:srcRect l="501"/></a:graphic></wp:${placement}></w:drawing>`
}

function object(id: string, preview: string | null, progId = 'Equation.3'): string {
  return `<w:object><v:shape>${preview ? `<v:imagedata r:id="${preview}"/>` : ''}</v:shape><o:OLEObject ProgID="${progId}" r:id="${id}"/></w:object>`
}

function equationNative(version: number, characters: [number, number][]): Buffer {
  const header = Buffer.alloc(28)
  const records = Buffer.from([version, 0, 0, 0, 0, 0, 0, 1, 0,
    ...characters.flatMap(([code, face]) => [2, 0, face, code & 0xff, code >> 8]), 0, 0
  ])
  header.writeUInt16LE(28)
  header.writeUInt32LE(records.length, 8)
  return Buffer.concat([header, records])
}

function ole(streams: Record<string, Buffer>): Buffer {
  const compound = CFB.utils.cfb_new()
  for (const [key, bytes] of Object.entries(streams)) CFB.utils.cfb_add(compound, key, bytes)
  const bytes: Uint8Array = CFB.write(compound, { type: 'buffer' })
  return Buffer.from(bytes)
}

function png(value: number, width = 1): Uint8Array {
  return encode({ data: new Uint8Array(width * 3).fill(value), width, height: 1, channels: 3 })
}

let directory: string, sourcePath: string, cleanedPath: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'word-reader-'))
  sourcePath = join(directory, 'original.docx')
  cleanedPath = join(directory, 'cleaned.docx')
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

describe('readWordContent', () => {
  it('preserves ordered positions, table structure, inherited styles, numbering and full image bytes', async () => {
    const styles = strToU8(`<w:styles ${namespaces}>
      <w:style w:type="paragraph" w:styleId="Normal" w:default="1"/>
      <w:style w:type="paragraph" w:styleId="Base"><w:pPr><w:outlineLvl w:val="1"/>
      <w:numPr><w:numId w:val="5"/></w:numPr></w:pPr><w:rPr><w:b/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Child"><w:basedOn w:val="Base"/></w:style>
    </w:styles>`)
    const numbering = strToU8(`<w:numbering ${namespaces}>
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperLetter"/>
      <w:lvlText w:val="(%1)"/><w:pStyle w:val="Child"/></w:lvl></w:abstractNum>
      <w:num w:numId="5"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride></w:num>
    </w:numbering>`)
    const style = '<w:pPr><w:pStyle w:val="Child"/></w:pPr>'
    const localMedia = '<Relationship Id="img" Target="/word/media/a%20b.png"/>'
    const eq = '<Relationship Id="eq" Target="embeddings/eq.bin"/>'
    const image = png(100, 2)
    const prepared = {
      'word/document.xml': document(`
        <w:p>${style}${text(' A ')}<w:r><w:rPr><w:b w:val="0"/><w:u/></w:rPr><w:t>B</w:t></w:r>
          <w:r><w:lastRenderedPageBreak/>${picture('img', 'Figure 1', 'anchor')}</w:r>${text('after')}</w:p>
        <w:tbl><w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr><w:tc>
          <w:tcPr><w:gridSpan w:val="2"/><w:vMerge w:val="restart"/></w:tcPr>
          <w:p>${style}${text('cell')}<w:r>${object('eq', 'img')}</w:r></w:p>
          <w:tbl><w:tr><w:tc><w:p><w:r>${picture('img', 'Picture')}</w:r></w:p></w:tc></w:tr></w:tbl>
          <w:p/>
        </w:tc></w:tr></w:tbl>
        <w:sdt><w:sdtPr/><w:sdtContent><w:p>${text('after table')}</w:p></w:sdtContent></w:sdt>
      `),
      'word/styles.xml': styles, 'word/numbering.xml': numbering,
      'word/_rels/document.xml.rels': relations(localMedia, eq),
      'word/embeddings/eq.bin': ole({ 'Equation Native': equationNative(5, [[50, 136], [99, 129], [109, 129]]) }),
      'word/media/a b.png': png(101, 2)
    }
    writeFileSync(cleanedPath, zipSync(prepared))
    writeFileSync(sourcePath, zipSync({ ...prepared, 'word/media/a b.png': image }))
    const storeImage = vi.fn()
    const stream = await readWordContent({ sourcePath, cleanedPath, storeImage })
    expect(stream.paragraphs.map(p => [p.number, p.tablePath, p.style, p.listLabel, p.outlineLevel])).toEqual([
      [1, [], 'Child', '(C)', 2], [2, [[1, 1, 1]], 'Child', '(D)', 2],
      [3, [[1, 1, 1], [2, 1, 1]], 'Normal', null, null], [4, [[1, 1, 1]], 'Normal', null, null],
      [5, [], 'Normal', null, null]
    ])
    expect(stream.paragraphs[0]).toMatchObject({
      pageBreaks: [{ afterPosition: 2, kind: 'rendered' }],
      items: [
        { type: 'text', position: 1, text: ' A ', bold: true },
        { type: 'text', position: 2, text: 'B', underline: true },
        { type: 'image', position: 3, id: 'i001' },
        { type: 'text', position: 4, text: 'after', bold: true }
      ]
    })
    expect(stream.paragraphs[0]?.items[1]).not.toHaveProperty('bold')
    expect(stream.paragraphs[1]?.items[1]).toMatchObject({
      type: 'formula', position: 2, id: 'f0001', status: 'ok', source: 'mtef',
      latex: '2\\mathrm{cm}', preview: { part: 'word/media/a b.png', mime: 'image/png' }
    })
    expect(stream.tables[0]?.rows[0]?.cells[0]).toEqual({ gridColumn: 2, gridSpan: 2, verticalMerge: 'restart' })
    expect(stream.tables[1]?.parentPath).toEqual([[1, 1, 1]])
    expect(storeImage).toHaveBeenCalledTimes(1)
    expect(storeImage).toHaveBeenCalledWith(expect.objectContaining({ bytes: Buffer.from(image), width: 2, height: 1 }), undefined)
    expect(stream.images.i001).toMatchObject({ placement: 'anchor', origin: 'original-docx', role: 'figure', crop: { l: 501 } })
    expect(stream.images.i002).toMatchObject({ sha256: stream.images.i001?.sha256, role: 'unclassified' })
  })

  it('keeps failed equation identities and cleaned previews while reading later items', async () => {
    const files = {
      'word/document.xml': document(`<w:p><w:r>
        ${object('old', 'clean')}${object('bad', 'empty')}${object('missing', 'remote')}
        ${object('missing', 'clean', 'KWPS.Equation.3')}${picture('clean', 'Equation 5')}
        </w:r>${text('still present')}</w:p>`),
      'word/_rels/document.xml.rels': relations(
        '<Relationship Id="old" Target="embeddings/old.bin"/>', '<Relationship Id="bad" Target="embeddings/bad.bin"/>',
        '<Relationship Id="clean" Target="media/e.png"/>', '<Relationship Id="empty" Target="media/empty.wmf"/>',
        '<Relationship Id="remote" Target="https://invalid.example/e.png" TargetMode="External"/>'
      ),
      'word/embeddings/old.bin': ole({ 'Equation Native': equationNative(3, []) }),
      'word/embeddings/bad.bin': Buffer.of(1),
      'word/media/e.png': png(40),
      'word/media/empty.wmf': EMPTY_WMF
    }
    writeFileSync(sourcePath, zipSync(files))
    const storeImage = vi.fn()
    const stream = await readWordContent({ sourcePath, cleanedPath: sourcePath, storeImage })
    expect(stream.paragraphs[0]?.items).toMatchObject([
      { id: 'f0001', source: 'mtef', status: 'failed', failureReason: 'unsupported-mtef-3', preview: { part: 'word/media/e.png' } },
      { id: 'f0002', source: 'mtef', status: 'failed', failureReason: 'invalid-ole-object', preview: null, previewFailureReason: 'damaged-preview' },
      { id: 'f0003', source: 'mtef', status: 'failed', failureReason: 'missing-ole-object', preview: null, previewFailureReason: 'missing-preview' },
      { id: 'f0004', source: 'wps', status: 'failed', failureReason: 'wps-equation-needs-vision', preview: { part: 'word/media/e.png' } },
      { id: 'f0005', source: 'image', status: 'failed', failureReason: 'picture-equation-needs-vision', imageId: 'i001' },
      { type: 'text', position: 6, text: 'still present' }
    ])
    expect(storeImage).toHaveBeenCalledTimes(1)
  })

  it('retains previews for spreadsheet and unidentified OLE objects without treating them as formulas', async () => {
    const preview = png(40, 16)
    const prepared = {
      'word/document.xml': document(`<w:p><w:r>${object('sheet', 'preview', 'Excel.Sheet.12')}${object('unknown', 'preview', '')}${object('valid', null, '')}</w:r></w:p>`),
      'word/_rels/document.xml.rels': relations(
        '<Relationship Id="sheet" Target="embeddings/sheet.xlsx"/>',
        '<Relationship Id="unknown" Target="embeddings/unknown.bin"/>',
        '<Relationship Id="valid" Target="embeddings/equation.bin"/>',
        '<Relationship Id="preview" Target="media/preview.png"/>'
      ),
      'word/embeddings/sheet.xlsx': zipSync({ 'xl/workbook.xml': strToU8('<workbook/>') }),
      'word/embeddings/unknown.bin': Buffer.of(1, 2, 3),
      'word/embeddings/equation.bin': ole({ 'Equation Native': equationNative(5, [[120, 131]]) }),
      'word/media/preview.png': png(41)
    }
    writeFileSync(sourcePath, zipSync({ ...prepared, 'word/media/preview.png': preview }))
    writeFileSync(cleanedPath, zipSync(prepared))
    const storeImage = vi.fn()
    const result = await readWordContent({ sourcePath, cleanedPath, storeImage })
    expect(result.paragraphs[0]?.items).toMatchObject([
      { type: 'image', id: 'i001', position: 1 }, { type: 'image', id: 'i002', position: 2 },
      { type: 'formula', id: 'f0001', position: 3, latex: 'x', status: 'ok' }
    ])
    expect(storeImage).toHaveBeenCalledTimes(1)
    expect(storeImage).toHaveBeenCalledWith(expect.objectContaining({ bytes: Buffer.from(preview), width: 16 }), undefined)
    expect(Object.values(result.images)).toEqual(Array(2).fill(expect.objectContaining({
      role: 'unclassified', origin: 'original-docx', warnings: expect.arrayContaining(['unsupported-embedded-object'])
    })))
  })

  it.each([0x20, 0xef04])('preserves MTEF bar context and removes a complete trailing control space (%s)', async space => {
    const content = [...'∥x∥+AB∥CD'].map((character): [number, number] => [character.charCodeAt(0), 131])
    writeFileSync(sourcePath, zipSync({
      'word/document.xml': document(`<w:p><w:r>${object('equation', null)}</w:r></w:p>`),
      'word/_rels/document.xml.rels': relations('<Relationship Id="equation" Target="embeddings/equation.bin"/>'),
      'word/embeddings/equation.bin': ole({ 'Equation Native': equationNative(5, [...content, [space, 129]]) })
    }))
    const result = await readWordContent({ sourcePath, cleanedPath: sourcePath, storeImage: vi.fn() })
    const formula = result.paragraphs[0]?.items[0]
    const latex = String.raw`\Vert x\Vert+AB\parallel CD`
    expect(formula).toMatchObject({ type: 'formula', source: 'mtef', status: 'ok', latex, warnings: [] })
    expect(() => katex.renderToString(latex, { strict: 'error' })).not.toThrow()
  })

  it('recovers an original DOC image once per content hash across repeated references', async () => {
    sourcePath = join(directory, 'original.doc')
    const original = png(100)
    const other = png(201)
    writeFileSync(sourcePath, ole({
      WordDocument: Buffer.of(0),
      Data: Buffer.concat([Buffer.from('prefix'), original, Buffer.from('separator'), other])
    }))
    writeFileSync(cleanedPath, zipSync({
      'word/document.xml': document(`<w:p><w:r>${picture('a', 'Picture')}${picture('a', 'Picture')}</w:r></w:p>`),
      'word/_rels/document.xml.rels': relations('<Relationship Id="a" Target="media/a.png"/>'),
      'word/media/a.png': encode({ data: Uint8Array.of(100), width: 1, height: 1, channels: 1 })
    }))
    const storeImage = vi.fn()
    const result = await readWordContent({ sourcePath, cleanedPath, storeImage })
    expect(storeImage).toHaveBeenCalledTimes(1)
    expect(storeImage).toHaveBeenCalledWith(expect.objectContaining({ bytes: Buffer.from(original) }), undefined)
    expect(result.images.i001).toMatchObject({ origin: 'original-doc', originalLocation: { stream: 'Data', offset: 6 } })
    expect(result.images.i002?.sha256).toEqual(result.images.i001?.sha256)
  })

  it('keeps the converted image when an original DOC image merely looks similar', async () => {
    sourcePath = join(directory, 'original.doc')
    const line = (x: number) => {
      const data = Buffer.alloc(100 * 100, 255)
      for (let y = 0; y < 100; y++) data[y * 100 + x] = 0
      return encode({ data, width: 100, height: 100, channels: 1 })
    }
    const converted = line(52)
    writeFileSync(sourcePath, ole({ WordDocument: Buffer.of(0), Data: Buffer.from(line(12)) }))
    writeFileSync(cleanedPath, zipSync({
      'word/document.xml': document(`<w:p><w:r>${picture('a', 'Picture')}</w:r></w:p>`),
      'word/_rels/document.xml.rels': relations('<Relationship Id="a" Target="media/a.png"/>'),
      'word/media/a.png': converted
    }))

    const storeImage = vi.fn()
    const result = await readWordContent({ sourcePath, cleanedPath, storeImage })
    expect(result.images.i001).toMatchObject({
      origin: 'cleaned-docx', warnings: expect.arrayContaining(['original-doc-image-unmatched'])
    })
    expect(result.images.i001).not.toHaveProperty('originalLocation')
    expect(storeImage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ bytes: Buffer.from(converted) }), undefined)
  })

  it('returns OMML fallbacks and does not emit alternate drawings when Pandoc is unavailable', async () => {
    writeFileSync(sourcePath, zipSync({
      'word/document.xml': document(`
        <w:p><mc:AlternateContent><mc:Choice Requires="m">
          <m:oMathPara><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></m:oMathPara>
        </mc:Choice><mc:Fallback><w:r>${picture('a', 'Equation')}</w:r></mc:Fallback></mc:AlternateContent>
        <m:oMath><m:unknown/></m:oMath>
        </w:p>
      `),
      'word/_rels/document.xml.rels': relations('<Relationship Id="a" Target="media/a.png"/>'),
      'word/media/a.png': png(101)
    }))
    const storeImage = vi.fn()
    const result = await readWordContent({ sourcePath, cleanedPath: sourcePath, storeImage })
    expect(result.paragraphs[0]?.items).toMatchObject([
      { type: 'formula', id: 'f0001', source: 'omml', display: 'block', status: 'failed', failureReason: 'omml-pandoc-unavailable',
        preview: { part: 'word/media/a.png' } },
      { type: 'formula', id: 'f0002', source: 'omml', display: 'inline', status: 'failed', failureReason: 'unsupported-omml-element' }
    ])
    expect(storeImage).not.toHaveBeenCalled()
  })
})
