import { describe, expect, it, vi } from 'vitest'
import {
  IpcSenderError,
  IpcValidationError,
  noArgs,
  registerIpcHandlers,
  type IpcHandlers
} from '../src/main/ipc/register'
import { createMathBankApi } from '../src/preload/api'
import { IPC_CHANNELS, type AppInfo } from '../src/shared/ipc'
import { createFakeIpc, stubHandlers, trustAll } from './helpers/ipc'

const sampleInfo: AppInfo = { version: '1.2.3', platform: 'darwin', dataDir: '/data/data' }
const getInfo = { 'app:getInfo': { parseArgs: noArgs, handle: async () => sampleInfo } }

describe('typed IPC', () => {
  it('registers a handler for every declared channel', () => {
    const { ipcMain, listeners } = createFakeIpc()
    registerIpcHandlers(ipcMain, stubHandlers(), { isTrustedSender: trustAll })
    expect([...listeners.keys()].sort()).toEqual([...IPC_CHANNELS].sort())
  })

  it('round-trips app:getInfo from renderer API to main handler', async () => {
    const { ipcMain, invoke } = createFakeIpc()
    registerIpcHandlers(ipcMain, stubHandlers(getInfo), { isTrustedSender: trustAll })

    await expect(createMathBankApi(invoke).invoke('app:getInfo')).resolves.toEqual(sampleInfo)
    expect(invoke).toHaveBeenCalledWith('app:getInfo')
  })

  it('rejects channels not in the contract without calling ipcRenderer', async () => {
    const { invoke } = createFakeIpc()
    const api = createMathBankApi(invoke)
    // Simulates untyped renderer code calling an arbitrary channel.
    const untyped = api.invoke as (channel: string) => Promise<unknown>

    await expect(untyped('fs:readAnything')).rejects.toThrow(/Unknown IPC channel/)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('propagates handler errors to the caller', async () => {
    const { ipcMain, invoke } = createFakeIpc()
    const handlers = stubHandlers({
      'app:getInfo': {
        parseArgs: noArgs,
        handle: () => {
          throw new Error('boom')
        }
      }
    })
    registerIpcHandlers(ipcMain, handlers, { isTrustedSender: trustAll })
    await expect(createMathBankApi(invoke).invoke('app:getInfo')).rejects.toThrow('boom')
  })

  it('throws when a handler is missing', () => {
    const { ipcMain } = createFakeIpc()
    expect(() =>
      registerIpcHandlers(ipcMain, {} as IpcHandlers, { isTrustedSender: trustAll })
    ).toThrow(/Missing IPC handler/)
  })

  it('returns a function that unregisters all handlers', () => {
    const { ipcMain, listeners } = createFakeIpc()
    registerIpcHandlers(ipcMain, stubHandlers(), { isTrustedSender: trustAll })()
    expect(listeners.size).toBe(0)
  })
})

describe('IPC validation hooks', () => {
  it('rejects untrusted senders before validating or handling', async () => {
    const { ipcMain, invoke } = createFakeIpc('https://evil.example/')
    const parseArgs = vi.fn(noArgs)
    const handle = vi.fn(() => sampleInfo)
    registerIpcHandlers(ipcMain, stubHandlers({ 'app:getInfo': { parseArgs, handle } }), {
      isTrustedSender: (event) => event.senderFrame?.url === 'file:///ok'
    })

    await expect(invoke('app:getInfo')).rejects.toBeInstanceOf(IpcSenderError)
    expect(parseArgs).not.toHaveBeenCalled()
    expect(handle).not.toHaveBeenCalled()
  })

  it('runs parseArgs before the handler and rejects bad input', async () => {
    const { ipcMain, invoke } = createFakeIpc()
    const handle = vi.fn(() => sampleInfo)
    registerIpcHandlers(ipcMain, stubHandlers({ 'app:getInfo': { parseArgs: noArgs, handle } }), {
      isTrustedSender: trustAll
    })

    // Raw invoke bypasses the typed API, like a compromised renderer would.
    await expect(invoke('app:getInfo', 'unexpected')).rejects.toBeInstanceOf(IpcValidationError)
    expect(handle).not.toHaveBeenCalled()
    await expect(invoke('app:getInfo')).resolves.toEqual(sampleInfo)
  })

  it('passes the parsed (not raw) arguments to the handler', async () => {
    const { ipcMain, invoke } = createFakeIpc()
    const handle = vi.fn((..._args: unknown[]) => sampleInfo)
    // Untyped definition to exercise the hook with a parameter.
    const def = { parseArgs: (raw: readonly unknown[]) => [Number(raw[0]) * 2], handle }
    registerIpcHandlers(
      ipcMain,
      stubHandlers({ 'app:getInfo': def as unknown as IpcHandlers['app:getInfo'] }),
      { isTrustedSender: trustAll }
    )
    await invoke('app:getInfo', '21')
    expect(handle).toHaveBeenCalledWith(42)
  })
})
