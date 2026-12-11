/**
 * Question content format v1 (task board "S2 题目与编辑器", 题目内容格式 v1).
 *
 * Local copy of the types for the editor and the read-only view. T017 owns the
 * canonical types and validator in src/shared/question/; T019 switches the
 * imports over. Node and attribute names here must stay identical to that spec.
 *
 * Every content field is stored as { schema: 1, doc } where doc is ProseMirror
 * JSON. Choice letters (A/B/C...) and sub-question numbers ((1)(2)...) come from
 * the order and are never stored.
 */

export const CONTENT_SCHEMA_VERSION = 1

export const MARK_TYPES = ['bold', 'italic', 'underline', 'superscript', 'subscript'] as const
export type MarkType = (typeof MARK_TYPES)[number]

export interface Mark {
  type: MarkType
}

export interface TextNode {
  type: 'text'
  text: string
  marks?: Mark[]
}

export interface MathInlineNode {
  type: 'mathInline'
  attrs: { latex: string }
}

export const BLANK_LENGTH = { min: 2, max: 20, default: 6 } as const

export interface BlankNode {
  type: 'blank'
  /** Length in em, integer 2..20. */
  attrs: { length: number }
}

export interface HardBreakNode {
  type: 'hardBreak'
}

export type InlineNode = TextNode | MathInlineNode | BlankNode | HardBreakNode

export interface ParagraphNode {
  type: 'paragraph'
  content?: InlineNode[]
}

export interface MathBlockNode {
  type: 'mathBlock'
  attrs: { latex: string }
}

/** Display width range the editor produces (resize handle, width input, pasted HTML). */
export const IMAGE_WIDTH = { min: 24, max: 2000 } as const

export interface ImageNode {
  type: 'image'
  /** assetId: sha256 of the bytes, 64 lowercase hex. width: display width in px, null = natural size. */
  attrs: { assetId: string; width: number | null }
}

export interface TableCellNode {
  type: 'tableCell'
  /** Merged cells are not supported: colspan and rowspan are always 1. */
  attrs: { colspan: 1; rowspan: 1; colwidth: number[] | null }
  content: ParagraphNode[]
}

export interface TableRowNode {
  type: 'tableRow'
  content: TableCellNode[]
}

export interface TableNode {
  type: 'table'
  content: TableRowNode[]
}

export const CHOICE_COUNT = { min: 2, max: 8 } as const

export interface ChoiceNode {
  type: 'choice'
  content: (ParagraphNode | ImageNode | MathBlockNode)[]
}

export interface ChoicesNode {
  type: 'choices'
  content: ChoiceNode[]
}

/** Blocks allowed inside a sub-question: everything except subQuestions and unrecognized. */
export type SubQuestionBlock = ParagraphNode | MathBlockNode | ImageNode | TableNode | ChoicesNode

export interface SubQuestionNode {
  type: 'subQuestion'
  content: SubQuestionBlock[]
}

export interface SubQuestionsNode {
  type: 'subQuestions'
  content: SubQuestionNode[]
}

export interface UnrecognizedNode {
  type: 'unrecognized'
  /** Import placeholder: the original image (if any) and a note. */
  attrs: { assetId: string | null; note: string }
}

export type BlockNode = SubQuestionBlock | SubQuestionsNode | UnrecognizedNode

export interface DocNode {
  type: 'doc'
  content: BlockNode[]
}

export interface QuestionContent {
  schema: typeof CONTENT_SCHEMA_VERSION
  doc: DocNode
}

/** Any node of the format (for walkers). */
export type ContentNode =
  | DocNode
  | BlockNode
  | InlineNode
  | TableRowNode
  | TableCellNode
  | ChoiceNode
  | SubQuestionNode

/** A content field with a single empty paragraph. */
export function emptyContent(): QuestionContent {
  return { schema: CONTENT_SCHEMA_VERSION, doc: { type: 'doc', content: [{ type: 'paragraph' }] } }
}

/** Every asset id referenced by the content (images and unrecognized blocks), in document order, unique. */
export function contentAssetIds(content: QuestionContent): string[] {
  const ids = new Set<string>()
  const walk = (node: ContentNode): void => {
    if (node.type === 'image') ids.add(node.attrs.assetId)
    else if (node.type === 'unrecognized' && node.attrs.assetId) ids.add(node.attrs.assetId)
    if ('content' in node && Array.isArray(node.content)) {
      for (const child of node.content as ContentNode[]) walk(child)
    }
  }
  walk(content.doc)
  return [...ids]
}
