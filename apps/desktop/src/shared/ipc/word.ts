import { defineChannels } from './define'

export interface WordCandidate {
  fileId: string
  name: string
  format: 'doc' | 'docx'
  sha256: string
  pages: number
  equationCount: number
  wmfCleaned: number
  wmfSkipped: number
  warnings: string[]
  duplicateOf: string | null
}

export type WordPreflight = { candidate: WordCandidate } | { name: string; error: string }

export interface WordIpc {
  'word:choose': { args: []; result: WordPreflight[] }
  /** Internal: paths may only come from the preload's native File conversion. */
  'word:drop': { args: [paths: string[]]; result: WordPreflight[] }
  'word:cancelPreflight': { args: []; result: void }
  'word:discard': { args: [fileId: string]; result: void }
  'word:confirm': { args: [fileId: string, allowDuplicate: boolean]; result: { batchId: number; fileId: string } }
  'word:page': { args: [fileId: string, page: number]; result: Uint8Array }
}

export const WORD_CHANNELS = defineChannels<WordIpc>()([
  'word:choose', 'word:drop', 'word:cancelPreflight', 'word:discard', 'word:confirm', 'word:page'
])
