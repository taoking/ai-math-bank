import type { QuestionCreateInput } from '../../shared/ipc/questions'
import { collectAssetIds, type Question, type QuestionContent, type QuestionGrade, type QuestionSummary } from '../../shared/question'
import { AssetNotFoundError } from '../assets/errors'
import type { Database } from '../db'

export interface SummaryRow extends Omit<QuestionSummary, 'stem' | 'grades' | 'tags'> {
  stem: string
  grades: string
  tags: string
}

export type QuestionRow = SummaryRow & { answer: string | null; analysis: string | null; note: string }

export const SUMMARY_COLUMNS = `q.id, q.stem, q.grades, q.type, q.difficulty, q.default_score AS defaultScore,
  q.source_label AS sourceLabel, q.source_file_id AS sourceFileId, q.source_page AS sourcePage,
  q.answer_status AS answerStatus, q.review_status AS reviewStatus, q.revision,
  q.created_at AS createdAt, q.updated_at AS updatedAt,
  (SELECT json_group_array(t.name ORDER BY qt.position)
     FROM question_tags qt JOIN tags t ON t.id = qt.tag_id WHERE qt.question_id = q.id) AS tags`

export const QUESTION_COLUMNS = `${SUMMARY_COLUMNS}, q.answer, q.analysis, q.note`

export function toSummary(row: SummaryRow): QuestionSummary {
  return {
    ...row,
    stem: JSON.parse(row.stem) as QuestionContent,
    grades: JSON.parse(row.grades) as QuestionGrade[],
    tags: JSON.parse(row.tags) as string[]
  }
}

export function toQuestion({ answer, analysis, note, ...attributes }: QuestionRow): Question {
  return {
    ...toSummary(attributes),
    answer: answer === null ? null : JSON.parse(answer) as QuestionContent,
    analysis: analysis === null ? null : JSON.parse(analysis) as QuestionContent,
    note
  }
}

export function writeContent(content: QuestionContent | null): string | null {
  return content === null ? null : JSON.stringify(content)
}

export function checkQuestionAssets(
  db: Database, { stem, answer, analysis }: Pick<Question, 'stem' | 'answer' | 'analysis'>,
  additionalIds: readonly string[] = []
): void {
  const exists = db.prepare('SELECT 1 FROM assets WHERE id = ?')
  const ids = new Set(additionalIds)
  for (const content of [stem, answer, analysis]) {
    if (content) for (const id of collectAssetIds(content)) ids.add(id)
  }
  for (const id of ids) if (!exists.get(id)) throw new AssetNotFoundError(id)
}

export function writeQuestionTags(db: Database, id: number, tags: readonly string[]): void {
  db.prepare('DELETE FROM question_tags WHERE question_id = ?').run(id)
  const insertTag = db.prepare('INSERT INTO tags (name) VALUES (?) ON CONFLICT (name) DO NOTHING')
  const linkTag = db.prepare(`
    INSERT INTO question_tags (question_id, tag_id, position) SELECT ?, id, ? FROM tags WHERE name = ?
  `)
  tags.forEach((tag, position) => {
    insertTag.run(tag)
    linkTag.run(id, position, tag)
  })
}

/** Called within the transaction that also records the import or manual edit. */
export function insertQuestion(
  db: Database, input: QuestionCreateInput, now: string,
  origin?: { sourceFileId: string; sourcePage: number | null; assetIds?: readonly string[] }
): Question {
  const fields = {
    stem: input.stem,
    answer: input.answer ?? null,
    analysis: input.analysis ?? null,
    note: input.note ?? '',
    grades: input.grades ?? [],
    type: input.type ?? 'other',
    difficulty: input.difficulty ?? null,
    tags: origin ? [] : input.tags ?? [],
    defaultScore: input.defaultScore ?? null,
    sourceLabel: input.sourceLabel ?? null,
    sourceFileId: origin?.sourceFileId ?? null,
    sourcePage: origin?.sourcePage ?? null,
    answerStatus: input.answerStatus ?? 'none',
    reviewStatus: origin ? 'pending' : 'accepted',
    revision: 1,
    createdAt: now,
    updatedAt: now
  } satisfies Omit<Question, 'id'>
  checkQuestionAssets(db, fields, origin?.assetIds)
  const row = db.prepare(`
    INSERT INTO questions (stem, answer, analysis, note, grades, type, difficulty, default_score,
                           source_label, source_file_id, source_page, answer_status, review_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    JSON.stringify(fields.stem), writeContent(fields.answer), writeContent(fields.analysis),
    fields.note, JSON.stringify(fields.grades), fields.type, fields.difficulty, fields.defaultScore,
    fields.sourceLabel, fields.sourceFileId, fields.sourcePage, fields.answerStatus, fields.reviewStatus, now, now
  )
  const id = Number(row.lastInsertRowid)
  if (fields.tags.length > 0) writeQuestionTags(db, id, fields.tags)
  return { id, ...fields }
}
