import { describe, expect, it } from 'vitest'
import { cleanWmf, EMPTY_WMF } from '../src/main/word/wmf'

function record(code: number, ...args: number[]): Buffer {
  const data = Buffer.alloc(6 + 2 * args.length)
  data.writeUInt32LE(data.length / 2)
  data.writeUInt16LE(code, 4)
  args.forEach((n, i) => data.writeUInt16LE(n, 6 + 2 * i))
  return data
}

function wmf(...records: Buffer[]): Buffer {
  const header = Buffer.from(EMPTY_WMF.subarray(0, 18))
  const data = Buffer.concat([header, ...records, record(0)])
  data.writeUInt32LE(data.length / 2, 6)
  data.writeUInt32LE(Math.max(3, ...records.map((r) => r.length / 2)), 12)
  return data
}

describe('Word preview WMF', () => {
  const comment = record(0x626, 15, 2, 1)
  const invalid = record(0x626, 15, 80, 1, 2)
  const other = record(0x626, 2, 100)
  const drawing = record(0x12d, 1)

  it.each([false, true])('removes only overflowing comments and updates total/max words (placeable %s)', (placeable) => {
    const prefix = placeable ? Buffer.alloc(22) : Buffer.alloc(0)
    if (placeable) prefix.writeUInt32LE(0x9ac6cdd7)
    const wrap = (data: Buffer) => Buffer.concat([prefix, data, Buffer.of(1, 2)])
    const source = wrap(wmf(invalid, drawing, comment, other, invalid))
    const before = Buffer.from(source)
    const cleaned = cleanWmf(source)
    expect(cleaned.dropped).toBe(2)
    expect(cleaned.data).toEqual(wrap(wmf(drawing, comment, other)))
    expect(source).toEqual(before)
    expect(cleanWmf(cleaned.data).data).toBe(cleaned.data)
  })

  it('rejects invalid sizes, malformed escapes and missing end records', () => {
    const badSize = wmf(drawing)
    badSize.writeUInt32LE(0, 18)
    const noEnd = wmf(drawing)
    noEnd.writeUInt16LE(1, noEnd.length - 2)
    for (const data of [Buffer.alloc(1), wmf().subarray(0, 22), badSize, wmf(record(0x626)), noEnd]) {
      expect(() => cleanWmf(data)).toThrow()
    }
  })
})
