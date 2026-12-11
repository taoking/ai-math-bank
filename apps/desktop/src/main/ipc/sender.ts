import { pathToFileURL } from 'node:url'
import type { IpcEventLike } from './register'

export interface RendererLocation {
  /** Dev server URL (`ELECTRON_RENDERER_URL`), only when running unpackaged. */
  devUrl?: string | undefined
  /** Absolute path of the built renderer `index.html`. */
  indexHtmlPath: string
}

/**
 * Build the sender check used by `registerIpcHandlers`: only frames showing our
 * own renderer page (built file, or the dev server origin in development) may call IPC.
 */
export function createSenderGuard(location: RendererLocation): (event: IpcEventLike) => boolean {
  const indexUrl = pathToFileURL(location.indexHtmlPath).href
  const devOrigin = location.devUrl ? new URL(location.devUrl).origin : null

  return (event) => {
    const raw = event.senderFrame?.url
    if (!raw) return false
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      return false
    }
    if (url.protocol === 'file:') {
      url.hash = ''
      url.search = ''
      return url.href === indexUrl
    }
    return devOrigin !== null && url.origin === devOrigin
  }
}
