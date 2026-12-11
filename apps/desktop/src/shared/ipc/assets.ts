import type { AssetId } from '../question'
import { defineChannels } from './define'

export interface AssetInfo {
  id: AssetId
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'image/bmp'
  size: number
  width: number
  height: number
  derivedFrom: AssetId | null
}

export interface AssetImportOptions {
  derivedFrom?: AssetId
}

export interface AssetsIpc {
  'assets:importFile': { args: []; result: AssetInfo | null }
  'assets:importBytes': { args: [bytes: Uint8Array, options?: AssetImportOptions]; result: AssetInfo }
  'assets:getInfo': { args: [id: AssetId]; result: AssetInfo | null }
}

export const ASSETS_CHANNELS = defineChannels<AssetsIpc>()([
  'assets:importFile',
  'assets:importBytes',
  'assets:getInfo'
])
