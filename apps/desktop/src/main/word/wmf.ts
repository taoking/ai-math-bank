// Header and EOF only. This keeps a broken preview's relationship intact
// without passing its malformed records to the PDF renderer.
export const EMPTY_WMF = Buffer.from('0100090000030c0000000000030000000000030000000000', 'hex')

/** Rebuild the metafile only if an MFCOMMENT overstates its payload. */
export function cleanWmf(data: Buffer): { data: Buffer; dropped: number } {
  const invalid = new Error('WMF 预览损坏')
  if (data.length < 18) throw invalid
  const start = data.readUInt32LE(0) === 0x9ac6cdd7 ? 22 : 0
  if (data.length < start + 18 ||
    ![1, 2].includes(data.readUInt16LE(start)) ||
    data.readUInt16LE(start + 2) !== 9 ||
    ![0x100, 0x300].includes(data.readUInt16LE(start + 4))) throw invalid

  const end = start + 2 * data.readUInt32LE(start + 6)
  if (end > data.length) throw invalid
  let maxWords = 0
  let dropped = 0
  let offset = start + 18
  let keepFrom = 0
  const chunks: Buffer[] = []
  while (offset + 6 <= end) {
    const words = data.readUInt32LE(offset)
    const op = data.readUInt16LE(offset + 4)
    const next = offset + 2 * words
    if (words < 3 || next > end) throw invalid
    if (op === 0x626) {
      if (words < 5) throw invalid
      if (data.readUInt16LE(offset + 6) === 15 && data.readUInt16LE(offset + 8) > 2 * words - 10) {
        if (keepFrom < offset) chunks.push(data.subarray(keepFrom, offset))
        keepFrom = offset = next
        dropped++
        continue
      }
    }
    maxWords = Math.max(maxWords, words)
    offset = next
    if (op === 0) {
      if (words !== 3 || offset !== end) throw invalid
      if (!dropped) return { data, dropped }
      const result = Buffer.concat([...chunks, data.subarray(keepFrom)])
      result.writeUInt32LE((result.length - (data.length - end) - start) / 2, start + 6)
      result.writeUInt32LE(maxWords, start + 12)
      return { data: result, dropped }
    }
  }
  throw invalid
}
