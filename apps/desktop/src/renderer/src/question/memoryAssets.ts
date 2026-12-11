import { IMAGE_MIME_TYPES, isAcceptedImageMime, sha256Hex, type AssetPort } from './assets'

export interface MemoryAssetPort extends AssetPort {
  /** Stored assets: id -> mime, size and the source asset for crops. */
  readonly records: ReadonlyMap<string, { mime: string; size: number; derivedFrom?: string }>
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** Opens the system file dialog with a hidden <input type="file">. */
function chooseImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = IMAGE_MIME_TYPES.join(',')
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => resolve(null), { once: true })
    input.click()
  })
}

/**
 * In-memory AssetPort for the dev demo page and tests: bytes become data URLs,
 * assetId is the sha256 of the bytes (same id scheme as the real store, so
 * identical bytes are stored once). Nothing is persisted.
 */
export function createMemoryAssetPort(): MemoryAssetPort {
  const urls = new Map<string, string>()
  const records = new Map<string, { mime: string; size: number; derivedFrom?: string }>()

  async function importBytes(bytes: Uint8Array, mime: string, derivedFrom?: string): Promise<string> {
    if (!isAcceptedImageMime(mime)) throw new Error(`Unsupported image type: ${mime}`)
    const id = await sha256Hex(bytes)
    if (!urls.has(id)) {
      urls.set(id, `data:${mime};base64,${toBase64(bytes)}`)
      records.set(id, { mime, size: bytes.length, ...(derivedFrom ? { derivedFrom } : {}) })
    }
    return id
  }

  return {
    records,
    importBytes,
    async pickFile() {
      const file = await chooseImageFile()
      if (!file) return null
      return importBytes(new Uint8Array(await file.arrayBuffer()), file.type)
    },
    url(assetId) {
      return urls.get(assetId) ?? ''
    }
  }
}
