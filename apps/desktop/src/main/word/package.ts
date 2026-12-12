import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'
import * as CFB from 'cfb'
import { strFromU8, zipSync } from 'fflate'
import { parseXml } from './reader/xml'
import { cleanWmf, EMPTY_WMF } from './wmf'

export interface WordPackageInput {
  docxPath: string
  cleanedPath: string
  originalDocPath?: string
}

export interface WordPackageStats {
  equationCount: number
  wmfCleaned: number
  wmfSkipped: number
  warnings: string[]
}

const CFB_SIGNATURE = Buffer.from('d0cf11e0a1b11ae1', 'hex')
const ZIP_MAX_SIZE = 256 * 1024 * 1024
const ZIP_MAX_ENTRIES = 30_000
const ZIP64_FIELD = 0xffffffff

function invalidZip(): never {
  throw new Error('DOCX ZIP 目录或部件头无效')
}

function zipUint64(bytes: Buffer, offset: number): number {
  const value = Number(bytes.readBigUInt64LE(offset))
  if (!Number.isSafeInteger(value)) invalidZip()
  return value
}

function zipDirectory(bytes: Buffer) {
  let footer = bytes.length - 22
  const lowerBound = Math.max(0, footer - 0xffff)
  while (footer >= lowerBound && (bytes.readUInt32LE(footer) !== 0x06054b50 ||
    footer + 22 + bytes.readUInt16LE(footer + 20) !== bytes.length)) footer--
  if (footer < lowerBound || bytes.readUInt32LE(footer + 4) !== 0) invalidZip()

  let entries = bytes.readUInt16LE(footer + 10)
  if (entries !== bytes.readUInt16LE(footer + 8)) invalidZip()
  let size = bytes.readUInt32LE(footer + 12)
  let offset = bytes.readUInt32LE(footer + 16)
  if (footer >= 20 && bytes.readUInt32LE(footer - 20) === 0x07064b50) {
    const locator = footer - 20
    const zip64 = zipUint64(bytes, locator + 8)
    if (bytes.readUInt32LE(locator + 4) !== 0 || bytes.readUInt32LE(locator + 16) !== 1 ||
        zip64 + 56 > locator || bytes.readUInt32LE(zip64) !== 0x06064b50 ||
        bytes.readBigUInt64LE(zip64 + 16) !== 0n) invalidZip()
    entries = zipUint64(bytes, zip64 + 32)
    if (entries !== zipUint64(bytes, zip64 + 24)) invalidZip()
    size = zipUint64(bytes, zip64 + 40)
    offset = zipUint64(bytes, zip64 + 48)
    footer = zip64
  }
  if (entries > ZIP_MAX_ENTRIES) throw new Error('DOCX 部件数量过多，请拆分后导入')
  if (offset + size > footer) invalidZip()
  return { entries, offset, end: offset + size }
}

function zipEntryLengths(extra: Buffer, originalSize: number, size: number, localOffset: number) {
  const fields = [originalSize, size, localOffset] as const
  if (!fields.includes(ZIP64_FIELD)) return fields
  for (let start = 0; start + 4 <= extra.length;) {
    const end = start + 4 + extra.readUInt16LE(start + 2)
    if (end > extra.length) invalidZip()
    if (extra.readUInt16LE(start) === 1) {
      let cursor = start + 4
      const read = (value: number) => {
        if (value !== ZIP64_FIELD) return value
        if (cursor + 8 > end) invalidZip()
        const result = zipUint64(extra, cursor)
        cursor += 8
        return result
      }
      return [read(originalSize), read(size), read(localOffset)] as const
    }
    start = end
  }
  return invalidZip()
}

function matchesZipDescriptor(
  zip: Buffer, offset: number, end: number, crc: number, size: number, originalSize: number, zip64: boolean
): boolean {
  const matches = (start: number) => {
    if (start + (zip64 ? 20 : 12) > end || zip.readUInt32LE(start) !== crc) return false
    return zip64
      ? zip.readBigUInt64LE(start + 4) === BigInt(size) && zip.readBigUInt64LE(start + 12) === BigInt(originalSize)
      : zip.readUInt32LE(start + 4) === size && zip.readUInt32LE(start + 8) === originalSize
  }
  // The descriptor signature is optional and can also occur as the unsigned CRC.
  return matches(offset) || (offset + 4 <= end && zip.readUInt32LE(offset) === 0x08074b50 && matches(offset + 4))
}

function expandZipPart(compressed: Buffer, originalSize: number, name: string): Buffer {
  try {
    // fflate's ZIP API does not expose CRC and can truncate DEFLATE at the advertised size.
    const { buffer, engine } = inflateRawSync(compressed, {
      info: true, maxOutputLength: Math.max(1, originalSize)
    }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } }
    if (engine.bytesWritten !== compressed.length) throw new Error('Trailing data after DEFLATE stream')
    return buffer
  } catch (cause) {
    throw new Error(`DOCX ZIP 部件解压或大小校验失败：${name}`, { cause })
  }
}

/** Bound ZIP expansion and verify the actual bytes of each extracted part before use. */
export function readWordParts(bytes: Uint8Array, onlyPart?: string): Record<string, Uint8Array> {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const directory = zipDirectory(zip)
  let total = 0
  let entry = directory.offset
  const seen = new Set<string>()
  const parts = Object.create(null) as Record<string, Uint8Array>
  for (let i = 0; i < directory.entries; i++) {
    if (entry + 46 > directory.end || zip.readUInt32LE(entry) !== 0x02014b50) invalidZip()
    const flags = zip.readUInt16LE(entry + 8)
    const method = zip.readUInt16LE(entry + 10)
    const crc = zip.readUInt32LE(entry + 16)
    const nameEnd = entry + 46 + zip.readUInt16LE(entry + 28)
    const extraEnd = nameEnd + zip.readUInt16LE(entry + 30)
    const next = extraEnd + zip.readUInt16LE(entry + 32)
    if (next > directory.end || zip.readUInt16LE(entry + 34) !== 0 || flags & 0x2041) invalidZip()
    const rawName = zip.subarray(entry + 46, nameEnd)
    const name = strFromU8(rawName, (flags & 0x800) === 0)
    if (!name || /^\/|\\|:|\0|(^|\/)\.\.?($|\/)/.test(name) || name in Object.prototype || seen.has(name)) {
      throw new Error('DOCX 含无效或重复的部件路径')
    }
    seen.add(name)
    const centralOriginalSize = zip.readUInt32LE(entry + 24)
    const centralSize = zip.readUInt32LE(entry + 20)
    const [originalSize, size, local] = zipEntryLengths(zip.subarray(nameEnd, extraEnd),
      centralOriginalSize, centralSize, zip.readUInt32LE(entry + 42))
    entry = next
    total += Math.max(originalSize, size)
    if (total > ZIP_MAX_SIZE) throw new Error('DOCX 展开后过大，请拆分后导入')

    if (local + 30 > directory.offset || zip.readUInt32LE(local) !== 0x04034b50 ||
        zip.readUInt16LE(local + 8) !== method) invalidZip()
    const localFlags = zip.readUInt16LE(local + 6)
    if ((localFlags ^ flags) & ~8) invalidZip()
    const localNameEnd = local + 30 + zip.readUInt16LE(local + 26)
    const start = localNameEnd + zip.readUInt16LE(local + 28)
    if (start + size > directory.offset || !zip.subarray(local + 30, localNameEnd).equals(rawName)) invalidZip()
    const headerOriginalSize = zip.readUInt32LE(local + 22)
    const headerSize = zip.readUInt32LE(local + 18)
    if (localFlags & 8) {
      const zip64 = [headerOriginalSize, headerSize, centralOriginalSize, centralSize].includes(ZIP64_FIELD)
      if (!matchesZipDescriptor(zip, start + size, directory.offset, crc, size, originalSize, zip64)) {
        throw new Error(`DOCX ZIP 部件大小或 CRC 校验失败：${name}`)
      }
    } else {
      const [localOriginalSize, localSize] = zipEntryLengths(zip.subarray(localNameEnd, start),
        headerOriginalSize, headerSize, 0)
      if (localOriginalSize !== originalSize || localSize !== size || zip.readUInt32LE(local + 14) !== crc) {
        throw new Error(`DOCX ZIP 部件大小或 CRC 校验失败：${name}`)
      }
    }
    if (onlyPart !== undefined && name !== onlyPart) continue

    const compressed = zip.subarray(start, start + size)
    if (method !== 0 && method !== 8) throw new Error(`DOCX ZIP 部件使用不支持的压缩方式：${name}`)
    const part = method === 0 ? compressed : expandZipPart(compressed, originalSize, name)
    if (part.length !== originalSize || crc32(part) !== crc) {
      throw new Error(`DOCX ZIP 部件大小或 CRC 校验失败：${name}`)
    }
    parts[name] = part
  }
  if (entry !== directory.end) invalidZip()
  return parts
}

function equationHashes(bytes: Uint8Array, doc = false): string[] {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!data.subarray(0, 8).equals(CFB_SIGNATURE)) throw new Error('无效的 OLE 文档')
  const { FileIndex } = CFB.parse(data)
  if (doc && !FileIndex.some((e) => e.type === 2 && e.name === 'WordDocument')) {
    throw new Error('DOC 文件缺少 WordDocument 数据流')
  }
  return FileIndex.filter((e) => e.type === 2 && e.name === 'Equation Native').map((e) => {
    if (!e.content || !e.size || e.content.length !== e.size) throw new Error('Equation Native 数据不完整')
    return createHash('sha256').update(Buffer.from(e.content)).digest('hex')
  })
}

function verifyHashes(before: string[], after: string[]): void {
  before.sort()
  after.sort()
  if (before.length !== after.length || before.some((value, i) => value !== after[i])) {
    throw new Error(`Equation Native 校验失败，处理前 ${before.length} 个，处理后 ${after.length} 个，公式丢失或被改写`)
  }
}

function inspectDocument(parts: Record<string, Uint8Array>, converted: boolean, warnings: string[]): string[] {
  const main = parts['word/document.xml']
  if (!main || !parts['[Content_Types].xml']) throw new Error('DOCX 缺少正文或内容类型')
  const doc = parseXml(main)
  if (doc.documentElement?.localName !== 'document' || !doc.getElementsByTagNameNS('*', 'body').length) {
    throw new Error('DOCX 正文结构无效')
  }
  const byPart = new Map<string, string[]>()
  let unreadable = 0
  for (const [name, bytes] of Object.entries(parts)) {
    if (!/^word\/embeddings\/.*\.bin$/i.test(name)) continue
    try {
      const hashes = equationHashes(bytes)
      if (hashes.length) byPart.set(name, hashes)
    } catch {
      // A malformed or vendor-specific object should not discard the rest of
      // a native DOCX. A DOC conversion must still pass the source hash check.
      unreadable++
    }
  }
  if (unreadable) warnings.push(`有 ${unreadable} 个嵌入对象无法读取，请核对原件及预览。`)
  const rels = parts['word/_rels/document.xml.rels']
  const paths = new Map<string, string>()
  if (rels) {
    for (const rel of Array.from(parseXml(rels).getElementsByTagNameNS('*', 'Relationship'))) {
      const id = rel.getAttribute('Id')
      const target = rel.getAttribute('Target')
      if (id && target && rel.getAttribute('TargetMode') !== 'External') {
        paths.set(id, posix.resolve('/word', target).slice(1))
      }
    }
  }
  const referenced: string[] = []
  let missing = 0
  for (const obj of Array.from(doc.getElementsByTagNameNS('*', 'OLEObject'))) {
    const id = obj.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
    const part = id && paths.get(id)
    if (!part || !Object.hasOwn(parts, part)) missing++
    else referenced.push(...(byPart.get(part) ?? []))
  }
  if (missing) warnings.push(`有 ${missing} 个嵌入对象缺少本地数据，请核对原件。`)
  const hashes = Array.from(byPart.values()).flat()
  if (converted) verifyHashes(hashes, referenced)
  else if (referenced.length !== hashes.length) warnings.push('正文引用和嵌入公式数量不同，请核对原件。')
  return hashes
}

/** CPU-bound operation intended for the import worker. Never writes to the input package. */
export function cleanWordPackage({ docxPath, cleanedPath, originalDocPath }: WordPackageInput): WordPackageStats {
  const parts = readWordParts(readFileSync(docxPath))
  const warnings: string[] = []
  const before = inspectDocument(parts, !!originalDocPath, warnings)
  if (originalDocPath) verifyHashes(equationHashes(readFileSync(originalDocPath), true), before)
  let wmfCleaned = 0
  let wmfSkipped = 0
  for (const [name, bytes] of Object.entries(parts)) {
    if (!/^word\/media\/.*\.wmf$/i.test(name)) continue
    try {
      const { data, dropped } = cleanWmf(Buffer.from(bytes))
      if (dropped) {
        wmfCleaned++
        parts[name] = data
      }
    } catch {
      parts[name] = EMPTY_WMF
      wmfSkipped++
    }
  }
  if (wmfSkipped) warnings.push(`${wmfSkipped} 个 WMF 预览损坏，对照页已留空，请核对原件。`)
  warnings.push('Word 对照页可能重新分页，公式预览可能错配、缺少 ≥ 或将弧显示为方框，请以原件为准。')
  const cleaned = zipSync(parts, { level: 1 })
  // Verify the output, including non-equation embedded objects. The check
  // compares complete OLE containers so private streams also stay intact.
  const output = readWordParts(cleaned)
  for (const [name, bytes] of Object.entries(parts)) {
    if (!output[name] || !Buffer.from(bytes).equals(output[name])) throw new Error('DOCX 清洗后内容校验失败')
  }
  writeFileSync(cleanedPath, cleaned, { flag: 'wx' })
  return { equationCount: before.length, wmfCleaned, wmfSkipped, warnings }
}
