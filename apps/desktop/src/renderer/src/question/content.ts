import type { QuestionContent } from '../../../shared/question'

export const BLANK_LENGTH = { min: 2, max: 20, default: 6 } as const
export const IMAGE_WIDTH = { min: 24, max: 2000 } as const
export const CHOICE_COUNT = { min: 2, max: 8 } as const

export function emptyContent(): QuestionContent {
  return { schema: 1, doc: { type: 'doc', content: [{ type: 'paragraph' }] } }
}
