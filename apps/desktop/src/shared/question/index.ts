import type { AssetId, QuestionContent, QuestionNode } from './types'

export * from './types'
export * from './validate'
export * from './example'
export * from './normalizeLatex'

/** Unique image references, in document order. */
export function collectAssetIds(content: QuestionContent): AssetId[] {
  const ids = new Set<AssetId>()
  function visit(node: QuestionNode): void {
    if ((node.type === 'image' || node.type === 'unrecognized') && node.attrs.assetId !== null) {
      ids.add(node.attrs.assetId)
    }
    if ('content' in node) node.content?.forEach(visit)
  }
  visit(content.doc)
  return [...ids]
}
