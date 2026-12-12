import { isDeepStrictEqual } from 'node:util'
import { withTransaction, type Database } from '../db'
import { insertQuestion, QUESTION_COLUMNS, toQuestion, type QuestionRow } from '../questions/records'
import { parseQuestionCreate } from '../questions/validate'
import { ImportRequestStore } from './storeRequests'
import type {
  ConfirmedWordFile, ImportBatch, ImportFileKey, ImportSegment, ImportSegmentInput, ImportSegmentKey, ImportSource,
  ReviewListQuery, ReviewMetadata, ReviewPage, ReviewQuestion, SegmentCompletion, SegmentResult
} from './storeTypes'

export class ImportConflictError extends Error {
  override name = 'ImportConflictError'
}

const SOURCE_COLUMNS = `id AS fileId, batch_id AS batchId, position, name, format, sha256, pages,
  equation_count AS equationCount, wmf_cleaned AS wmfCleaned, wmf_skipped AS wmfSkipped, warnings`
const SEGMENT_COLUMNS = `batch_id AS batchId, file_id AS fileId, segment_key AS segmentKey,
  input_digest AS inputDigest, first_paragraph AS firstParagraph, last_paragraph AS lastParagraph,
  status, result_ref AS resultRef, error, updated_at AS updatedAt`
const SEGMENT_KEY = 'batch_id = ? AND file_id = ? AND segment_key = ?'
const REVIEW_COLUMNS = `${QUESTION_COLUMNS}, r.batch_id AS batchId, r.file_id AS fileId,
  r.segment_key AS segmentKey, r.position, r.metadata`
const FILE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

type SourceRow = Omit<ImportSource, 'warnings'> & { warnings: string }
type ReviewRow = QuestionRow & Omit<ReviewQuestion, 'question' | 'metadata'> & { metadata: string }

function toSource(row: SourceRow): ImportSource {
  return { ...row, warnings: JSON.parse(row.warnings) as string[] }
}

function toReview({ batchId, fileId, segmentKey, position, metadata, ...row }: ReviewRow): ReviewQuestion {
  return { batchId, fileId, segmentKey, position, metadata: JSON.parse(metadata) as ReviewMetadata, question: toQuestion(row) }
}

function segmentParams({ batchId, fileId, segmentKey }: ImportSegmentKey) {
  return [batchId, fileId, segmentKey] as const
}

function isOneBasedNumber(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1
}

function checkMetadata(metadata: ReviewMetadata, segment: ImportSegment, previousFirst: number, pages: number): void {
  const { firstParagraph, lastParagraph, referencePage } = metadata
  if (!isOneBasedNumber(firstParagraph) || !isOneBasedNumber(lastParagraph) || firstParagraph < previousFirst ||
      firstParagraph > segment.lastParagraph || lastParagraph < firstParagraph) {
    throw new Error('Imported question starts outside its main segment or questions are out of order')
  }
  if (referencePage !== undefined && (!isOneBasedNumber(referencePage) || referencePage > pages)) {
    throw new Error('Imported question reference page is outside its source document')
  }
  const positions = [...(metadata.locations ?? []), ...(metadata.doubts ?? []).flatMap(doubt => doubt.position ?? [])]
  if (positions.some(({ paragraph, element }) =>
    !isOneBasedNumber(paragraph) || paragraph < firstParagraph || paragraph > lastParagraph ||
    (element !== undefined && !isOneBasedNumber(element)))) {
    throw new Error('Imported question original position is outside its paragraph range')
  }
}

/** Persistent Word import data. Queue dispatch and review mutations use separate services. */
export class ImportStore {
  readonly requests: ImportRequestStore

  constructor(private readonly db: Database) {
    this.requests = new ImportRequestStore(db)
  }

  findDuplicate(sha256: string): string | null {
    const row = this.db.prepare(`
      SELECT name FROM import_sources WHERE sha256 = ? ORDER BY batch_id, position LIMIT 1
    `).get(sha256) as { name: string } | undefined
    return row?.name ?? null
  }

  /** Record confirmed sources together. Repeating an identical registration returns the same batch. */
  createBatch(files: readonly ConfirmedWordFile[]): ImportBatch {
    if (files.length === 0) throw new Error('An import batch needs at least one file')
    const sources = files.map(({ candidate, allowDuplicate }, position) => {
      const { fileId, name, format, sha256, pages, equationCount, wmfCleaned, wmfSkipped, warnings } = candidate
      if (!FILE_ID.test(fileId) || !name || name.includes('\0')) throw new Error('Invalid import source identity')
      return { fileId, name, format, sha256, pages, equationCount, wmfCleaned, wmfSkipped, warnings, position, allowDuplicate }
    })
    if (new Set(sources.map(source => source.fileId)).size !== sources.length) {
      throw new ImportConflictError('An import batch contains the same file ID more than once')
    }

    return withTransaction(this.db, () => {
      const existing = this.getSource(sources[0]!.fileId)
      if (existing) {
        const batch = this.getBatch(existing.batchId)!
        const expected = sources.map(({ allowDuplicate: _allowDuplicate, ...source }) => source)
        const recorded = batch.sources.map(({ batchId: _batchId, ...source }) => source)
        if (isDeepStrictEqual(recorded, expected)) return batch
        throw new ImportConflictError('File ID already belongs to a different import registration')
      }

      const createdAt = new Date().toISOString()
      const { lastInsertRowid } = this.db.prepare('INSERT INTO import_batches (created_at) VALUES (?)').run(createdAt)
      const id = Number(lastInsertRowid)
      const insert = this.db.prepare(`
        INSERT INTO import_sources (id, batch_id, position, name, format, sha256, pages,
                                    equation_count, wmf_cleaned, wmf_skipped, warnings)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const registered = sources.map(({ allowDuplicate, ...source }) => {
        if (this.getSource(source.fileId)) throw new ImportConflictError('File ID already belongs to an import batch')
        const duplicate = allowDuplicate ? null : this.findDuplicate(source.sha256)
        if (duplicate !== null) throw new ImportConflictError(`文件内容与「${duplicate}」重复，请确认是否仍然导入`)
        insert.run(source.fileId, id, source.position, source.name, source.format, source.sha256, source.pages,
          source.equationCount, source.wmfCleaned, source.wmfSkipped, JSON.stringify(source.warnings))
        return { ...source, batchId: id }
      })
      return { id, createdAt, sources: registered }
    })
  }

  getBatch(batchId: number): ImportBatch | null {
    const row = this.db.prepare('SELECT id, created_at AS createdAt FROM import_batches WHERE id = ?')
      .get(batchId) as Omit<ImportBatch, 'sources'> | undefined
    return row ? { ...row, sources: this.getSources(batchId) } : null
  }

  listBatches({ limit = 50, offset = 0 }: { limit?: number; offset?: number } = {}): ImportBatch[] {
    const rows = this.db.prepare('SELECT id, created_at AS createdAt FROM import_batches ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(limit, offset) as Omit<ImportBatch, 'sources'>[]
    return rows.map(row => ({ ...row, sources: this.getSources(row.id) }))
  }

  getSource(fileId: string): ImportSource | null {
    const row = this.db.prepare(`SELECT ${SOURCE_COLUMNS} FROM import_sources WHERE id = ?`)
      .get(fileId) as SourceRow | undefined
    return row ? toSource(row) : null
  }

  private getSources(batchId: number): ImportSource[] {
    const rows = this.db.prepare(`SELECT ${SOURCE_COLUMNS} FROM import_sources WHERE batch_id = ? ORDER BY position`)
      .all(batchId) as unknown as SourceRow[]
    return rows.map(toSource)
  }

  /** The inclusive main paragraph range owns any question whose start falls within it. */
  ensureSegment(input: ImportSegmentInput): ImportSegment {
    const { batchId, fileId, inputDigest, firstParagraph, lastParagraph } = input
    if (!isOneBasedNumber(firstParagraph) || !isOneBasedNumber(lastParagraph) || firstParagraph > lastParagraph) {
      throw new Error('Invalid import segment paragraph range')
    }
    return withTransaction(this.db, () => {
      const existing = this.getSegment(input)
      if (existing) {
        if (existing.inputDigest !== inputDigest || existing.firstParagraph !== firstParagraph ||
            existing.lastParagraph !== lastParagraph) {
          throw new ImportConflictError('Import segment inputs have changed')
        }
        return existing
      }
      if (this.db.prepare(`
        SELECT 1 FROM import_segments WHERE batch_id = ? AND file_id = ? AND first_paragraph <= ? AND last_paragraph >= ?
      `).get(batchId, fileId, lastParagraph, firstParagraph)) {
        throw new ImportConflictError('Import segment overlaps an existing main paragraph range')
      }
      return this.db.prepare(`
        INSERT INTO import_segments (batch_id, file_id, segment_key, input_digest, first_paragraph, last_paragraph, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ${SEGMENT_COLUMNS}
      `).get(...segmentParams(input), inputDigest, firstParagraph, lastParagraph, new Date().toISOString()) as unknown as ImportSegment
    })
  }

  getSegment(key: ImportSegmentKey): ImportSegment | null {
    const row = this.db.prepare(`SELECT ${SEGMENT_COLUMNS} FROM import_segments WHERE ${SEGMENT_KEY}`)
      .get(...segmentParams(key)) as ImportSegment | undefined
    return row ?? null
  }

  listSegments({ batchId, fileId }: ImportFileKey): ImportSegment[] {
    return this.db.prepare(`
      SELECT ${SEGMENT_COLUMNS} FROM import_segments WHERE batch_id = ? AND file_id = ? ORDER BY first_paragraph
    `).all(batchId, fileId) as unknown as ImportSegment[]
  }

  markSegmentFailed(key: ImportSegmentKey, inputDigest: string, error: string): boolean {
    const { changes } = this.db.prepare(`
      UPDATE import_segments SET status = 'failed', error = ?, updated_at = ?
      WHERE ${SEGMENT_KEY} AND input_digest = ? AND status <> 'succeeded'
    `).run(error, new Date().toISOString(), ...segmentParams(key), inputDigest)
    return changes > 0
  }

  getSegmentResult(key: ImportSegmentKey): SegmentResult | null {
    const segment = this.getSegment(key)
    return segment?.status === 'succeeded' ? this.readSegmentResult(segment) : null
  }

  private readSegmentResult(segment: ImportSegment): SegmentResult {
    const rows = this.db.prepare(`
      SELECT question_id AS id FROM import_review_questions
      WHERE ${SEGMENT_KEY} AND result_index IS NOT NULL ORDER BY result_index
    `).all(...segmentParams(segment)) as { id: number }[]
    return { segment, questionIds: rows.map(({ id }) => id) }
  }

  /** Commit the segment and every pending question in one transaction. A completed result is immutable. */
  completeSegment(input: SegmentCompletion): SegmentResult {
    return withTransaction(this.db, () => {
      const segment = this.getSegment(input)
      if (!segment) throw new Error('Import segment has not been recorded')
      if (segment.inputDigest !== input.inputDigest) throw new ImportConflictError('Import segment inputs have changed')
      if (segment.status === 'succeeded') return this.readSegmentResult(segment)

      const source = this.getSource(segment.fileId)!
      const insert = this.db.prepare(`
        INSERT INTO import_review_questions (question_id, batch_id, file_id, segment_key, position, result_index, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      const now = new Date().toISOString()
      let previousFirst = segment.firstParagraph
      const questionIds = input.questions.map(({ question, metadata }, position) => {
        checkMetadata(metadata, segment, previousFirst, source.pages)
        previousFirst = metadata.firstParagraph
        const fields = parseQuestionCreate(question)
        const record = insertQuestion(this.db, fields, now, {
          sourceFileId: source.fileId, sourcePage: metadata.referencePage ?? null,
          assetIds: metadata.doubts?.flatMap(doubt => doubt.assetId ?? [])
        })
        insert.run(record.id, ...segmentParams(segment), position, position, JSON.stringify(metadata))
        return record.id
      })

      this.db.prepare(`
        UPDATE import_segments SET status = 'succeeded', result_ref = ?, error = NULL, updated_at = ? WHERE ${SEGMENT_KEY}
      `).run(input.resultRef, now, ...segmentParams(segment))
      return { segment: { ...segment, status: 'succeeded', resultRef: input.resultRef, error: null, updatedAt: now }, questionIds }
    })
  }

  getReviewQuestion(questionId: number): ReviewQuestion | null {
    const row = this.db.prepare(`
      SELECT ${REVIEW_COLUMNS} FROM import_review_questions r JOIN questions q ON q.id = r.question_id
      WHERE q.id = ? AND q.deleted_at IS NULL
    `).get(questionId) as ReviewRow | undefined
    return row ? toReview(row) : null
  }

  listReviewQuestions(fileId: string, { status, offset = 0, limit = 20 }: ReviewListQuery = {}): ReviewPage {
    const statusFilter = status === undefined ? '' : 'AND q.review_status = ?'
    const args = status === undefined ? [] : [status]
    const rows = this.db.prepare(`
      SELECT ${REVIEW_COLUMNS} FROM import_review_questions r
      JOIN questions q ON q.id = r.question_id
      JOIN import_segments s USING (batch_id, file_id, segment_key)
      WHERE r.file_id = ? AND q.deleted_at IS NULL ${statusFilter}
      ORDER BY s.first_paragraph, r.position, q.id LIMIT ? OFFSET ?
    `).all(fileId, ...args, limit + 1, offset) as unknown as ReviewRow[]
    return { items: rows.slice(0, limit).map(toReview), nextOffset: rows.length > limit ? offset + limit : null }
  }
}
