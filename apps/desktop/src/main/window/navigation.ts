/**
 * Navigation hardening for every WebContents (Electron security checklist):
 * the app page never navigates away and never opens new Electron windows.
 * Links whose origin is in the allowlist open in the system browser instead.
 */

/** https origins that may be opened in the system browser. Empty for now: deny all. */
export const EXTERNAL_ORIGIN_ALLOWLIST: readonly string[] = []

export function isAllowedExternalUrl(
  url: string,
  allowlist: readonly string[] = EXTERNAL_ORIGIN_ALLOWLIST
): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && allowlist.includes(parsed.origin)
  } catch {
    return false
  }
}

export interface NavigationGuardOptions {
  openExternal: (url: string) => void
  allowlist?: readonly string[]
}

/** Shape of Electron's will-navigate event that we use. */
export interface WillNavigateEventLike {
  url: string
  preventDefault(): void
}

export function createNavigationGuard({ openExternal, allowlist }: NavigationGuardOptions) {
  const maybeOpen = (url: string): void => {
    if (isAllowedExternalUrl(url, allowlist)) openExternal(url)
  }
  return {
    /** `webContents.on('will-navigate', ...)`: block all in-window navigation. */
    onWillNavigate(event: WillNavigateEventLike): void {
      event.preventDefault()
      maybeOpen(event.url)
    },
    /** `webContents.setWindowOpenHandler(...)`: never create new windows. */
    windowOpenHandler(details: { url: string }): { action: 'deny' } {
      maybeOpen(details.url)
      return { action: 'deny' }
    }
  }
}
