import { EditorContent, getSchema, useEditor, useEditorState, type Editor } from '@tiptap/react'
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DocNode, QuestionContent } from '../../../shared/question'
import 'katex/dist/katex.min.css'
import './question.css'
import { isAcceptedImageMime, type AssetPort } from './assets'
import { pastedImages } from './clipboard'
import {
  addChoice,
  addSubQuestion,
  deleteNodeAt,
  focusInside,
  insertBlock,
  insertChoices,
  removeChoice,
  removeSubQuestion,
  resizeBlank,
  selectionContext,
  setNodeAttrs
} from './commands'
import { BLANK_LENGTH, CHOICE_COUNT, emptyContent } from './content'
import { CropDialog, cropToPng, type CropRect } from './CropDialog'
import { FormulaPopover } from './FormulaPopover'
import { contentProblem, createQuestionExtensions, type EditorUi } from './schema'

export interface QuestionEditorProps {
  /** Content in format v1. Replacing it with a different object reloads the editor. */
  value: QuestionContent
  /** Called after every change with the new content. */
  onChange?: (value: QuestionContent) => void
  /** Image import and URLs (see AssetPort). */
  assets: AssetPort
  /** Accessible name of the editing area, e.g. "题干". */
  label?: string
  /** Smaller toolbar for inline use (review cards). */
  compact?: boolean
  autoFocus?: boolean
  /**
   * Reports a load error from format-v1 validation or Tiptap when the problem
   * message changes. Returning to valid content does not call this callback.
   * While the error is shown, the editor suppresses onChange.
   */
  onContentError?: (problem: string) => void
}

type FormulaState =
  | { kind: 'insert'; display: boolean; selection: Selection; anchor: Anchor }
  | { kind: 'edit'; pos: number; latex: string; anchor: Anchor }
type Anchor = { left: number; top: number; bottom: number }

const ICONS = {
  undo: (
    <>
      <path d="M7 5 3.5 8.5 7 12" />
      <path d="M3.5 8.5H12a4.5 4.5 0 0 1 0 9H9" />
    </>
  ),
  redo: (
    <>
      <path d="m13 5 3.5 3.5L13 12" />
      <path d="M16.5 8.5H8a4.5 4.5 0 0 0 0 9h3" />
    </>
  ),
  image: (
    <>
      <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
      <circle cx="7" cy="8.5" r="1.5" />
      <path d="m3 15 4.5-4.5 3 3 2.5-2.5 4.5 4.5" />
    </>
  ),
  table: (
    <>
      <rect x="2.5" y="4" width="15" height="12" rx="1" />
      <path d="M2.5 8h15M2.5 12h15M7.5 4v12M12.5 4v12" />
    </>
  ),
  crop: (
    <>
      <path d="M5.5 2v12.5H18" />
      <path d="M2 5.5h12.5V18" />
    </>
  ),
  swap: <path d="M4 7h11l-3-3M16 13H5l3 3" />,
  caret: <path d="m6 8 4 4 4-4" />
} as const

function Ic({ name, className = 'icon' }: { name: keyof typeof ICONS; className?: string }): React.JSX.Element {
  return (
    <svg className={className} viewBox="0 0 20 20" aria-hidden="true">
      {ICONS[name]}
    </svg>
  )
}

function rectOf(el: Element | null): Anchor | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, bottom: r.bottom }
}

/** Snapshot of editor state for the toolbar and the context bar (primitives only, cheap to compare). */
function readToolbarState(editor: Editor) {
  const ctx = selectionContext(editor.state)
  const atom = ctx.atom
  return {
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    underline: editor.isActive('underline'),
    superscript: editor.isActive('superscript'),
    subscript: editor.isActive('subscript'),
    atomType: atom?.node.type.name ?? null,
    atomPos: atom?.pos ?? -1,
    imageWidth: atom?.node.type.name === 'image' ? (atom.node.attrs.width as number | null) : null,
    blankLength: atom?.node.type.name === 'blank' ? (atom.node.attrs.length as number) : 0,
    inTable: ctx.inTable,
    choiceCount: ctx.choices?.node.childCount ?? 0,
    choiceIndex: ctx.choices?.choiceIndex ?? -1,
    choicesPos: ctx.choices?.pos ?? -1,
    subIndex: ctx.subQuestion?.index ?? -1,
    subCount: ctx.subQuestion?.group.node.childCount ?? 0
  }
}

/**
 * Rich-text question editor (P3): Tiptap with format-v1 nodes, formula
 * popover (MathLive + LaTeX + KaTeX preview), images (insert, replace, crop,
 * resize, paste), tables, choice groups, blanks, sub-questions, undo/redo.
 */
export function QuestionEditor({
  value,
  onChange,
  assets,
  label = '题目内容',
  compact = false,
  autoFocus = false,
  onContentError
}: QuestionEditorProps): React.JSX.Element {
  const [formula, setFormula] = useState<FormulaState | null>(null)
  const [crop, setCrop] = useState<{ pos: number; assetId: string; width: number | null } | null>(null)
  const [imageMenu, setImageMenu] = useState(false)
  const [note, setNote] = useState('')
  const [editorProblem, setEditorProblem] = useState<string | null>(null)
  const editorRef = useRef<Editor | null>(null)
  const assetsRef = useRef(assets)
  const onChangeRef = useRef(onChange)
  const onContentErrorRef = useRef(onContentError)
  const lastValue = useRef<QuestionContent>(value)

  useEffect(() => {
    assetsRef.current = assets
    onChangeRef.current = onChange
    onContentErrorRef.current = onContentError
  })

  const flash = useCallback((text: string) => {
    setNote(text)
    window.setTimeout(() => setNote((cur) => (cur === text ? '' : cur)), 4000)
  }, [])

  // Node views call back through this object; it reads the latest props via refs.
  const [ui] = useState<EditorUi>(() => ({
    assetUrl: (id) => assetsRef.current.url(id),
    editMath: (pos) => {
      const editor = editorRef.current
      const node = editor?.state.doc.nodeAt(pos)
      if (!editor || !node) return
      const anchor = rectOf(editor.view.nodeDOM(pos) as Element | null)
      if (!anchor) return
      setFormula({ kind: 'edit', pos, latex: node.attrs.latex as string, anchor })
    }
  }))
  const [extensions] = useState(() => createQuestionExtensions({ ui: () => ui }))
  const [schema] = useState(() => getSchema(extensions))

  // Content the schema rejects is never loaded or saved over (see onContentError).
  const valueProblem = useMemo(() => contentProblem(schema, value), [schema, value])
  const problem = valueProblem ?? editorProblem
  const problemRef = useRef(problem)
  const reportedProblem = useRef<string | null>(null)
  useEffect(() => {
    problemRef.current = problem
    if (problem && problem !== reportedProblem.current) onContentErrorRef.current?.(problem)
    reportedProblem.current = problem
  }, [problem])
  const [initialDoc] = useState(() => (valueProblem ? emptyContent().doc : value.doc))

  const reportEditorProblem = useCallback((message: string) => {
    problemRef.current = message
    // The editor can report an error while useEditor is constructing it.
    queueMicrotask(() => setEditorProblem(message))
  }, [])

  const importImages = useCallback(
    async (files: File[], selection: Selection | null) => {
      const editor = editorRef.current
      if (!editor) return
      for (const file of files) {
        if (!isAcceptedImageMime(file.type)) {
          flash(`不支持的图片格式（${file.type || '未知'}），请用 PNG、JPG、GIF、WebP 或 BMP`)
          continue
        }
        try {
          const assetId = await assetsRef.current.importBytes(new Uint8Array(await file.arrayBuffer()), file.type)
          insertBlock(editor, { type: 'image', attrs: { assetId, width: null } }, selection ?? editor.state.selection)
          selection = null
        } catch (err) {
          console.warn('image import failed', err)
          flash('图片导入失败：' + (err instanceof Error ? err.message : String(err)))
        }
      }
    },
    [flash]
  )

  const editor = useEditor({
    extensions,
    content: initialDoc,
    // Second line of defence for content ProseMirror cannot load.
    enableContentCheck: true,
    onContentError: ({ error }) => reportEditorProblem(error.message),
    autofocus: autoFocus ? 'end' : false,
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: {
      attributes: { class: 'qed-doc q-body', 'aria-label': label, spellcheck: 'false' },
      handlePaste: (_view, event) => {
        // Image files and screenshots; Word/Excel text can include an image preview.
        const files = pastedImages(event.clipboardData)
        if (!files.length) return false
        event.preventDefault()
        void importImages(files, null)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'))
        if (!files.length) return false
        event.preventDefault()
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
        const sel = at ? TextSelection.near(view.state.doc.resolve(at.pos)) : null
        void importImages(files, sel)
        return true
      }
    },
    onUpdate: ({ editor: ed }) => {
      if (problemRef.current) return
      const next: QuestionContent = { schema: 1, doc: ed.getJSON() as DocNode }
      lastValue.current = next
      onChangeRef.current?.(next)
    }
  })

  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  // A new value from outside (e.g. a restored version) replaces the document.
  useEffect(() => {
    if (!editor || value === lastValue.current) return
    lastValue.current = value
    if (valueProblem) return
    try {
      editor.commands.setContent(value.doc, { emitUpdate: false })
    } catch (error) {
      reportEditorProblem(error instanceof Error ? error.message : String(error))
      return
    }
    problemRef.current = null
    if (editorProblem) queueMicrotask(() => setEditorProblem(null))
    // Start at the top instead of wherever the old selection maps to.
    const { tr, doc } = editor.state
    editor.view.dispatch(tr.setSelection(Selection.atStart(doc)).setMeta('addToHistory', false))
  }, [editor, value, valueProblem, editorProblem, reportEditorProblem])

  const st = useEditorState({ editor, selector: ({ editor: ed }) => (ed ? readToolbarState(ed) : null) })

  // ----- formulas -----
  const openInsertFormula = (display: boolean): void => {
    if (!editor) return
    const selection = editor.state.selection
    const c = editor.view.coordsAtPos(selection.from)
    setFormula({ kind: 'insert', display, selection, anchor: { left: c.left, top: c.top, bottom: c.bottom } })
  }
  const closeFormula = useCallback(() => {
    setFormula(null)
    editorRef.current?.view.focus()
  }, [])
  const saveFormula = (latex: string): void => {
    if (!editor || !formula) return
    if (formula.kind === 'edit') {
      setNodeAttrs(editor, formula.pos, { latex })
    } else if (formula.display) {
      insertBlock(editor, { type: 'mathBlock', attrs: { latex } }, formula.selection)
    } else {
      const { from, to } = formula.selection
      editor.chain().insertContentAt({ from, to }, { type: 'mathInline', attrs: { latex } }).run()
    }
    closeFormula()
  }
  const deleteFormula = (): void => {
    if (editor && formula?.kind === 'edit') deleteNodeAt(editor, formula.pos)
    setFormula(null)
  }

  // ----- images -----
  const insertImage = async (): Promise<void> => {
    setImageMenu(false)
    if (!editor) return
    const selection = editor.state.selection
    try {
      const assetId = await assets.pickFile()
      if (assetId) insertBlock(editor, { type: 'image', attrs: { assetId, width: null } }, selection)
    } catch (err) {
      flash('插入图片失败：' + (err instanceof Error ? err.message : String(err)))
    }
  }
  const selectedImage = (): { pos: number; assetId: string; width: number | null } | null => {
    const sel = editor?.state.selection
    if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'image') return null
    return { pos: sel.from, assetId: sel.node.attrs.assetId as string, width: sel.node.attrs.width as number | null }
  }
  const replaceImage = async (): Promise<void> => {
    setImageMenu(false)
    const img = selectedImage()
    if (!editor || !img) return
    try {
      const assetId = await assets.pickFile()
      if (assetId) setNodeAttrs(editor, img.pos, { assetId })
    } catch (err) {
      flash('替换图片失败：' + (err instanceof Error ? err.message : String(err)))
    }
  }
  const openCrop = (): void => {
    setImageMenu(false)
    const img = selectedImage()
    if (img) setCrop(img)
  }
  const applyCrop = async (rect: CropRect): Promise<void> => {
    if (!editor || !crop) return
    const bytes = await cropToPng(assets.url(crop.assetId), rect)
    const assetId = await assets.importBytes(bytes, 'image/png', crop.assetId)
    const width = crop.width == null ? null : Math.max(24, Math.round(crop.width * rect.w))
    setNodeAttrs(editor, crop.pos, { assetId, width })
    setCrop(null)
    editor.view.focus()
  }

  // ----- tables -----
  const insertTable = (): void => {
    if (!editor) return
    const cell = { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [{ type: 'paragraph' }] }
    const row = { type: 'tableRow', content: [cell, cell, cell] }
    const pos = insertBlock(editor, { type: 'table', content: [row, row] })
    if (pos == null) flash('这里不能插入表格')
    else focusInside(editor, pos)
  }

  if (!editor || !st) return <div className="qed" />
  if (problem) {
    return (
      <div className="qed">
        <div className="qed-error" role="alert">
          <p className="qed-error-title">这道题的内容无法在编辑器中打开</p>
          <p>内容里有编辑器不认识的部分。为避免把原题覆盖成空白，编辑和保存都已停止，原内容保持不变。</p>
          <code>{problem}</code>
        </div>
      </div>
    )
  }

  const run = (fn: () => boolean | void, failNote?: string) => () => {
    const ok = fn()
    if (ok === false && failNote) flash(failNote)
    editor.view.focus()
  }
  // Buttons must not take the caret out of the document; inputs (image width) still get focus.
  const keepFocus = (e: React.MouseEvent): void => {
    if ((e.target as HTMLElement).closest('button')) e.preventDefault()
  }
  const chain = () => editor.chain().focus()

  const atom = st.atomType
  const hasContext = atom || st.inTable || st.choiceIndex >= 0 || st.subIndex >= 0

  return (
    <div className={'qed' + (compact ? ' is-compact' : '')}>
      <div className="qed-head">
        <div className="qed-toolbar" role="toolbar" aria-label="编辑工具" onMouseDown={keepFocus}>
          <button type="button" className="qed-btn" title="撤销（⌘Z）" aria-label="撤销" disabled={!st.canUndo} onClick={() => chain().undo().run()}>
            <Ic name="undo" />
          </button>
          <button type="button" className="qed-btn" title="重做（⇧⌘Z）" aria-label="重做" disabled={!st.canRedo} onClick={() => chain().redo().run()}>
            <Ic name="redo" />
          </button>
          <span className="sep" />
          <button type="button" className="qed-btn" title="加粗（⌘B）" aria-label="加粗" aria-pressed={st.bold} onClick={() => chain().toggleBold().run()}>
            <b>B</b>
          </button>
          <button type="button" className="qed-btn" title="斜体（⌘I）" aria-label="斜体" aria-pressed={st.italic} onClick={() => chain().toggleItalic().run()}>
            <i className="serif">I</i>
          </button>
          <button type="button" className="qed-btn" title="下划线（⌘U）" aria-label="下划线" aria-pressed={st.underline} onClick={() => chain().toggleUnderline().run()}>
            <u>U</u>
          </button>
          <button type="button" className="qed-btn" title="上标" aria-label="上标" aria-pressed={st.superscript} onClick={() => chain().toggleSuperscript().run()}>
            <span>
              x<sup>2</sup>
            </span>
          </button>
          <button type="button" className="qed-btn" title="下标" aria-label="下标" aria-pressed={st.subscript} onClick={() => chain().toggleSubscript().run()}>
            <span>
              x<sub>2</sub>
            </span>
          </button>
          <span className="sep" />
          <button type="button" className="qed-btn has-text" title="插入行内公式" onClick={() => openInsertFormula(false)}>
            <span className="serif">
              <i>f</i>(x)
            </span>
            行内公式
          </button>
          <button type="button" className="qed-btn has-text" title="插入独立公式（单独一行居中）" onClick={() => openInsertFormula(true)}>
            <span className="serif">∑</span>独立公式
          </button>
          <span className="sep" />
          <span className="qed-menu-anchor">
            <button
              type="button"
              className="qed-btn has-text"
              title="图片：插入、替换、裁剪"
              aria-haspopup="menu"
              aria-expanded={imageMenu}
              onClick={() => setImageMenu((v) => !v)}
            >
              <Ic name="image" />
              图片
              <Ic name="caret" className="icon caret" />
            </button>
            {imageMenu && (
              <ImageMenu
                canEdit={atom === 'image'}
                onInsert={() => void insertImage()}
                onReplace={() => void replaceImage()}
                onCrop={openCrop}
                onClose={() => setImageMenu(false)}
              />
            )}
          </span>
          <button type="button" className="qed-btn has-text" title="插入表格（2 行 3 列）" onClick={insertTable}>
            <Ic name="table" />
            表格
          </button>
          <span className="sep" />
          <button
            type="button"
            className="qed-btn has-text"
            title="插入选项组（按长度自动排 4/2/1 列）"
            onClick={run(() => insertChoices(editor), '这里不能插入选项组')}
          >
            <span className="serif">A.</span>选项组
          </button>
          <button
            type="button"
            className="qed-btn has-text"
            title="插入填空横线"
            onClick={() => chain().insertContent({ type: 'blank', attrs: { length: BLANK_LENGTH.default } }).run()}
          >
            <span className="ul-sample" />
            填空横线
          </button>
          <button type="button" className="qed-btn has-text" title="添加小问" onClick={run(() => addSubQuestion(editor))}>
            <span className="serif">(1)</span>小问
          </button>
        </div>

        <div className="qed-ctxbar" onMouseDown={keepFocus}>
          {!hasContext && <span className="qed-hint">选中图片、公式、横线，或把光标放进表格、选项、小问，这里会出现相应操作</span>}
          {atom === 'image' && (
            <span className="qed-group" role="group" aria-label="图片">
              <span className="qed-group-name">图片</span>
              <button type="button" className="btn btn-ghost" onClick={() => void replaceImage()}>
                <Ic name="swap" />
                替换…
              </button>
              <button type="button" className="btn btn-ghost" onClick={openCrop}>
                <Ic name="crop" />
                裁剪…
              </button>
              <label className="qed-width">
                宽
                <input
                  key={`${st.atomPos}:${st.imageWidth}`}
                  className="input"
                  type="number"
                  min={24}
                  max={2000}
                  defaultValue={st.imageWidth ?? ''}
                  placeholder="原始"
                  aria-label="显示宽度（像素）"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  }}
                  onBlur={(e) => {
                    const n = Math.round(Number(e.target.value))
                    const width = e.target.value === '' ? null : Number.isFinite(n) && n >= 24 ? n : st.imageWidth
                    if (width !== st.imageWidth) setNodeAttrs(editor, st.atomPos, { width })
                  }}
                />
                px
              </label>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={st.imageWidth == null}
                onClick={run(() => setNodeAttrs(editor, st.atomPos, { width: null }))}
              >
                原始大小
              </button>
              <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => deleteNodeAt(editor, st.atomPos)}>
                删除图片
              </button>
            </span>
          )}
          {(atom === 'mathInline' || atom === 'mathBlock') && (
            <span className="qed-group" role="group" aria-label="公式">
              <span className="qed-group-name">{atom === 'mathBlock' ? '独立公式' : '行内公式'}</span>
              <button type="button" className="btn btn-ghost" onClick={() => ui.editMath(st.atomPos)}>
                编辑公式（回车）
              </button>
              <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => deleteNodeAt(editor, st.atomPos)}>
                删除公式
              </button>
            </span>
          )}
          {atom === 'blank' && (
            <span className="qed-group" role="group" aria-label="填空横线">
              <span className="qed-group-name">填空横线</span>
              <button
                type="button"
                className="btn btn-ghost"
                aria-label="缩短"
                disabled={st.blankLength <= BLANK_LENGTH.min}
                onClick={() => resizeBlank(editor, st.atomPos, -1)}
              >
                −
              </button>
              <span className="qed-count" aria-live="polite">
                {st.blankLength} 字宽
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                aria-label="加长"
                disabled={st.blankLength >= BLANK_LENGTH.max}
                onClick={() => resizeBlank(editor, st.atomPos, 1)}
              >
                +
              </button>
              <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => deleteNodeAt(editor, st.atomPos)}>
                删除横线
              </button>
            </span>
          )}
          {atom === 'unrecognized' && (
            <span className="qed-group" role="group" aria-label="未识别内容">
              <span className="qed-group-name">未识别内容</span>
              <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => deleteNodeAt(editor, st.atomPos)}>
                删除
              </button>
            </span>
          )}
          {st.inTable && (
            <span className="qed-group" role="group" aria-label="表格">
              <span className="qed-group-name">表格</span>
              <button type="button" className="btn btn-ghost" onClick={() => chain().addRowAfter().run()}>
                + 行
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => chain().addColumnAfter().run()}>
                + 列
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => chain().deleteRow().run()}>
                − 行
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => chain().deleteColumn().run()}>
                − 列
              </button>
              <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => chain().deleteTable().run()}>
                删除表格
              </button>
            </span>
          )}
          {st.choiceIndex >= 0 && (
            <span className="qed-group" role="group" aria-label="选项组">
              <span className="qed-group-name">
                选项 {String.fromCharCode(65 + st.choiceIndex)}（共 {st.choiceCount} 个）
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={st.choiceCount >= CHOICE_COUNT.max}
                title={st.choiceCount >= CHOICE_COUNT.max ? `最多 ${CHOICE_COUNT.max} 个选项` : '在当前选项后加一个'}
                onClick={run(() => addChoice(editor))}
              >
                + 选项
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={st.choiceCount <= CHOICE_COUNT.min}
                title={st.choiceCount <= CHOICE_COUNT.min ? `至少 ${CHOICE_COUNT.min} 个选项` : '删除当前选项'}
                onClick={run(() => removeChoice(editor))}
              >
                − 当前选项
              </button>
              <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => deleteNodeAt(editor, st.choicesPos)}>
                移除选项组
              </button>
            </span>
          )}
          {st.subIndex >= 0 && (
            <span className="qed-group" role="group" aria-label="小问">
              <span className="qed-group-name">
                第 ({st.subIndex + 1}) 问（共 {st.subCount} 问）
              </span>
              <button type="button" className="btn btn-ghost" onClick={run(() => addSubQuestion(editor))}>
                + 小问
              </button>
              <button type="button" className="btn btn-ghost btn-danger-text" onClick={run(() => removeSubQuestion(editor))}>
                删除这一小问
              </button>
            </span>
          )}
          {note && (
            <span className="qed-note" role="status">
              {note}
            </span>
          )}
        </div>
      </div>

      <EditorContent editor={editor} className="qed-scroll" />

      {formula && (
        <FormulaPopover
          key={formula.kind === 'edit' ? `e${formula.pos}` : 'new'}
          anchor={formula.anchor}
          initial={formula.kind === 'edit' ? formula.latex : ''}
          isNew={formula.kind === 'insert'}
          onSave={saveFormula}
          onDelete={formula.kind === 'edit' ? deleteFormula : undefined}
          onCancel={closeFormula}
        />
      )}
      {crop && <CropDialog src={assets.url(crop.assetId)} onApply={applyCrop} onCancel={() => setCrop(null)} />}
    </div>
  )
}

function ImageMenu({
  canEdit,
  onInsert,
  onReplace,
  onCrop,
  onClose
}: {
  canEdit: boolean
  onInsert: () => void
  onReplace: () => void
  onCrop: () => void
  onClose: () => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return (
    <div ref={ref} className="popover qed-menu" role="menu">
      <button type="button" role="menuitem" className="pop-row" onClick={onInsert}>
        <Ic name="image" />
        插入图片…<span className="count">也可直接粘贴截图</span>
      </button>
      <button type="button" role="menuitem" className="pop-row" disabled={!canEdit} onClick={onReplace}>
        <Ic name="swap" />
        替换所选图片…
      </button>
      <button type="button" role="menuitem" className="pop-row" disabled={!canEdit} onClick={onCrop}>
        <Ic name="crop" />
        裁剪所选图片…
      </button>
    </div>
  )
}
