/**
 * How the editor and the view reach image assets. Components never call IPC
 * directly: the page passes an implementation in.
 *
 * - Real one (T019): pickFile -> `assets:importFile`, importBytes ->
 *   `assets:importBytes`, url -> `mathbank-asset://<assetId>`.
 * - Dev/demo one: createMemoryAssetPort() (data URLs, in memory).
 *
 * assetId is the sha256 of the stored bytes, 64 lowercase hex characters.
 */
export interface AssetPort {
  /** Let the user pick an image file and import it. Resolves to the new assetId, or null if cancelled. */
  pickFile(): Promise<string | null>
  /**
   * Import raw image bytes (pasted screenshot, cropped image). `derivedFrom` is
   * the source assetId when the bytes were made from another asset (crop).
   */
  importBytes(bytes: Uint8Array, mime: string, derivedFrom?: string): Promise<string>
  /** URL an <img> can load. Must be synchronous; the view renders many images at once. */
  url(assetId: string): string
}

/** The view only needs URLs. */
export type AssetUrlPort = Pick<AssetPort, 'url'>

export const ASSET_ID_PATTERN = /^[0-9a-f]{64}$/

/** Image MIME types the editor accepts from paste and drop (same list as T017's importFile). */
export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'] as const

export function isAcceptedImageMime(mime: string): boolean {
  return (IMAGE_MIME_TYPES as readonly string[]).includes(mime)
}

/** sha256 of the bytes as 64 lowercase hex characters (Web Crypto, works in the renderer and in Node). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
