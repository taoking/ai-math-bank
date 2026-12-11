import type { AssetInfo } from '../../shared/ipc/assets'

export const MAX_ASSET_BYTES = 20 * 1024 * 1024

export const IMAGE_EXTENSIONS: Record<AssetInfo['mime'], string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp'
}

type Dimensions = { width: number; height: number }
type ImageHeader = Dimensions & Pick<AssetInfo, 'mime'>

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const JPEG_FRAMES = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function jpegSize(bytes: Buffer): Dimensions | null {
  let offset = 2
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) return null
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === undefined || marker === 0 || marker === 0xda || marker === 0xd9) return null
    if (marker === 0x01) continue // TEM is a standalone marker.
    if (offset + 2 > bytes.length) return null
    const length = bytes.readUInt16BE(offset)
    if (length < 2 || offset + length > bytes.length) return null
    if (JPEG_FRAMES.has(marker)) {
      if (length < 8 || length !== 8 + 3 * bytes.readUInt8(offset + 7)) return null
      return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) }
    }
    offset += length
  }
  return null
}

function webpSize(bytes: Buffer): Dimensions | null {
  if (bytes.length < 20 || bytes.toString('latin1', 8, 12) !== 'WEBP') return null
  const fileSize = bytes.readUInt32LE(4) + 8
  const chunkSize = bytes.readUInt32LE(16)
  if (fileSize > bytes.length || 20 + chunkSize + (chunkSize % 2) > fileSize) return null
  switch (bytes.toString('latin1', 12, 16)) {
    case 'VP8X':
      if (chunkSize !== 10 || fileSize <= 30) return null
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 }
    case 'VP8L': {
      if (chunkSize <= 5 || bytes[20] !== 0x2f) return null
      const bits = bytes.readUInt32LE(21)
      if (bits >>> 29) return null
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
    case 'VP8 ':
      if (chunkSize <= 10 || (bytes.readUInt8(20) & 1) || bytes.readUIntBE(23, 3) !== 0x9d012a) return null
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
    default:
      return null
  }
}

function bmpSize(bytes: Buffer): Dimensions | null {
  if (bytes.length < 26) return null
  const dibSize = bytes.readUInt32LE(14)
  const pixelOffset = bytes.readUInt32LE(10)
  if (pixelOffset < 14 + dibSize || pixelOffset >= bytes.length) return null
  if (dibSize === 12 && bytes.readUInt16LE(22) === 1) {
    return { width: bytes.readUInt16LE(18), height: bytes.readUInt16LE(20) }
  }
  if (dibSize >= 40 && bytes.readUInt16LE(26) === 1) {
    return { width: bytes.readInt32LE(18), height: Math.abs(bytes.readInt32LE(22)) }
  }
  return null
}

/** Read dimensions from the image header without decoding pixel data in the main process. */
export function readImageHeader(bytes: Buffer): ImageHeader | null {
  let mime: ImageHeader['mime']
  let size: Dimensions | null
  const signature = bytes.toString('latin1', 0, 6)
  if (bytes.length > 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
    bytes.readUInt32BE(8) === 13 && bytes.toString('latin1', 12, 16) === 'IHDR') {
    mime = 'image/png'
    size = { width: bytes.readInt32BE(16), height: bytes.readInt32BE(20) }
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    mime = 'image/jpeg'
    size = jpegSize(bytes)
  } else if (bytes.length > 13 && (signature === 'GIF87a' || signature === 'GIF89a')) {
    mime = 'image/gif'
    size = { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
  } else if (signature.startsWith('RIFF')) {
    mime = 'image/webp'
    size = webpSize(bytes)
  } else if (signature.startsWith('BM')) {
    mime = 'image/bmp'
    size = bmpSize(bytes)
  } else {
    return null
  }
  return size && size.width > 0 && size.height > 0 ? { mime, ...size } : null
}
