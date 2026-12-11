import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PATH, NAV_ITEMS, findNavItem } from '../src/renderer/src/nav'
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  applyTheme,
  readStoredTheme,
  writeStoredTheme,
  type ThemeStorage
} from '../src/renderer/src/theme'

function memoryStorage(initial: Record<string, string> = {}): ThemeStorage & { data: Record<string, string> } {
  const data = { ...initial }
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value
    }
  }
}

const throwingStorage: ThemeStorage = {
  getItem: () => {
    throw new Error('storage disabled')
  },
  setItem: () => {
    throw new Error('storage disabled')
  }
}

describe('theme storage', () => {
  it('defaults to light when nothing is stored', () => {
    expect(DEFAULT_THEME).toBe('light')
    expect(readStoredTheme(memoryStorage())).toBe('light')
    expect(readStoredTheme(null)).toBe('light')
  })

  it('round-trips the saved theme', () => {
    const storage = memoryStorage()
    expect(writeStoredTheme('dark', storage)).toBe(true)
    expect(storage.data[THEME_STORAGE_KEY]).toBe('dark')
    expect(readStoredTheme(storage)).toBe('dark')
  })

  it('ignores invalid stored values', () => {
    expect(readStoredTheme(memoryStorage({ [THEME_STORAGE_KEY]: 'sepia' }))).toBe('light')
  })

  it('survives storage that throws', () => {
    expect(readStoredTheme(throwingStorage)).toBe('light')
    expect(writeStoredTheme('dark', throwingStorage)).toBe(false)
    expect(writeStoredTheme('dark', null)).toBe(false)
  })

  it('sets data-theme on the root element', () => {
    const attrs: Record<string, string> = {}
    applyTheme('dark', { setAttribute: (name, value) => void (attrs[name] = value) })
    expect(attrs['data-theme']).toBe('dark')
  })
})

describe('navigation', () => {
  it('has the seven prototype sidebar entries in order', () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      '题库',
      '导入',
      '待审核',
      '组卷',
      '导出记录',
      '分类管理',
      '设置'
    ])
    expect(new Set(NAV_ITEMS.map((item) => item.path)).size).toBe(NAV_ITEMS.length)
  })

  it('defaults to the question bank', () => {
    expect(findNavItem(DEFAULT_PATH)?.key).toBe('bank')
  })

  it('matches nested paths to their section only', () => {
    expect(findNavItem('/settings')?.key).toBe('settings')
    expect(findNavItem('/bank/q01')?.key).toBe('bank')
    expect(findNavItem('/bankrupt')).toBeUndefined()
    expect(findNavItem('/')).toBeUndefined()
  })
})

describe('renderer colors come from tokens', () => {
  const rendererDir = path.resolve(__dirname, '../src/renderer/src')
  const tokensFile = path.join(rendererDir, 'styles', 'tokens.css')
  // Hex colors and color functions; tokens.css is the only place allowed to define them.
  const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|color-mix)\(/

  function listFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name)
      return statSync(full).isDirectory() ? listFiles(full) : [full]
    })
  }

  it('has no color literals outside tokens.css', () => {
    const offenders = listFiles(rendererDir)
      .filter((file) => /\.(css|tsx?)$/.test(file) && file !== tokensFile)
      .flatMap((file) =>
        readFileSync(file, 'utf8')
          .split('\n')
          .map((line, i) => ({ file: path.relative(rendererDir, file), line: i + 1, text: line.trim() }))
          .filter(({ text }) => COLOR_LITERAL.test(text))
      )
    expect(offenders).toEqual([])
  })
})
