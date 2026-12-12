import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as CFB from 'cfb'
import { encode } from 'fast-png'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readWordContent } from '../src/main/word/reader'
import { ns } from '../src/main/word/reader/xml'

type Picture = { name: string; bytes: Uint8Array; placement: 'inline' | 'anchor' }

function numbers(...values: number[]): Buffer {
  const bytes = Buffer.alloc(4 * values.length)
  values.forEach((value, i) => bytes.writeUInt32LE(value, i * 4))
  return bytes
}

function art(type: number, version: number, instance: number, ...contents: Uint8Array[]): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt16LE((instance << 4) | version)
  header.writeUInt16LE(type, 2)
  header.writeUInt32LE(contents.reduce((size, bytes) => size + bytes.length, 0), 4)
  return Buffer.concat([header, ...contents])
}

function shape(name: string, id: number, blipIndex?: number): Buffer {
  const complexName = Buffer.from(name + '\0', 'utf16le')
  const property = (key: number, value: number) => {
    const bytes = Buffer.alloc(6)
    bytes.writeUInt16LE(key)
    bytes.writeUInt32LE(value, 2)
    return bytes
  }
  const props = [property(0x8380, complexName.length)]
  if (blipIndex) props.unshift(property(0x4104, blipIndex))
  return art(0xf004, 15, 0,
    art(0xf00a, 2, 75, numbers(id, 0)),
    art(0xf00b, 3, props.length, ...props, complexName)
  )
}

function png(value: number, width: number): Uint8Array {
  return encode({ data: new Uint8Array(width * 3).fill(value), width, height: 1, channels: 3 })
}

function buildDoc(
  pictures: Picture[], corruption?: 'picture-offset' | 'picture-length' | 'marker-count' | 'delay-offset'
): Buffer {
  const word = Buffer.alloc(8192)
  word.writeUInt16LE(0xa5ec, 0)
  word.writeUInt16LE(0xc1, 2)
  word.writeUInt16LE(0x0200, 10)
  word.writeUInt16LE(14, 32)
  word.writeUInt16LE(22, 62)
  word.writeUInt16LE(51, 152)
  const textFc = 512
  const textLength = corruption === 'marker-count' ? 16_385 : pictures.length
  word.writeUInt32LE(textLength, 76)
  const clx = Buffer.concat([Buffer.of(2), numbers(16, 0, textLength), Buffer.alloc(2), numbers(textFc * 2 + 0x40000000), Buffer.alloc(2)])
  if (corruption === 'marker-count') {
    // The interval and byte range are valid, but the decoding budget must reject these markers.
    const end = textFc + textLength
    const padded = Buffer.alloc(end + 1)
    word.copy(padded)
    padded.fill(1, textFc, end)
    const table = Buffer.concat([clx, numbers(textFc, end, 4)])
    padded.writeUInt32LE(0, 154 + 33 * 8)
    padded.writeUInt32LE(clx.length, 154 + 33 * 8 + 4)
    padded.writeUInt32LE(clx.length, 154 + 12 * 8)
    padded.writeUInt32LE(12, 154 + 12 * 8 + 4)
    return compound(padded, table, Buffer.alloc(0))
  }

  const table: Buffer[] = []
  let tableLength = 0
  const section = (index: number, bytes: Buffer) => {
    word.writeUInt32LE(tableLength, 154 + index * 8)
    word.writeUInt32LE(bytes.length, 154 + index * 8 + 4)
    table.push(bytes)
    tableLength += bytes.length
  }
  section(33, clx)
  section(12, numbers(textFc, textFc + pictures.length, 4))

  const data: Buffer[] = [Buffer.of(0)]
  const store: Buffer[] = []
  const floats: Buffer[] = []
  const floatingCps: number[] = []
  const spa: Buffer[] = []
  let dataOffset = 1
  let wordOffset = 4096
  const page = word.subarray(2048, 2560)
  page[511] = pictures.length
  for (const [index, picture] of pictures.entries()) {
    const id = 1025 + index
    const inline = picture.placement === 'inline'
    word[textFc + index] = inline ? 1 : 8
    page.writeUInt32LE(textFc + index, index * 4)
    const propOffset = 256 + 16 * index
    const body = inline
      ? Buffer.concat([Buffer.of(0x55, 0x08, 1, 0x03, 0x6a), numbers(corruption === 'picture-offset' ? 0xffffffff : dataOffset)])
      : Buffer.of(0x55, 0x08, 1)
    page[4 * (pictures.length + 1) + index] = propOffset / 2
    page[propOffset] = body.length
    body.copy(page, propOffset + 1)

    const blip = art(0xf01e, 0, 0x6e0, Buffer.alloc(16), Buffer.of(255), picture.bytes, Buffer.of(0, 0))
    if (inline) {
      const pictureShape = shape(picture.name, id)
      const picf = Buffer.alloc(68)
      picf.writeUInt32LE(corruption === 'picture-length' ? 0xffffffff : picf.length + pictureShape.length + blip.length)
      picf.writeUInt16LE(68, 4)
      picf.writeUInt16LE(0x64, 6)
      data.push(picf, pictureShape, blip)
      dataOffset += picf.length + pictureShape.length + blip.length
    } else {
      const entry = Buffer.alloc(36)
      entry[0] = entry[1] = 6
      entry.writeUInt32LE(blip.length, 20)
      entry.writeUInt32LE(1, 24)
      entry.writeUInt32LE(corruption === 'delay-offset' ? 0xfffffffe : wordOffset, 28)
      blip.copy(word, wordOffset)
      wordOffset += blip.length
      store.push(art(0xf007, 2, 6, entry))
      floats.push(shape(picture.name, id, store.length))
      floatingCps.push(index)
      spa.push(Buffer.concat([numbers(id), Buffer.alloc(22)]))
    }
  }
  page.writeUInt32LE(textFc + pictures.length, pictures.length * 4)
  if (floats.length) {
    section(50, Buffer.concat([
      art(0xf000, 15, 0, art(0xf001, 15, store.length, ...store)),
      Buffer.of(0), art(0xf002, 15, 0, art(0xf003, 15, 0, ...floats))
    ]))
    section(40, Buffer.concat([numbers(...floatingCps, pictures.length), ...spa]))
  }
  return compound(word, Buffer.concat(table), Buffer.concat(data))
}

function compound(word: Buffer, table: Buffer, data: Buffer): Buffer {
  const ole = CFB.utils.cfb_new()
  CFB.utils.cfb_add(ole, 'WordDocument', word)
  CFB.utils.cfb_add(ole, '1Table', table)
  CFB.utils.cfb_add(ole, 'Data', data)
  return Buffer.from(CFB.write(ole, { type: 'buffer' }) as Uint8Array)
}

function convertedDoc(pictures: Picture[]): Uint8Array {
  const namespaces = (['w', 'wp', 'pic', 'a', 'r'] as const).map(prefix => 'xmlns:' + prefix + '="' + ns[prefix] + '"').join(' ')
  const body = pictures.map(({ name, placement }, i) =>
    '<w:p><w:r><w:drawing><wp:' + placement + '><wp:docPr name="' + name + '"/>' +
    '<a:graphic><a:graphicData><pic:pic><pic:nvPicPr><pic:cNvPr name="' + name + '"/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="image' + i + '"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>' +
    '</wp:' + placement + '></w:drawing></w:r></w:p>').join('')
  const relationships = pictures.map((_picture, i) => '<Relationship Id="image' + i + '" Target="media/' + i + '.png"/>').join('')
  const media = Object.fromEntries(pictures.map((picture, i) => ['word/media/' + i + '.png', picture.bytes]))
  return zipSync({
    'word/document.xml': strToU8('<w:document ' + namespaces + '><w:body>' + body + '</w:body></w:document>'),
    'word/_rels/document.xml.rels': strToU8('<Relationships>' + relationships + '</Relationships>'),
    ...media
  })
}

let temp: string
beforeEach(() => { temp = mkdtempSync(join(tmpdir(), 'word-legacy-pictures-')) })
afterEach(() => rmSync(temp, { recursive: true, force: true }))

async function read(original: Uint8Array, converted: Picture[]) {
  const sourcePath = join(temp, 'source.doc')
  const cleanedPath = join(temp, 'cleaned.docx')
  writeFileSync(sourcePath, original)
  writeFileSync(cleanedPath, convertedDoc(converted))
  const storeImage = vi.fn()
  const stream = await readWordContent({ sourcePath, cleanedPath, storeImage })
  return { images: Object.values(stream.images), storeImage }
}

describe('original legacy Word pictures', () => {
  it('uses referenced PICF and delayed BLIPs to recover re-encoded inline and floating images', async () => {
    const inline: Picture = { name: 'Inline', bytes: png(80, 4), placement: 'inline' }
    const floating: Picture = { name: 'Floating', bytes: png(100, 5), placement: 'anchor' }
    const { images, storeImage } = await read(buildDoc([inline, floating]), [
      { ...inline, bytes: png(11, 4) }, { ...floating, bytes: png(12, 5) }
    ])
    expect(images).toMatchObject([
      { origin: 'original-doc', placement: 'inline', originalLocation: { stream: 'Data' } },
      { origin: 'original-doc', placement: 'anchor', originalLocation: { stream: 'WordDocument' } }
    ])
    expect(storeImage.mock.calls.map(([resource]) => resource.bytes)).toEqual([Buffer.from(inline.bytes), Buffer.from(floating.bytes)])
  })

  it('confirms differently sized objects with a repeated name and retains genuinely ambiguous media', async () => {
    const one: Picture = { name: 'Repeat', bytes: png(30, 4), placement: 'anchor' }
    const two: Picture = { name: 'Repeat', bytes: png(40, 5), placement: 'anchor' }
    const three: Picture = { name: 'Repeat', bytes: png(50, 5), placement: 'anchor' }
    const inconclusive = png(200, 5)
    const { images, storeImage } = await read(buildDoc([one, two, three]), [
      { ...one, bytes: png(150, 4) }, { ...two, bytes: inconclusive }
    ])
    expect(images).toMatchObject([
      { origin: 'original-doc', width: 4, originalLocation: { stream: 'WordDocument' } },
      { origin: 'cleaned-docx', width: 5, warnings: expect.arrayContaining(['original-doc-image-unmatched']) }
    ])
    expect(storeImage.mock.calls.map(([resource]) => resource.bytes)).toEqual([Buffer.from(one.bytes), Buffer.from(inconclusive)])
  })

  it('retains converted media when the name disagrees with an exact hash of another original', async () => {
    const inline: Picture = { name: 'Target', bytes: png(20, 5), placement: 'inline' }
    const other: Picture = { name: 'Other', bytes: png(180, 5), placement: 'anchor' }
    const { images, storeImage } = await read(buildDoc([inline, other]), [{ ...inline, bytes: other.bytes }])
    expect(images).toMatchObject([
      { origin: 'cleaned-docx', warnings: expect.arrayContaining(['original-doc-image-unmatched']) }
    ])
    expect(storeImage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ bytes: Buffer.from(other.bytes) }), undefined)
  })

  it.each(['picture-offset', 'picture-length', 'delay-offset', 'marker-count'] as const)(
    'falls back when a legacy picture record has invalid or over-budget %s',
    async corruption => {
      const original: Picture = { name: 'Broken', bytes: png(23, 4), placement: corruption === 'delay-offset' ? 'anchor' : 'inline' }
      const replacement = png(180, 4)
      const { images, storeImage } = await read(buildDoc([original], corruption), [{ ...original, bytes: replacement }])
      expect(images).toMatchObject([
        { origin: 'cleaned-docx', warnings: expect.arrayContaining(['original-doc-image-unmatched']) }
      ])
      expect(storeImage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ bytes: Buffer.from(replacement) }), undefined)
    }
  )
})
