import { vi } from 'vitest'
import type { IpcEventLike, IpcHandlers, IpcMainLike } from '../../src/main/ipc/register'
import { IPC_CHANNELS } from '../../src/shared/ipc'

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown

/** URL the fake renderer frame reports; trusted by `trustAll` and `trustUrl`. */
export const RENDERER_URL = 'file:///app/out/renderer/index.html'

export const trustAll = (): boolean => true

/**
 * In-memory stand-in for Electron's ipcMain plus ipcRenderer.invoke.
 * `invoke` sends from a frame at `senderUrl` (default RENDERER_URL).
 */
export function createFakeIpc(senderUrl: string | null = RENDERER_URL) {
  const listeners = new Map<string, Listener>()
  const ipcMain: IpcMainLike = {
    handle: vi.fn((channel: string, listener: Listener) => {
      if (listeners.has(channel)) throw new Error(`duplicate handler: ${channel}`)
      listeners.set(channel, listener)
    }),
    removeHandler: vi.fn((channel: string) => {
      listeners.delete(channel)
    })
  }
  const event: IpcEventLike = { senderFrame: senderUrl === null ? null : { url: senderUrl } }
  const invoke = vi.fn(async (channel: string, ...args: unknown[]) => {
    const listener = listeners.get(channel)
    if (!listener) throw new Error(`No handler registered for '${channel}'`)
    return listener(event, ...args)
  })
  return { ipcMain, invoke, listeners }
}

/**
 * A complete `IpcHandlers` object where every command throws unless overridden.
 * Tests override only the commands they exercise, so adding a command to the
 * contract does not require touching existing tests.
 */
export function stubHandlers(overrides: Partial<IpcHandlers> = {}): IpcHandlers {
  const stubs: Record<string, unknown> = {}
  for (const channel of IPC_CHANNELS) {
    stubs[channel] = {
      parseArgs: (raw: readonly unknown[]) => raw,
      handle: () => {
        throw new Error(`stub: "${channel}" is not implemented in this test`)
      }
    }
  }
  return { ...(stubs as unknown as IpcHandlers), ...overrides }
}
