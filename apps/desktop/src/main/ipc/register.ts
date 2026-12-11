import { IPC_CHANNELS, type IpcArgs, type IpcChannel, type IpcResult } from '../../shared/ipc'

/** Thrown when renderer input fails validation; the message reaches the renderer. */
export class IpcValidationError extends Error {
  override name = 'IpcValidationError'
}

/** Thrown when an IPC call comes from a frame that is not our renderer page. */
export class IpcSenderError extends Error {
  override name = 'IpcSenderError'
}

/**
 * Definition of one command in the main process.
 *
 * Renderer input is untrusted: `parseArgs` receives the raw argument array and
 * must return the typed arguments or throw `IpcValidationError`. Use `noArgs`
 * for commands without parameters; otherwise write a guard (see README).
 */
export interface CommandDef<C extends IpcChannel> {
  parseArgs: (raw: readonly unknown[]) => IpcArgs<C>
  handle: (...args: IpcArgs<C>) => IpcResult<C> | Promise<IpcResult<C>>
}

/** Handlers of one domain, e.g. `DomainHandlers<keyof AppIpc>`. */
export type DomainHandlers<K extends IpcChannel> = { [C in K]: CommandDef<C> }

/** All handlers; the type forces every channel of the contract to be implemented. */
export type IpcHandlers = DomainHandlers<IpcChannel>

/** Validator for commands that take no arguments. */
export function noArgs(raw: readonly unknown[]): [] {
  if (raw.length !== 0) throw new IpcValidationError(`Expected no arguments, got ${raw.length}`)
  return []
}

/** The part of Electron's IpcMainInvokeEvent we look at. */
export interface IpcEventLike {
  senderFrame: { url: string } | null
}

/** Minimal subset of Electron's `ipcMain` used here (keeps this module testable). */
export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => unknown): void
  removeHandler(channel: string): void
}

export interface RegisterOptions {
  /** Return true if the event comes from our own renderer page. */
  isTrustedSender: (event: IpcEventLike) => boolean
}

/**
 * Register every handler on `ipcMain`. Each call runs: sender check ->
 * `parseArgs` -> `handle`. Returns a function that removes the handlers again.
 */
export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  handlers: IpcHandlers,
  options: RegisterOptions
): () => void {
  for (const channel of IPC_CHANNELS) {
    const def = handlers[channel] as CommandDef<IpcChannel> | undefined
    if (!def || typeof def.handle !== 'function' || typeof def.parseArgs !== 'function') {
      throw new Error(`Missing IPC handler for channel "${channel}"`)
    }
  }
  for (const channel of IPC_CHANNELS) {
    const def = handlers[channel] as unknown as {
      parseArgs: (raw: readonly unknown[]) => unknown[]
      handle: (...args: unknown[]) => unknown
    }
    ipcMain.handle(channel, (event, ...raw) => {
      if (!options.isTrustedSender(event)) {
        throw new IpcSenderError(`IPC "${channel}" rejected: untrusted sender`)
      }
      return def.handle(...def.parseArgs(raw))
    })
  }
  return () => {
    for (const channel of IPC_CHANNELS) ipcMain.removeHandler(channel)
  }
}
