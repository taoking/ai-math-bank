import { isIpcChannel, type MathBankApi } from '../shared/ipc'

/** Low-level invoke, i.e. `ipcRenderer.invoke`. */
export type RawInvoke = (channel: string, ...args: unknown[]) => Promise<unknown>

/**
 * Build the API exposed to the renderer. Only channels declared in the shared
 * contract can be invoked; anything else is rejected before reaching ipcRenderer.
 */
export function createMathBankApi(rawInvoke: RawInvoke): MathBankApi {
  return {
    invoke: (channel, ...args) => {
      if (!isIpcChannel(channel)) {
        return Promise.reject(new Error(`Unknown IPC channel: ${String(channel)}`))
      }
      // The contract guarantees the result type for a known channel.
      return rawInvoke(channel, ...args) as never
    }
  }
}
