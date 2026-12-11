import { describe, expect, it } from 'vitest'
import { nextQuitState } from '../src/main/window/quit'

describe('window quit intent', () => {
  const requested = nextQuitState('idle', 'before-quit')
  const closing = nextQuitState(requested, 'close')

  it('records a quit until the window closes or Electron reaches will-quit', () => {
    expect(requested).toBe('requested')
    expect(closing).toBe('closing')
    expect(nextQuitState(closing, 'will-quit')).toBe('idle')
  })

  it('treats a later native window close as a separate attempt after a canceled quit', () => {
    expect(nextQuitState('idle', 'close')).toBe('idle')
    expect(nextQuitState(closing, 'close')).toBe('idle')
    expect(nextQuitState(closing, 'before-quit')).toBe('requested')
  })
})
