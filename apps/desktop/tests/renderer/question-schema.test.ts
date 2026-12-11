// @vitest-environment jsdom
import { Editor, getSchema } from '@tiptap/core'
import { Node as PMNode } from '@tiptap/pm/model'
import { afterEach, describe, expect, it } from 'vitest'
import { collectAssetIds, EXAMPLE_QUESTION, validateQuestionContent, type BlockNode, type DocNode, type InlineNode, type QuestionContent } from '../../src/shared/question'
import { emptyContent } from '../../src/renderer/src/question/content'
import { sampleQuestion } from '../../src/renderer/src/question/sample'
import { createQuestionExtensions, type EditorUi } from '../../src/renderer/src/question/schema'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)

const ui: EditorUi = { assetUrl: (id) => `data:image/png;base64,${id}`, editMath: () => undefined }

const editors: Editor[] = []
afterEach(() => {
  while (editors.length) editors.pop()?.destroy()
})

function makeEditor(withUi: boolean): Editor {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: createQuestionExtensions(withUi ? { ui: () => ui } : {}),
    enableInputRules: false,
    enablePasteRules: false
  })
  editors.push(editor)
  return editor
}

function doc(...content: BlockNode[]): DocNode {
  return { type: 'doc', content }
}
const p = (...content: InlineNode[]) => (content.length ? { type: 'paragraph' as const, content } : { type: 'paragraph' as const })
const text = (s: string) => ({ type: 'text' as const, text: s })
const cell = (...content: InlineNode[]) => ({
  type: 'tableCell' as const,
  attrs: { colspan: 1 as const, rowspan: 1 as const, colwidth: null },
  content: [p(...content)]
})

/** One document per node type / mark of format v1. */
const CASES: Record<string, DocNode> = {
  'paragraph (empty)': doc(p()),
  'paragraph + text': doc(p(text('已知 x，求 y'))),
  'mark bold': doc(p({ type: 'text', text: '加粗', marks: [{ type: 'bold' }] })),
  'mark italic': doc(p({ type: 'text', text: 'x', marks: [{ type: 'italic' }] })),
  'mark underline': doc(p({ type: 'text', text: '下划线', marks: [{ type: 'underline' }] })),
  'mark superscript': doc(p(text('m'), { type: 'text', text: '2', marks: [{ type: 'superscript' }] })),
  'mark subscript': doc(p(text('x'), { type: 'text', text: '1', marks: [{ type: 'subscript' }] })),
  'marks combined': doc(
    p({ type: 'text', text: '粗斜下', marks: [{ type: 'bold' }, { type: 'italic' }, { type: 'underline' }] })
  ),
  hardBreak: doc(p(text('第一行'), { type: 'hardBreak' }, text('第二行'))),
  mathInline: doc(p(text('若 '), { type: 'mathInline', attrs: { latex: '\\frac{1}{2}x' } }, text(' 则'))),
  'mathInline (empty latex)': doc(p({ type: 'mathInline', attrs: { latex: '' } })),
  'blank (default)': doc(p(text('答：'), { type: 'blank', attrs: { length: 6 } })),
  'blank (min / max)': doc(p({ type: 'blank', attrs: { length: 2 } }, { type: 'blank', attrs: { length: 20 } })),
  mathBlock: doc({ type: 'mathBlock', attrs: { latex: '\\left|x-1\\right|=3' } }),
  'image (natural size)': doc({ type: 'image', attrs: { assetId: A, width: null } }),
  'image (width)': doc({ type: 'image', attrs: { assetId: A, width: 236 } }),
  table: doc({
    type: 'table',
    content: [
      { type: 'tableRow', content: [cell(text('x')), cell({ type: 'mathInline', attrs: { latex: '-1' } })] },
      { type: 'tableRow', content: [cell(), cell({ type: 'blank', attrs: { length: 4 } })] }
    ]
  }),
  'table (colwidth, multi-paragraph cell)': doc({
    type: 'table',
    content: [
      {
        type: 'tableRow',
        content: [
          { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: [120] }, content: [p(text('a')), p(text('b'))] }
        ]
      }
    ]
  }),
  'choices (2)': doc({
    type: 'choices',
    content: [
      { type: 'choice', content: [p(text('甲'))] },
      { type: 'choice', content: [p(text('乙'))] }
    ]
  }),
  'choices (8, image and mathBlock inside)': doc({
    type: 'choices',
    content: [
      { type: 'choice', content: [p(text('A'))] },
      { type: 'choice', content: [{ type: 'image', attrs: { assetId: B, width: 120 } }] },
      { type: 'choice', content: [{ type: 'mathBlock', attrs: { latex: 'x^{2}' } }] },
      { type: 'choice', content: [p(), { type: 'image', attrs: { assetId: A, width: null } }] },
      { type: 'choice', content: [p(text('E'))] },
      { type: 'choice', content: [p(text('F'))] },
      { type: 'choice', content: [p(text('G'))] },
      { type: 'choice', content: [p(text('H'))] }
    ]
  }),
  subQuestions: doc(p(text('题干')), {
    type: 'subQuestions',
    content: [
      { type: 'subQuestion', content: [p(text('第一问'))] },
      {
        type: 'subQuestion',
        content: [
          p(text('第二问')),
          { type: 'mathBlock', attrs: { latex: 'y=kx+b' } },
          { type: 'image', attrs: { assetId: A, width: 80 } },
          { type: 'table', content: [{ type: 'tableRow', content: [cell(text('1'))] }] },
          {
            type: 'choices',
            content: [
              { type: 'choice', content: [p(text('是'))] },
              { type: 'choice', content: [p(text('否'))] }
            ]
          }
        ]
      }
    ]
  }),
  'unrecognized (no asset)': doc({ type: 'unrecognized', attrs: { assetId: null, note: '' } }),
  'unrecognized (asset + note)': doc({ type: 'unrecognized', attrs: { assetId: B, note: '第 3 页右下角图形' } })
}

describe.each([
  ['schema only', false],
  ['editor with node views', true]
])('format v1 JSON round trip (%s)', (_label, withUi) => {
  it.each(Object.entries(CASES))('%s', (_name, input) => {
    const editor = makeEditor(withUi)
    editor.commands.setContent(input)
    expect(validateQuestionContent({ schema: 1, doc: editor.getJSON() })).toEqual({ ok: true, value: { schema: 1, doc: input } })
  })

  it.each([['demo', sampleQuestion(A)], ['T017 example', EXAMPLE_QUESTION.stem]])('%s question', (_name, question) => {
    const input = question.doc
    const editor = makeEditor(withUi)
    editor.commands.setContent(input)
    expect(validateQuestionContent({ schema: 1, doc: editor.getJSON() })).toEqual({ ok: true, value: { schema: 1, doc: input } })
  })
})

describe('format v1 HTML round trip (copy and paste inside the editor)', () => {
  it.each(Object.entries(CASES))('%s', (_name, input) => {
    const editor = makeEditor(false)
    editor.commands.setContent(input)
    const html = editor.getHTML()
    const again = makeEditor(false)
    again.commands.setContent(html)
    expect(validateQuestionContent({ schema: 1, doc: again.getJSON() })).toEqual({ ok: true, value: { schema: 1, doc: input } })
  })
})

describe('format v1 content rules', () => {
  const schema = getSchema(createQuestionExtensions())
  const valid = (json: DocNode): boolean => {
    try {
      PMNode.fromJSON(schema, json).check()
      return true
    } catch {
      return false
    }
  }
  const choice = { type: 'choice' as const, content: [p(text('x'))] }

  it('accepts every case above', () => {
    for (const json of Object.values(CASES)) expect(valid(json)).toBe(true)
  })

  it('needs 2 to 8 choices', () => {
    expect(valid(doc({ type: 'choices', content: [choice] }))).toBe(false)
    expect(valid(doc({ type: 'choices', content: Array(9).fill(choice) }))).toBe(false)
  })

  it('does not nest sub-questions or put unrecognized blocks in them', () => {
    const nested = { type: 'subQuestions' as const, content: [{ type: 'subQuestion' as const, content: [p()] }] }
    expect(
      valid(doc({ type: 'subQuestions', content: [{ type: 'subQuestion', content: [nested as never] }] }))
    ).toBe(false)
    expect(
      valid(
        doc({
          type: 'subQuestions',
          content: [{ type: 'subQuestion', content: [{ type: 'unrecognized', attrs: { assetId: null, note: '' } } as never] }]
        })
      )
    ).toBe(false)
  })

  it('keeps table cells to paragraphs and choices out of choices', () => {
    const tableWith = (block: unknown) =>
      doc({
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [block as never] }] }
        ]
      })
    expect(valid(tableWith({ type: 'mathBlock', attrs: { latex: 'x' } }))).toBe(false)
    expect(valid(doc({ type: 'choices', content: [{ type: 'choice', content: [{ type: 'choices', content: [choice, choice] } as never] }, choice] }))).toBe(false)
  })

  it('rejects unknown nodes and marks', () => {
    expect(() => PMNode.fromJSON(schema, { type: 'doc', content: [{ type: 'heading', content: [] }] })).toThrow()
    expect(() =>
      PMNode.fromJSON(schema, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'strike' }] }] }] })
    ).toThrow()
  })
})

describe('content helpers', () => {
  it('collects asset ids in document order', () => {
    const content: QuestionContent = { schema: 1, doc: CASES['choices (8, image and mathBlock inside)']! }
    expect(collectAssetIds(content)).toEqual([B, A])
    expect(collectAssetIds({ schema: 1, doc: CASES['unrecognized (asset + note)']! })).toEqual([B])
    expect(collectAssetIds(emptyContent())).toEqual([])
  })
})
