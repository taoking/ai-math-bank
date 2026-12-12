import type { CFB$Container } from 'cfb'

interface LocatedBlip {
  stream: string
  offset: number
  bytes: Buffer
  mime: 'image/png' | 'image/jpeg'
}

export interface LegacyPicture {
  name: string
  placement: 'inline' | 'anchor'
  blip: LocatedBlip | null
}

interface ArtRecord {
  type: number
  version: number
  instance: number
  payload: number
  end: number
}

interface Shape {
  id: number
  name: string | null
  blipIndex: number
}

interface ArtBudget { remaining: number }

const maxBodyCharacters = 4_000_000
const maxPieces = 65_536
const maxMarkers = 16_384
const maxFormattingPages = 32_768
const maxArtOperations = 100_000

const drawingGroup = 0xf000
const blipStore = 0xf001
const drawing = 0xf002
const shapeGroup = 0xf003
const shapeContainer = 0xf004
const blipStoreEntry = 0xf007
const shapeRecord = 0xf00a
const shapeProperties = new Set([0xf00b, 0xf121, 0xf122])

function invalid(): never {
  throw new RangeError('Invalid legacy Word picture structure')
}

function slice(data: Buffer, offset: number, length: number): Buffer {
  if (offset < 0 || length < 0 || offset + length > data.length) invalid()
  return data.subarray(offset, offset + length)
}

export function docRootStream(ole: CFB$Container, name: string): Buffer | null {
  const root = ole.FileIndex.findIndex(entry => entry.type === 5)
  const rootPath = ole.FullPaths[root]
  if (!rootPath) return null
  const index = ole.FullPaths.findIndex(path => path === rootPath + name)
  const entry = ole.FileIndex[index]
  if (entry?.type !== 2 || entry.content?.length !== entry.size) return null
  return Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content)
}

function artRecord(data: Buffer, start: number, limit: number, budget: ArtBudget): ArtRecord {
  if (--budget.remaining < 0 || start + 8 > limit || limit > data.length) invalid()
  const flags = data.readUInt16LE(start)
  const type = data.readUInt16LE(start + 2)
  const payload = start + 8
  const end = payload + data.readUInt32LE(start + 4)
  if (end > limit) invalid()
  return { type, version: flags & 0x0f, instance: flags >>> 4, payload, end }
}

function* artRecords(data: Buffer, start: number, limit: number, budget: ArtBudget): Generator<ArtRecord> {
  for (let offset = start; offset < limit;) {
    const item = artRecord(data, offset, limit, budget)
    yield item
    offset = item.end
  }
}

function readShape(data: Buffer, record: ArtRecord, budget: ArtBudget): Shape {
  if (record.type !== shapeContainer || record.version !== 15) return invalid()
  let id = 0
  let name: string | null = null
  let blipIndex = 0
  for (const entry of artRecords(data, record.payload, record.end, budget)) {
    if (entry.type === shapeRecord) {
      if (id || entry.version !== 2 || entry.end - entry.payload !== 8) invalid()
      id = data.readUInt32LE(entry.payload)
    }
    if (!shapeProperties.has(entry.type)) continue
    budget.remaining -= entry.instance
    if (budget.remaining < 0 || entry.version !== 3) invalid()
    const end = entry.payload + 6 * entry.instance
    if (end > entry.end) invalid()
    let complex = end
    for (let offset = entry.payload; offset < end; offset += 6) {
      const property = data.readUInt16LE(offset)
      const value = data.readUInt32LE(offset + 2)
      if (property === 0x4104) {
        if (blipIndex && blipIndex !== value) invalid()
        blipIndex = value
      }
      if (!(property & 0x8000)) continue
      if (complex + value > entry.end) invalid()
      if (property === 0x8380) {
        // wzName is a null-terminated UTF-16 name stored in the complex properties.
        if (value < 2 || value % 2 || data.readUInt16LE(complex + value - 2) !== 0) invalid()
        const decoded = data.toString('utf16le', complex, complex + value - 2)
        if (decoded.includes('\0') || (name !== null && name !== decoded)) invalid()
        name = decoded
      }
      complex += value
    }
  }
  return { id, name, blipIndex }
}

function readBlip(
  data: Buffer, stream: string, word: Buffer, entry: ArtRecord, budget: ArtBudget
): LocatedBlip | null {
  let record = entry
  if (record.type === blipStoreEntry) {
    if (record.version !== 2 || record.end - record.payload < 36) invalid()
    const start = record.payload
    const nameLength = data[start + 33]!
    const embedded = start + 36 + nameLength
    if (nameLength % 2 || embedded > record.end) invalid()
    const size = data.readUInt32LE(start + 20)
    if (embedded < record.end) {
      record = artRecord(data, embedded, record.end, budget)
    } else {
      // The WordDocument stream is the OfficeArt delay stream for binary DOC.
      const delayed = data.readUInt32LE(start + 28)
      if (delayed === 0xffffffff || !size) return null
      const end = delayed + size
      record = artRecord(word, delayed, end, budget)
      data = word
      stream = 'WordDocument'
    }
  }

  let mime: LocatedBlip['mime']
  let extra: number
  if (record.type === 0xf01e && (record.instance === 0x6e0 || record.instance === 0x6e1)) {
    mime = 'image/png'
    extra = record.instance === 0x6e0 ? 17 : 33
  } else if ([0xf01d, 0xf02a].includes(record.type) &&
      [0x46a, 0x46b, 0x6e2, 0x6e3].includes(record.instance)) {
    mime = 'image/jpeg'
    extra = record.instance === 0x46a || record.instance === 0x6e2 ? 17 : 33
  } else return null

  const offset = record.payload + extra
  if (record.version !== 0 || offset >= record.end) invalid()
  return { stream, offset, bytes: data.subarray(offset, record.end), mime }
}

interface Marker { cp: number; fc: number; type: 1 | 8 }

function bodyPictureMarkers(word: Buffer, clx: Buffer, ccpText: number, signal?: AbortSignal): Marker[] {
  // [MS-DOC] Retrieving Text. CLX stores a piece table with CP ranges and file offsets.
  let offset = 0
  for (let properties = 0; clx[offset] === 1; properties++) {
    if (properties >= maxPieces) invalid()
    offset += 3 + clx.readUInt16LE(offset + 1)
  }
  if (clx[offset] !== 2) invalid()
  const length = clx.readUInt32LE(offset + 1)
  const pieces = slice(clx, offset + 5, length)
  if (length < 4 || (length - 4) % 12 || offset + 5 + length !== clx.length) invalid()
  const count = (length - 4) / 12
  if (count > maxPieces || pieces.readUInt32LE(0) !== 0 || pieces.readUInt32LE(count * 4) < ccpText) invalid()
  const markers: Marker[] = []
  for (let i = 0; i < count; i++) {
    signal?.throwIfAborted()
    const begin = pieces.readUInt32LE(i * 4)
    const end = Math.min(ccpText, pieces.readUInt32LE((i + 1) * 4))
    if (begin >= ccpText) break
    if (end <= begin) invalid()
    const encoded = pieces.readUInt32LE((count + 1) * 4 + i * 8 + 2)
    const compressed = (encoded & 0x40000000) !== 0
    const stride = compressed ? 1 : 2
    const byteOffset = encoded & 0x3fffffff
    if (encoded >= 0x80000000 || (compressed && byteOffset % 2)) invalid()
    const fc = compressed ? byteOffset / 2 : byteOffset
    const piece = slice(word, fc, (end - begin) * stride)
    for (let i = 0; i < piece.length; i += stride) {
      const type = compressed ? piece[i] : piece.readUInt16LE(i)
      if (type !== 1 && type !== 8) continue
      if (markers.length >= maxMarkers) invalid()
      markers.push({ cp: begin + i / stride, fc: fc + i, type })
    }
  }
  return markers
}

function positions(data: Buffer, count: number): number[] {
  const result: number[] = []
  for (let i = 0; i < count; i++) {
    const value = data.readUInt32LE(i * 4)
    if (i > 0 && value <= result[i - 1]!) invalid()
    result.push(value)
  }
  return result
}

function interval(boundaries: number[], value: number): number {
  let low = 0
  let high = boundaries.length - 1
  if (value < boundaries[0]! || value >= boundaries[high]!) return -1
  while (low + 1 < high) {
    const mid = (low + high) >>> 1
    if (boundaries[mid]! <= value) low = mid
    else high = mid
  }
  return low
}

interface CharacterProperties { special: boolean; pictureOffset: number | null }

function characterProperties(properties: Buffer): CharacterProperties {
  // SPRM operand sizes are embedded in the opcode's three leading bits.
  const operandSizes = [1, 1, 2, 4, 2, 2, 0, 3]
  let special = false
  let binary = false
  let pictureOffset: number | null = null
  for (let i = 0; i < properties.length;) {
    const opcode = properties.readUInt16LE(i)
    i += 2
    const size = operandSizes[opcode >>> 13] || properties.readUInt8(i++)
    const operand = slice(properties, i, size)
    if (opcode === 0x0855) special = operand[0] === 1
    else if (opcode === 0x0806) binary = operand[0] === 1
    else if (opcode === 0x6a03) pictureOffset = operand.readUInt32LE(0)
    i += size
  }
  return { special, pictureOffset: binary ? null : pictureOffset }
}

function formattedMarkers(
  word: Buffer, plc: Buffer, markers: Marker[], signal?: AbortSignal
): { marker: Marker; props: CharacterProperties }[] {
  if (plc.length < 4 || (plc.length - 4) % 8) invalid()
  const pageCount = (plc.length - 4) / 8
  if (pageCount > maxFormattingPages) invalid()
  const pagePositions = positions(plc, pageCount + 1)
  const pages = new Map<number, { bytes: Buffer; starts: number[]; tableEnd: number }>()
  const result: { marker: Marker; props: CharacterProperties }[] = []
  for (const marker of markers) {
    signal?.throwIfAborted()
    const index = interval(pagePositions, marker.fc)
    if (index < 0) continue
    const pageNumber = plc.readUInt32LE((pageCount + 1 + index) * 4) & 0x003fffff
    let page = pages.get(pageNumber)
    if (!page) {
      const bytes = slice(word, pageNumber * 512, 512)
      const count = bytes[511]!
      if (count < 1 || count > 0x65) invalid()
      page = { bytes, starts: positions(bytes, count + 1), tableEnd: 4 * (count + 1) + count }
      pages.set(pageNumber, page)
    }
    const run = interval(page.starts, marker.fc)
    if (run < 0) continue
    const start = page.bytes[4 * page.starts.length + run]! * 2
    if (start === 0) continue
    if (start < page.tableEnd || start >= 511) invalid()
    const end = start + 1 + page.bytes[start]!
    if (end > 511) invalid()
    const props = characterProperties(page.bytes.subarray(start + 1, end))
    if (props.special) result.push({ marker, props })
  }
  return result
}

function inlinePicture(data: Buffer, word: Buffer, offset: number, budget: ArtBudget): LegacyPicture | null {
  // PICF mm = 0x64 denotes an embedded OfficeArt picture.
  if (offset + 68 > data.length) invalid()
  if (data.readUInt16LE(offset + 4) !== 68) invalid()
  if (data.readUInt16LE(offset + 6) !== 0x64) return null
  const end = offset + data.readUInt32LE(offset)
  if (end <= offset + 68) invalid()
  const record = artRecord(data, offset + 68, end, budget)
  const shape = readShape(data, record, budget)
  if (!shape.name) return null
  const entry = record.end < end ? artRecord(data, record.end, end, budget) : null
  return {
    name: shape.name,
    placement: 'inline',
    blip: entry?.end === end ? readBlip(data, 'Data', word, entry, budget) : null
  }
}

function readDrawingShapes(data: Buffer, group: ArtRecord, shapes: Map<number, Shape>, budget: ArtBudget, depth = 0): void {
  if (group.version !== 15 || depth > 32) invalid()
  for (const record of artRecords(data, group.payload, group.end, budget)) {
    if (record.type === shapeGroup) readDrawingShapes(data, record, shapes, budget, depth + 1)
    if (record.type === shapeContainer) {
      const shape = readShape(data, record, budget)
      if (!shape.id || shapes.has(shape.id)) invalid()
      shapes.set(shape.id, shape)
    }
  }
}

function floatingPictures(
  word: Buffer, table: Buffer, tableName: string, artOffset: number, artLength: number,
  anchors: Buffer, anchorMarkers: Set<number>, budget: ArtBudget
): LegacyPicture[] {
  if (!anchors.length) return []
  if (anchors.length < 4 || (anchors.length - 4) % 30) invalid()
  const count = (anchors.length - 4) / 30
  if (count > maxMarkers) invalid()
  const cps = positions(anchors, count + 1)
  const artEnd = artOffset + artLength
  const global = artRecord(table, artOffset, artEnd, budget)
  if (global.type !== drawingGroup || global.version !== 15) invalid()
  let store: ArtRecord | undefined
  for (const record of artRecords(table, global.payload, global.end, budget)) {
    if (record.type !== blipStore) continue
    if (store || record.version !== 15) invalid()
    store = record
  }
  if (!store) return []
  const blips: ArtRecord[] = []
  for (const record of artRecords(table, store.payload, store.end, budget)) {
    if (blips.length >= maxMarkers) invalid()
    blips.push(record)
  }
  // Label 0 is the main story. Other drawings (such as headers) are excluded.
  if (global.end >= artEnd || table[global.end] !== 0) return []
  const body = artRecord(table, global.end + 1, artEnd, budget)
  if (body.type !== drawing) invalid()
  const shapes = new Map<number, Shape>()
  readDrawingShapes(table, body, shapes, budget)
  const result: LegacyPicture[] = []
  for (let i = 0; i < count; i++) {
    const shapeId = anchors.readUInt32LE(4 * (count + 1) + i * 26)
    const shape = shapes.get(shapeId)
    if (!anchorMarkers.has(cps[i]!) || !shape) invalid()
    if (!shape.name) continue
    const entry = blips[shape.blipIndex - 1]
    result.push({ name: shape.name, placement: 'anchor', blip: entry ? readBlip(table, tableName, word, entry, budget) : null })
  }
  return result
}

/** Follow source Word picture references to the containing PNG/JPEG BLIP bytes. */
export function readLegacyPictures(ole: CFB$Container, signal?: AbortSignal): LegacyPicture[] {
  try {
    const word = docRootStream(ole, 'WordDocument')
    if (!word || word.readUInt16LE(0) !== 0xa5ec || word.readUInt16LE(2) < 0xc1) return []
    const flags = word.readUInt16LE(10)
    if (flags & 0x8100) return [] // Encrypted or obfuscated DOC.
    const tableName = flags & 0x0200 ? '1Table' : '0Table'
    const table = docRootStream(ole, tableName)
    if (!table) return []
    const shortsEnd = 34 + 2 * word.readUInt16LE(32)
    const longsCount = word.readUInt16LE(shortsEnd)
    if (longsCount < 4) invalid()
    const longs = slice(word, shortsEnd + 2, 4 * longsCount)
    const ccpText = longs.readInt32LE(12)
    if (ccpText < 1 || ccpText > maxBodyCharacters) return []
    const pairsBase = shortsEnd + 2 + longs.length
    const pairs = slice(word, pairsBase + 2, 8 * word.readUInt16LE(pairsBase))
    const offset = (index: number) => pairs.readUInt32LE(index * 8)
    const length = (index: number) => pairs.readUInt32LE(index * 8 + 4)
    const section = (index: number) => length(index) ? slice(table, offset(index), length(index)) : Buffer.alloc(0)
    const markers = bodyPictureMarkers(word, section(33), ccpText, signal)
    const formatted = formattedMarkers(word, section(12), markers, signal)
    const anchors = new Set(formatted.filter(item => item.marker.type === 8).map(item => item.marker.cp))
    const budget = { remaining: maxArtOperations }
    const result = floatingPictures(word, table, tableName, offset(50), length(50), section(40), anchors, budget)
    const data = docRootStream(ole, 'Data')
    if (data) {
      const seen = new Set<number>()
      for (const { marker, props } of formatted) {
        signal?.throwIfAborted()
        if (marker.type !== 1 || props.pictureOffset === null || seen.has(props.pictureOffset)) continue
        seen.add(props.pictureOffset)
        const picture = inlinePicture(data, word, props.pictureOffset, budget)
        if (picture) result.push(picture)
      }
    }
    return result
  } catch {
    // Keep the exact matching fallback when the DOC has unsupported or invalid references.
    signal?.throwIfAborted()
    return []
  }
}
