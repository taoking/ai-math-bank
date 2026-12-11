import type { AssetInfo } from '../../shared/ipc/assets'
import type { AssetId } from '../../shared/question'
import type { Database } from '../db'
import { AssetNotFoundError, InvalidAssetError } from './errors'
import { hashAssetBytes, publishAsset, readImageFile } from './files'
import { MAX_ASSET_BYTES, readImageHeader } from './image'

export class AssetService {
  constructor(private readonly db: Database, private readonly dataDir: string) {}

  getInfo(id: AssetId): AssetInfo | null {
    const row = this.db.prepare(`
      SELECT id, mime, size, width, height, derived_from AS derivedFrom FROM assets WHERE id = ?
    `).get(id) as AssetInfo | undefined
    return row ?? null
  }

  async importFile(file: string): Promise<AssetInfo> {
    return this.importBytes(await readImageFile(file))
  }

  async importBytes(input: Uint8Array, derivedFrom?: AssetId): Promise<AssetInfo> {
    if (input.byteLength < 1 || input.byteLength > MAX_ASSET_BYTES) {
      throw new InvalidAssetError('expected 1 byte to 20 MiB')
    }
    const bytes = Buffer.from(input)
    const header = readImageHeader(bytes)
    if (!header) throw new InvalidAssetError('expected a PNG, JPEG, GIF, WebP or BMP image header')
    const id = hashAssetBytes(bytes)
    if (derivedFrom !== undefined && !this.getInfo(derivedFrom)) throw new AssetNotFoundError(derivedFrom)
    const asset = { ...header, id, size: bytes.length, derivedFrom: derivedFrom && derivedFrom !== id ? derivedFrom : null }
    await publishAsset(this.db, this.dataDir, asset, bytes)
    this.db.prepare(`
      INSERT INTO assets (id, mime, size, width, height, derived_from, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING
    `).run(id, asset.mime, asset.size, asset.width, asset.height, asset.derivedFrom, new Date().toISOString())
    const stored = this.getInfo(id)
    if (!stored) throw new AssetNotFoundError(id)
    return stored
  }
}
