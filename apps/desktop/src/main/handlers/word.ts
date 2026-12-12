import path from 'node:path'
import type { WordIpc, WordPreflight } from '../../shared/ipc/word'
import { IpcValidationError, noArgs, type DomainHandlers } from '../ipc/register'
import { prepareSource } from '../imports/prepareSource'
import { clearStalePreflights, isSourceId, readWordPage, WordSources, type WordSourceDeps } from '../imports/sources'
import { ImportStore } from '../imports/store'
import type { HandlerContext } from './context'
import { createElectronSettingsService } from './settings'

async function pickFiles(): Promise<string[]> {
  const { dialog } = await import('electron')
  const result = await dialog.showOpenDialog({
    title: '选择 Word 文档', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Word 文档', extensions: ['doc', 'docx'] }]
  })
  return result.canceled ? [] : result.filePaths
}

function checkId(value: unknown): string {
  if (!isSourceId(value)) throw new IpcValidationError('来源文件编号无效')
  return value
}

export function createWordHandlers(
  ctx: HandlerContext,
  choose = pickFiles,
  prepare: WordSourceDeps['prepare'] = prepareSource(async signal => {
    const settings = await createElectronSettingsService(ctx)
    const tools = await settings.detectTools('libreoffice', signal)
    const check = tools.find(t => t.id === 'libreoffice')?.check
    if (check?.status !== 'ok' || !check.path) throw new Error('请在设置中检查 LibreOffice 路径')
    return check.path
  })
): DomainHandlers<keyof WordIpc> {
  const store = new ImportStore(ctx.db)
  const sources = new WordSources({
    dataDir: ctx.dataDir, prepare,
    findDuplicate: hash => store.findDuplicate(hash),
    register: (candidate, allowDuplicate) => store.createBatch([{ candidate, allowDuplicate }])
  })
  let active: AbortController | undefined
  let initialized = false

  async function preflight(paths: string[]): Promise<WordPreflight[]> {
    if (active) throw new Error('正在预检其他文档，请稍后再试')
    const controller = new AbortController()
    active = controller
    const result: WordPreflight[] = []
    try {
      if (!initialized) {
        await clearStalePreflights(ctx.dataDir, id => store.getSource(id) !== null, controller.signal)
        initialized = !controller.signal.aborted
      }
      for (const source of paths) {
        if (controller.signal.aborted) break
        try {
          result.push({ candidate: await sources.stage(source, controller.signal) })
        } catch (error) {
          if (controller.signal.aborted) break
          const message = error instanceof Error && !('code' in error) ? error.message : '文件读取失败，请检查文件和权限'
          result.push({ name: path.basename(source), error: message })
        }
      }
      if (controller.signal.aborted) {
        for (const item of result) if ('candidate' in item) await sources.discard(item.candidate.fileId)
        return []
      }
      return result
    } finally {
      active = undefined
    }
  }

  return {
    'word:choose': { parseArgs: noArgs, handle: async () => preflight(await choose()) },
    'word:drop': {
      parseArgs(raw) {
        const files = raw[0]
        if (raw.length !== 1 || !Array.isArray(files) ||
            !files.every(file => typeof file === 'string' && path.isAbsolute(file) && !file.includes('\0'))) {
          throw new IpcValidationError('缺少本地文件路径')
        }
        return [files]
      },
      handle: preflight
    },
    'word:cancelPreflight': { parseArgs: noArgs, handle: () => active?.abort() },
    'word:discard': {
      parseArgs(raw) {
        if (raw.length !== 1) throw new IpcValidationError('应指定一个文件')
        return [checkId(raw[0])]
      },
      handle: id => sources.discard(id)
    },
    'word:confirm': {
      parseArgs(raw) {
        if (raw.length !== 2 || typeof raw[1] !== 'boolean') throw new IpcValidationError('需明确是否允许重复导入')
        return [checkId(raw[0]), raw[1]]
      },
      async handle(fileId, allowDuplicate) {
        await sources.confirm(fileId, allowDuplicate)
        return { batchId: store.getSource(fileId)!.batchId, fileId }
      }
    },
    'word:page': {
      parseArgs(raw) {
        const page = raw[1]
        if (raw.length !== 2 || typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1) {
          throw new IpcValidationError('对照页页码无效')
        }
        return [checkId(raw[0]), page]
      },
      async handle(fileId, page) {
        const source = store.getSource(fileId)
        if (!source || page > source.pages) throw new Error('对照页不存在')
        return readWordPage(ctx.dataDir, fileId, page)
      }
    }
  }
}
