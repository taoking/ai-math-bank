import type { EditableQuestionFields, Question, QuestionSummary } from '../question'
import { defineChannels } from './define'

export type QuestionCreateInput = Pick<EditableQuestionFields, 'stem'> & Partial<EditableQuestionFields>
export type QuestionPatch = Partial<EditableQuestionFields>

export interface QuestionUpdateInput {
  patch: QuestionPatch
  editSession: string
  expectedRevision: number
}

export interface QuestionListQuery {
  limit?: number
  offset?: number
}

export interface QuestionPage {
  items: QuestionSummary[]
  nextOffset: number | null
}

export interface QuestionVersionSummary {
  id: number
  revision: number
  reason: 'edit' | 'restore'
  createdAt: string
}

export interface QuestionVersion extends QuestionVersionSummary {
  snapshot: Question
}

export interface QuestionsIpc {
  'questions:create': { args: [input: QuestionCreateInput]; result: Question }
  'questions:get': { args: [id: number]; result: Question | null }
  'questions:update': { args: [id: number, input: QuestionUpdateInput]; result: Question }
  'questions:list': { args: [query?: QuestionListQuery]; result: QuestionPage }
  'questions:delete': { args: [id: number]; result: boolean }
  'questions:listVersions': { args: [id: number]; result: QuestionVersionSummary[] }
  'questions:getVersion': { args: [id: number, versionId: number]; result: QuestionVersion | null }
  'questions:restoreVersion': { args: [id: number, versionId: number, expectedRevision: number]; result: Question }
  'questions:listTags': { args: []; result: string[] }
}

export const QUESTIONS_CHANNELS = defineChannels<QuestionsIpc>()([
  'questions:create',
  'questions:get',
  'questions:update',
  'questions:list',
  'questions:delete',
  'questions:listVersions',
  'questions:getVersion',
  'questions:restoreVersion',
  'questions:listTags'
])
