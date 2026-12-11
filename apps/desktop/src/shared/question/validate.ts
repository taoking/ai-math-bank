import {
  isAssetId,
  MARK_TYPES,
  type BlockNode,
  type ChoiceNode,
  type DocNode,
  type InlineNode,
  type QuestionContent,
  type SubQuestionNode,
  type TableCellNode,
  type TableRowNode
} from './types'

export const MAX_CONTENT_BYTES = 2 * 1024 * 1024
export const MAX_CONTENT_DEPTH = 32

export interface ContentError {
  path: string
  message: string
}

export type ContentValidation = { ok: true; value: QuestionContent } | { ok: false; error: ContentError }

class InvalidContent extends Error {
  constructor(readonly path: string, message: string) {
    super(message)
  }
}

function fail(path: string, message: string): never {
  throw new InvalidContent(path, message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Bound the depth and compact JSON UTF-8 size before traversing the document schema. */
function checkJson(raw: unknown): void {
  const encoder = new TextEncoder()
  let bytesLeft = MAX_CONTENT_BYTES
  function use(bytes: number, path: string): void {
    bytesLeft -= bytes
    if (bytesLeft < 0) fail(path, 'content exceeds 2 MiB of JSON')
  }
  function checkString(value: string, path: string): void {
    if (value.length + 2 > bytesLeft) fail(path, 'content exceeds 2 MiB of JSON')
    use(encoder.encode(JSON.stringify(value)).byteLength, path)
  }
  function visit(value: unknown, path: string, depth: number): void {
    if (depth > MAX_CONTENT_DEPTH) fail(path, `JSON exceeds maximum depth ${MAX_CONTENT_DEPTH}`)
    if (typeof value === 'string') {
      checkString(value, path)
    } else if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      use(JSON.stringify(value).length, path)
    } else if (Array.isArray(value)) {
      use(2 + Math.max(0, value.length - 1), path)
      if (value.length > bytesLeft) fail(path, 'content exceeds 2 MiB of JSON')
      if (Object.keys(value).length !== value.length) fail(path, 'expected a dense JSON array')
      for (let i = 0; i < value.length; i++) visit(value[i], `${path}[${i}]`, depth + 1)
    } else if (isRecord(value)) {
      use(2, path)
      let separatorBytes = 1
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue
        use(separatorBytes, path)
        checkString(key, path)
        visit(value[key], `${path}.${key.slice(0, 80)}`, depth + 1)
        separatorBytes = 2
      }
    } else {
      fail(path, 'expected a JSON value')
    }
  }
  visit(raw, '$', 1)
}

function fields(value: unknown, path: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'expected an object')
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`${path}.${key.slice(0, 80)}`, 'unexpected field')
  }
  return value
}

const INLINE_TYPES = ['text', 'mathInline', 'blank', 'hardBreak'] satisfies InlineNode['type'][]
const CHOICE_BLOCKS = ['paragraph', 'image', 'mathBlock'] satisfies ChoiceNode['content'][number]['type'][]
const SUB_QUESTION_BLOCKS = [...CHOICE_BLOCKS, 'table', 'choices'] satisfies SubQuestionNode['content'][number]['type'][]
const BLOCK_TYPES = [...SUB_QUESTION_BLOCKS, 'subQuestions', 'unrecognized'] satisfies BlockNode['type'][]
type NodeType = DocNode['type'] | InlineNode['type'] | BlockNode['type'] | TableRowNode['type'] |
  TableCellNode['type'] | ChoiceNode['type'] | SubQuestionNode['type']

function children(
  node: Record<string, unknown>,
  path: string,
  allowed: readonly NodeType[],
  min = 1,
  max = Number.POSITIVE_INFINITY
): void {
  const content = node['content']
  if (min === 0 && content === undefined) return
  if (!Array.isArray(content)) fail(path, 'expected a node array')
  if (content.length < min || content.length > max) {
    fail(path, Number.isFinite(max) ? `expected ${min} to ${max} children` : `expected at least ${min} child`)
  }
  content.forEach((value, i) => checkNode(value, `${path}[${i}]`, allowed))
}

function checkNode(value: unknown, path: string, allowed: readonly NodeType[]): void {
  if (!isRecord(value)) fail(path, 'expected a node object')
  const type = value['type'] as NodeType
  if (!allowed.includes(type)) fail(`${path}.type`, `expected one of ${allowed.join(', ')}`)
  const attrsPath = `${path}.attrs`
  const contentPath = `${path}.content`
  switch (type) {
    case 'doc':
      children(fields(value, path, ['type', 'content']), contentPath, BLOCK_TYPES)
      break
    case 'paragraph':
      children(fields(value, path, ['type', 'content']), contentPath, INLINE_TYPES, 0)
      break
    case 'mathBlock':
    case 'mathInline': {
      const attrs = fields(fields(value, path, ['type', 'attrs'])['attrs'], attrsPath, ['latex'])
      if (typeof attrs['latex'] !== 'string') fail(`${attrsPath}.latex`, 'expected LaTeX text')
      break
    }
    case 'image': {
      const attrs = fields(fields(value, path, ['type', 'attrs'])['attrs'], attrsPath, ['assetId', 'width'])
      if (!isAssetId(attrs['assetId'])) fail(`${attrsPath}.assetId`, 'expected a lowercase SHA-256 id')
      const width = attrs['width']
      if (width !== null && (typeof width !== 'number' || width <= 0)) {
        fail(`${attrsPath}.width`, 'expected a positive pixel width or null')
      }
      break
    }
    case 'table':
      children(fields(value, path, ['type', 'content']), contentPath, ['tableRow'])
      break
    case 'tableRow':
      children(fields(value, path, ['type', 'content']), contentPath, ['tableCell'])
      break
    case 'tableCell': {
      const node = fields(value, path, ['type', 'attrs', 'content'])
      const attrs = fields(node['attrs'], attrsPath, ['colspan', 'rowspan', 'colwidth'])
      for (const span of ['colspan', 'rowspan']) {
        if (attrs[span] !== 1) fail(`${attrsPath}.${span}`, 'expected 1')
      }
      const widths = attrs['colwidth']
      if (widths !== null && (!Array.isArray(widths) || !widths.every((w) => Number.isSafeInteger(w) && w >= 0))) {
        fail(`${attrsPath}.colwidth`, 'expected an array of non-negative integer widths or null')
      }
      children(node, contentPath, ['paragraph'])
      break
    }
    case 'choices':
      children(fields(value, path, ['type', 'content']), contentPath, ['choice'], 2, 8)
      break
    case 'choice':
      children(fields(value, path, ['type', 'content']), contentPath, CHOICE_BLOCKS)
      break
    case 'subQuestions':
      children(fields(value, path, ['type', 'content']), contentPath, ['subQuestion'])
      break
    case 'subQuestion':
      children(fields(value, path, ['type', 'content']), contentPath, SUB_QUESTION_BLOCKS)
      break
    case 'unrecognized': {
      const attrs = fields(fields(value, path, ['type', 'attrs'])['attrs'], attrsPath, ['assetId', 'note'])
      if (attrs['assetId'] !== null && !isAssetId(attrs['assetId'])) {
        fail(`${attrsPath}.assetId`, 'expected a lowercase SHA-256 id or null')
      }
      if (typeof attrs['note'] !== 'string') fail(`${attrsPath}.note`, 'expected text')
      break
    }
    case 'text': {
      const node = fields(value, path, ['type', 'text', 'marks'])
      if (typeof node['text'] !== 'string' || node['text'] === '') fail(`${path}.text`, 'expected non-empty text')
      if (node['marks'] === undefined) break
      if (!Array.isArray(node['marks'])) fail(`${path}.marks`, 'expected a mark array')
      const seen = new Set<unknown>()
      node['marks'].forEach((mark, i) => {
        const markPath = `${path}.marks[${i}]`
        const { type } = fields(mark, markPath, ['type'])
        if (!MARK_TYPES.some((allowedMark) => allowedMark === type)) fail(`${markPath}.type`, 'unknown mark')
        if (seen.has(type)) fail(`${markPath}.type`, 'duplicate mark')
        if ((type === 'superscript' && seen.has('subscript')) || (type === 'subscript' && seen.has('superscript'))) {
          fail(`${markPath}.type`, 'superscript and subscript cannot appear together')
        }
        seen.add(type)
      })
      break
    }
    case 'blank': {
      const node = fields(value, path, ['type', 'attrs'])
      if (node['attrs'] === undefined) break
      const { length } = fields(node['attrs'], attrsPath, ['length'])
      if (length !== undefined && (typeof length !== 'number' || !Number.isInteger(length) || length < 2 || length > 20)) {
        fail(`${attrsPath}.length`, 'expected an integer from 2 to 20')
      }
      break
    }
    case 'hardBreak':
      fields(value, path, ['type'])
      break
  }
}

export function validateQuestionContent(value: unknown): ContentValidation {
  try {
    checkJson(value)
    const root = fields(value, '$', ['schema', 'doc'])
    if (root['schema'] !== 1) fail('$.schema', 'expected schema 1')
    checkNode(root['doc'], '$.doc', ['doc'])
    return { ok: true, value: value as QuestionContent }
  } catch (error) {
    if (!(error instanceof InvalidContent)) throw error
    return { ok: false, error: { path: error.path, message: error.message } }
  }
}
