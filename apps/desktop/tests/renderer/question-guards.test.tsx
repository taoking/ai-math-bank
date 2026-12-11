// @vitest-environment jsdom
import { Editor, getSchema } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clipboardHasText, pastedImages, type ClipboardLike } from '../../src/renderer/src/question/clipboard'
import { validateQuestionContent, type DocNode, type QuestionContent } from '../../src/shared/question'
import { FormulaPopover } from '../../src/renderer/src/question/FormulaPopover'
import { createMemoryAssetPort } from '../../src/renderer/src/question/memoryAssets'
import { QuestionEditor } from '../../src/renderer/src/question/QuestionEditor'
import { sampleQuestion } from '../../src/renderer/src/question/sample'
import { contentProblem, createQuestionExtensions } from '../../src/renderer/src/question/schema'

// React's act() environment flag for a non-test-library setup.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
// jsdom has no ClipboardEvent; EditorView.pasteHTML only needs a paste event to pass around.
const g = globalThis as { ClipboardEvent?: unknown }
g.ClipboardEvent ??= class extends Event {
  clipboardData = null
}

const A = 'a'.repeat(64)
const editors: Editor[] = []
const roots: Root[] = []
afterEach(() => {
  while (editors.length) editors.pop()?.destroy()
  act(() => {
    while (roots.length) roots.pop()?.unmount()
  })
  document.body.replaceChildren()
})

function makeEditor(content?: DocNode | string, withUi = true): Editor {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: createQuestionExtensions(withUi ? { ui: () => ({ assetUrl: () => '', editMath: () => undefined }) } : {}),
    content,
    enableInputRules: false,
    enablePasteRules: false
  })
  editors.push(editor)
  return editor
}

/** Every inline node with marks, from the editor's JSON. */
function markedNodes(doc: unknown): { type: string; marks: unknown }[] {
  const out: { type: string; marks: unknown }[] = []
  const walk = (n: { type: string; marks?: unknown[]; content?: unknown[] }): void => {
    if (n.marks?.length) out.push({ type: n.type, marks: n.marks })
    n.content?.forEach((c) => walk(c as typeof n))
  }
  walk(doc as never)
  return out
}

describe('only text carries marks', () => {
  const line: DocNode = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '若 ' },
          { type: 'mathInline', attrs: { latex: 'x' } },
          { type: 'blank', attrs: { length: 6 } },
          { type: 'hardBreak' },
          { type: 'text', text: '则' }
        ]
      }
    ]
  }

  it.each(['toggleBold', 'toggleItalic', 'toggleUnderline', 'toggleSuperscript', 'toggleSubscript'] as const)(
    '%s over a line with formula, blank and line break marks the text only',
    (command) => {
      for (const withUi of [false, true]) {
        const editor = makeEditor(line, withUi)
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, editor.state.doc.content.size - 1)))
        expect(editor.commands[command]()).toBe(true)
        const marked = markedNodes(editor.getJSON())
        expect(marked.length).toBeGreaterThan(0)
        expect(marked.every((n) => n.type === 'text')).toBe(true)
        expect(validateQuestionContent({ schema: 1, doc: editor.getJSON() }).ok).toBe(true)
      }
    }
  )

  it('keeps superscript and subscript mutually exclusive in editor output', () => {
    const editor = makeEditor(line)
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 3)))
    editor.commands.toggleSuperscript()
    editor.commands.toggleSubscript()
    const doc = editor.getJSON()
    expect(markedNodes(doc)).toEqual([{ type: 'text', marks: [{ type: 'subscript' }] }])
    expect(validateQuestionContent({ schema: 1, doc }).ok).toBe(true)
  })

  it('pasting <b> around a formula keeps the formula unmarked', () => {
    const editor = makeEditor({ type: 'doc', content: [{ type: 'paragraph' }] })
    editor.view.pasteHTML('<p><b>粗 <span data-type="math-inline" data-latex="x"></span> 体<br></b></p>')
    const para = (editor.getJSON() as DocNode).content[0]
    expect(para).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: '粗 ', marks: [{ type: 'bold' }] },
        { type: 'mathInline', attrs: { latex: 'x' } },
        { type: 'text', text: ' 体', marks: [{ type: 'bold' }] },
        { type: 'hardBreak' }
      ]
    })
  })
})

describe('pasted HTML', () => {
  it('drops images and unrecognized blocks whose asset id is not a sha256, clamps widths', () => {
    const editor = makeEditor()
    editor.commands.setContent(
      `<figure data-type="image" data-asset-id="../../etc"></figure>` +
        `<figure data-type="image" data-asset-id="zz"></figure>` +
        `<figure data-type="image" data-asset-id="${A}" data-width="99999"></figure>` +
        `<figure data-type="image" data-asset-id="${A}" data-width="3"></figure>` +
        `<div data-type="unrecognized" data-asset-id="${'A'.repeat(64)}" data-note="x"></div>` +
        `<div data-type="unrecognized" data-note="只有说明"></div>`
    )
    expect((editor.getJSON() as DocNode).content).toEqual([
      { type: 'image', attrs: { assetId: A, width: 2000 } },
      { type: 'image', attrs: { assetId: A, width: 24 } },
      { type: 'unrecognized', attrs: { assetId: null, note: '只有说明' } }
    ])
  })
})

describe('paste: screenshot or text', () => {
  const png = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' })
  const clip = (data: Record<string, string>, files: File[] = [png]): ClipboardLike => ({
    getData: (f) => data[f] ?? '',
    files
  })

  it('imports images when the clipboard has no text', () => {
    expect(pastedImages(clip({}))).toEqual([png])
    expect(pastedImages(clip({ 'text/html': '<meta charset="utf-8"><img src="https://x/a.png">' }))).toEqual([png])
  })

  it('imports copied image files when the text lists the filenames', () => {
    const second = new File([new Uint8Array([2])], '示意图.png', { type: 'image/png' })
    expect(pastedImages(clip({ 'text/plain': 'a.png' }))).toEqual([png])
    expect(pastedImages(clip({ 'text/plain': 'a.png\r\n示意图.png\n' }, [png, second]))).toEqual([png, second])
  })

  it('pastes Word / Excel copies (text plus a picture of it) as text', () => {
    expect(pastedImages(clip({ 'text/plain': '已知 x=1', 'text/html': '<p>已知 x=1</p>' }))).toEqual([])
    expect(pastedImages(clip({ 'text/html': '<html><head><style>p{}</style></head><body><table><tr><td>1</td></tr></table></body></html>' }))).toEqual([])
    expect(pastedImages(clip({ 'text/plain': 'abc' }, []))).toEqual([])
    expect(pastedImages(null)).toEqual([])
  })

  it('ignores markup-only HTML', () => {
    expect(clipboardHasText(clip({ 'text/html': '<p>&nbsp;&#160;</p><img src="a">' }))).toBe(false)
    expect(clipboardHasText(clip({ 'text/plain': '  \n' }))).toBe(false)
  })
})

describe('content check before loading', () => {
  const schema = getSchema(createQuestionExtensions())

  it('accepts valid content', () => {
    expect(contentProblem(schema, sampleQuestion(A))).toBeNull()
    expect(contentProblem(schema, { schema: 1, doc: { type: 'doc', content: [{ type: 'paragraph' }] } })).toBeNull()
  })

  it.each([
    ['not an object', null],
    ['wrong version', { schema: 2, doc: { type: 'doc', content: [{ type: 'paragraph' }] } }],
    ['unknown node', { schema: 1, doc: { type: 'doc', content: [{ type: 'heading', content: [] }] } }],
    ['unknown mark', { schema: 1, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'strike' }] }] }] } }],
    ['unknown attribute', { schema: 1, doc: { type: 'doc', content: [{ type: 'mathBlock', attrs: { latex: 'x', color: 'red' } }] } }],
    ['marks on a formula', { schema: 1, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'mathInline', attrs: { latex: 'x' }, marks: [{ type: 'bold' }] }] }] } }],
    ['unknown field', { schema: 1, doc: { type: 'doc', content: [{ type: 'paragraph', id: 3 }] } }],
    ['too few choices', { schema: 1, doc: { type: 'doc', content: [{ type: 'choices', content: [{ type: 'choice', content: [{ type: 'paragraph' }] }] }] } }],
    ['empty doc', { schema: 1, doc: { type: 'doc', content: [] } }],
    ['not a doc', { schema: 1, doc: { type: 'paragraph' } }]
  ])('rejects %s', (_name, value) => {
    expect(contentProblem(schema, value)).toEqual(expect.any(String))
  })

  it('QuestionEditor shows an error, never calls onChange, and reports the problem', () => {
    const onChange = vi.fn()
    const onContentError = vi.fn()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    const bad = { schema: 1, doc: { type: 'doc', content: [{ type: 'heading', content: [] }] } } as unknown as QuestionContent
    act(() => {
      root.render(<QuestionEditor value={bad} onChange={onChange} onContentError={onContentError} assets={createMemoryAssetPort()} />)
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('无法在编辑器中打开')
    expect(host.querySelector('.qed-doc')).toBeNull()
    expect(onContentError).toHaveBeenCalledWith(expect.stringContaining('doc.content[0].type'))
    act(() => {
      root.render(<QuestionEditor value={{ ...bad }} onChange={onChange} onContentError={onContentError} assets={createMemoryAssetPort()} />)
    })
    expect(onContentError).toHaveBeenCalledTimes(1)

    // A valid value afterwards loads normally.
    act(() => {
      root.render(<QuestionEditor value={sampleQuestion(A)} onChange={onChange} onContentError={onContentError} assets={createMemoryAssetPort()} />)
    })
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelector('.qed-doc')?.textContent).toContain('数轴')
    expect(onChange).not.toHaveBeenCalled()
    expect(onContentError).toHaveBeenCalledTimes(1)
  })
})

describe('formula popover', () => {
  it('saves an untouched formula as it was (no MathLive rewrite)', async () => {
    const onSave = vi.fn()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(
        <FormulaPopover anchor={{ left: 0, top: 0, bottom: 0 }} initial={'\\dfrac{1}{2}'} isNew={false} onSave={onSave} onCancel={() => undefined} />
      )
    })
    act(() => host.querySelector<HTMLButtonElement>('[data-ok]')?.click())
    expect(onSave).toHaveBeenCalledWith('\\dfrac{1}{2}')
  })
})
