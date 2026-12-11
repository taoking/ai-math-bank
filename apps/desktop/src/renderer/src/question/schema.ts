/**
 * Tiptap extensions for question content format v1 (see content.ts).
 *
 * createQuestionExtensions() without `ui` gives the bare schema (node names,
 * attributes, content rules, HTML parse/render) - enough for JSON round trips.
 * With `ui` it also installs the editor node views (KaTeX formulas, images
 * with a resize handle, choice-group column layout) and the editing helpers.
 *
 * Mark order in JSON follows the order of the mark extensions below (bold,
 * italic, underline, superscript, subscript); ProseMirror sorts marks by it.
 */
import { Extension, mergeAttributes, Node, type AnyExtension, type Editor } from '@tiptap/core'
import Bold from '@tiptap/extension-bold'
import Document from '@tiptap/extension-document'
import HardBreak from '@tiptap/extension-hard-break'
import Italic from '@tiptap/extension-italic'
import Paragraph from '@tiptap/extension-paragraph'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { Table, TableCell, TableRow } from '@tiptap/extension-table'
import Text from '@tiptap/extension-text'
import Underline from '@tiptap/extension-underline'
import { Dropcursor, Gapcursor, UndoRedo } from '@tiptap/extensions'
import type { Node as PMNode, Schema } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type NodeView } from '@tiptap/pm/view'
import { ASSET_ID_PATTERN } from './assets'
import { BLANK_LENGTH, CHOICE_COUNT, CONTENT_SCHEMA_VERSION, IMAGE_WIDTH } from './content'
import { layoutChoices } from './choiceLayout'
import { paintTex } from './tex'

/** Callbacks from node views to the React editor. Read through a getter so they can change. */
export interface EditorUi {
  /** URL for an image asset. */
  assetUrl(assetId: string): string
  /** Open the formula popover for the mathInline / mathBlock node at `pos`. */
  editMath(pos: number): void
}

interface UiOptions {
  ui: (() => EditorUi) | null
}

const SUB_QUESTION_CONTENT = '(paragraph | mathBlock | image | table | choices)+'

function intAttr(value: string | null, fallback: number): number {
  const n = value == null ? NaN : Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : fallback
}

export function clampBlankLength(n: number): number {
  return Math.min(BLANK_LENGTH.max, Math.max(BLANK_LENGTH.min, Math.round(n)))
}

export function clampImageWidth(n: number): number {
  return Math.min(IMAGE_WIDTH.max, Math.max(IMAGE_WIDTH.min, Math.round(n)))
}

// ---------------------------------------------------------------------------
// Inline nodes
// ---------------------------------------------------------------------------

const MathInline = Node.create<UiOptions>({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions: () => ({ ui: null }),
  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-latex') ?? '',
        renderHTML: (attrs) => ({ 'data-latex': attrs.latex })
      }
    }
  },
  parseHTML: () => [{ tag: 'span[data-type="math-inline"]' }],
  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-type': 'math-inline' }, HTMLAttributes), `$${node.attrs.latex}$`]
  },
  renderText: ({ node }) => `$${node.attrs.latex}$`,
  addNodeView() {
    const ui = this.options.ui
    if (!ui) return null
    return ({ node, getPos }) => mathView(node, getPos, ui, false)
  }
})

const Blank = Node.create({
  name: 'blank',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      length: {
        default: BLANK_LENGTH.default,
        parseHTML: (el) => clampBlankLength(intAttr(el.getAttribute('data-length'), BLANK_LENGTH.default)),
        renderHTML: (attrs) => ({ 'data-length': attrs.length, style: `width:${attrs.length}em` })
      }
    }
  },
  parseHTML: () => [{ tag: 'span[data-type="blank"]' }],
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-type': 'blank', class: 'blank', title: '填空横线' }, HTMLAttributes)]
  },
  renderText: ({ node }) => '_'.repeat(node.attrs.length as number)
})

// ---------------------------------------------------------------------------
// Block atoms
// ---------------------------------------------------------------------------

const MathBlock = Node.create<UiOptions>({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,
  addOptions: () => ({ ui: null }),
  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-latex') ?? '',
        renderHTML: (attrs) => ({ 'data-latex': attrs.latex })
      }
    }
  },
  parseHTML: () => [{ tag: 'div[data-type="math-block"]' }],
  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-type': 'math-block' }, HTMLAttributes), `$$${node.attrs.latex}$$`]
  },
  renderText: ({ node }) => `$$${node.attrs.latex}$$`,
  addNodeView() {
    const ui = this.options.ui
    if (!ui) return null
    return ({ node, getPos }) => mathView(node, getPos, ui, true)
  }
})

const Image = Node.create<UiOptions>({
  name: 'image',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addOptions: () => ({ ui: null }),
  addAttributes() {
    return {
      assetId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-asset-id') ?? '',
        renderHTML: (attrs) => ({ 'data-asset-id': attrs.assetId })
      },
      width: {
        default: null,
        parseHTML: (el) => {
          const w = intAttr(el.getAttribute('data-width'), 0)
          return w > 0 ? clampImageWidth(w) : null
        },
        renderHTML: (attrs) => (attrs.width == null ? {} : { 'data-width': attrs.width })
      }
    }
  },
  // Pasted HTML: drop images whose asset id is not a sha256 (the store would reject them).
  parseHTML: () => [
    {
      tag: 'figure[data-type="image"]',
      getAttrs: (el) => (ASSET_ID_PATTERN.test(el.getAttribute('data-asset-id') ?? '') ? null : false)
    }
  ],
  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes({ 'data-type': 'image', class: 'q-img' }, HTMLAttributes)]
  },
  addNodeView() {
    const ui = this.options.ui
    if (!ui) return null
    return ({ node, getPos, editor }) => imageView(node, getPos, editor, ui)
  }
})

const Unrecognized = Node.create<UiOptions>({
  name: 'unrecognized',
  group: 'block',
  atom: true,
  selectable: true,
  addOptions: () => ({ ui: null }),
  addAttributes() {
    return {
      assetId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-asset-id') || null,
        renderHTML: (attrs) => (attrs.assetId ? { 'data-asset-id': attrs.assetId } : {})
      },
      note: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-note') ?? '',
        renderHTML: (attrs) => ({ 'data-note': attrs.note })
      }
    }
  },
  parseHTML: () => [
    {
      tag: 'div[data-type="unrecognized"]',
      getAttrs: (el) => {
        const id = el.getAttribute('data-asset-id')
        return !id || ASSET_ID_PATTERN.test(id) ? null : false
      }
    }
  ],
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-type': 'unrecognized', class: 'q-unrec' }, HTMLAttributes)]
  },
  addNodeView() {
    const ui = this.options.ui
    if (!ui) return null
    return ({ node }) => unrecognizedView(node, ui)
  }
})

// ---------------------------------------------------------------------------
// Containers: choices, sub-questions, table
// ---------------------------------------------------------------------------

const Choices = Node.create<UiOptions>({
  name: 'choices',
  group: 'block',
  content: `choice{${CHOICE_COUNT.min},${CHOICE_COUNT.max}}`,
  defining: true,
  addOptions: () => ({ ui: null }),
  parseHTML: () => [{ tag: 'div[data-type="choices"]', contentElement: '.q-opts' }],
  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({ 'data-type': 'choices', class: 'q-choices' }, HTMLAttributes),
      ['div', { class: 'q-opts' }, 0]
    ]
  },
  addNodeView() {
    if (!this.options.ui) return null
    return () => choicesView()
  }
})

const Choice = Node.create({
  name: 'choice',
  content: '(paragraph | image | mathBlock)+',
  defining: true,
  isolating: true,
  parseHTML: () => [{ tag: 'div[data-type="choice"]', contentElement: '.q-opt-body' }],
  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({ 'data-type': 'choice', class: 'q-opt' }, HTMLAttributes),
      ['div', { class: 'q-opt-body' }, 0]
    ]
  }
})

const SubQuestions = Node.create({
  name: 'subQuestions',
  group: 'block',
  content: 'subQuestion+',
  defining: true,
  parseHTML: () => [{ tag: 'div[data-type="sub-questions"]' }],
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-type': 'sub-questions', class: 'q-subs' }, HTMLAttributes), 0]
  }
})

const SubQuestion = Node.create({
  name: 'subQuestion',
  content: SUB_QUESTION_CONTENT,
  defining: true,
  isolating: true,
  parseHTML: () => [{ tag: 'div[data-type="sub-question"]', contentElement: '.q-sub-body' }],
  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({ 'data-type': 'sub-question', class: 'q-sub' }, HTMLAttributes),
      ['div', { class: 'q-sub-body' }, 0]
    ]
  }
})

function parseColwidth(el: HTMLElement): number[] | null {
  const raw = el.getAttribute('colwidth')
  if (!raw) return null
  const list = raw.split(',').map((v) => Number.parseInt(v, 10))
  return list.every((n) => Number.isFinite(n) && n > 0) ? list : null
}

/** Cells hold paragraphs only; attributes are exactly colspan/rowspan (always 1) and colwidth. */
const QuestionTableCell = TableCell.extend({
  content: 'paragraph+',
  addAttributes() {
    return {
      colspan: { default: 1, parseHTML: () => 1 },
      rowspan: { default: 1, parseHTML: () => 1 },
      colwidth: { default: null, parseHTML: parseColwidth }
    }
  },
  parseHTML: () => [{ tag: 'td' }, { tag: 'th' }]
})

const QuestionTableRow = TableRow.extend({ content: 'tableCell+' })

// ---------------------------------------------------------------------------
// Format rule: only text carries marks
// ---------------------------------------------------------------------------

/**
 * ProseMirror puts a mark on every inline node in a range whose parent allows
 * it (bold over a line with a formula, pasted <b> around a formula), and the
 * schema cannot forbid marks on individual inline nodes. Format v1 allows marks
 * on text only, so strip them from mathInline / blank / hardBreak after every
 * document change. Part of the schema setup, so it also runs without `ui`.
 */
const TextOnlyMarks = Extension.create({
  name: 'questionTextOnlyMarks',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('questionTextOnlyMarks'),
        appendTransaction(transactions, _old, state) {
          if (!transactions.some((tr) => tr.docChanged)) return null
          let tr: Transaction | null = null
          state.doc.descendants((node, pos) => {
            if (node.isInline && !node.isText && node.marks.length) {
              tr ??= state.tr
              tr.removeMark(pos, pos + node.nodeSize)
            }
            return true
          })
          return tr
        }
      })
    ]
  }
})

// ---------------------------------------------------------------------------
// Editor-only helpers
// ---------------------------------------------------------------------------

const placeholderKey = new PluginKey('questionPlaceholder')

/** Grey hints in empty paragraphs: whole-editor hint, empty choices and sub-questions. */
const Placeholders = Extension.create({
  name: 'questionPlaceholders',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: placeholderKey,
        props: {
          decorations: ({ doc }) => {
            const decos: Decoration[] = []
            const onlyEmpty =
              doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph' && doc.firstChild.content.size === 0
            if (onlyEmpty) {
              decos.push(Decoration.node(0, 2, { class: 'is-empty', 'data-placeholder': '输入题目内容…' }))
            }
            doc.descendants((node, pos, parent) => {
              if (node.type.name !== 'paragraph' || node.content.size > 0 || !parent) return true
              const hint =
                parent.type.name === 'choice' ? '选项内容' : parent.type.name === 'subQuestion' ? '小问内容' : null
              if (hint && parent.childCount === 1) {
                decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-empty', 'data-placeholder': hint }))
              }
              return true
            })
            return DecorationSet.create(doc, decos)
          }
        }
      })
    ]
  }
})

/** Enter on a selected formula opens it; Backspace/Delete on selected atoms is ProseMirror's default. */
const MathKeys = Extension.create<UiOptions>({
  name: 'questionMathKeys',
  addOptions: () => ({ ui: null }),
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const sel = editor.state.selection
        const ui = this.options.ui
        if (!ui || !(sel instanceof NodeSelection)) return false
        const name = sel.node.type.name
        if (name !== 'mathInline' && name !== 'mathBlock') return false
        ui().editMath(sel.from)
        return true
      }
    }
  }
})

// ---------------------------------------------------------------------------
// Node views (plain DOM; only installed when `ui` is given)
// ---------------------------------------------------------------------------

type GetPos = () => number | undefined

function mathView(initial: PMNode, getPos: GetPos, ui: () => EditorUi, display: boolean): NodeView {
  let node = initial
  const dom = document.createElement(display ? 'div' : 'span')
  dom.className = display ? 'ed-display' : 'ed-math'
  dom.contentEditable = 'false'
  dom.title = '点击编辑公式'
  paintTex(dom, node.attrs.latex as string, display)
  dom.addEventListener('click', () => {
    const pos = getPos()
    if (typeof pos === 'number') ui().editMath(pos)
  })
  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false
      if (next.attrs.latex !== node.attrs.latex) paintTex(dom, next.attrs.latex as string, display)
      node = next
      return true
    },
    ignoreMutation: () => true
  }
}

function imageView(initial: PMNode, getPos: GetPos, editor: Editor, ui: () => EditorUi): NodeView {
  let node = initial
  const dom = document.createElement('figure')
  dom.className = 'q-img ed-img'
  dom.contentEditable = 'false'
  const img = document.createElement('img')
  img.alt = '题目配图'
  img.draggable = false
  const handle = document.createElement('span')
  handle.className = 'ed-img-resize'
  handle.title = '拖动缩放'
  dom.append(img, handle)

  const paint = (): void => {
    const src = ui().assetUrl(node.attrs.assetId as string)
    dom.classList.toggle('is-missing', !src)
    if (img.getAttribute('src') !== src) img.src = src
    const width = node.attrs.width as number | null
    img.style.width = width == null ? '' : `${width}px`
  }
  img.addEventListener('error', () => dom.classList.add('is-missing'))
  img.addEventListener('load', () => dom.classList.remove('is-missing'))
  paint()

  // Drag the corner handle to resize; the new width is committed on release.
  let start: { x: number; width: number; max: number } | null = null
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    try {
      handle.setPointerCapture(e.pointerId)
    } catch {
      // Not an active pointer (synthetic event); dragging still works while over the handle.
    }
    const container = dom.parentElement
    start = {
      x: e.clientX,
      width: img.getBoundingClientRect().width,
      max: container ? container.clientWidth : Number.POSITIVE_INFINITY
    }
    dom.classList.add('is-resizing')
  })
  handle.addEventListener('pointermove', (e) => {
    if (!start) return
    const width = Math.round(Math.min(start.max, Math.max(IMAGE_WIDTH.min, start.width + e.clientX - start.x)))
    img.style.width = `${width}px`
  })
  const finish = (): void => {
    if (!start) return
    start = null
    dom.classList.remove('is-resizing')
    const pos = getPos()
    const width = Math.round(img.getBoundingClientRect().width)
    if (typeof pos !== 'number' || width === node.attrs.width) return
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, width }))
  }
  handle.addEventListener('pointerup', finish)
  handle.addEventListener('pointercancel', finish)

  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      paint()
      return true
    },
    stopEvent: (e) => e.target === handle,
    ignoreMutation: () => true
  }
}

function unrecognizedView(initial: PMNode, ui: () => EditorUi): NodeView {
  let node = initial
  const dom = document.createElement('div')
  dom.className = 'q-unrec'
  dom.contentEditable = 'false'
  const paint = (): void => {
    dom.replaceChildren()
    const head = document.createElement('div')
    head.className = 'q-unrec-head'
    head.textContent = '未识别内容'
    dom.append(head)
    const assetId = node.attrs.assetId as string | null
    if (assetId) {
      const img = document.createElement('img')
      img.alt = '未识别内容的原图'
      img.src = ui().assetUrl(assetId)
      img.draggable = false
      dom.append(img)
    }
    const note = node.attrs.note as string
    if (note) {
      const p = document.createElement('p')
      p.className = 'q-unrec-note'
      p.textContent = note
      dom.append(p)
    }
  }
  paint()
  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      paint()
      return true
    },
    ignoreMutation: () => true
  }
}

function choicesView(): NodeView {
  const dom = document.createElement('div')
  dom.className = 'q-choices ed-choices'
  dom.dataset.type = 'choices'
  dom.dataset.cols = '4'
  const contentDOM = document.createElement('div')
  contentDOM.className = 'q-opts'
  dom.append(contentDOM)

  let frame = 0
  const schedule = (): void => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => layoutChoices(dom, contentDOM))
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
  observer?.observe(dom)
  schedule()

  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type.name !== 'choices') return false
      schedule()
      return true
    },
    destroy() {
      cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }
}

// ---------------------------------------------------------------------------

export interface QuestionExtensionOptions {
  /** Editor callbacks. Omit for a schema-only setup (tests, conversions). */
  ui?: () => EditorUi
}

export function createQuestionExtensions(options: QuestionExtensionOptions = {}): AnyExtension[] {
  const ui = options.ui ?? null
  const schema: AnyExtension[] = [
    Document.extend({ content: 'block+' }),
    Paragraph,
    Text,
    HardBreak,
    MathInline.configure({ ui }),
    Blank,
    MathBlock.configure({ ui }),
    Image.configure({ ui }),
    Table.configure({ resizable: false, allowTableNodeSelection: false, HTMLAttributes: { class: 'q-table' } }),
    QuestionTableRow,
    QuestionTableCell,
    Choices.configure({ ui }),
    Choice,
    SubQuestions,
    SubQuestion,
    Unrecognized.configure({ ui }),
    Bold,
    Italic,
    Underline,
    Superscript,
    Subscript,
    TextOnlyMarks
  ]
  if (!ui) return schema
  return [...schema, UndoRedo, Gapcursor, Dropcursor.configure({ color: false, class: 'ed-dropcursor' }), Placeholders, MathKeys.configure({ ui })]
}

/**
 * Why `value` cannot be loaded into an editor with this schema, or null if it
 * can. Unknown nodes, marks or attributes and broken content rules all count;
 * Tiptap would otherwise load such content as an empty document, and the next
 * autosave would overwrite the question with it.
 */
export function contentProblem(schema: Schema, value: unknown): string | null {
  if (!value || typeof value !== 'object') return 'content is not an object'
  const { schema: version, doc } = value as { schema?: unknown; doc?: unknown }
  if (version !== CONTENT_SCHEMA_VERSION) return `unsupported content schema version: ${String(version)}`
  try {
    const node = schema.nodeFromJSON(doc)
    if (node.type.name !== 'doc') return `top node is ${node.type.name}, expected doc`
    node.check()
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
  return extraFields(schema, doc, 'doc')
}

const NODE_KEYS = new Set(['type', 'attrs', 'content', 'marks', 'text'])

/** What ProseMirror lets through silently: extra keys and attributes, marks on non-text nodes. */
function extraFields(schema: Schema, raw: unknown, path: string): string | null {
  const node = raw as { type: string; attrs?: Record<string, unknown>; content?: unknown[]; marks?: { type: string; attrs?: object }[] }
  for (const key of Object.keys(node)) {
    if (!NODE_KEYS.has(key)) return `${path}: unknown field "${key}"`
  }
  const known = Object.keys(schema.nodes[node.type]?.spec.attrs ?? {})
  for (const key of Object.keys(node.attrs ?? {})) {
    if (!known.includes(key)) return `${path}: unknown attribute "${key}" on ${node.type}`
  }
  if (node.marks?.length && node.type !== 'text') return `${path}: only text may have marks`
  for (const mark of node.marks ?? []) {
    const markAttrs = Object.keys(schema.marks[mark.type]?.spec.attrs ?? {})
    const extra = Object.keys(mark.attrs ?? {}).find((k) => !markAttrs.includes(k))
    if (extra) return `${path}: unknown attribute "${extra}" on mark ${mark.type}`
  }
  for (const [i, child] of (node.content ?? []).entries()) {
    const problem = extraFields(schema, child, `${path}.content[${i}]`)
    if (problem) return problem
  }
  return null
}
