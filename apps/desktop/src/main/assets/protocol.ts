import type { AssetInfo } from '../../shared/ipc/assets'
import { readStoredAsset } from './files'

export const ASSET_SCHEME = 'mathbank-asset'
const ASSET_URL = /^mathbank-asset:\/\/([0-9a-f]{64})\/?$/

type AssetRequest = Pick<Request, 'url' | 'method'>
type AssetResolution = { status: 400 | 405 } | { status: 200; id: string }

/** Resolve only the canonical id, with no filesystem or Electron access. */
export function resolveAssetRequest(request: AssetRequest): AssetResolution {
  if (request.method !== 'GET') return { status: 405 }
  const match = ASSET_URL.exec(request.url)
  if (!match?.[1] || match[0] !== request.url) return { status: 400 }
  return { status: 200, id: match[1] }
}

export function createAssetProtocolHandler(
  dataDir: string,
  lookup: (id: string) => AssetInfo | null,
  devOrigin?: string
): (request: Request) => Promise<Response> {
  return async (request) => {
    const result = resolveAssetRequest(request)
    if (result.status === 405) return new Response(null, { status: 405, headers: { Allow: 'GET' } })
    if (result.status !== 200) return new Response(null, { status: result.status })
    const asset = lookup(result.id)
    if (!asset || asset.id !== result.id) return new Response(null, { status: 404 })
    try {
      const bytes = await readStoredAsset(dataDir, asset)
      const headers = new Headers({
        'Content-Type': asset.mime,
        'X-Content-Type-Options': 'nosniff',
        Vary: 'Origin'
      })
      const origin = request.headers.get('origin')
      // Packaged pages send Origin: file://. Electron's corsEnabled privilege
      // handles those loads. Keep explicit CORS headers for the development origin.
      if (origin && (origin === 'null' || origin === devOrigin)) {
        headers.set('Access-Control-Allow-Origin', origin)
      }
      return new Response(bytes, { headers })
    } catch (error) {
      console.warn('[assets] protocol read failed', result.id, error instanceof Error ? error.name : typeof error)
      return new Response(null, { status: 404 })
    }
  }
}
