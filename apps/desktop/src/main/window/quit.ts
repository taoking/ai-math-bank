export type QuitState = 'idle' | 'requested' | 'closing'

export function nextQuitState(state: QuitState, event: 'before-quit' | 'close' | 'will-quit'): QuitState {
  switch (event) {
    case 'before-quit': return 'requested'
    case 'close':
      // Native close starts a fresh attempt. The renderer's window.close() after
      // saving or discarding goes straight to 'closed' and keeps the quit intent.
      return state === 'requested' ? 'closing' : 'idle'
    case 'will-quit': return 'idle'
  }
}
