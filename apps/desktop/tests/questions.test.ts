import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openAppDatabase, type Database } from '../src/main/db'
import { MIGRATIONS } from '../src/main/db/registry'
import { createHandlers } from '../src/main/handlers'
import { registerIpcHandlers, IpcSenderError, IpcValidationError } from '../src/main/ipc/register'
import { createTaskQueue } from '../src/main/tasks'
import type { IpcArgs, IpcChannel, IpcResult } from '../src/shared/ipc'
import { EXAMPLE_ASSET_ID, EXAMPLE_IMAGE_BASE64, EXAMPLE_QUESTION, type QuestionContent } from '../src/shared/question'
import { createFakeIpc, trustAll } from './helpers/ipc'

const stem: QuestionContent = { schema: 1, doc: { type: 'doc', content: [{ type: 'paragraph' }] } }

let dataDir: string
let db: Database

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'mathbank-questions-'))
})

afterEach(() => {
  if (db?.isOpen) db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

function connect() {
  db = openAppDatabase(dataDir).db
  const ctx = { db, dataDir, appVersion: 'test', platform: process.platform, tasks: createTaskQueue({ db, dataDir }) }
  const { ipcMain, invoke: raw } = createFakeIpc()
  registerIpcHandlers(ipcMain, createHandlers(ctx), { isTrustedSender: trustAll })
  const invoke = <C extends IpcChannel>(channel: C, ...args: IpcArgs<C>) => raw(channel, ...args) as Promise<IpcResult<C>>
  return { invoke, raw, ctx }
}

describe('questions IPC with a real database', () => {
  it('migrates an existing version 3 database and preserves settings and queued tasks', () => {
    db = openAppDatabase(dataDir, MIGRATIONS.filter(({ version }) => version < 4)).db
    db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run('question-test', 'true', 't')
    createTaskQueue({ db, dataDir }).enqueue('demo:sleep', { ms: 300 })
    db.close()

    const result = openAppDatabase(dataDir, MIGRATIONS.filter(({ version }) => version <= 4))
    db = result.db
    expect(result.migration).toEqual({ applied: [4], schemaVersion: 4 })
    expect(db.prepare('SELECT value FROM settings WHERE key = ?').get('question-test')).toEqual({ value: 'true' })
    expect(db.prepare('SELECT type, status FROM tasks').get()).toEqual({ type: 'demo:sleep', status: 'queued' })
  })

  it('writes the entire example and reads it back unchanged after closing and reopening', async () => {
    const { invoke } = connect()
    const image = await invoke('assets:importBytes', Buffer.from(EXAMPLE_IMAGE_BASE64, 'base64'))
    expect(image.id).toBe(EXAMPLE_ASSET_ID)
    const written = await invoke('questions:create', EXAMPLE_QUESTION)
    expect(written).toMatchObject({ ...EXAMPLE_QUESTION, revision: 1, reviewStatus: 'accepted', sourceFileId: null, sourcePage: null })
    db.close()

    const reopened = connect().invoke
    expect(await reopened('questions:get', written.id)).toStrictEqual(written)
    expect(await reopened('assets:getInfo', EXAMPLE_ASSET_ID)).toStrictEqual(image)
  })

  it('saves the pre-edit snapshot once per session, including interleaved sessions', async () => {
    const { invoke } = connect()
    const original = await invoke('questions:create', { stem, tags: ['second', 'first'] })
    const update = (editSession: string, expectedRevision: number, note: string) =>
      invoke('questions:update', original.id, { patch: { note, tags: ['new'] }, editSession, expectedRevision })
    await update('session-A', 1, 'first edit')
    const second = await update('session-A', 2, 'second edit')
    const a = (await invoke('questions:listVersions', original.id))[0]!
    expect(await invoke('questions:listVersions', original.id)).toHaveLength(1)
    expect(await invoke('questions:getVersion', original.id, a.id)).toMatchObject({ revision: 1, reason: 'edit', snapshot: original })

    await update('session-B', 3, 'third edit')
    const current = await update('session-A', 4, 'fourth edit')
    const versions = await invoke('questions:listVersions', original.id)
    expect(versions.map(({ revision }) => revision)).toEqual([3, 1])
    expect((await invoke('questions:getVersion', original.id, versions[0]!.id))?.snapshot).toEqual(second)
    expect(await invoke('questions:get', original.id)).toEqual(current)
  })

  it('restores full content, attributes and tags after recording the current state', async () => {
    const { invoke } = connect()
    const original = await invoke('questions:create', { stem, answer: stem, analysis: stem, grades: ['g9b'], tags: ['B', 'A'] })
    const changed = await invoke('questions:update', original.id, {
      patch: { answer: null, analysis: null, note: 'changed', grades: ['g8b'], tags: ['C'], defaultScore: 2.5 },
      editSession: 'edit', expectedRevision: 1
    })
    const [target] = await invoke('questions:listVersions', original.id)
    const restored = await invoke('questions:restoreVersion', original.id, target!.id, 2)
    expect(restored).toEqual({ ...original, revision: 3, updatedAt: restored.updatedAt })
    expect(await invoke('questions:get', original.id)).toEqual(restored)
    const [saved] = await invoke('questions:listVersions', original.id)
    expect(saved).toMatchObject({ revision: 2, reason: 'restore' })
    expect((await invoke('questions:getVersion', original.id, saved!.id))?.snapshot).toEqual(changed)
    expect(await invoke('questions:listTags')).toEqual(['A', 'B'])
  })

  it('rejects stale revisions for update and restore and leaves history intact', async () => {
    const { invoke } = connect()
    const original = await invoke('questions:create', { stem })
    const changed = await invoke('questions:update', original.id, { patch: { note: 'saved' }, editSession: 'A', expectedRevision: 1 })
    const versions = await invoke('questions:listVersions', original.id)
    await expect(invoke('questions:update', original.id, { patch: { note: 'stale' }, editSession: 'B', expectedRevision: 1 }))
      .rejects.toThrow(/QuestionRevisionConflictError: expected revision 1, current revision 2/)
    await expect(invoke('questions:restoreVersion', original.id, versions[0]!.id, 1)).rejects.toThrow(/QuestionRevisionConflictError/)
    const other = await invoke('questions:create', { stem })
    expect(await invoke('questions:getVersion', other.id, versions[0]!.id)).toBeNull()
    await expect(invoke('questions:restoreVersion', other.id, versions[0]!.id, 1)).rejects.toThrow(/QuestionVersionNotFoundError/)
    expect(await invoke('questions:get', original.id)).toEqual(changed)
    expect(await invoke('questions:listVersions', original.id)).toEqual(versions)
  })

  it('paginates summaries by most recent update and excludes soft-deleted questions', async () => {
    const { invoke } = connect()
    const a = await invoke('questions:create', { stem, tags: ['deleted tag'], answer: stem, note: 'private note' })
    const b = await invoke('questions:create', { stem, tags: ['retained tag'] })
    db.prepare('UPDATE questions SET updated_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', b.id)
    await invoke('questions:update', a.id, { patch: { difficulty: 3 }, editSession: 'before-delete', expectedRevision: 1 })
    const [version] = await invoke('questions:listVersions', a.id)
    const { items, nextOffset } = await invoke('questions:list', { limit: 1 })
    expect(nextOffset).toBe(1)
    expect(items).toMatchObject([{ id: a.id, stem, tags: ['deleted tag'], difficulty: 3 }])
    expect(items[0]).not.toHaveProperty('answer')
    expect(items[0]).not.toHaveProperty('note')
    expect(await invoke('questions:list', { limit: 1, offset: 1 })).toMatchObject({ items: [{ id: b.id }], nextOffset: null })

    expect(await invoke('questions:delete', a.id)).toBe(true)
    expect(await invoke('questions:delete', a.id)).toBe(false)
    expect(await invoke('questions:get', a.id)).toBeNull()
    expect(await invoke('questions:listVersions', a.id)).toEqual([])
    expect(await invoke('questions:getVersion', a.id, version!.id)).toBeNull()
    expect((await invoke('questions:list')).items.map(({ id }) => id)).toEqual([b.id])
    expect(await invoke('questions:listTags')).toEqual(['retained tag'])
    expect(db.prepare('SELECT deleted_at FROM questions WHERE id = ?').get(a.id)).toMatchObject({ deleted_at: expect.any(String) })
    expect(db.prepare('SELECT id FROM question_versions WHERE id = ?').get(version!.id)).toBeDefined()
  })

  it('checks missing asset references in all three content fields and rolls back failed saves', async () => {
    const { invoke } = connect()
    const unknown: QuestionContent = { schema: 1, doc: { type: 'doc', content: [
      { type: 'unrecognized', attrs: { note: 'original', assetId: 'a'.repeat(64) } }
    ] } }
    for (const key of ['stem', 'answer', 'analysis'] as const) {
      await expect(invoke('questions:create', { stem, [key]: unknown })).rejects.toThrow(/AssetNotFoundError/)
    }
    expect((await invoke('questions:list')).items).toEqual([])
    const before = await invoke('questions:create', { stem, tags: ['original'] })
    await expect(invoke('questions:update', before.id, {
      patch: { analysis: unknown, tags: ['unsaved'] }, editSession: 'bad', expectedRevision: 1
    })).rejects.toThrow(/AssetNotFoundError/)
    expect(await invoke('questions:get', before.id)).toEqual(before)
    expect(await invoke('questions:listVersions', before.id)).toEqual([])
    expect(await invoke('questions:listTags')).toEqual(['original'])
  })

  it('validates untrusted arguments before touching data', async () => {
    const { raw, ctx } = connect()
    const calls = [
      ['questions:get', '1'], ['questions:get', 1, 2], ['questions:delete', -1],
      ['questions:getVersion', 1, Infinity], ['questions:restoreVersion', 1, 2, 0],
      ['questions:create', {}], ['questions:create', { stem, defaultScore: 0.3 }],
      ['questions:create', { stem, difficulty: 5.5 }], ['questions:create', { stem, grades: ['g10'] }],
      ['questions:create', { stem, tags: [' '] }], ['questions:create', { stem, type: 'essay' }],
      ['questions:create', { stem, answerStatus: 'unknown' }], ['questions:create', { stem, sourceFileId: 'renderer' }],
      ['questions:update', 1, { patch: {}, editSession: '../bad', expectedRevision: 1 }],
      ['questions:list', { limit: 51 }], ['questions:list', { offset: -1 }], ['questions:listTags', 1]
    ] as const
    for (const [channel, ...args] of calls) await expect(raw(channel, ...args)).rejects.toThrow(IpcValidationError)
    await expect(raw('questions:create', { stem: { schema: 1, doc: { type: 'doc', content: [{ type: 'unknown' }] } } }))
      .rejects.toThrow(/stem\.doc\.content\[0\]\.type/)

    const rejected = createFakeIpc('https://example.com/')
    registerIpcHandlers(rejected.ipcMain, createHandlers(ctx), { isTrustedSender: () => false })
    await expect(rejected.invoke('questions:create', null)).rejects.toThrow(IpcSenderError)
    expect(await raw('questions:list')).toEqual({ items: [], nextOffset: null })
  })
})
