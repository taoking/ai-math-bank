import { mkdtemp, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WordSources, clearStalePreflights, readWordPage, type WordSourceDeps } from '../src/main/imports/sources'

let root: string
let file: string
let deps: WordSourceDeps
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'word-staging-'))
  await mkdir(path.join(root, 'sources'))
  file = path.join(root, '资料 1.DOC')
  await writeFile(file, 'sample')
  deps = {
    dataDir: root,
    findDuplicate: () => null,
    async prepare(source, output) {
      const dir = path.join(output, 'pages')
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, '1.png'), await readFile(source))
      return { pages: 1, equationCount: 0, wmfCleaned: 0, wmfSkipped: 0, warnings: [] }
    }
  }
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('Word source snapshots', () => {
  it('separates staged and confirmed copies, checks duplicates again and protects originals', async () => {
    const store = new WordSources(deps)
    const one = await store.stage(file)
    const other = path.join(root, '其他.doc')
    await writeFile(other, 'sample')
    const two = await store.stage(other)
    expect(one.duplicateOf).toBeNull()
    expect(two.duplicateOf).toBe(one.name)
    expect(await readdir(path.join(root, 'sources'))).toEqual([])
    await expect(store.confirm(two.fileId)).rejects.toThrow('重复')
    await store.confirm(one.fileId)
    await store.confirm(two.fileId, true)
    await expect(store.confirm(one.fileId, true)).rejects.toThrow('失效')
    await writeFile(file, 'changed')
    expect(await readFile(path.join(root, 'sources', one.fileId, 'original.doc'), 'utf8')).toBe('sample')
    expect((await store.stage(file)).duplicateOf).toBeNull()
    expect((await store.stage(other)).duplicateOf).toBe(two.name)
    expect((await new WordSources({ ...deps, findDuplicate: () => '历史.doc' }).stage(other)).duplicateOf).toBe('历史.doc')
  })

  it('rejects a changed original, a cancelled operation and a broken file without publishing', async () => {
    const store = new WordSources(deps)
    const item = await store.stage(file)
    await writeFile(file, 'tamper')
    await expect(store.confirm(item.fileId)).rejects.toThrow('变化')
    await store.discard((await store.stage(file)).fileId)
    await expect(store.stage(file, AbortSignal.abort())).rejects.toThrow()
    deps.prepare = async () => { throw new Error('bad DOC') }
    await expect(store.stage(file)).rejects.toThrow('bad DOC')
    await expect(store.stage(file + '.exe')).rejects.toThrow('仅支持')
    expect((await readdir(root)).filter(n => n.startsWith('.word-'))).toEqual([])
    expect(await readdir(path.join(root, 'sources'))).toEqual([])
  })

  it('rechecks same-batch duplicates after discard and rolls back failed registration', async () => {
    const store = new WordSources({ ...deps, register() { throw new Error('failed to register') } })
    const first = await store.stage(file)
    const second = await store.stage(file)
    await store.discard(first.fileId)
    await expect(store.confirm(second.fileId)).rejects.toThrow('failed to register')
    expect(await readdir(path.join(root, 'sources'))).toEqual([])
    expect((await readdir(root)).filter(n => n.startsWith('.word-'))).toEqual([])
  })

  it('recovers a crash on either side of registration without removing a registered source', async () => {
    const store = new WordSources(deps)
    const pending = (await store.stage(file)).fileId
    const committed = (await store.stage(file)).fileId
    const sources = path.join(root, 'sources')
    for (const id of [pending, committed]) await rename(path.join(root, '.word-' + id), path.join(sources, id))
    await clearStalePreflights(root, id => id === committed)
    expect(await readdir(sources)).toEqual([committed])
    expect((await readdir(path.join(sources, committed))).sort()).toEqual(['original.doc', 'prepared'])
    await clearStalePreflights(root, () => false)
    expect(await readdir(sources)).toEqual([committed])
  })

  it('allows only positive page numbers within the published source directory', async () => {
    const store = new WordSources(deps)
    const { fileId } = await store.stage(file)
    await expect(readWordPage(root, fileId, 1)).rejects.toThrow()
    await store.confirm(fileId)
    expect(Buffer.from(await readWordPage(root, fileId, 1)).toString()).toBe('sample')
    await expect(readWordPage(root, '../', 1)).rejects.toThrow('参数')
    for (const page of [0, -1, NaN, 1.5, 2]) await expect(readWordPage(root, fileId, page)).rejects.toThrow()
    if (process.platform !== 'win32') {
      await symlink(file, path.join(root, 'sources', fileId, 'prepared', 'pages', '2.png'))
      await expect(readWordPage(root, fileId, 2)).rejects.toThrow('路径')
    }
  })
})
