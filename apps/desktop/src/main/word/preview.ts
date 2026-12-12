import { createHash } from 'node:crypto'
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { convertIndexedToRgb, decode, encode, hasPngSignature } from 'fast-png'
import { createOffice } from './office'
import { readWordParts } from './package'
import { EMPTY_WMF } from './wmf'

/** Flatten onto white before looking for ink: Draw exports transparent page margins. */
export function cropPreview(bytes: Buffer): Uint8Array {
  if (!hasPngSignature(bytes) || bytes.length < 24 ||
      bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 16_000_000) {
    throw new Error('公式预览 PNG 无效或尺寸过大')
  }
  const png = decode(bytes, { checkCrc: true })
  const { width, height, palette, depth, transparency } = png
  let { data, channels } = png
  let max = (1 << depth) - 1
  if (palette) {
    data = convertIndexedToRgb(png)
    channels = palette[0]!.length
    max = 255
  } else if (depth < 8) {
    // Packed grayscale, with each row padded to a byte boundary.
    const gray = new Uint8Array(width * height)
    const stride = Math.ceil(width * depth / 8)
    for (let i = 0; i < gray.length; i++) {
      const x = (i % width) * depth
      gray[i] = (data[Math.floor(i / width) * stride + (x >> 3)]! >> (8 - depth - (x % 8))) & max
    }
    data = gray
  }
  const rgb = Buffer.alloc(width * height * 3)
  let x0 = width, y0 = height, x1 = -1, y1 = -1
  for (let i = 0; i < width * height; i++) {
    const start = i * channels
    const transparent = transparency?.length && transparency.every((v, j) => data[start + j] === v)
    const alpha = transparent ? 0 : channels % 2 === 0 ? data[start + channels - 1]! / max : 1
    for (let c = 0; c < 3; c++) {
      const value = data[start + (channels >= 3 ? c : 0)]!
      rgb[i * 3 + c] = Math.round(255 * (1 - alpha * (1 - value / max)))
    }
    if (rgb.readUIntBE(i * 3, 3) === 0xffffff) continue
    const x = i % width, y = Math.floor(i / width)
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x)
    y1 = Math.max(y1, y)
  }
  if (x1 < 0) throw new Error('公式预览为空白，请核对原件')
  const rows = []
  for (let y = y0; y <= y1; y++) rows.push(rgb.subarray((y * width + x0) * 3, (y * width + x1 + 1) * 3))
  return encode({ data: Buffer.concat(rows), channels: 3, width: x1 - x0 + 1, height: y1 - y0 + 1 })
}

interface PreviewInput {
  cleanedPath: string
  /** Package-relative media name, resolved from the object's image relationship. */
  part: string
  outputDir: string
  sofficePath: string
  signal?: AbortSignal
}

/** Extract just one failed formula from the cleaned package, without unpacking arbitrary paths. */
export async function renderWordPreview({ cleanedPath, part, outputDir, sofficePath, signal }: PreviewInput): Promise<string> {
  signal?.throwIfAborted()
  if (!/^word\/media\/[^/\\]+\.(wmf|emf|png|jpe?g)$/i.test(part)) throw new Error('公式预览路径无效')
  const bytes = readWordParts(await readFile(cleanedPath, { signal }), part)[part]
  if (!bytes || !bytes.length || EMPTY_WMF.equals(bytes)) throw new Error('公式预览缺失或损坏')
  const dir = resolve(outputDir)
  await mkdir(dir, { recursive: true })
  const temp = await mkdtemp(join(dir, '.preview-'))
  try {
    const ext = extname(part).toLowerCase()
    let png = Buffer.from(bytes)
    if (ext !== '.png') {
      const src = join(temp, 'image' + ext)
      await writeFile(src, png, { signal })
      const convert = await createOffice(sofficePath, temp, signal)
      png = await readFile(await convert(src, 'png'), { signal })
    }
    const cropped = cropPreview(png)
    const target = join(dir, createHash('sha256').update(cropped).digest('hex') + '.png')
    const staged = join(temp, 'cropped.png')
    await writeFile(staged, cropped, { signal })
    signal?.throwIfAborted()
    try {
      await link(staged, target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (!(await readFile(target)).equals(cropped)) throw new Error('已有公式预览文件损坏', { cause: error })
    }
    signal?.throwIfAborted()
    return target
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}
