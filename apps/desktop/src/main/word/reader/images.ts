import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { convertIndexedToRgb, decode } from 'fast-png'
import { readImageHeader } from '../../assets/image'
import { docRootStream, readLegacyPictures, type LegacyPicture } from './legacy-pictures'
import type { WordImageToStore, WordMime } from './types'
import type { CFB$Container } from 'cfb'

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
const jpegSignature = Buffer.from('ffd8ff', 'hex')
const jpegEnd = Buffer.from('ffd9', 'hex')

export function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function imageMime(bytes: Buffer, part: string): WordMime {
  const header = readImageHeader(bytes)
  if (header) return header.mime
  if (bytes.subarray(0, 4).equals(Buffer.from('d7cdc69a', 'hex')) ||
      (extname(part).toLowerCase() === '.wmf' && bytes.length >= 18 &&
        (bytes.readUInt16LE(0) === 1 || bytes.readUInt16LE(0) === 2) && bytes.readUInt16LE(2) === 9)) return 'image/wmf'
  if (bytes.length >= 44 && bytes.readUInt32LE(0) === 1 && bytes.toString('ascii', 40, 44) === ' EMF') return 'image/emf'
  // Retain these media as opaque originals. They are not accepted by AssetService.
  if (extname(part).toLowerCase() === '.svg') return 'image/svg+xml'
  if (/^\.(?:tif|tiff)$/i.test(extname(part))) return 'image/tiff'
  return 'application/octet-stream'
}

export function imageResource(bytes: Buffer, part: string): WordImageToStore {
  const header = readImageHeader(bytes)
  return {
    bytes, sha256: digest(bytes), mime: header?.mime ?? imageMime(bytes, part),
    width: header?.width ?? null, height: header?.height ?? null
  }
}

function pngEnd(data: Buffer, start: number): number | null {
  let offset = start + pngSignature.length
  while (offset + 12 <= data.length) {
    const size = data.readUInt32BE(offset)
    const type = data.toString('ascii', offset + 4, offset + 8)
    offset += 12 + size
    if (type === 'IEND' && size === 0 && offset <= data.length) return offset
  }
  return null
}

function jpgEnd(data: Buffer, start: number): number | null {
  let offset = start + 2
  while (offset + 4 <= data.length && data[offset++] === 0xff) {
    while (data[offset] === 0xff) offset++
    const marker = data[offset++]
    if (offset + 2 > data.length) return null
    const length = data.readUInt16BE(offset)
    if (length < 2 || offset + length > data.length) return null
    if (marker === 0xda) {
      // JPEG entropy data escapes literal FF bytes.
      const end = data.indexOf(jpegEnd, offset + length)
      return end < 0 ? null : end + 2
    }
    offset += length
  }
  return null
}

const colorChunks = new Set(['cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI', 'eXIf'])

function visiblePng(bytes: Uint8Array): string | null {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const fingerprint = createHash('sha256')
  for (let offset = pngSignature.length; offset + 12 <= raw.length;) {
    const type = raw.toString('ascii', offset + 4, offset + 8)
    const end = offset + 12 + raw.readUInt32BE(offset)
    if (end > raw.length || type === 'acTL') return null
    if (colorChunks.has(type)) fingerprint.update(raw.subarray(offset, end))
    if (type === 'IEND') break
    offset = end
  }
  const png = decode(bytes, { checkCrc: true })
  const { width, height, palette, depth, transparency } = png
  if (depth > 8) return null
  let { data, channels } = png
  let max = (1 << depth) - 1
  if (palette) {
    data = convertIndexedToRgb(png)
    channels = palette[0]!.length
    max = 255
  }
  const stride = Math.ceil(width * depth / 8)
  const rgba = Buffer.alloc(4096)
  let offset = 0
  for (let i = 0; i < width * height; i++) {
    const start = i * channels
    const packedGray = depth < 8 && !palette
    const x = (i % width) * depth
    const gray = packedGray
      ? (data[Math.floor(i / width) * stride + (x >> 3)]! >> (8 - depth - (x % 8))) & max
      : data[start]!
    const transparent = transparency?.length &&
      transparency.every((value, c) => value === (packedGray ? gray : data[start + c]))
    const alpha = transparent ? 0 : channels % 2 === 0 ? data[start + channels - 1]! : max
    // Fully transparent samples cannot affect the visible pixel. Retain the
    // alpha channel so that partially transparent pixels do not match opaque ones.
    for (let c = 0; c < 3; c++) {
      const value = channels >= 3 ? data[start + c]! : gray
      rgba[offset++] = alpha ? 255 * value / max : 0
    }
    rgba[offset++] = 255 * alpha / max
    if (offset === rgba.length) {
      fingerprint.update(rgba)
      offset = 0
    }
  }
  return fingerprint.update(rgba.subarray(0, offset)).digest('hex')
}

interface OriginalImage {
  resource: WordImageToStore
  location: { stream: string; offset: number }
}

export type WordDrawingIdentity = Pick<LegacyPicture, 'name' | 'placement'>

function drawingKey({ name, placement }: WordDrawingIdentity): string {
  return placement + '\0' + name
}

function payloadEnd(data: Buffer, offset: number): number | null {
  if (data.subarray(offset, offset + 8).equals(pngSignature)) return pngEnd(data, offset)
  if (data.subarray(offset, offset + 3).equals(jpegSignature)) return jpgEnd(data, offset)
  return null
}

function imageSize({ width, height }: WordImageToStore): string {
  return `${width}x${height}`
}

/** Recover the intact PNG/JPEG payloads used in the S0 legacy DOC route. */
export class OriginalImages {
  private readonly candidates = new Map<string, Map<string, OriginalImage>>()
  private readonly byDrawing = new Map<string, (OriginalImage | null)[]>()

  constructor(ole: CFB$Container, signal?: AbortSignal) {
    const decoded = new Map<string, OriginalImage | null>()
    let bytesRemaining = 256 * 1024 * 1024
    for (const picture of readLegacyPictures(ole, signal)) {
      signal?.throwIfAborted()
      const key = drawingKey(picture)
      const matches = this.byDrawing.get(key) ?? []
      let original: OriginalImage | null = null
      const blip = picture.blip
      if (blip) {
        const address = blip.stream + '\0' + blip.offset + '\0' + blip.bytes.length + '\0' + blip.mime
        if (decoded.has(address)) original = decoded.get(address) ?? null
        else if (blip.bytes.length <= bytesRemaining) {
          bytesRemaining -= blip.bytes.length
          const end = payloadEnd(blip.bytes, 0)
          if (end !== null) {
            // Some producers pad the BLIP record after the image's end marker.
            const bytes = blip.bytes.subarray(0, end)
            const header = readImageHeader(bytes)
            if (header?.mime === blip.mime) {
              original = {
                resource: { bytes, ...header, sha256: digest(bytes) },
                location: { stream: blip.stream, offset: blip.offset }
              }
              this.remember(original)
            }
          }
          decoded.set(address, original)
        }
      }
      matches.push(original)
      this.byDrawing.set(key, matches)
    }

    for (const stream of ['Data', 'WordDocument']) {
      const data = docRootStream(ole, stream)
      if (!data) continue
      // A single linear search avoids rescanning the rest of a large stream for
      // whichever signature occurs less often.
      // eslint-disable-next-line no-control-regex -- Binary PNG and JPEG signatures.
      const signatures = /\x89PNG\r\n\x1a\n|\xff\xd8\xff/g
      for (const match of data.toString('latin1').matchAll(signatures)) {
        signal?.throwIfAborted()
        const offset = match.index
        const end = payloadEnd(data, offset)
        if (end === null) continue
        const bytes = data.subarray(offset, end)
        const header = readImageHeader(bytes)
        if (!header) continue
        const resource = { bytes, ...header, sha256: digest(bytes) }
        this.remember({ resource, location: { stream, offset } })
      }
    }
  }

  private remember(image: OriginalImage): void {
    const { resource } = image
    const key = imageSize(resource)
    const candidates = this.candidates.get(key) ?? new Map<string, OriginalImage>()
    if (!candidates.has(resource.sha256)) candidates.set(resource.sha256, image)
    this.candidates.set(key, candidates)
  }

  match(converted: WordImageToStore, signal?: AbortSignal, drawing?: WordDrawingIdentity): OriginalImage | null {
    const candidates = this.candidates.get(imageSize(converted))
    const exact = candidates?.get(converted.sha256)
    if (drawing && converted.width && converted.height) {
      const named = this.byDrawing.get(drawingKey(drawing))
      // A broken duplicate can no longer be disambiguated by its dimensions.
      if (named?.every(candidate => candidate !== null)) {
        const matches = named.filter(candidate =>
          candidate?.resource.width === converted.width && candidate.resource.height === converted.height)
        const candidate = matches.length === 1 ? matches[0] : undefined
        if (candidate) {
          // A converted file that exactly matches a different source image
          // contradicts the drawing identity. Keep its bytes for review.
          return exact && exact.resource.sha256 !== candidate.resource.sha256 ? null : candidate
        }
      }
    }
    if (!candidates) return null
    if (exact) return exact
    const { width, height } = converted
    if (!width || !height || width * height > 20_000_000 || converted.mime !== 'image/png') return null
    try {
      const reference = visiblePng(converted.bytes)
      if (reference === null) return null
      let found: OriginalImage | null = null
      for (const candidate of candidates.values()) {
        signal?.throwIfAborted()
        if (candidate.resource.mime !== 'image/png' || visiblePng(candidate.resource.bytes) !== reference) continue
        if (found) return null
        found = candidate
      }
      return found
    } catch {
      signal?.throwIfAborted()
    }
    return null
  }
}
