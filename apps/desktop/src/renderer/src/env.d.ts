import type { MathBankApi } from '../../shared/ipc'

declare global {
  interface Window {
    /** Exposed by the preload script (see src/preload/index.ts). */
    mathBank: MathBankApi
  }
}

export {}
