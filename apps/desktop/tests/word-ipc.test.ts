import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openAppDatabase, type Database } from '../src/main/db'
import { createWordHandlers } from '../src/main/handlers/word'
import type { WordSourceDeps } from '../src/main/imports/sources'
import { ImportStore } from '../src/main/imports/store'
import { registerIpcHandlers } from '../src/main/ipc/register'
import { createTaskQueue } from '../src/main/tasks'
import { createMathBankApi } from '../src/preload/api'
import type { WordPreflight } from '../src/shared/ipc/word'
import { createFakeIpc, stubHandlers, trustAll } from './helpers/ipc'

let dataDir: string
let source: string
let db: Database
const page = new Uint8Array([1, 2, 3])
const prepare: WordSourceDeps['prepare'] = async (_, out) => {
  await mkdir(path.join(out, 'pages'), { recursive: true })
  await writeFile(path.join(out, 'pages', '1.png'), page)
  return { pages: 1, equationCount: 5, wmfCleaned: 2, wmfSkipped: 0, warnings: [] }
}

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'word-ipc-'))
  source = path.join(dataDir, '测试.docx')
  await writeFile(source, 'sample')
})
afterEach(async () => {
  if (db?.isOpen) db.close()
  await rm(dataDir, { force: true, recursive: true })
})

function start(files = [source], processSource = prepare) {
  db = openAppDatabase(dataDir).db
  const { ipcMain, invoke } = createFakeIpc()
  const ctx = { appVersion: 'test', platform: process.platform, dataDir, db, tasks: createTaskQueue({ db, dataDir }) }
  const handlers = createWordHandlers(ctx, async () => files, processSource)
  registerIpcHandlers(ipcMain, stubHandlers(handlers), { isTrustedSender: trustAll })
  const nativeFile = {} as File
  const api = createMathBankApi(invoke, file => file === nativeFile ? source : '')
  return { api, nativeFile, invoke, store: new ImportStore(db) }
}

function first(results: WordPreflight[]) {
  const item = results[0]
  if (!item || !('candidate' in item)) throw new Error('Expected a preflight candidate')
  return item.candidate
}

describe('Word IPC', () => {
  it('isolates per-file errors, gates pages on registration and checks history on restart', async () => {
    const { api, store } = start([source, path.join(dataDir, 'lost.doc'), source + '.txt'])
    const results = await api.invoke('word:choose')
    expect(results).toMatchObject([
      { candidate: { name: '测试.docx', duplicateOf: null } },
      { name: 'lost.doc', error: expect.any(String) },
      { name: '测试.docx.txt', error: expect.any(String) }
    ])
    expect(JSON.stringify(results)).not.toContain(dataDir)
    const { fileId } = first(results)
    expect(store.listBatches()).toHaveLength(0)
    await expect(api.invoke('word:page', fileId, 1)).rejects.toThrow('不存在')
    const { batchId } = await api.invoke('word:confirm', fileId, false)
    expect(store.getSource(fileId)).toMatchObject({ batchId })
    db.close()
    const restart = start()
    expect(Array.from(await restart.api.invoke('word:page', fileId, 1))).toEqual([...page])
    await expect(restart.api.invoke('word:page', fileId, 2)).rejects.toThrow('不存在')
    const repeat = first(await restart.api.invoke('word:choose'))
    expect(repeat.duplicateOf).toBe('测试.docx')
    await expect(restart.api.invoke('word:confirm', repeat.fileId, false)).rejects.toThrow('重复')
    await restart.api.invoke('word:confirm', repeat.fileId, true)
    expect(restart.store.listBatches()).toHaveLength(2)
  })

  it('converts native files only in preload and validates every argument in main', async () => {
    const { api, nativeFile, invoke } = start()
    // @ts-expect-error Renderer code may not send paths even through a typed invoke.
    await expect(api.invoke('word:drop', [source])).rejects.toThrow('Unknown IPC')
    const forged = [{ path: source }] as unknown as File[]
    Object.defineProperty(forged, 'map', { value: () => [source] })
    await expect(api.dropWordFiles(forged)).rejects.toThrow('本地路径')
    expect(invoke).not.toHaveBeenCalled()
    const { fileId } = first(await api.dropWordFiles([nativeFile]))
    await expect(invoke('word:drop', ['relative.doc'])).rejects.toThrow('路径')
    await expect(invoke('word:choose', source)).rejects.toThrow()
    await expect(invoke('word:page', '../', 1)).rejects.toThrow('编号')
    await expect(invoke('word:page', fileId, 0)).rejects.toThrow('页码')
    await expect(invoke('word:confirm', fileId, 1)).rejects.toThrow('明确')
    await api.invoke('word:discard', fileId)
    await expect(api.invoke('word:confirm', fileId, true)).rejects.toThrow('失效')
  })

  it('cancels the entire selection, including files prepared before cancellation', async () => {
    let notify!: () => void
    const started = new Promise<void>(resolve => { notify = resolve })
    let count = 0
    const { api, store } = start([source, source, source], async (file, out, signal) => {
      if (++count === 1) return prepare(file, out, signal)
      notify()
      return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)))
    })
    const pending = api.invoke('word:choose')
    await started
    await expect(api.invoke('word:choose')).rejects.toThrow('正在预检')
    await api.invoke('word:cancelPreflight')
    expect(await pending).toEqual([])
    expect(count).toBe(2)
    expect(store.listBatches()).toHaveLength(0)
    expect((await readdir(dataDir)).filter(name => name.startsWith('.word-'))).toEqual([])
  })

  it('reclaims abandoned snapshots on next use without touching other directories', async () => {
    const unrelated = '.word-' + randomUUID()
    await mkdir(path.join(dataDir, unrelated))
    const { fileId } = first(await start().api.invoke('word:choose'))
    db.close()
    const { api } = start([])
    await api.invoke('word:choose')
    const entries = await readdir(dataDir)
    expect(entries).toContain(unrelated)
    expect(entries).not.toContain('.word-' + fileId)
  })
})
