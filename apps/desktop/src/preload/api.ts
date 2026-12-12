import { isIpcChannel, type IpcResult, type MathBankApi } from '../shared/ipc'

/** Low-level invoke, i.e. `ipcRenderer.invoke`. */
export type RawInvoke = (channel: string, ...args: unknown[]) => Promise<unknown>

/**
 * Build the API exposed to the renderer. Only channels declared in the shared
 * contract can be invoked; anything else is rejected before reaching ipcRenderer.
 */
export function createMathBankApi(rawInvoke: RawInvoke, nativePath?: (file: File) => string): MathBankApi {
  return {
    async dropWordFiles(files) {
      if (!nativePath || !Array.isArray(files)) throw new Error('请从文件管理器拖入 Word 文件')
      const paths = Array.from(files, file => nativePath(file))
      if (paths.some(p => !p)) throw new Error('拖入的文件没有本地路径')
      return rawInvoke('word:drop', paths) as Promise<IpcResult<'word:drop'>>
    },
    invoke: (channel, ...args) => {
      if (!isIpcChannel(channel) || String(channel) === 'word:drop') {
        return Promise.reject(new Error(`Unknown IPC channel: ${String(channel)}`))
      }
      // The contract guarantees the result type for a known channel.
      return rawInvoke(channel, ...args) as never
    }
  }
}
