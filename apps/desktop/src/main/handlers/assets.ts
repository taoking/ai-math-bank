import type { AssetImportOptions, AssetsIpc } from '../../shared/ipc/assets'
import { isAssetId } from '../../shared/question'
import { IMAGE_EXTENSIONS, MAX_ASSET_BYTES } from '../assets/image'
import { AssetService } from '../assets/service'
import { IpcValidationError, noArgs, type DomainHandlers } from '../ipc/register'
import type { HandlerContext } from './context'

async function chooseImageFile(): Promise<string | null> {
  const { BrowserWindow, dialog } = await import('electron')
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options = {
    title: '选择图片',
    properties: ['openFile' as const],
    filters: [{ name: '图片', extensions: [...Object.values(IMAGE_EXTENSIONS), 'jpeg'] }]
  }
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  return result.canceled ? null : result.filePaths[0] ?? null
}

function parseOptions(value: unknown): AssetImportOptions | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new IpcValidationError('assets:importBytes options must be a plain object')
  }
  for (const key in value) {
    if (Object.hasOwn(value, key) && key !== 'derivedFrom') {
      throw new IpcValidationError('assets:importBytes options contain an unexpected field')
    }
  }
  const { derivedFrom } = value as Record<string, unknown>
  if (derivedFrom === undefined) return {}
  if (!isAssetId(derivedFrom)) throw new IpcValidationError('derivedFrom: expected a lowercase SHA-256 id')
  return { derivedFrom }
}

export function createAssetsHandlers(
  ctx: HandlerContext,
  chooseFile: () => Promise<string | null> = chooseImageFile
): DomainHandlers<keyof AssetsIpc> {
  const assets = new AssetService(ctx.db, ctx.dataDir)
  return {
    'assets:importFile': {
      parseArgs: noArgs,
      handle: async () => {
        const file = await chooseFile()
        return file === null ? null : assets.importFile(file)
      }
    },
    'assets:importBytes': {
      parseArgs: (raw) => {
        if (raw.length < 1 || raw.length > 2) {
          throw new IpcValidationError('assets:importBytes expects a byte array and optional options')
        }
        const [bytes, options] = raw
        if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_ASSET_BYTES) {
          throw new IpcValidationError('assets:importBytes expects Uint8Array of 1 byte to 20 MiB')
        }
        return [bytes, parseOptions(options)]
      },
      handle: (bytes, options) => assets.importBytes(bytes, options?.derivedFrom)
    },
    'assets:getInfo': {
      parseArgs: (raw) => {
        const [id] = raw
        if (raw.length !== 1 || !isAssetId(id)) {
          throw new IpcValidationError('assets:getInfo expects one lowercase SHA-256 id')
        }
        return [id]
      },
      handle: (id) => assets.getInfo(id)
    }
  }
}
