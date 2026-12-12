import type { AssetInfo } from '../../../shared/ipc/assets'

export type WordMime = AssetInfo['mime'] | 'image/wmf' | 'image/emf' | 'image/tiff' | 'image/svg+xml' | 'application/octet-stream'

export interface WordImageToStore {
  bytes: Uint8Array
  sha256: string
  mime: WordMime
  width: number | null
  height: number | null
}

export interface WordReaderOptions {
  sourcePath: string
  cleanedPath: string
  pandocPath?: string
  /** Keep full-resolution bytes under the supplied SHA-256. May be called again on a retry. */
  storeImage: (image: WordImageToStore, signal?: AbortSignal) => void | Promise<void>
  signal?: AbortSignal
}

export type WordTablePath = readonly (readonly [table: number, row: number, column: number])[]

export interface WordTable {
  number: number
  parentPath: WordTablePath
  rows: { cells: { gridColumn: number; gridSpan: number; verticalMerge: 'restart' | 'continue' | null }[] }[]
}

export interface WordTextItem {
  type: 'text'
  position: number
  text: string
  bold?: true
  underline?: true
  italic?: true
  verticalAlign?: 'superscript' | 'subscript'
}

export interface WordImageItem {
  type: 'image'
  position: number
  id: string
}

export interface WordFormulaPreview {
  part: string
  mime: WordMime
}

export interface WordFormulaFields {
  type: 'formula'
  position: number
  id: string
  source: 'mtef' | 'omml' | 'wps' | 'image'
  display: 'inline' | 'block'
  preview: WordFormulaPreview | null
  previewFailureReason: 'missing-preview' | 'damaged-preview' | 'unsupported-preview-type' | null
  warnings: string[]
  olePart?: string
  imageId?: string
}

export type WordFormulaItem = WordFormulaFields & (
  { status: 'ok'; latex: string; failureReason: null } |
  { status: 'failed'; latex: null; failureReason: string }
)

export type WordItem = WordTextItem | WordImageItem | WordFormulaItem

export interface WordParagraph {
  number: number
  tablePath: WordTablePath
  style: string | null
  outlineLevel: number | null
  listLabel: string | null
  /** Breaks are source hints. The cleaned DOCX, original DOC and comparison PDF may paginate differently. */
  pageBreaks: { afterPosition: number; kind: 'rendered' | 'manual' | 'before-paragraph' }[]
  items: WordItem[]
}

export interface WordImage {
  id: string
  sha256: string | null
  mime: WordMime | null
  width: number | null
  height: number | null
  part: string | null
  placement: 'inline' | 'anchor'
  crop: { l: number; t: number; r: number; b: number }
  role: 'figure' | 'formula' | 'unclassified'
  altText: string | null
  origin: 'original-doc' | 'original-docx' | 'cleaned-docx' | 'missing'
  originalLocation?: { stream: string; offset: number }
  warnings: string[]
}

export interface WordContentStream {
  version: 1
  source: { filename: string; sha256: string }
  paragraphs: WordParagraph[]
  tables: WordTable[]
  images: Record<string, WordImage>
  warnings: string[]
}
