import path from 'node:path'
import type { SettingsIpc } from '../../shared/ipc/settings'
import { IpcValidationError, noArgs, type DomainHandlers } from '../ipc/register'
import { KeyStore } from '../secrets/keyStore'
import { SettingsService } from '../settings/service'
import {
  checkToolPath,
  isPdfEngine,
  isThemeName,
  isToolId,
  parseLlmSaveInput
} from '../settings/validate'
import type { HandlerContext } from './context'

export type SettingsServiceFactory = (ctx: HandlerContext) => SettingsService | Promise<SettingsService>

/**
 * Production service: Electron safeStorage for keys (file under userData/secrets,
 * outside the data directory), `net.fetch` for model requests (system proxy),
 * real dialogs and tool detection. The Electron
 * module is imported on first use so tests (and createHandlers) never load it.
 */
export const createElectronSettingsService: SettingsServiceFactory = async (ctx) => {
  const platform = await import('../settings/electronPlatform')
  const { userDataPath, isPackaged } = platform.electronPaths()
  return new SettingsService({
    db: ctx.db,
    dataDir: ctx.dataDir,
    keyStore: new KeyStore(platform.secretsFilePath(userDataPath, isPackaged), platform.safeStorageCipher),
    toolEnv: platform.electronToolEnv(),
    transport: { fetch: platform.electronFetch },
    chooseFile: platform.chooseFile,
    openPath: platform.openPath
  })
}

const DEFAULT_CALL_LIMIT = 50
const MAX_CALL_LIMIT = 500

function oneArg(channel: string, raw: readonly unknown[]): unknown {
  if (raw.length !== 1) throw new IpcValidationError(`${channel} expects one argument`)
  return raw[0]
}

function toolIdArg(channel: string, value: unknown) {
  if (!isToolId(value)) throw new IpcValidationError(`${channel}: unknown tool id`)
  return value
}

/** Handlers of domain `settings`. The service is created on first use. */
export function createSettingsHandlers(
  ctx: HandlerContext,
  factory: SettingsServiceFactory = createElectronSettingsService
): DomainHandlers<keyof SettingsIpc> {
  let pending: Promise<SettingsService> | undefined
  const svc = (): Promise<SettingsService> => {
    pending ??= Promise.resolve()
      .then(() => factory(ctx))
      .catch((err: unknown) => {
        pending = undefined
        throw err
      })
    return pending
  }

  return {
    'settings:getLlm': {
      parseArgs: noArgs,
      handle: async () => (await svc()).getLlm()
    },
    'settings:saveLlm': {
      parseArgs: (raw) => [parseLlmSaveInput(oneArg('settings:saveLlm', raw))],
      handle: async (input) => (await svc()).saveLlm(input)
    },
    'settings:testLlm': {
      parseArgs: noArgs,
      handle: async () => (await svc()).testLlm()
    },
    'settings:listLlmCalls': {
      parseArgs: (raw) => {
        if (raw.length === 0 || (raw.length === 1 && raw[0] === undefined)) return [DEFAULT_CALL_LIMIT]
        const limit = oneArg('settings:listLlmCalls', raw)
        if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_CALL_LIMIT) {
          throw new IpcValidationError(`settings:listLlmCalls: limit must be 1..${MAX_CALL_LIMIT}`)
        }
        return [limit]
      },
      handle: async (limit = DEFAULT_CALL_LIMIT) => (await svc()).listLlmCalls(limit)
    },
    'settings:getTools': {
      parseArgs: noArgs,
      handle: async () => (await svc()).getTools()
    },
    'settings:detectTools': {
      parseArgs: (raw) => {
        if (raw.length === 0 || (raw.length === 1 && raw[0] === undefined)) return []
        return [toolIdArg('settings:detectTools', oneArg('settings:detectTools', raw))]
      },
      handle: async (id) => (await svc()).detectTools(id)
    },
    'settings:setToolPath': {
      parseArgs: (raw) => {
        if (raw.length !== 2) throw new IpcValidationError('settings:setToolPath expects (id, path)')
        return [
          toolIdArg('settings:setToolPath', raw[0]),
          checkToolPath(raw[1], (p) => path.isAbsolute(p))
        ]
      },
      handle: async (id, toolPath) => (await svc()).setToolPath(id, toolPath)
    },
    'settings:chooseToolPath': {
      parseArgs: (raw) => [toolIdArg('settings:chooseToolPath', oneArg('settings:chooseToolPath', raw))],
      handle: async (id) => (await svc()).chooseToolPath(id)
    },
    'settings:getTheme': {
      parseArgs: noArgs,
      handle: async () => (await svc()).getTheme()
    },
    'settings:setTheme': {
      parseArgs: (raw) => {
        const theme = oneArg('settings:setTheme', raw)
        if (!isThemeName(theme)) throw new IpcValidationError('settings:setTheme: light or dark')
        return [theme]
      },
      handle: async (theme) => (await svc()).setTheme(theme)
    },
    'settings:getPdfEngine': {
      parseArgs: noArgs,
      handle: async () => (await svc()).getPdfEngine()
    },
    'settings:setPdfEngine': {
      parseArgs: (raw) => {
        const engine = oneArg('settings:setPdfEngine', raw)
        if (!isPdfEngine(engine)) throw new IpcValidationError('settings:setPdfEngine: mineru or ppstructure')
        return [engine]
      },
      handle: async (engine) => (await svc()).setPdfEngine(engine)
    },
    'settings:openDataDir': {
      parseArgs: noArgs,
      handle: async () => (await svc()).openDataDir()
    }
  }
}
