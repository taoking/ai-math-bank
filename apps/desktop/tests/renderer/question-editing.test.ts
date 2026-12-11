// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it } from 'vitest'
import { chooseColumns } from '../../src/renderer/src/question/choiceLayout'
import {
  addChoice,
  addSubQuestion,
  deleteNodeAt,
  insertBlock,
  insertChoices,
  removeChoice,
  removeSubQuestion,
  resizeBlank,
  selectionContext
} from '../../src/renderer/src/question/commands'
import type { DocNode } from '../../src/renderer/src/question/content'
import { createMemoryAssetPort } from '../../src/renderer/src/question/memoryAssets'
import { createQuestionExtensions } from '../../src/renderer/src/question/schema'

const editors: Editor[] = []
afterEach(() => {
  while (editors.length) editors.pop()?.destroy()
})

function editorWith(doc: DocNode): Editor {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: createQuestionExtensions({ ui: () => ({ assetUrl: () => '', editMath: () => undefined }) }),
    content: doc,
    enableInputRules: false,
    enablePasteRules: false
  })
  editors.push(editor)
  return editor
}

/** Put the cursor inside the n-th textblock whose text equals `text`. */
function cursorIn(editor: Editor, text: string): void {
  let target = -1
  editor.state.doc.descendants((node, pos) => {
    if (target < 0 && node.isTextblock && node.textContent === text) target = pos + 1
    return target < 0
  })
  if (target < 0) throw new Error(`no textblock "${text}"`)
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, target)))
}

const p = (text?: string) => (text ? { type: 'paragraph' as const, content: [{ type: 'text' as const, text }] } : { type: 'paragraph' as const })
const choice = (text: string) => ({ type: 'choice' as const, content: [p(text)] })
const json = (editor: Editor) => editor.getJSON() as DocNode
const types = (editor: Editor) => json(editor).content.map((n) => n.type)

describe('insertBlock', () => {
  it('goes after the current paragraph, or replaces an empty one', () => {
    const editor = editorWith({ type: 'doc', content: [p('题干'), p()] })
    cursorIn(editor, '题干')
    insertBlock(editor, { type: 'mathBlock', attrs: { latex: 'x' } })
    expect(types(editor)).toEqual(['paragraph', 'mathBlock', 'paragraph'])

    cursorIn(editor, '')
    insertBlock(editor, { type: 'mathBlock', attrs: { latex: 'y' } })
    expect(types(editor)).toEqual(['paragraph', 'mathBlock', 'mathBlock'])
  })

  it('keeps formulas inside a choice but puts a new choice group after the group', () => {
    const editor = editorWith({ type: 'doc', content: [{ type: 'choices', content: [choice('甲'), choice('乙')] }] })
    cursorIn(editor, '甲')
    insertBlock(editor, { type: 'mathBlock', attrs: { latex: 'x' } })
    const first = json(editor).content[0]
    expect(first?.type === 'choices' && first.content[0]?.content.map((n) => n.type)).toEqual(['paragraph', 'mathBlock'])

    cursorIn(editor, '乙')
    expect(insertChoices(editor)).toBe(true)
    expect(types(editor)).toEqual(['choices', 'choices'])
  })

  it('inserts after a selected image', () => {
    const editor = editorWith({ type: 'doc', content: [{ type: 'image', attrs: { assetId: 'a'.repeat(64), width: null } }, p('后')] })
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)))
    insertBlock(editor, { type: 'mathBlock', attrs: { latex: 'x' } })
    expect(types(editor)).toEqual(['image', 'mathBlock', 'paragraph'])
  })
})

describe('choice group', () => {
  it('adds and removes choices within 2..8', () => {
    const editor = editorWith({ type: 'doc', content: [{ type: 'choices', content: [choice('A'), choice('B')] }] })
    cursorIn(editor, 'A')
    expect(selectionContext(editor.state).choices?.choiceIndex).toBe(0)
    expect(removeChoice(editor)).toBe(false) // already at the minimum
    for (let i = 0; i < 6; i++) expect(addChoice(editor)).toBe(true)
    expect(addChoice(editor)).toBe(false) // 8 is the maximum
    const group = json(editor).content[0]
    expect(group?.type === 'choices' && group.content.length).toBe(8)
    // New choices go right after the current one; B ends up last.
    expect(group?.type === 'choices' && group.content[7]?.content[0]).toEqual(p('B'))

    cursorIn(editor, 'B')
    expect(removeChoice(editor)).toBe(true)
    const after = json(editor).content[0]
    expect(after?.type === 'choices' && after.content.length).toBe(7)
  })
})

describe('sub-questions', () => {
  it('creates a group at the end, appends to it, inserts after the current one, and removes', () => {
    const editor = editorWith({ type: 'doc', content: [p('题干')] })
    cursorIn(editor, '题干')
    addSubQuestion(editor)
    expect(types(editor)).toEqual(['paragraph', 'subQuestions'])
    expect(selectionContext(editor.state).subQuestion?.index).toBe(0)

    editor.commands.insertContent('第一问')
    addSubQuestion(editor)
    cursorIn(editor, '题干')
    addSubQuestion(editor) // appends to the existing group
    const group = json(editor).content[1]
    expect(group?.type === 'subQuestions' && group.content.length).toBe(3)

    cursorIn(editor, '第一问')
    expect(removeSubQuestion(editor)).toBe(true)
    const left = json(editor).content[1]
    expect(left?.type === 'subQuestions' && left.content.length).toBe(2)
  })

  it('removing the last sub-question removes the group', () => {
    const editor = editorWith({
      type: 'doc',
      content: [p('题'), { type: 'subQuestions', content: [{ type: 'subQuestion', content: [p('唯一')] }] }]
    })
    cursorIn(editor, '唯一')
    removeSubQuestion(editor)
    expect(types(editor)).toEqual(['paragraph'])
  })
})

describe('atoms', () => {
  it('resizes blanks within 2..20 em', () => {
    const editor = editorWith({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'blank', attrs: { length: 19 } }] }] })
    resizeBlank(editor, 1, 1)
    resizeBlank(editor, 1, 1)
    expect(editor.state.doc.nodeAt(1)?.attrs.length).toBe(20)
    for (let i = 0; i < 30; i++) resizeBlank(editor, 1, -1)
    expect(editor.state.doc.nodeAt(1)?.attrs.length).toBe(2)
  })

  it('deleting the only block leaves an empty paragraph', () => {
    const editor = editorWith({ type: 'doc', content: [{ type: 'mathBlock', attrs: { latex: 'x' } }] })
    deleteNodeAt(editor, 0)
    expect(json(editor)).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
  })

  it('undo restores a deleted node', () => {
    const editor = editorWith({ type: 'doc', content: [p('a'), { type: 'mathBlock', attrs: { latex: 'x' } }] })
    deleteNodeAt(editor, 3)
    expect(types(editor)).toEqual(['paragraph'])
    editor.commands.undo()
    expect(types(editor)).toEqual(['paragraph', 'mathBlock'])
  })
})

describe('choice columns (design §6.5)', () => {
  // Row of 600px, gap 16: quarter = (600 - 48) / 4 = 138, half = (600 - 16) / 2 = 292.
  it.each([
    [100, 4],
    [138, 4],
    [139, 2],
    [292, 2],
    [293, 1]
  ])('widest %ipx -> %i columns', (widest, cols) => {
    expect(chooseColumns(widest, 600)).toBe(cols)
  })
})

describe('memory asset port', () => {
  it('ids are the sha256 of the bytes, identical bytes are stored once, crops remember their source', async () => {
    const port = createMemoryAssetPort()
    const bytes = new TextEncoder().encode('abc')
    const id = await port.importBytes(bytes, 'image/png')
    expect(id).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(await port.importBytes(bytes, 'image/png')).toBe(id)
    expect(port.records.size).toBe(1)
    expect(port.url(id)).toBe('data:image/png;base64,YWJj')

    const crop = await port.importBytes(new Uint8Array([1, 2, 3]), 'image/png', id)
    expect(port.records.get(crop)?.derivedFrom).toBe(id)
    expect(port.url('f'.repeat(64))).toBe('')
    await expect(port.importBytes(bytes, 'image/svg+xml')).rejects.toThrow(/Unsupported/)
  })
})
