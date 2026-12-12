import type {
  QuestionCreateInput, QuestionListQuery, QuestionPage, QuestionUpdateInput, QuestionVersion, QuestionVersionSummary
} from '../../shared/ipc/questions'
import type { Question } from '../../shared/question'
import { withTransaction, type Database } from '../db'
import {
  checkQuestionAssets, insertQuestion, QUESTION_COLUMNS, SUMMARY_COLUMNS, toQuestion, toSummary,
  writeContent, writeQuestionTags, type QuestionRow, type SummaryRow
} from './records'
import { DEFAULT_QUESTION_LIMIT } from './validate'

export class QuestionNotFoundError extends Error {
  override name = 'QuestionNotFoundError'

  constructor(id: number) {
    super(`QuestionNotFoundError: question ${id} does not exist`)
  }
}

export class QuestionVersionNotFoundError extends Error {
  override name = 'QuestionVersionNotFoundError'

  constructor(id: number, versionId: number) {
    super(`QuestionVersionNotFoundError: version ${versionId} of question ${id} does not exist`)
  }
}

export class QuestionRevisionConflictError extends Error {
  override name = 'QuestionRevisionConflictError'

  constructor(readonly expectedRevision: number, readonly actualRevision: number) {
    super(`QuestionRevisionConflictError: expected revision ${expectedRevision}, current revision ${actualRevision}`)
  }
}

const LIBRARY_QUESTION = "q.deleted_at IS NULL AND q.review_status = 'accepted'"
const LIBRARY_VERSION = `${LIBRARY_QUESTION} AND json_extract(v.snapshot, '$.reviewStatus') = 'accepted'`

export class QuestionService {
  constructor(private readonly db: Database) {}

  create(input: QuestionCreateInput): Question {
    return withTransaction(this.db, () => insertQuestion(this.db, input, new Date().toISOString()))
  }

  get(id: number): Question | null {
    const row = this.db.prepare(`
      SELECT ${QUESTION_COLUMNS} FROM questions q WHERE q.id = ? AND ${LIBRARY_QUESTION}
    `).get(id) as QuestionRow | undefined
    return row ? toQuestion(row) : null
  }

  list({ limit = DEFAULT_QUESTION_LIMIT, offset = 0 }: QuestionListQuery = {}): QuestionPage {
    const rows = this.db.prepare(`
      SELECT ${SUMMARY_COLUMNS} FROM questions q WHERE ${LIBRARY_QUESTION}
      ORDER BY q.updated_at DESC, q.id DESC LIMIT ? OFFSET ?
    `).all(limit + 1, offset) as unknown as SummaryRow[]
    return { items: rows.slice(0, limit).map(toSummary), nextOffset: rows.length > limit ? offset + limit : null }
  }

  update(id: number, { patch, editSession, expectedRevision }: QuestionUpdateInput): Question {
    return withTransaction(this.db, () => {
      const before = this.requireRevision(id, expectedRevision)
      const now = new Date().toISOString()
      const next = { ...before, ...patch, revision: before.revision + 1, updatedAt: now }
      checkQuestionAssets(this.db, next)
      this.saveVersion(before, 'edit', editSession, now)
      this.writeQuestion(next)
      if (patch.tags !== undefined) writeQuestionTags(this.db, id, patch.tags)
      return next
    })
  }

  delete(id: number): boolean {
    return this.db.prepare(`UPDATE questions AS q SET deleted_at = ? WHERE q.id = ? AND ${LIBRARY_QUESTION}`)
      .run(new Date().toISOString(), id).changes > 0
  }

  listVersions(id: number): QuestionVersionSummary[] {
    return this.db.prepare(`
      SELECT v.id, v.revision, v.reason, v.created_at AS createdAt
      FROM question_versions v JOIN questions q ON q.id = v.question_id
      WHERE q.id = ? AND ${LIBRARY_VERSION} ORDER BY v.id DESC
    `).all(id) as unknown as QuestionVersionSummary[]
  }

  getVersion(id: number, versionId: number): QuestionVersion | null {
    const row = this.db.prepare(`
      SELECT v.id, v.revision, v.reason, v.created_at AS createdAt, v.snapshot
      FROM question_versions v JOIN questions q ON q.id = v.question_id
      WHERE q.id = ? AND v.id = ? AND ${LIBRARY_VERSION}
    `).get(id, versionId) as (QuestionVersionSummary & { snapshot: string }) | undefined
    return row ? { ...row, snapshot: JSON.parse(row.snapshot) as Question } : null
  }

  restoreVersion(id: number, versionId: number, expectedRevision: number): Question {
    return withTransaction(this.db, () => {
      const before = this.requireRevision(id, expectedRevision)
      const version = this.getVersion(id, versionId)
      if (!version) throw new QuestionVersionNotFoundError(id, versionId)
      const now = new Date().toISOString()
      const next = {
        ...version.snapshot, id, createdAt: before.createdAt, updatedAt: now, revision: before.revision + 1,
        sourceFileId: before.sourceFileId, sourcePage: before.sourcePage, reviewStatus: before.reviewStatus
      }
      checkQuestionAssets(this.db, next)
      this.saveVersion(before, 'restore', null, now)
      this.writeQuestion(next)
      writeQuestionTags(this.db, id, next.tags)
      return next
    })
  }

  listTags(): string[] {
    const rows = this.db.prepare(`
      SELECT t.name FROM tags t WHERE EXISTS (
        SELECT 1 FROM question_tags qt JOIN questions q ON q.id = qt.question_id
        WHERE qt.tag_id = t.id AND ${LIBRARY_QUESTION}
      ) ORDER BY t.name
    `).all() as { name: string }[]
    return rows.map(({ name }) => name)
  }

  private requireRevision(id: number, expectedRevision: number): Question {
    const question = this.get(id)
    if (!question) throw new QuestionNotFoundError(id)
    if (question.revision !== expectedRevision) throw new QuestionRevisionConflictError(expectedRevision, question.revision)
    return question
  }

  private saveVersion(before: Question, reason: QuestionVersionSummary['reason'], session: string | null, now: string): void {
    if (session !== null && this.db.prepare(`
      SELECT 1 FROM question_versions WHERE question_id = ? AND edit_session = ?
    `).get(before.id, session)) return
    this.db.prepare(`
      INSERT INTO question_versions (question_id, edit_session, reason, revision, snapshot, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(before.id, session, reason, before.revision, JSON.stringify(before), now)
  }

  private writeQuestion(question: Question): void {
    const {
      id, stem, answer, analysis, note, grades, type, difficulty, defaultScore, sourceLabel,
      answerStatus, revision, updatedAt
    } = question
    this.db.prepare(`
      UPDATE questions SET stem = ?, answer = ?, analysis = ?, note = ?, grades = ?, type = ?,
        difficulty = ?, default_score = ?, source_label = ?, answer_status = ?, revision = ?, updated_at = ?
      WHERE id = ?
    `).run(
      JSON.stringify(stem), writeContent(answer), writeContent(analysis),
      note, JSON.stringify(grades), type, difficulty, defaultScore, sourceLabel, answerStatus, revision, updatedAt, id
    )
  }
}
