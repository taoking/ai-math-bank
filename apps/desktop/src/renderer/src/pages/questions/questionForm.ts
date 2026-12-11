import type { QuestionPatch } from '../../../../shared/ipc/questions'
import type { EditableQuestionFields, Question, QuestionGrade, QuestionType } from '../../../../shared/question'

export const GRADE_LABELS: Record<QuestionGrade, string> = {
  g7a: '七上', g7b: '七下', g8a: '八上', g8b: '八下', g9a: '九上', g9b: '九下', zk: '中考'
}

export const TYPE_LABELS: Record<QuestionType, string> = {
  choice: '选择题', fill: '填空题', solve: '解答题', judge: '判断题', other: '其他'
}

export const DIFFICULTY_LABELS = ['易', '较易', '中等', '较难', '难']

type VisibleFields = Pick<EditableQuestionFields, 'stem' | 'grades' | 'type' | 'difficulty' | 'tags' | 'sourceLabel' | 'note'>

export interface QuestionDraft extends Omit<VisibleFields, 'sourceLabel'> {
  sourceLabel: string
  score: string
}

export function questionDraft(question: Question): QuestionDraft {
  const { stem, grades, type, difficulty, tags, defaultScore, sourceLabel, note } = question
  return { stem, grades, type, difficulty, tags, score: defaultScore?.toString() ?? '', sourceLabel: sourceLabel ?? '', note }
}

// JSON object key order can change when Tiptap serializes an existing document.
function equalJson(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, i) => equalJson(value, right[i]))
  }
  const a = left as Record<string, unknown>
  const b = right as Record<string, unknown>
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equalJson(a[key], b[key]))
}

export function questionPatch(saved: Question, draft: QuestionDraft): QuestionPatch {
  const patch: QuestionPatch = {}
  if (!equalJson(saved.stem, draft.stem)) patch.stem = draft.stem
  if (saved.grades.length !== draft.grades.length || saved.grades.some((grade) => !draft.grades.includes(grade))) {
    patch.grades = draft.grades
  }
  if (saved.type !== draft.type) patch.type = draft.type
  if (saved.difficulty !== draft.difficulty) patch.difficulty = draft.difficulty
  if (!equalJson(saved.tags, draft.tags)) patch.tags = draft.tags
  if (saved.note !== draft.note) patch.note = draft.note
  if ((saved.sourceLabel ?? '') !== draft.sourceLabel) patch.sourceLabel = draft.sourceLabel || null

  const score = draft.score === '' ? null : Number(draft.score)
  if (score !== null && (score < 0 || score > 100 || !Number.isInteger(score * 2))) {
    throw new Error('默认分值须在 0 到 100 之间，以 0.5 为步长。')
  }
  if (saved.defaultScore !== score) patch.defaultScore = score
  return patch
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isRevisionConflict(error: unknown): boolean {
  // Electron serializes IPC exceptions into the message of a generic Error.
  return errorMessage(error).includes('QuestionRevisionConflictError:')
}

export const shortTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const fullTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
