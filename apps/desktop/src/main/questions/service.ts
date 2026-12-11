import type {
  QuestionCreateInput, QuestionListQuery, QuestionPage, QuestionUpdateInput, QuestionVersion, QuestionVersionSummary
} from '../../shared/ipc/questions'
import { collectAssetIds, type Question, type QuestionContent, type QuestionGrade, type QuestionSummary } from '../../shared/question'
import { AssetNotFoundError } from '../assets/errors'
import { withTransaction, type Database } from '../db'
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

interface SummaryRow {
  id: number
  stem: string
  grades: string
  type: Question['type']
  difficulty: number | null
  tags: string
  defaultScore: number | null
  sourceLabel: string | null
  sourceFileId: string | null
  sourcePage: number | null
  answerStatus: Question['answerStatus']
  reviewStatus: Question['reviewStatus']
  revision: number
  createdAt: string
  updatedAt: string
}

type QuestionRow = SummaryRow & { answer: string | null; analysis: string | null; note: string }

const SUMMARY_COLUMNS = `q.id, q.stem, q.grades, q.type, q.difficulty, q.default_score AS defaultScore,
  q.source_label AS sourceLabel, q.source_file_id AS sourceFileId, q.source_page AS sourcePage,
  q.answer_status AS answerStatus, q.review_status AS reviewStatus, q.revision,
  q.created_at AS createdAt, q.updated_at AS updatedAt,
  (SELECT json_group_array(t.name ORDER BY qt.position)
     FROM question_tags qt JOIN tags t ON t.id = qt.tag_id WHERE qt.question_id = q.id) AS tags`

function summary(row: SummaryRow): QuestionSummary {
  return {
    ...row,
    stem: JSON.parse(row.stem) as QuestionContent,
    grades: JSON.parse(row.grades) as QuestionGrade[],
    tags: JSON.parse(row.tags) as string[]
  }
}

function readContent(json: string | null): QuestionContent | null {
  return json === null ? null : JSON.parse(json) as QuestionContent
}

function writeContent(content: QuestionContent | null): string | null {
  return content === null ? null : JSON.stringify(content)
}

export class QuestionService {
  constructor(private readonly db: Database) {}

  create(input: QuestionCreateInput): Question {
    return withTransaction(this.db, () => {
      const now = new Date().toISOString()
      const fields = {
        stem: input.stem,
        answer: input.answer ?? null,
        analysis: input.analysis ?? null,
        note: input.note ?? '',
        grades: input.grades ?? [],
        type: input.type ?? 'other',
        difficulty: input.difficulty ?? null,
        tags: input.tags ?? [],
        defaultScore: input.defaultScore ?? null,
        sourceLabel: input.sourceLabel ?? null,
        sourceFileId: null,
        sourcePage: null,
        answerStatus: input.answerStatus ?? 'none',
        reviewStatus: 'accepted',
        revision: 1,
        createdAt: now,
        updatedAt: now
      } satisfies Omit<Question, 'id'>
      this.checkAssets(fields)
      const row = this.db.prepare(`
        INSERT INTO questions (stem, answer, analysis, note, grades, type, difficulty, default_score,
                               source_label, answer_status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        JSON.stringify(fields.stem), writeContent(fields.answer), writeContent(fields.analysis),
        fields.note, JSON.stringify(fields.grades),
        fields.type, fields.difficulty, fields.defaultScore, fields.sourceLabel, fields.answerStatus, now, now
      )
      const id = Number(row.lastInsertRowid)
      this.writeTags(id, fields.tags)
      return { id, ...fields }
    })
  }

  get(id: number): Question | null {
    const row = this.db.prepare(`
      SELECT ${SUMMARY_COLUMNS}, q.answer, q.analysis, q.note FROM questions q WHERE q.id = ? AND q.deleted_at IS NULL
    `).get(id) as QuestionRow | undefined
    if (!row) return null
    const { answer, analysis, note, ...attributes } = row
    return { ...summary(attributes), answer: readContent(answer), analysis: readContent(analysis), note }
  }

  list({ limit = DEFAULT_QUESTION_LIMIT, offset = 0 }: QuestionListQuery = {}): QuestionPage {
    const rows = this.db.prepare(`
      SELECT ${SUMMARY_COLUMNS} FROM questions q WHERE q.deleted_at IS NULL
      ORDER BY q.updated_at DESC, q.id DESC LIMIT ? OFFSET ?
    `).all(limit + 1, offset) as unknown as SummaryRow[]
    return { items: rows.slice(0, limit).map(summary), nextOffset: rows.length > limit ? offset + limit : null }
  }

  update(id: number, { patch, editSession, expectedRevision }: QuestionUpdateInput): Question {
    return withTransaction(this.db, () => {
      const before = this.requireRevision(id, expectedRevision)
      const now = new Date().toISOString()
      const next = { ...before, ...patch, revision: before.revision + 1, updatedAt: now }
      this.checkAssets(next)
      this.saveVersion(before, 'edit', editSession, now)
      this.writeQuestion(next)
      if (patch.tags !== undefined) this.writeTags(id, patch.tags)
      return next
    })
  }

  delete(id: number): boolean {
    return this.db.prepare('UPDATE questions SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
      .run(new Date().toISOString(), id).changes > 0
  }

  listVersions(id: number): QuestionVersionSummary[] {
    return this.db.prepare(`
      SELECT v.id, v.revision, v.reason, v.created_at AS createdAt
      FROM question_versions v JOIN questions q ON q.id = v.question_id
      WHERE q.id = ? AND q.deleted_at IS NULL ORDER BY v.id DESC
    `).all(id) as unknown as QuestionVersionSummary[]
  }

  getVersion(id: number, versionId: number): QuestionVersion | null {
    const row = this.db.prepare(`
      SELECT v.id, v.revision, v.reason, v.created_at AS createdAt, v.snapshot
      FROM question_versions v JOIN questions q ON q.id = v.question_id
      WHERE q.id = ? AND v.id = ? AND q.deleted_at IS NULL
    `).get(id, versionId) as (QuestionVersionSummary & { snapshot: string }) | undefined
    return row ? { ...row, snapshot: JSON.parse(row.snapshot) as Question } : null
  }

  restoreVersion(id: number, versionId: number, expectedRevision: number): Question {
    return withTransaction(this.db, () => {
      const before = this.requireRevision(id, expectedRevision)
      const version = this.getVersion(id, versionId)
      if (!version) throw new QuestionVersionNotFoundError(id, versionId)
      const now = new Date().toISOString()
      const next = { ...version.snapshot, id, createdAt: before.createdAt, updatedAt: now, revision: before.revision + 1 }
      this.checkAssets(next)
      this.saveVersion(before, 'restore', null, now)
      this.writeQuestion(next)
      this.writeTags(id, next.tags)
      return next
    })
  }

  listTags(): string[] {
    const rows = this.db.prepare(`
      SELECT t.name FROM tags t WHERE EXISTS (
        SELECT 1 FROM question_tags qt JOIN questions q ON q.id = qt.question_id
        WHERE qt.tag_id = t.id AND q.deleted_at IS NULL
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

  private checkAssets({ stem, answer, analysis }: Pick<Question, 'stem' | 'answer' | 'analysis'>): void {
    const exists = this.db.prepare('SELECT 1 FROM assets WHERE id = ?')
    const checked = new Set<string>()
    for (const content of [stem, answer, analysis]) {
      if (!content) continue
      for (const id of collectAssetIds(content)) {
        if (checked.has(id)) continue
        if (!exists.get(id)) throw new AssetNotFoundError(id)
        checked.add(id)
      }
    }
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
      sourceFileId, sourcePage, answerStatus, reviewStatus, revision, updatedAt
    } = question
    this.db.prepare(`
      UPDATE questions SET stem = ?, answer = ?, analysis = ?, note = ?, grades = ?, type = ?,
        difficulty = ?, default_score = ?, source_label = ?, source_file_id = ?, source_page = ?,
        answer_status = ?, review_status = ?, revision = ?, updated_at = ? WHERE id = ?
    `).run(
      JSON.stringify(stem), writeContent(answer), writeContent(analysis),
      note, JSON.stringify(grades), type, difficulty, defaultScore, sourceLabel, sourceFileId, sourcePage,
      answerStatus, reviewStatus, revision, updatedAt, id
    )
  }

  private writeTags(id: number, tags: readonly string[]): void {
    this.db.prepare('DELETE FROM question_tags WHERE question_id = ?').run(id)
    const insertTag = this.db.prepare('INSERT INTO tags (name) VALUES (?) ON CONFLICT (name) DO NOTHING')
    const linkTag = this.db.prepare(`
      INSERT INTO question_tags (question_id, tag_id, position) SELECT ?, id, ? FROM tags WHERE name = ?
    `)
    tags.forEach((tag, position) => {
      insertTag.run(tag)
      linkTag.run(id, position, tag)
    })
  }
}
