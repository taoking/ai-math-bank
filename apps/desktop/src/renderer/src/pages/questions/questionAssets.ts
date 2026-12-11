import type { AssetPort } from '../../question/assets'

export const questionAssets: AssetPort = {
  async pickFile() {
    const asset = await window.mathBank.invoke('assets:importFile')
    return asset?.id ?? null
  },
  async importBytes(bytes, _mime, derivedFrom) {
    const asset = await window.mathBank.invoke('assets:importBytes', bytes, derivedFrom ? { derivedFrom } : {})
    return asset.id
  },
  url: (assetId) => `mathbank-asset://${assetId}`
}
