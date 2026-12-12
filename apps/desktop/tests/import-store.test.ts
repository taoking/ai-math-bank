import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openAppDatabase, type Database } from '../src/main/db'
import { MIGRATIONS } from '../src/main/db/registry'
import { createHandlers } from '../src/main/handlers'
import { WordSources, type WordCandidate } from '../src/main/imports/sources'
import { ImportConflictError, ImportStore } from '../src/main/imports/store'
import type { ImportSegmentInput, ImportedQuestionInput, SegmentCompletion } from '../src/main/imports/storeTypes'
import { registerIpcHandlers } from '../src/main/ipc/register'
import { QuestionService } from '../src/main/questions/service'
import { createTaskQueue } from '../src/main/tasks'
import type { IpcArgs, IpcChannel, IpcResult } from '../src/shared/ipc'
import { EXAMPLE_ASSET_ID, EXAMPLE_IMAGE_BASE64, EXAMPLE_QUESTION, type QuestionContent } from '../src/shared/question'
import { createFakeIpc, trustAll } from './helpers/ipc'

const stem: QuestionContent = {
  schema: 1, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '求 x 的值' }] }] }
}

function candidate(overrides: Partial<WordCandidate> = {}): WordCandidate {
  return {
    fileId: randomUUID(), name: '代数练习.docx', sha256: 'a'.repeat(64), format: 'docx', duplicateOf: null,
    pages: 3, equationCount: 2, wmfCleaned: 1, wmfSkipped: 0, warnings: ['第 2 页为参考页'], ...overrides
  }
}

let dataDir: string
let db: Database

beforeEach(() => { dataDir = mkdtempSync(path.join(tmpdir(), 'mathbank-import-store-')) })

afterEach(() => {
  if (db?.isOpen) db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

function connect() {
  db = openAppDatabase(dataDir).db
  return new ImportStore(db)
}

function questionsIpc() {
  const { ipcMain, invoke } = createFakeIpc()
  const ctx = {
    db, dataDir, appVersion: 'test', platform: process.platform, tasks: createTaskQueue({ db, dataDir })
  }
  registerIpcHandlers(ipcMain, createHandlers(ctx), { isTrustedSender: trustAll })
  return <C extends IpcChannel>(channel: C, ...args: IpcArgs<C>) => invoke(channel, ...args) as Promise<IpcResult<C>>
}

function setUpSource(store: ImportStore, source = candidate()): ImportSegmentInput {
  const { id: batchId } = store.createBatch([{ candidate: source }])
  return { batchId, fileId: source.fileId, segmentKey: 'first', inputDigest: 'b'.repeat(64), firstParagraph: 1, lastParagraph: 4 }
}

function imported(firstParagraph = 1): ImportedQuestionInput {
  return {
    question: { stem, sourceLabel: '18年附中期中', type: 'solve' },
    metadata: {
      firstParagraph, lastParagraph: firstParagraph + 1, referencePage: 2,
      model: { service: 'test', name: 'text-model', version: 'v1' },
      source: { raw: '【18年附中期中】', year: '2018', school: '附中', examType: '期中' },
      suggestions: { tags: ['方程变形'], chapters: ['方程'] },
      doubts: [{ message: '核对变量', position: { paragraph: firstParagraph, objectId: 'math-1' } }],
      locations: [{ paragraph: firstParagraph, element: 1, objectId: 'math-1' }]
    }
  }
}

function completion(segment: ImportSegmentInput, questions = [imported()]): SegmentCompletion {
  return { ...segment, resultRef: `results/${segment.segmentKey}.json`, questions }
}

describe('Word import storage', () => {
  it('migrates S2 data with its content, links, assets and edit history intact', async () => {
    db = openAppDatabase(dataDir, MIGRATIONS.filter(({ version }) => version < 5)).db
    const old = questionsIpc()
    const asset = await old('assets:importBytes', Buffer.from(EXAMPLE_IMAGE_BASE64, 'base64'))
    expect(asset.id).toBe(EXAMPLE_ASSET_ID)
    const original = await old('questions:create', EXAMPLE_QUESTION)
    const changed = await old('questions:update', original.id, {
      expectedRevision: 1, editSession: 'legacy', patch: { tags: ['旧题'], note: '已校对' }
    })
    const [version] = await old('questions:listVersions', original.id)
    db.close()

    const reopened = openAppDatabase(dataDir)
    db = reopened.db
    expect(reopened.migration.applied).toEqual([5])
    const ipc = questionsIpc()
    expect(await ipc('questions:listTags')).toEqual(['旧题'])
    expect(await ipc('questions:get', original.id)).toEqual(changed)
    expect(await ipc('questions:getVersion', original.id, version!.id)).toMatchObject({ snapshot: original })
    expect(await ipc('assets:getInfo', asset.id)).toEqual(asset)
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('records confirmed batches atomically and persists SHA-256 duplicate detection across a restart', () => {
    let store = connect()
    const original = candidate()
    const first = store.createBatch([{ candidate: original }])
    expect(first.sources).toMatchObject([{ fileId: original.fileId, name: original.name, sha256: original.sha256, position: 0 }])
    db.close()

    store = connect()
    expect(store.findDuplicate(original.sha256)).toBe(original.name)
    expect(store.createBatch([{ candidate: { ...original, duplicateOf: original.name } }])).toEqual(first)
    expect(() => store.createBatch([{ candidate: { ...original, pages: 4 } }])).toThrow(ImportConflictError)
    const unrelated = candidate({ sha256: 'c'.repeat(64) })
    const duplicate = candidate({ name: '同一内容.docx' })
    expect(() => store.createBatch([{ candidate: unrelated }, { candidate: duplicate }])).toThrow(ImportConflictError)
    expect(store.getSource(unrelated.fileId)).toBeNull()
    expect(store.listBatches()).toEqual([first])
    const repeated = store.createBatch([{ candidate: unrelated }, { candidate: duplicate, allowDuplicate: true }])
    expect(repeated.id).not.toBe(first.id)
    expect(store.findDuplicate(duplicate.sha256)).toBe(original.name)
    expect(store.getSource(duplicate.fileId)).toMatchObject({ batchId: repeated.id, position: 1 })
    expect(store.listBatches()).toEqual([repeated, first])
  })

  it('reports a confirmed original as a duplicate during Word preflight after restart', async () => {
    let store = connect()
    const firstPath = path.join(dataDir, '首次.docx')
    const repeatPath = path.join(dataDir, '副本.docx')
    const document = 'fixture for a Word preflight with a prepare stub'
    writeFileSync(firstPath, document)
    writeFileSync(repeatPath, document)
    const wordSources = () => new WordSources({
      dataDir,
      findDuplicate: sha256 => store.findDuplicate(sha256),
      prepare: async () => ({ pages: 2, equationCount: 0, wmfCleaned: 0, wmfSkipped: 0, warnings: [] })
    })
    const before = wordSources()
    const preview = await before.stage(firstPath)
    expect(store.findDuplicate(preview.sha256)).toBeNull()
    const confirmed = await before.confirm(preview.fileId)
    store.createBatch([{ candidate: confirmed }])
    db.close()

    store = connect()
    const after = wordSources()
    const repeated = await after.stage(repeatPath)
    expect(repeated).toMatchObject({ sha256: confirmed.sha256, duplicateOf: '首次.docx' })
    await after.discard(repeated.fileId)
  })

  it('resumes a partially successful import in source order without touching edited or reviewed rows', () => {
    let store = connect()
    const first = setUpSource(store)
    const second = { ...first, segmentKey: 'second', firstParagraph: 5, lastParagraph: 9 }
    store.ensureSegment(second)
    store.ensureSegment(first)
    expect(store.markSegmentFailed(first, first.inputDigest, 'provider unavailable')).toBe(true)
    const finishedSecond = store.completeSegment(completion(second, [imported(5), imported(7)]))
    const [acceptedId, rejectedId] = finishedSecond.questionIds
    db.prepare("UPDATE questions SET review_status = 'accepted', revision = 2, note = '教师修订' WHERE id = ?").run(acceptedId!)
    db.prepare("UPDATE questions SET review_status = 'rejected', revision = 3 WHERE id = ?").run(rejectedId!)
    db.prepare('UPDATE import_review_questions SET position = 20 WHERE question_id = ?').run(acceptedId!)
    db.close()

    store = connect()
    expect(store.ensureSegment(first)).toMatchObject({ status: 'failed', error: 'provider unavailable' })
    expect(store.getSegmentResult(second)).toEqual(finishedSecond)
    expect(store.completeSegment({ ...completion(second, []), resultRef: 'attempted-overwrite.json' })).toEqual(finishedSecond)
    expect(() => store.ensureSegment({ ...second, inputDigest: 'c'.repeat(64) })).toThrow(ImportConflictError)
    expect(() => store.completeSegment(completion({ ...second, inputDigest: 'd'.repeat(64) }, []))).toThrow(ImportConflictError)
    expect(store.markSegmentFailed(second, second.inputDigest, 'late failure')).toBe(false)
    expect(store.getReviewQuestion(acceptedId!)?.question).toMatchObject({ reviewStatus: 'accepted', revision: 2, note: '教师修订' })
    expect(store.getReviewQuestion(rejectedId!)?.question).toMatchObject({ reviewStatus: 'rejected', revision: 3 })

    const [pendingId] = store.completeSegment(completion(first)).questionIds
    expect(store.listSegments(first).map(({ status }) => status)).toEqual(['succeeded', 'succeeded'])
    expect(store.listReviewQuestions(first.fileId, { limit: 1 })).toEqual({
      items: [store.getReviewQuestion(pendingId!)], nextOffset: 1
    })
    expect(store.listReviewQuestions(first.fileId, { offset: 1 }).items.map(({ question }) => question.id))
      .toEqual([rejectedId, acceptedId])
    expect(store.listReviewQuestions(first.fileId, { status: 'rejected' }).items).toEqual([store.getReviewQuestion(rejectedId!)])
    expect(store.getReviewQuestion(pendingId!)).toMatchObject({
      question: { sourceFileId: first.fileId, sourcePage: 2, reviewStatus: 'pending', revision: 1, stem },
      metadata: imported().metadata
    })
  })

  it('rejects overlapping ownership and inconsistent original positions and keeps empty successes replayable', () => {
    const store = connect()
    const segment = setUpSource(store)
    store.ensureSegment(segment)
    expect(() => store.ensureSegment({ ...segment, segmentKey: 'overlap', firstParagraph: 4, lastParagraph: 10 }))
      .toThrow(ImportConflictError)
    expect(() => store.completeSegment(completion(segment, [imported(5)]))).toThrow(/outside its main segment/)
    const question = imported()
    expect(() => store.completeSegment(completion(segment, [{ ...question, metadata: { ...question.metadata, referencePage: 4 } }])))
      .toThrow(/reference page/)
    expect(() => store.completeSegment(completion(segment, [{ ...question, metadata: { ...question.metadata, locations: [{ paragraph: 3 }] } }])))
      .toThrow(/original position/)
    const empty = store.completeSegment(completion(segment, []))
    expect(empty.questionIds).toEqual([])
    expect(store.completeSegment(completion(segment))).toEqual(empty)
    expect(store.listReviewQuestions(segment.fileId)).toEqual({ items: [], nextOffset: null })
  })

  it('requires one-based Word paragraph and element numbers while keeping zero-based review order', () => {
    const store = connect()
    const input = setUpSource(store)
    expect(() => store.ensureSegment({ ...input, firstParagraph: 0 })).toThrow(/paragraph range/)
    expect(() => db.prepare(`
      INSERT INTO import_segments (batch_id, file_id, segment_key, input_digest, first_paragraph, last_paragraph, updated_at)
      VALUES (?, ?, ?, ?, 0, 4, '2026-12-12T00:00:00.000Z')
    `).run(input.batchId, input.fileId, 'zero', input.inputDigest)).toThrow(/CHECK constraint failed/)
    store.ensureSegment(input)
    const question = imported()
    const { metadata } = question
    for (const invalid of [
      { ...metadata, firstParagraph: 0 },
      { ...metadata, lastParagraph: 0 },
      { ...metadata, locations: [{ paragraph: 0 }] },
      { ...metadata, locations: [{ paragraph: 1, element: 0 }] },
      { ...metadata, doubts: [{ message: '核对', position: { paragraph: 1, element: 0 } }] }
    ]) {
      expect(() => store.completeSegment(completion(input, [{ ...question, metadata: invalid }])))
        .toThrow(/main segment|original position/)
    }
    const [id] = store.completeSegment(completion(input, [question])).questionIds
    expect(store.getReviewQuestion(id!)).toMatchObject({ position: 0, metadata })
  })

  it('rolls back all earlier rows when a later imported question fails content or asset validation', () => {
    const store = connect()
    const key = setUpSource(store)
    const segment = store.ensureSegment(key)
    const missingImage: QuestionContent = {
      schema: 1, doc: { type: 'doc', content: [{ type: 'unrecognized', attrs: { assetId: 'a'.repeat(64), note: '原图' } }] }
    }
    const bad = imported(3)
    expect(() => store.completeSegment(completion(key, [imported(), { ...bad, question: { stem: missingImage } }])))
      .toThrow(/AssetNotFoundError/)
    expect(() => store.completeSegment(completion(key, [imported(), { ...bad, question: { stem: { ...stem, schema: 2 as 1 } } }])))
      .toThrow(/stem.schema/)
    expect(() => store.completeSegment(completion(key, [imported(), { ...bad, metadata: {
      ...bad.metadata, doubts: [{ message: '核对原图', assetId: 'b'.repeat(64) }]
    } }]))).toThrow(/AssetNotFoundError/)
    expect(db.prepare('SELECT count(*) AS count FROM questions').get()).toEqual({ count: 0 })
    expect(db.prepare('SELECT count(*) AS count FROM import_review_questions').get()).toEqual({ count: 0 })
    expect(store.getSegment(key)).toEqual(segment)
    expect(store.getSegmentResult(key)).toBeNull()
    expect(store.completeSegment(completion(key)).questionIds).toHaveLength(1)
  })

  it('persists request outcomes by scoped input and prevents stale or unresolved resends', () => {
    let store = connect()
    const key = { ...setUpSource(store), stage: 'text', unitKey: 'first' }
    const prepared = store.requests.ensure(key)
    const sent = store.requests.transition(key, { expected: prepared, status: 'sent', providerRequestId: 'remote-a' })!
    expect(sent).toMatchObject({ status: 'sent', attempt: 1, providerRequestId: 'remote-a' })
    expect(store.requests.transition(key, { expected: prepared, status: 'sent' })).toBeNull()
    db.close()

    store = connect()
    expect(store.requests.ensure(key)).toEqual(sent)
    const unknown = store.requests.transition(key, { expected: sent, status: 'unknown', error: 'response not received' })!
    expect(unknown).toMatchObject({ status: 'unknown', attempt: 1, providerRequestId: 'remote-a' })
    expect(() => store.requests.transition(key, { expected: unknown, status: 'sent' })).toThrow(/Invalid import request transition/)
    expect(store.requests.transition(key, { expected: sent, status: 'succeeded', resultRef: 'stale.json' })).toBeNull()
    const verified = store.requests.transition(key, { expected: unknown, status: 'failed', error: 'provider confirmed rejection' })!
    const retried = store.requests.transition(key, { expected: verified, status: 'sent' })!
    expect(retried).toMatchObject({ status: 'sent', attempt: 2, providerRequestId: null })
    expect(store.requests.transition(key, { expected: sent, status: 'failed', error: 'late failure' })).toBeNull()
    const finished = store.requests.transition(key, { expected: retried, status: 'succeeded', resultRef: 'response.json' })!
    const correction = { ...key, inputDigest: 'e'.repeat(64) }
    expect(store.requests.ensure(correction)).toMatchObject({ status: 'prepared', attempt: 0 })
    db.close()

    store = connect()
    expect(store.requests.get(key)).toEqual(finished)
    expect(store.requests.ensure(key)).toEqual(finished)
    expect(store.requests.list(key).map(({ status, attempt }) => [status, attempt])).toEqual([['succeeded', 2], ['prepared', 0]])
    expect(() => store.requests.ensure({ ...key, batchId: key.batchId + 1 })).toThrow(/FOREIGN KEY/)
  })
})

describe('formal question library isolation', () => {
  it('keeps pending and rejected questions, tags and versions out of ordinary IPC', async () => {
    const store = connect()
    const service = new QuestionService(db)
    const original = service.create({ stem, tags: ['共享标签'] })
    const key = setUpSource(store)
    store.ensureSegment(key)
    const importedWithTag = { ...imported(), question: { stem, tags: ['误传入的建议'] } }
    const result = store.completeSegment(completion(key, [importedWithTag, imported(2)]))
    const [pendingId, rejectedId] = result.questionIds as [number, number]
    expect(db.prepare('SELECT name FROM tags').all()).toEqual([{ name: '共享标签' }])
    expect(store.getReviewQuestion(pendingId)?.question.tags).toEqual([])
    db.prepare("UPDATE questions SET review_status = 'rejected' WHERE id = ?").run(rejectedId)

    // Simulate older or reviewer-written records to exercise both SQL guards.
    const { lastInsertRowid: tagId } = db.prepare('INSERT INTO tags (name) VALUES (?)').run('审核编辑中的标签')
    const link = db.prepare('INSERT INTO question_tags (question_id, tag_id, position) VALUES (?, ?, 0)')
    const version = db.prepare(`
      INSERT INTO question_versions (question_id, edit_session, reason, revision, snapshot, created_at)
      VALUES (?, ?, 'edit', 1, ?, '2026-12-12T00:00:00.000Z')
    `)
    const ipc = questionsIpc()
    for (const questionId of result.questionIds) {
      link.run(questionId, tagId)
      const { lastInsertRowid } = version.run(questionId, 'accepted-then-unaccepted', JSON.stringify({ ...original, id: questionId }))
      const versionId = Number(lastInsertRowid)
      expect(await ipc('questions:get', questionId)).toBeNull()
      expect(await ipc('questions:listVersions', questionId)).toEqual([])
      expect(await ipc('questions:getVersion', questionId, versionId)).toBeNull()
      await expect(ipc('questions:restoreVersion', questionId, versionId, 1)).rejects.toThrow(/QuestionNotFoundError/)
      await expect(ipc('questions:update', questionId, { expectedRevision: 1, editSession: 'try', patch: { tags: ['泄漏'] } }))
        .rejects.toThrow(/QuestionNotFoundError/)
      expect(await ipc('questions:delete', questionId)).toBe(false)
    }
    expect((await ipc('questions:list')).items).toMatchObject([{ id: original.id, reviewStatus: 'accepted' }])
    expect(await ipc('questions:listTags')).toEqual(['共享标签'])
    expect(store.listReviewQuestions(key.fileId).items.map(item => item.question.reviewStatus)).toEqual(['pending', 'rejected'])
    expect(store.getReviewQuestion(original.id)).toBeNull()

    const pendingSnapshot = store.getReviewQuestion(pendingId)!.question
    const { lastInsertRowid } = version.run(pendingId, 'during-review', JSON.stringify(pendingSnapshot))
    const hiddenVersionId = Number(lastInsertRowid)
    db.prepare("UPDATE questions SET review_status = 'accepted', revision = 2 WHERE id = ?").run(pendingId)
    expect(await ipc('questions:get', pendingId)).toMatchObject({ reviewStatus: 'accepted', sourceFileId: key.fileId, revision: 2 })
    expect((await ipc('questions:listVersions', pendingId)).some(({ id }) => id === hiddenVersionId)).toBe(false)
    expect(await ipc('questions:getVersion', pendingId, hiddenVersionId)).toBeNull()
    await expect(ipc('questions:restoreVersion', pendingId, hiddenVersionId, 2)).rejects.toThrow(/QuestionVersionNotFoundError/)
    const [acceptedVersion] = await ipc('questions:listVersions', pendingId)
    await expect(ipc('questions:restoreVersion', pendingId, acceptedVersion!.id, 1)).rejects.toThrow(/QuestionRevisionConflictError/)
    expect(await ipc('questions:restoreVersion', pendingId, acceptedVersion!.id, 2)).toMatchObject({
      sourceFileId: key.fileId, sourcePage: 2, reviewStatus: 'accepted', revision: 3
    })
  })
})
