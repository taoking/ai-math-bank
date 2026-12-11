/**
 * Light/dark theme: applied as <html data-theme="..."> (tokens.css switches on it).
 *
 * The saved setting (`settings:getTheme` / `settings:setTheme`, database) is the
 * source of truth. localStorage only caches it so main.tsx can apply the theme
 * before the first render without waiting for IPC (no light/dark flash);
 * ThemeProvider corrects the cache from the setting after startup.
 */

export type Theme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'mathbank.theme'
export const DEFAULT_THEME: Theme = 'light'

/**
 * Minimal storage surface (a subset of DOM Storage), so tests can pass a fake
 * or one that throws. Declared here rather than using DOM types because the
 * tests compile without the DOM lib.
 */
export interface ThemeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): ThemeStorage | null {
  try {
    return (globalThis as { localStorage?: ThemeStorage }).localStorage ?? null
  } catch {
    // Accessing localStorage can throw (e.g. storage disabled).
    return null
  }
}

export function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark'
}

/** Saved theme, or the default when nothing valid is stored or storage fails. */
export function readStoredTheme(storage: ThemeStorage | null = defaultStorage()): Theme {
  if (!storage) return DEFAULT_THEME
  try {
    const value = storage.getItem(THEME_STORAGE_KEY)
    return isTheme(value) ? value : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

/** Saves the theme; returns false if storage is unavailable or the write fails. */
export function writeStoredTheme(
  theme: Theme,
  storage: ThemeStorage | null = defaultStorage()
): boolean {
  if (!storage) return false
  try {
    storage.setItem(THEME_STORAGE_KEY, theme)
    return true
  } catch {
    return false
  }
}

/** Sets data-theme on the given root element (the <html> element in the app). */
export function applyTheme(theme: Theme, root: { setAttribute(name: string, value: string): void }): void {
  root.setAttribute('data-theme', theme)
}
