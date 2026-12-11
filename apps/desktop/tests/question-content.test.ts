import { describe, expect, it } from 'vitest'
import {
  collectAssetIds, EXAMPLE_ASSET_ID, EXAMPLE_QUESTION, MARK_TYPES, MAX_CONTENT_BYTES, MAX_CONTENT_DEPTH,
  validateQuestionContent, type QuestionContent
} from '../src/shared/question'

const paragraph = { type: 'paragraph' }
const cellAttrs = { colspan: 1, rowspan: 1, colwidth: null }
const cell = (attrs: unknown = cellAttrs, ...content: unknown[]) => ({ type: 'tableCell', attrs, content })
const row = (...content: unknown[]) => ({ type: 'tableRow', content })
const table = (...content: unknown[]) => ({ type: 'table', content })
const choice = (...content: unknown[]) => ({ type: 'choice', content })
const choices = (...content: unknown[]) => ({ type: 'choices', content })
const subQuestion = (...content: unknown[]) => ({ type: 'subQuestion', content })
const subs = (...content: unknown[]) => ({ type: 'subQuestions', content })
const inline = (...content: unknown[]) => ({ type: 'paragraph', content })
const doc = (...content: unknown[]) => ({ type: 'doc', content })
const wrap = (node: unknown) => ({ schema: 1, doc: node })
const idA = 'a'.repeat(64)
const idB = 'b'.repeat(64)
const image = (assetId: unknown, width: unknown = null) => ({ type: 'image', attrs: { assetId, width } })
const unrecognized = (assetId: unknown, note: unknown = 'raw image') => ({ type: 'unrecognized', attrs: { assetId, note } })
const text = (value: unknown) => ({ type: 'text', text: value })

function invalid(value: unknown, path: string, message?: RegExp): void {
  const result = validateQuestionContent(value)
  expect(result).toMatchObject({ ok: false, error: { path } })
  if (!result.ok && message) expect(result.error.message).toMatch(message)
}

describe('question content v1', () => {
  it.each([
    ['doc', doc(paragraph), doc(), '$.doc.content'],
    ['paragraph', doc(inline(text('x'))), doc(inline(paragraph)), '$.doc.content[0].content[0].type'],
    ['text', doc(inline(text('x'))), doc(inline(text(''))), '$.doc.content[0].content[0].text'],
    ['mathInline', doc(inline({ type: 'mathInline', attrs: { latex: 'x' } })),
      doc(inline({ type: 'mathInline', attrs: { latex: false } })), '$.doc.content[0].content[0].attrs.latex'],
    ['mathBlock', doc({ type: 'mathBlock', attrs: { latex: '\\triangle ABC' } }),
      doc({ type: 'mathBlock', attrs: { latex: 1 } }), '$.doc.content[0].attrs.latex'],
    ['blank', doc(inline({ type: 'blank', attrs: { length: 20 } })),
      doc(inline({ type: 'blank', attrs: { length: 21 } })), '$.doc.content[0].content[0].attrs.length'],
    ['hardBreak', doc(inline({ type: 'hardBreak' })),
      doc(inline({ type: 'hardBreak', attrs: {} })), '$.doc.content[0].content[0].attrs'],
    ['image', doc(image(idA)), doc(image(idA.toUpperCase())), '$.doc.content[0].attrs.assetId'],
    ['table', doc(table(row(cell(cellAttrs, paragraph)))), doc(table(paragraph)), '$.doc.content[0].content[0].type'],
    ['tableRow', doc(table(row(cell(cellAttrs, paragraph)))), doc(table(row())), '$.doc.content[0].content[0].content'],
    ['tableCell', doc(table(row(cell({ ...cellAttrs, colwidth: [120] }, paragraph, paragraph)))),
      doc(table(row(cell(cellAttrs, image(idA))))), '$.doc.content[0].content[0].content[0].content[0].type'],
    ['choices', doc(choices(choice(paragraph), choice(paragraph))), doc(choices(choice(paragraph))), '$.doc.content[0].content'],
    ['choice', doc(choices(choice(image(idA), { type: 'mathBlock', attrs: { latex: 'x' } }), choice(paragraph))),
      doc(choices(choice(table(row(cell(cellAttrs, paragraph)))), choice(paragraph))), '$.doc.content[0].content[0].content[0].type'],
    ['subQuestions', doc(subs(subQuestion(paragraph))), doc(subs()), '$.doc.content[0].content'],
    ['subQuestion', doc(subs(subQuestion(choices(choice(paragraph), choice(paragraph))))),
      doc(subs(subQuestion(subs(subQuestion(paragraph))))), '$.doc.content[0].content[0].content[0].type'],
    ['unrecognized', doc(unrecognized(null)), doc(unrecognized(idA, false)), '$.doc.content[0].attrs.note']
  ] as const)('accepts and rejects %s in context', (_type, valid, bad, path) => {
    expect(validateQuestionContent(wrap(valid))).toEqual({ ok: true, value: wrap(valid) })
    invalid(wrap(bad), path)
  })

  it.each(MARK_TYPES)('accepts only the type field on the %s mark', (type) => {
    const value = (mark: unknown) => wrap(doc(inline({ type: 'text', text: 'a', marks: [mark] })))
    expect(validateQuestionContent(value({ type }))).toMatchObject({ ok: true })
    invalid(value({ type, attrs: { class: 'extra' } }), '$.doc.content[0].content[0].marks[0].attrs')
  })

  it.each([
    ['bold', 'bold', /duplicate/],
    ['superscript', 'subscript', /cannot appear together/],
    ['subscript', 'superscript', /cannot appear together/]
  ])('rejects marks %s and %s on the same text node', (first, second, message) => {
    const marks = [{ type: first }, { type: second }]
    invalid(wrap(doc(inline({ type: 'text', text: 'x', marks }))), '$.doc.content[0].content[0].marks[1].type', message)
  })

  it('rejects unknown nodes and marks and extra wrapper or node fields', () => {
    invalid(wrap(doc({ type: 'unknown' })), '$.doc.content[0].type')
    invalid(wrap(doc(inline({ type: 'text', text: 'a', marks: [{ type: 'link' }] }))),
      '$.doc.content[0].content[0].marks[0].type', /unknown mark/)
    invalid({ ...wrap(doc(paragraph)), schema: 2 }, '$.schema')
    invalid({ ...wrap(doc(paragraph)), html: '' }, '$.html')
    invalid(wrap(doc({ ...image(idA), attrs: { assetId: idA, width: null, src: 'x' } })), '$.doc.content[0].attrs.src')
    invalid(wrap(doc(subs({ ...subQuestion(paragraph), number: 1 }))), '$.doc.content[0].content[0].number')
  })

  it.each([['colspan', 2], ['rowspan', 2], ['colwidth', [20, '30']]])('rejects invalid table %s', (field, value) => {
    invalid(wrap(doc(table(row(cell({ ...cellAttrs, [field]: value }, paragraph))))),
      `$.doc.content[0].content[0].content[0].attrs.${field}`)
  })

  it('enforces block context and option counts', () => {
    invalid(wrap(doc(choices(...Array.from({ length: 9 }, () => choice(paragraph))))), '$.doc.content[0].content', /2 to 8/)
    invalid(wrap(doc(choices(choice(), choice(paragraph)))), '$.doc.content[0].content[0].content')
    invalid(wrap(doc(subs(subQuestion(unrecognized(null))))), '$.doc.content[0].content[0].content[0].type')
    invalid(wrap(doc(subs(subQuestion()))), '$.doc.content[0].content[0].content')
    invalid(wrap(doc(table(row(cell())))), '$.doc.content[0].content[0].content[0].content')
  })

  it('accepts omitted default blank length and rejects invalid lengths and asset attributes', () => {
    const withDefaults = wrap(doc(inline({ type: 'blank' }, { type: 'blank', attrs: { length: 2 } })))
    expect(validateQuestionContent(withDefaults)).toMatchObject({ ok: true })
    for (const length of [1, 2.5, '6']) {
      invalid(wrap(doc(inline({ type: 'blank', attrs: { length } }))), '$.doc.content[0].content[0].attrs.length')
    }
    invalid(wrap(doc(image(`${idA}\n`))), '$.doc.content[0].attrs.assetId')
    invalid(wrap(doc(image(idA, 0))), '$.doc.content[0].attrs.width')
    invalid(wrap(doc(unrecognized('abc'))), '$.doc.content[0].attrs.assetId')
  })

  it('bounds compact UTF-8 size, including escaping, and depth', () => {
    const empty = wrap(doc(inline(text(''))))
    const available = MAX_CONTENT_BYTES - Buffer.byteLength(JSON.stringify(empty))
    const exact = wrap(doc(inline(text('x'.repeat(available)))))
    expect(validateQuestionContent(exact).ok).toBe(true)
    for (const value of ['x'.repeat(available + 1), '字'.repeat(Math.ceil(available / 3) + 1), '\0'.repeat(Math.ceil(available / 6) + 1)]) {
      invalid(wrap(doc(inline(text(value)))), '$.doc.content[0].content[0].text', /2 MiB/)
    }
    let nested: unknown = 1
    for (let i = 0; i < MAX_CONTENT_DEPTH; i++) nested = [nested]
    const deep = validateQuestionContent({ nested })
    expect(deep).toMatchObject({ ok: false, error: { message: expect.stringMatching(/depth/) } })
    const cycle: { child?: unknown } = {}
    cycle.child = cycle
    expect(validateQuestionContent(cycle)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/depth/) } })
  })

  it('validates the example and collects unique nested image and unrecognized references', () => {
    expect(validateQuestionContent(EXAMPLE_QUESTION.stem).ok).toBe(true)
    expect(collectAssetIds(EXAMPLE_QUESTION.stem)).toEqual([EXAMPLE_ASSET_ID])
    const content = wrap(doc(subs(subQuestion(choices(choice(image(idB)), choice(image(idA))))),
      unrecognized(idA), unrecognized(null))) as QuestionContent
    expect(collectAssetIds(content)).toEqual([idB, idA])
  })
})
