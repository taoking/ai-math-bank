/**
 * Editing operations on question content that Tiptap does not provide:
 * block insertion at the right depth, choice groups, sub-questions, and the
 * "what is selected" context that drives the editor's context bar.
 */
import type { Editor, JSONContent } from '@tiptap/core'
import { Fragment, type Node as PMNode, type ResolvedPos } from '@tiptap/pm/model'
import { NodeSelection, TextSelection, type EditorState, type Selection } from '@tiptap/pm/state'
import { BLANK_LENGTH, CHOICE_COUNT } from './content'

export interface NodeAt {
  pos: number
  node: PMNode
}

/** What the context bar should offer for the current selection. */
export interface SelectionContext {
  /** Selected atom (NodeSelection): image, formula, blank or unrecognized block. */
  atom: NodeAt | null
  /** Cursor (or selected atom) inside a table. */
  inTable: boolean
  /** Innermost choice group around the selection, and the choice in it. */
  choices: (NodeAt & { choiceIndex: number }) | null
  /** Innermost sub-question around the selection, and its group. */
  subQuestion: (NodeAt & { group: NodeAt; index: number }) | null
}

function ancestor($pos: ResolvedPos, name: string): (NodeAt & { depth: number }) | null {
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d)
    if (node.type.name === name) return { pos: $pos.before(d), node, depth: d }
  }
  return null
}

export function selectionContext(state: EditorState): SelectionContext {
  const sel = state.selection
  const atom = sel instanceof NodeSelection && sel.node.isAtom ? { pos: sel.from, node: sel.node } : null
  const $pos = sel.$from
  const inTable = ancestor($pos, 'table') !== null

  let choices: SelectionContext['choices'] = null
  const group = ancestor($pos, 'choices')
  if (group) {
    choices = { pos: group.pos, node: group.node, choiceIndex: $pos.depth > group.depth ? $pos.index(group.depth) : 0 }
  }

  let subQuestion: SelectionContext['subQuestion'] = null
  const sub = ancestor($pos, 'subQuestion')
  if (sub) {
    const parent = $pos.node(sub.depth - 1)
    subQuestion = {
      pos: sub.pos,
      node: sub.node,
      group: { pos: $pos.before(sub.depth - 1), node: parent },
      index: $pos.index(sub.depth - 1)
    }
  }
  return { atom, inTable, choices, subQuestion }
}

/**
 * Insert a block node near `sel`: it replaces the current paragraph when that
 * paragraph is empty, otherwise goes right after the innermost block that can
 * hold it (e.g. a formula inside a choice stays in the choice; a choice group
 * typed inside a choice goes after the group). Returns the inserted position,
 * or null when no place accepts the node.
 */
export function insertBlock(editor: Editor, json: JSONContent, sel: Selection = editor.state.selection): number | null {
  const { state } = editor
  const node = state.schema.nodeFromJSON(json)
  const insertAt = (pos: number): number => {
    editor.view.dispatch(state.tr.insert(pos, node).scrollIntoView())
    return pos
  }

  if (sel instanceof NodeSelection) {
    // Right after the selected node when its parent accepts the new one.
    const $to = state.doc.resolve(sel.to)
    if ($to.parent.canReplaceWith($to.index(), $to.index(), node.type)) return insertAt(sel.to)
  } else {
    // An empty paragraph at the cursor is replaced instead of left behind.
    const { $from } = sel
    const para = $from.parent
    if (para.type.name === 'paragraph' && para.content.size === 0 && $from.depth > 0) {
      const index = $from.index($from.depth - 1)
      if ($from.node($from.depth - 1).canReplaceWith(index, index + 1, node.type)) {
        const pos = $from.before()
        editor.view.dispatch(state.tr.replaceWith(pos, pos + para.nodeSize, node).scrollIntoView())
        return pos
      }
    }
  }

  const $pos = sel instanceof NodeSelection ? state.doc.resolve(sel.to) : sel.$from
  for (let d = $pos.depth; d > 0; d--) {
    const index = $pos.indexAfter(d - 1)
    if ($pos.node(d - 1).canReplaceWith(index, index, node.type)) return insertAt($pos.after(d))
  }
  return null
}

/** Put the cursor at the start of the first textblock inside the node at `pos`. */
export function focusInside(editor: Editor, pos: number): void {
  const { state } = editor
  const $start = state.doc.resolve(Math.min(pos + 1, state.doc.content.size))
  const selection = TextSelection.near($start, 1)
  editor.view.dispatch(state.tr.setSelection(selection).scrollIntoView())
  editor.view.focus()
}

const emptyChoice = (): JSONContent => ({ type: 'choice', content: [{ type: 'paragraph' }] })

/** Insert a 4-choice group (A-D) near the cursor and put the cursor in choice A. */
export function insertChoices(editor: Editor): boolean {
  const pos = insertBlock(editor, { type: 'choices', content: [emptyChoice(), emptyChoice(), emptyChoice(), emptyChoice()] })
  if (pos == null) return false
  focusInside(editor, pos + 1)
  return true
}

/** Add an empty choice after the current one (up to 8). */
export function addChoice(editor: Editor): boolean {
  const ctx = selectionContext(editor.state).choices
  if (!ctx || ctx.node.childCount >= CHOICE_COUNT.max) return false
  let pos = ctx.pos + 1
  for (let i = 0; i <= ctx.choiceIndex; i++) pos += ctx.node.child(i).nodeSize
  const node = editor.state.schema.nodeFromJSON(emptyChoice())
  editor.view.dispatch(editor.state.tr.insert(pos, node))
  focusInside(editor, pos)
  return true
}

/** Remove the current choice (a group keeps at least 2). */
export function removeChoice(editor: Editor): boolean {
  const ctx = selectionContext(editor.state).choices
  if (!ctx || ctx.node.childCount <= CHOICE_COUNT.min) return false
  let pos = ctx.pos + 1
  for (let i = 0; i < ctx.choiceIndex; i++) pos += ctx.node.child(i).nodeSize
  const choice = ctx.node.child(ctx.choiceIndex)
  const tr = editor.state.tr.delete(pos, pos + choice.nodeSize)
  editor.view.dispatch(tr)
  focusInside(editor, Math.max(ctx.pos + 1, Math.min(pos, editor.state.doc.content.size) - 1))
  return true
}

/** Delete the node at `pos` (whole choice group, sub-question, atom...). */
export function deleteNodeAt(editor: Editor, pos: number): void {
  const node = editor.state.doc.nodeAt(pos)
  if (!node) return
  const tr = editor.state.tr.delete(pos, pos + node.nodeSize)
  // Never leave an empty document: the format needs at least one block.
  if (tr.doc.childCount === 0) tr.insert(0, editor.state.schema.nodes.paragraph!.create())
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.focus()
}

/** Delete the current sub-question; the last one takes its group with it. */
export function removeSubQuestion(editor: Editor): boolean {
  const ctx = selectionContext(editor.state).subQuestion
  if (!ctx) return false
  deleteNodeAt(editor, ctx.group.node.childCount <= 1 ? ctx.group.pos : ctx.pos)
  return true
}

/**
 * Add a sub-question: after the current one when the cursor is in one,
 * otherwise at the end of the last sub-question group, otherwise a new group
 * at the end of the document. The cursor goes into the new sub-question.
 */
export function addSubQuestion(editor: Editor): boolean {
  const { state } = editor
  const sub = state.schema.nodes.subQuestion!.create(null, state.schema.nodes.paragraph!.create())
  const ctx = selectionContext(state).subQuestion
  if (ctx) {
    const pos = ctx.pos + ctx.node.nodeSize
    editor.view.dispatch(state.tr.insert(pos, sub))
    focusInside(editor, pos)
    return true
  }
  let lastGroup: NodeAt | null = null
  state.doc.forEach((node, offset) => {
    if (node.type.name === 'subQuestions') lastGroup = { pos: offset, node }
  })
  if (lastGroup) {
    const { pos: groupPos, node } = lastGroup as NodeAt
    const pos = groupPos + node.nodeSize - 1
    editor.view.dispatch(state.tr.insert(pos, sub))
    focusInside(editor, pos)
    return true
  }
  const group = state.schema.nodes.subQuestions!.create(null, Fragment.from(sub))
  const end = state.doc.content.size
  editor.view.dispatch(state.tr.insert(end, group).scrollIntoView())
  focusInside(editor, end + 1)
  return true
}

/** Change the selected blank's length by `delta` em (2..20). */
export function resizeBlank(editor: Editor, pos: number, delta: number): void {
  const node = editor.state.doc.nodeAt(pos)
  if (!node || node.type.name !== 'blank') return
  const length = Math.min(BLANK_LENGTH.max, Math.max(BLANK_LENGTH.min, (node.attrs.length as number) + delta))
  if (length === node.attrs.length) return
  const tr = editor.state.tr.setNodeMarkup(pos, undefined, { length })
  tr.setSelection(NodeSelection.create(tr.doc, pos))
  editor.view.dispatch(tr)
}

/** Set attributes on the node at `pos`, keeping it selected. */
export function setNodeAttrs(editor: Editor, pos: number, attrs: Record<string, unknown>): void {
  const node = editor.state.doc.nodeAt(pos)
  if (!node) return
  const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs })
  if (node.isAtom) tr.setSelection(NodeSelection.create(tr.doc, pos))
  editor.view.dispatch(tr)
}
