import type { QuestionCreateInput } from '../../shared/ipc/questions'
import type { AssetId, Question, QuestionGrade, ReviewStatus } from '../../shared/question'
import type { WordCandidate } from './sources'

export interface ConfirmedWordFile {
  candidate: WordCandidate
  allowDuplicate?: boolean
}

export interface ImportSource extends Omit<WordCandidate, 'duplicateOf'> {
  batchId: number
  position: number
}

export interface ImportBatch {
  id: number
  createdAt: string
  sources: ImportSource[]
}

export interface ImportFileKey {
  batchId: number
  fileId: string
}

export interface ImportSegmentKey extends ImportFileKey {
  segmentKey: string
}

export interface ImportSegmentInput extends ImportSegmentKey {
  inputDigest: string
  /** Inclusive, one-based range of the main paragraphs. */
  firstParagraph: number
  lastParagraph: number
}

export interface ImportSegment extends ImportSegmentInput {
  status: 'pending' | 'failed' | 'succeeded'
  resultRef: string | null
  error: string | null
  updatedAt: string
}

export interface WordPosition {
  /** Paragraph and element numbers follow the one-based Word content stream. */
  paragraph: number
  element?: number
  objectId?: string
}

export interface ReviewMetadata {
  /** Inclusive, one-based paragraph range of the imported question. */
  firstParagraph: number
  lastParagraph: number
  referencePage?: number
  model?: { service: string; name: string; version?: string }
  source?: { raw: string; year?: string; school?: string; examType?: string }
  suggestions?: { tags?: string[]; chapters?: string[]; grades?: QuestionGrade[]; difficulty?: number }
  doubts?: { message: string; position?: WordPosition; assetId?: AssetId }[]
  locations?: WordPosition[]
}

export interface ImportedQuestionInput {
  question: Omit<QuestionCreateInput, 'tags'>
  metadata: ReviewMetadata
}

export interface SegmentCompletion extends ImportSegmentKey {
  inputDigest: string
  resultRef: string
  questions: readonly ImportedQuestionInput[]
}

export interface SegmentResult {
  segment: ImportSegment
  questionIds: number[]
}

export interface ReviewQuestion extends ImportSegmentKey {
  question: Question
  position: number
  metadata: ReviewMetadata
}

export interface ReviewListQuery {
  status?: ReviewStatus
  offset?: number
  limit?: number
}

export interface ReviewPage {
  items: ReviewQuestion[]
  nextOffset: number | null
}

export interface ImportRequestKey extends ImportFileKey {
  stage: string
  unitKey: string
  inputDigest: string
}

export type ImportRequestStatus = 'prepared' | 'sent' | 'unknown' | 'failed' | 'succeeded'

export interface ImportRequest extends ImportRequestKey {
  status: ImportRequestStatus
  attempt: number
  providerRequestId: string | null
  resultRef: string | null
  error: string | null
  updatedAt: string
}

export type ImportRequestChange = {
  expected: Pick<ImportRequest, 'status' | 'attempt'>
  providerRequestId?: string
} & (
  | { status: 'sent' }
  | { status: 'failed' | 'unknown'; error: string }
  | { status: 'succeeded'; resultRef: string }
)
