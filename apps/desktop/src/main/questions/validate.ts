import type { QuestionCreateInput, QuestionListQuery, QuestionPatch, QuestionUpdateInput } from '../../shared/ipc/questions'
import {
  ANSWER_STATUSES, QUESTION_GRADES, QUESTION_TYPES, validateQuestionContent, type QuestionContent
} from '../../shared/question'
import { IpcValidationError } from '../ipc/register'

export const DEFAULT_QUESTION_LIMIT = 20
const MAX_QUESTION_LIMIT = 50
const MAX_TAGS = 50

function invalid(field: string, message: string): never {
  throw new IpcValidationError(`${field}: ${message}`)
}

function record(raw: unknown, field: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null) invalid(field, 'expected an object')
  const prototype: unknown = Object.getPrototypeOf(raw)
  if (prototype !== Object.prototype && prototype !== null) invalid(field, 'expected a plain object')
  return raw as Record<string, unknown>
}

function onlyKeys(value: Record<string, unknown>, field: string, allowed: readonly string[]): void {
  for (const key in value) {
    if (Object.hasOwn(value, key) && !allowed.includes(key)) invalid(field, 'unexpected field')
  }
}

export function integer(raw: unknown, field: string, min = 1, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < min || raw > max) {
    invalid(field, `expected a safe integer in ${min}..${max}`)
  }
  return raw
}

function text(raw: unknown, field: string, max: number): string {
  if (typeof raw !== 'string' || raw.length > max || raw.includes('\0')) {
    invalid(field, `expected text up to ${max} characters without NUL`)
  }
  return raw
}

function choice<T extends string>(raw: unknown, field: string, allowed: readonly T[]): T {
  if (typeof raw !== 'string' || !allowed.includes(raw as T)) {
    invalid(field, `expected one of ${allowed.join(', ')}`)
  }
  return raw as T
}

function uniqueChoices<T>(
  raw: unknown, field: string, max: number, parse: (value: unknown, field: string) => T
): T[] {
  if (!Array.isArray(raw) || raw.length > max) invalid(field, `expected an array of up to ${max} items`)
  const values = new Set<T>()
  for (let i = 0; i < raw.length; i++) values.add(parse(raw[i], `${field}[${i}]`))
  return [...values]
}

function content(raw: unknown, field: string): QuestionContent {
  const result = validateQuestionContent(raw)
  if (!result.ok) invalid(`${field}${result.error.path.slice(1)}`, result.error.message)
  return result.value
}

function patch(raw: unknown): QuestionPatch {
  const value = record(raw, 'question')
  const result: QuestionPatch = {}
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue
    const field = value[key]
    switch (key) {
      case 'stem': result.stem = content(field, key); break
      case 'answer': result.answer = field === null ? null : content(field, key); break
      case 'analysis': result.analysis = field === null ? null : content(field, key); break
      case 'note': result.note = text(field, key, 20_000); break
      case 'grades':
        result.grades = uniqueChoices(field, key, QUESTION_GRADES.length, (value, path) => choice(value, path, QUESTION_GRADES))
        break
      case 'type': result.type = choice(field, key, QUESTION_TYPES); break
      case 'difficulty': result.difficulty = field === null ? null : integer(field, key, 1, 5); break
      case 'tags':
        result.tags = uniqueChoices(field, key, MAX_TAGS, (value, path) => {
          const label = text(value, path, 100).trim()
          if (!label) invalid(path, 'expected a non-empty tag')
          return label
        })
        break
      case 'defaultScore':
        if (field !== null && (typeof field !== 'number' || field < 0 || field > 100 || !Number.isInteger(field * 2))) {
          invalid(key, 'expected null or a score in 0..100 in steps of 0.5')
        }
        result.defaultScore = field
        break
      case 'sourceLabel': result.sourceLabel = field === null ? null : text(field, key, 500); break
      case 'answerStatus': result.answerStatus = choice(field, key, ANSWER_STATUSES); break
      default: invalid('question', 'unexpected field')
    }
  }
  return result
}

export function parseQuestionCreate(raw: unknown): QuestionCreateInput {
  const fields = patch(raw)
  if (fields.stem === undefined) invalid('stem', 'required')
  return { ...fields, stem: fields.stem }
}

export function parseQuestionUpdate(raw: unknown): QuestionUpdateInput {
  const value = record(raw, 'update')
  onlyKeys(value, 'update', ['editSession', 'expectedRevision', 'patch'])
  const session = value['editSession']
  if (typeof session !== 'string' || session.length < 1 || session.length > 128 || /[^A-Za-z0-9_-]/.test(session)) {
    invalid('editSession', 'expected 1–128 ASCII letters, digits, underscores or hyphens')
  }
  return {
    editSession: session,
    expectedRevision: integer(value['expectedRevision'], 'expectedRevision'),
    patch: patch(value['patch'])
  }
}

export function parseQuestionList(raw: unknown): QuestionListQuery {
  if (raw === undefined) return {}
  const value = record(raw, 'query')
  onlyKeys(value, 'query', ['offset', 'limit'])
  return {
    offset: value['offset'] === undefined ? 0 : integer(value['offset'], 'offset', 0),
    limit: value['limit'] === undefined ? DEFAULT_QUESTION_LIMIT : integer(value['limit'], 'limit', 1, MAX_QUESTION_LIMIT)
  }
}
