import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { applyTheme, readStoredTheme, writeStoredTheme, type Theme } from '../theme'

interface ThemeContextValue {
  theme: Theme
  setTheme: (theme: Theme) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

/**
 * Holds the current theme. main.tsx applies the cached theme (localStorage)
 * before the first render; here the saved setting is read once and wins over
 * the cache, and every change is written to the setting and the cache.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme())
  // Set once the user picks a theme, so a late settings:getTheme reply cannot undo it.
  const chosen = useRef(false)

  const show = useCallback((next: Theme) => {
    applyTheme(next, document.documentElement)
    writeStoredTheme(next)
    setThemeState(next)
  }, [])

  useEffect(() => {
    let cancelled = false
    window.mathBank
      .invoke('settings:getTheme')
      .then((saved) => {
        if (!cancelled && !chosen.current) show(saved)
      })
      .catch((err: unknown) => console.warn('settings:getTheme failed; keeping the cached theme', err))
    return () => {
      cancelled = true
    }
  }, [show])

  const setTheme = useCallback(
    (next: Theme) => {
      chosen.current = true
      show(next)
      window.mathBank
        .invoke('settings:setTheme', next)
        .catch((err: unknown) => console.warn('settings:setTheme failed; theme kept for this session only', err))
    },
    [show]
  )

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme must be used inside <ThemeProvider>')
  return value
}
