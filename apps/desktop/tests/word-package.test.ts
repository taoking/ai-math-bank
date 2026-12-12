import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { crc32 } from 'node:zlib'
import * as CFB from 'cfb'
import { unzipSync, zipSync, Zip, ZipDeflate } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanWordPackage, readWordParts } from '../src/main/word/package'
import { EMPTY_WMF } from '../src/main/word/wmf'

function compound(equations: string[], doc = false): Buffer {
  const cfb = CFB.utils.cfb_new()
  if (doc) CFB.utils.cfb_add(cfb, 'WordDocument', Buffer.of(1))
  equations.forEach((value, i) => CFB.utils.cfb_add(cfb, 'obj' + i + '/Equation Native', Buffer.from(value)))
  return Buffer.from(CFB.write(cfb, { type: 'buffer' }))
}

let dir: string, originalDocPath: string, cleanedPath: string, docxPath: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'word-package-'))
  originalDocPath = join(dir, 'original.doc')
  docxPath = join(dir, 'converted.docx')
  cleanedPath = join(dir, 'cleaned.docx')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const doc = {
  '[Content_Types].xml': Buffer.from('<Types/>'),
  'word/document.xml': Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:object><o:OLEObject r:id="r1"/></w:object></w:body></w:document>'),
  'word/_rels/document.xml.rels': Buffer.from('<Relationships><Relationship Id="r1" Target="embeddings/first.bin"/></Relationships>'),
  'word/embeddings/first.bin': compound(['x']),
  'word/embeddings/second.bin': compound([]),
  'word/media/bad.WMF': Buffer.of(0),
  'word/media/fix.wmf': Buffer.from('0100090000031100000000000500000000000500000026060f000100030000000000','hex')
}

describe('cleanWordPackage', () => {
  it('keeps OLE data and unrelated embeddings and only changes WMF in a copy', () => {
    const source = Buffer.from(zipSync(doc))
    writeFileSync(docxPath, source)
    const result = cleanWordPackage({ docxPath, cleanedPath })
    expect(result).toMatchObject({ equationCount: 1, wmfSkipped: 1, wmfCleaned: 1 })
    expect(result.warnings.join(' ')).toContain('WMF')
    const parts = unzipSync(readFileSync(cleanedPath))
    for (const [name, bytes] of Object.entries(doc)) {
      expect(Buffer.from(parts[name]!)).toEqual(name.toLowerCase().endsWith('.wmf') ? EMPTY_WMF : bytes)
    }
    expect(readFileSync(docxPath)).toEqual(source)
  })

  it('compares the original equation stream multiset, not just distinct hashes or counts', () => {
    const parts = { ...doc, 'word/embeddings/first.bin': compound(['x','y','y']) }
    writeFileSync(docxPath, zipSync(parts))
    writeFileSync(originalDocPath, compound(['x','x','y'], true))
    expect(() => cleanWordPackage({ originalDocPath, docxPath, cleanedPath })).toThrow(/Equation Native/)
    writeFileSync(originalDocPath, compound(['y','x','y'], true))
    expect(cleanWordPackage({ originalDocPath, docxPath, cleanedPath }).equationCount).toBe(3)
  })

  it.each(['le', 'be'])('accepts UTF-16%s XML with a BOM and preserves the encoded parts', endian => {
    const encode = (bytes: Buffer) => {
      const utf16 = Buffer.from('\ufeff' + bytes.toString(), 'utf16le')
      return endian === 'le' ? utf16 : utf16.swap16()
    }
    const main = encode(doc['word/document.xml'])
    const rels = encode(doc['word/_rels/document.xml.rels'])
    writeFileSync(docxPath, zipSync({ ...doc, 'word/document.xml': main, 'word/_rels/document.xml.rels': rels }))
    expect(cleanWordPackage({ docxPath, cleanedPath }).equationCount).toBe(1)
    const parts = readWordParts(readFileSync(cleanedPath))
    expect(Buffer.from(parts['word/document.xml']!)).toEqual(main)
    expect(Buffer.from(parts['word/_rels/document.xml.rels']!)).toEqual(rels)
  })

  it('rejects broken packages and unsafe entry paths', () => {
    for (const broken of [Buffer.from('abc'), zipSync({}), zipSync({ ...doc, '../unsafe': Buffer.of(1) })]) {
      writeFileSync(docxPath, broken)
      expect(() => cleanWordPackage({ docxPath, cleanedPath })).toThrow()
    }
  })

  it('rejects a changed but still parseable stored XML entry before writing a cleaned copy', () => {
    const source = Buffer.from(zipSync(doc, { level: 0 }))
    const position = source.indexOf(Buffer.from('r1"/'))
    expect(position).toBeGreaterThan(0)
    source[position + 1] = '2'.charCodeAt(0)
    expect(Buffer.from(unzipSync(source)['word/document.xml']!).toString()).toContain('r:id="r2"')
    writeFileSync(docxPath, source)
    expect(() => cleanWordPackage({ docxPath, cleanedPath })).toThrow(/CRC.*word\/document\.xml/)
    expect(existsSync(cleanedPath)).toBe(false)
    expect(readFileSync(docxPath)).toEqual(source)
  })
})

describe('readWordParts', () => {
  it('rejects a DEFLATE stream whose declared size and CRC describe only a prefix', () => {
    const name = 'word/document.xml'
    const body = Buffer.from('Repeated content of a longer Word part. '.repeat(100))
    const source = Buffer.from(zipSync({ [name]: body }))
    const central = source.readUInt32LE(source.length - 6)
    const prefix = body.subarray(0, body.length - 1)
    source.writeUInt32LE(prefix.length, 22)
    source.writeUInt32LE(prefix.length, central + 24)
    source.writeUInt32LE(crc32(prefix), 14)
    source.writeUInt32LE(crc32(prefix), central + 16)
    expect(unzipSync(source)[name]).toEqual(new Uint8Array(prefix))
    expect(() => readWordParts(source, name)).toThrow(/大小.*word\/document\.xml/)
  })

  it('uses the central CRC for a deflated entry written with a data descriptor', () => {
    const name = 'word/media/image.png'
    const body = Buffer.from('example preview bytes')
    const chunks: Uint8Array[] = []
    const zip = new Zip((error, data) => {
      if (error) throw error
      chunks.push(data)
    })
    const file = new ZipDeflate(name)
    zip.add(file)
    file.push(body, true)
    zip.end()
    const source = Buffer.concat(chunks)
    expect(source.readUInt16LE(6) & 8).toBe(8)
    expect(readWordParts(source, name)[name]).toEqual(body)
    const central = source.readUInt32LE(source.length - 6)
    const badCrc = (crc32(body) ^ 1) >>> 0
    const descriptor = central - 16
    const badDirectory = Buffer.from(source)
    const badDescriptor = Buffer.from(source)
    badDirectory.writeUInt32LE(badCrc, central + 16)
    badDescriptor.writeUInt32LE(badCrc, descriptor + 4)
    for (const corrupt of [badDirectory, badDescriptor]) {
      expect(() => readWordParts(corrupt, name)).toThrow(/CRC.*word\/media\/image\.png/)
    }
  })
})
