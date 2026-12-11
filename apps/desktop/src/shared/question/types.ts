export type AssetId = string

export function isAssetId(value: unknown): value is AssetId {
  return typeof value === 'string' && value.length === 64 && /^[0-9a-f]+$/.test(value)
}

export const MARK_TYPES = ['bold', 'italic', 'underline', 'superscript', 'subscript'] as const
export type TextMark = { type: (typeof MARK_TYPES)[number] }

export type InlineNode =
  | { type: 'text'; text: string; marks?: TextMark[] }
  | { type: 'mathInline'; attrs: { latex: string } }
  | { type: 'blank'; attrs?: { length?: number } }
  | { type: 'hardBreak' }

export interface ParagraphNode {
  type: 'paragraph'
  content?: InlineNode[]
}

export interface ImageNode {
  type: 'image'
  attrs: { assetId: AssetId; width: number | null }
}

export interface MathBlockNode {
  type: 'mathBlock'
  attrs: { latex: string }
}

export interface TableCellNode {
  type: 'tableCell'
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

export interface ChoiceNode {
  type: 'choice'
  content: (ParagraphNode | ImageNode | MathBlockNode)[]
}

export interface ChoicesNode {
  type: 'choices'
  content: ChoiceNode[]
}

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
  attrs: { assetId: AssetId | null; note: string }
}

export type BlockNode = SubQuestionBlock | SubQuestionsNode | UnrecognizedNode

export interface DocNode {
  type: 'doc'
  content: BlockNode[]
}

export interface QuestionContent {
  schema: 1
  doc: DocNode
}

export const QUESTION_GRADES = ['g7a', 'g7b', 'g8a', 'g8b', 'g9a', 'g9b', 'zk'] as const
export const QUESTION_TYPES = ['choice', 'fill', 'solve', 'judge', 'other'] as const
export const ANSWER_STATUSES = ['none', 'pending', 'confirmed'] as const
export type QuestionGrade = (typeof QUESTION_GRADES)[number]
export type QuestionType = (typeof QUESTION_TYPES)[number]
export type AnswerStatus = (typeof ANSWER_STATUSES)[number]
export type ReviewStatus = 'pending' | 'accepted' | 'rejected'

export interface EditableQuestionFields {
  stem: QuestionContent
  answer: QuestionContent | null
  analysis: QuestionContent | null
  note: string
  grades: QuestionGrade[]
  type: QuestionType
  difficulty: number | null
  tags: string[]
  defaultScore: number | null
  sourceLabel: string | null
  answerStatus: AnswerStatus
}

export interface Question extends EditableQuestionFields {
  id: number
  sourceFileId: string | null
  sourcePage: number | null
  reviewStatus: ReviewStatus
  revision: number
  createdAt: string
  updatedAt: string
}

export type QuestionSummary = Omit<Question, 'answer' | 'analysis' | 'note'>

export type QuestionNode = DocNode | BlockNode | InlineNode | TableRowNode | TableCellNode | ChoiceNode | SubQuestionNode
